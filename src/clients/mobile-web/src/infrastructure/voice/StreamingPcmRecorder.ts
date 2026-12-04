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

export class StreamingPcmRecorder {
    private audioContext: AudioContext | null = null;
    private workletNode: AudioWorkletNode | null = null;
    private sourceNode: MediaStreamAudioSourceNode | null = null;
    private mediaStream: MediaStream | null = null;
    private accumulatedFrames: Float32Array[] = [];
    private startTime = 0;
    private onFrame?: (frame: Float32Array) => void;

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

    async start(onFrame?: (frame: Float32Array) => void): Promise<void> {
        if (this.audioContext) {
            throw new Error('StreamingPcmRecorder is already recording.');
        }
        this.onFrame = onFrame;
        this.accumulatedFrames = [];

        const Ctor = StreamingPcmRecorder.resolveAudioContextCtor();
        if (!Ctor) {
            throw new Error('AudioContext is not available in this environment.');
        }

        this.mediaStream = await acquireMicStream({
            audio: {
                channelCount: 1,
                sampleRate: 16000,
                echoCancellation: true,
                noiseSuppression: true,
            },
        });

        this.audioContext = new Ctor({ sampleRate: 16000 });

        // Worklet is served as a STATIC asset from public/. The previous reference —
        // new URL('./StreamingPcmRecorder.worklet.ts', import.meta.url) — was NOT
        // emitted/compiled by Vite, so addModule() 404'd in production and the
        // streaming recorder surfaced a misleading "Could not access microphone" on
        // both web and the Capacitor APK. BASE_URL keeps the path correct under the
        // web origin and the https://localhost Capacitor shell alike.
        const moduleUrl = `${import.meta.env.BASE_URL}streaming-pcm-processor.worklet.js`;
        await this.audioContext.audioWorklet.addModule(moduleUrl);

        this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);
        this.workletNode = new AudioWorkletNode(this.audioContext, 'streaming-pcm-processor');

        this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
            const frame = event.data;
            this.accumulatedFrames.push(frame);
            this.onFrame?.(frame);
        };

        this.sourceNode.connect(this.workletNode);
        // Connecting to destination is required by some browsers to keep the worklet
        // running, but we don't actually want to monitor the audio. The AudioContext's
        // destination is muted by default unless the user attaches output.
        this.workletNode.connect(this.audioContext.destination);

        this.startTime = performance.now();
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
