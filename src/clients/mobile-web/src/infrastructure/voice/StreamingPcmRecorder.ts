/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VOICE_LATENCY_PIPELINE_V2 Phase 2 — main-thread façade for the
 * AudioWorklet PCM streaming recorder. Wires up:
 *   getUserMedia → MediaStreamAudioSourceNode → AudioWorkletNode (custom processor)
 *
 * The processor (StreamingPcmRecorder.worklet.ts) emits mono PCM frames
 * (typically 128 samples each at the AudioContext sample rate); this class
 * accumulates them and forwards each to an `onFrame` callback so callers
 * can run silence-trim + hashing during recording instead of after stop.
 */

import { StreamingPcmConfig } from './types';
import { acquireMicStream } from './acquireMicStream';

export interface StreamingPcmRecording {
    pcm: Float32Array;
    sampleRate: number;
    durationMs: number;
}

type AudioContextCtor = { new(options?: AudioContextOptions): AudioContext };

/**
 * R14 B1 (14 Dec 2026): a working microphone gives its first frame of sound well inside this — silence included, since a quiet
 * room still sends frames. No frame at all by then means the sound engine never started.
 */
export const MIC_FIRST_FRAME_MS = 1000;

export class StreamingPcmRecorder {
    private audioContext: AudioContext | null = null;
    private workletNode: AudioWorkletNode | null = null;
    private sourceNode: MediaStreamAudioSourceNode | null = null;
    private mediaStream: MediaStream | null = null;
    private accumulatedFrames: Float32Array[] = [];
    private startTime = 0;
    private onFrame?: (frame: Float32Array) => void;
    /** A frame of sound has arrived in this recording. */
    private heardFrame = false;
    private readonly frameWaiters = new Set<(heard: boolean) => void>();

    constructor(private readonly config: StreamingPcmConfig) {
        // config.frameSize / workletBufferSize are reserved for future tuning;
        // the processor currently emits at the AudioWorklet's native frame size (128).
        void this.config;
    }

    /**
     * The live microphone stream while recording, else null. READ-ONLY: it lets the recorder's level
     * meter listen (plr-d10 I12) without touching what is captured, trimmed, hashed or encoded.
     */
    get liveStream(): MediaStream | null {
        return this.mediaStream;
    }

    /**
     * The sound's own sample rate while recording (the AudioContext's: 16000 asked, a phone may give 44100 or 48000), else null.
     * READ-ONLY, like `liveStream`: the live words (voice live words, 28 Nov 2026) cut their phrases at the rate the frames really have.
     */
    get sampleRate(): number | null {
        return this.audioContext?.sampleRate ?? null;
    }

    /** The audio context's own state while recording ('running', 'suspended', 'interrupted'), else null. READ-ONLY. */
    get contextState(): string | null {
        return this.audioContext?.state ?? null;
    }

    /** Hears the context change state while recording (voice repair round 2: a suspended microphone is said, not hidden). */
    watchContext(listener: (state: string) => void): () => void {
        const context = this.audioContext;
        if (!context?.addEventListener) return () => undefined;
        const changed = () => listener(context.state);
        context.addEventListener('statechange', changed);
        return () => context.removeEventListener('statechange', changed);
    }

    /** Asks a suspended context to run again. Never throws. */
    async resumeContext(): Promise<void> {
        try {
            await this.audioContext?.resume?.();
        } catch {
            // the watch says the sound has stopped if it stays suspended
        }
    }

    static isSupported(): boolean {
        if (typeof window === 'undefined') return false;
        const ctor = StreamingPcmRecorder.resolveAudioContextCtor();
        return ctor !== null
            && typeof navigator !== 'undefined'
            && typeof navigator.mediaDevices !== 'undefined'
            && typeof navigator.mediaDevices.getUserMedia === 'function';
    }

    /**
     * Opens the microphone and starts the sound engine. Call it straight from the tap, with nothing awaited before it.
     *
     * R14 B1 (14 Dec 2026): the engine is made, and woken if the phone made it suspended, at the very top, BEFORE the microphone is
     * awaited, so both happen inside his tap. Made after the wait (outside the tap), a phone may keep it suspended: no frame comes,
     * and the follow-up answer reached the server empty (14 Dec, `answer-words` 400). A start that fails releases what it opened,
     * so the next tap can start again.
     */
    async start(onFrame?: (frame: Float32Array) => void): Promise<void> {
        if (this.audioContext) {
            throw new Error('StreamingPcmRecorder is already recording.');
        }
        this.onFrame = onFrame;
        this.accumulatedFrames = [];
        this.heardFrame = false;

        const Ctor = StreamingPcmRecorder.resolveAudioContextCtor();
        if (!Ctor) {
            throw new Error('AudioContext is not available in this environment.');
        }

        const context = new Ctor({ sampleRate: 16000 });
        this.audioContext = context;
        if (context.state !== 'running') void this.resumeContext(); // still inside the tap: nothing has been awaited

        try {
            this.mediaStream = await acquireMicStream({
                audio: {
                    channelCount: 1,
                    sampleRate: 16000,
                    echoCancellation: true,
                    noiseSuppression: true,
                },
            });

            // Worklet is served as a STATIC asset from public/. The previous reference —
            // new URL('./StreamingPcmRecorder.worklet.ts', import.meta.url) — was NOT
            // emitted/compiled by Vite, so addModule() 404'd in production and the
            // streaming recorder surfaced a misleading "Could not access microphone" on
            // both web and the Capacitor APK. BASE_URL keeps the path correct under the
            // web origin and the https://localhost Capacitor shell alike.
            const moduleUrl = `${import.meta.env.BASE_URL}streaming-pcm-processor.worklet.js`;
            await context.audioWorklet.addModule(moduleUrl);

            this.sourceNode = context.createMediaStreamSource(this.mediaStream);
            this.workletNode = new AudioWorkletNode(context, 'streaming-pcm-processor');

            this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
                const frame = event.data;
                this.accumulatedFrames.push(frame);
                if (!this.heardFrame && frame.length > 0) {
                    this.heardFrame = true;
                    [...this.frameWaiters].forEach(tell => tell(true));
                }
                this.onFrame?.(frame);
            };

            this.sourceNode.connect(this.workletNode);
            // Connecting to destination is required by some browsers to keep the worklet
            // running, but we don't actually want to monitor the audio. The AudioContext's
            // destination is muted by default unless the user attaches output.
            this.workletNode.connect(context.destination);
        } catch (error) {
            await this.release();
            throw error;
        }

        // The microphone's own prompt can leave the engine suspended again: one more ask, now that the page has had his tap.
        if (context.state !== 'running') void this.resumeContext();

        this.startTime = performance.now();
    }

    /**
     * True as soon as a frame of sound arrives (a quiet room still sends frames); false when none has come within `timeoutMs`,
     * or the recording stops first, or it is not recording at all. Never throws. R14 B1.
     */
    waitForFirstFrame(timeoutMs: number = MIC_FIRST_FRAME_MS): Promise<boolean> {
        if (this.heardFrame) return Promise.resolve(true);
        if (!this.audioContext) return Promise.resolve(false);
        return new Promise<boolean>(resolve => {
            const tell = (heard: boolean) => {
                clearTimeout(timer);
                this.frameWaiters.delete(tell);
                resolve(heard);
            };
            const timer = setTimeout(() => tell(false), timeoutMs);
            this.frameWaiters.add(tell);
        });
    }

    /** Closes whatever a failed start opened, so nothing stays open and the next start is not "already recording". */
    private async release(): Promise<void> {
        try {
            this.sourceNode?.disconnect();
            this.workletNode?.disconnect();
            this.mediaStream?.getTracks().forEach(t => t.stop());
            await this.audioContext?.close().catch(() => {});
        } catch {
            // ignore: the start's own error is the one that is said
        }
        [...this.frameWaiters].forEach(tell => tell(false));
        this.audioContext = null;
        this.workletNode = null;
        this.sourceNode = null;
        this.mediaStream = null;
        this.accumulatedFrames = [];
    }

    async stop(): Promise<StreamingPcmRecording> {
        if (!this.audioContext) {
            throw new Error('StreamingPcmRecorder is not recording.');
        }

        const sampleRate = this.audioContext.sampleRate;
        const durationMs = performance.now() - this.startTime;

        // Best-effort tear-down. Cleanup failures must not lose the recorded buffer.
        try {
            this.sourceNode?.disconnect();
            this.workletNode?.disconnect();
            await this.audioContext.close().catch(() => {});
            this.mediaStream?.getTracks().forEach(t => t.stop());
        } catch {
            // ignore — proceed to return whatever was captured
        }
        [...this.frameWaiters].forEach(tell => tell(false)); // stopped before any sound came

        // Flatten accumulated frames into a single Float32Array.
        const totalSamples = this.accumulatedFrames.reduce((sum, f) => sum + f.length, 0);
        const pcm = new Float32Array(totalSamples);
        let offset = 0;
        for (const frame of this.accumulatedFrames) {
            pcm.set(frame, offset);
            offset += frame.length;
        }

        this.audioContext = null;
        this.workletNode = null;
        this.sourceNode = null;
        this.mediaStream = null;
        this.accumulatedFrames = [];

        return { pcm, sampleRate, durationMs };
    }

    private static resolveAudioContextCtor(): AudioContextCtor | null {
        if (typeof AudioContext !== 'undefined') {
            return AudioContext;
        }
        const maybeWindow = typeof window !== 'undefined'
            ? (window as unknown as { webkitAudioContext?: AudioContextCtor })
            : undefined;
        return maybeWindow?.webkitAudioContext ?? null;
    }
}
