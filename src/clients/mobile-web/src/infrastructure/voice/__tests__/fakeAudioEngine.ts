/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B1) — a stand-in for the phone's sound engine (AudioContext + the PCM
 * worklet) and its microphone (getUserMedia), so tests can drive the REAL `StreamingPcmRecorder` and see: the order things are
 * asked in, whether a suspended engine is woken, and whether frames of sound arrive. Not a test file itself (no `.test.`).
 *
 * The engine renders only while it is 'running'. A frame is 128 samples every 8 ms (16 kHz), all zeros: the microphone works
 * but the room is quiet. `frames: 'none'` is an engine that never renders even when it says it runs.
 */
import { vi } from 'vitest';

export interface FakeEngineOptions {
    /** The state a new engine opens in. 'suspended' is a phone that did not let it start. */
    opensAs?: 'running' | 'suspended';
    /** Whether `resume()` makes a suspended engine run. */
    resumeWorks?: boolean;
    /** 'silence' = quiet frames while it runs; 'none' = it never renders. */
    frames?: 'silence' | 'none';
    /** The microphone is refused with this error name. */
    micRefusal?: string;
}

export const FRAME_SAMPLES = 128;
export const FRAME_EVERY_MS = 8;

type Listener = () => void;

export interface FakeContext {
    state: string;
    sampleRate: number;
    destination: object;
    resume: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    /** The test moves the engine itself (as a phone would, late). */
    setState(next: string): void;
}

export interface FakeEngine {
    /** 'engine' (made), 'resume' (asked to run), 'mic' (microphone asked), in the order they happened. */
    events: string[];
    contexts: FakeContext[];
    tracks: Array<{ stop: ReturnType<typeof vi.fn> }>;
    framesSent: () => number;
    uninstall(): void;
}

export function installFakeAudioEngine(options: FakeEngineOptions = {}): FakeEngine {
    const opensAs = options.opensAs ?? 'running';
    const resumeWorks = options.resumeWorks ?? true;
    const frames = options.frames ?? 'silence';
    const events: string[] = [];
    const contexts: FakeContext[] = [];
    const tracks: Array<{ stop: ReturnType<typeof vi.fn> }> = [];
    let sent = 0;

    class Context implements FakeContext {
        state: string = opensAs;
        sampleRate: number;
        destination = { kind: 'destination' };
        private readonly listeners = new Set<Listener>();
        audioWorklet = { addModule: vi.fn(async () => undefined) };
        resume = vi.fn(() => {
            events.push('resume');
            if (resumeWorks && this.state === 'suspended') this.setState('running');
            return Promise.resolve();
        });
        close = vi.fn(() => {
            this.setState('closed');
            return Promise.resolve();
        });
        constructor(init?: AudioContextOptions) {
            events.push('engine');
            this.sampleRate = init?.sampleRate ?? 48000;
            contexts.push(this);
        }
        setState(next: string) {
            if (this.state === next) return;
            this.state = next;
            this.listeners.forEach(l => l());
        }
        createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
        addEventListener(_type: string, l: Listener) { this.listeners.add(l); }
        removeEventListener(_type: string, l: Listener) { this.listeners.delete(l); }
    }

    class WorkletNode {
        port: { onmessage: ((event: { data: Float32Array }) => void) | null } = { onmessage: null };
        private flow: ReturnType<typeof setInterval> | null = null;
        private readonly context: Context;
        constructor(context: Context) { this.context = context; }
        connect(target: unknown) {
            if (target !== this.context.destination || frames === 'none' || this.flow) return;
            this.flow = setInterval(() => {
                if (this.context.state === 'closed') { this.disconnect(); return; }
                if (this.context.state !== 'running') return;
                sent += 1;
                this.port.onmessage?.({ data: new Float32Array(FRAME_SAMPLES) });
            }, FRAME_EVERY_MS);
        }
        disconnect() {
            if (this.flow) clearInterval(this.flow);
            this.flow = null;
        }
    }

    const getUserMedia = vi.fn((_constraints: MediaStreamConstraints) => {
        events.push('mic');
        if (options.micRefusal) return Promise.reject(new DOMException('refused', options.micRefusal));
        const track = { stop: vi.fn(), kind: 'audio', readyState: 'live', muted: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
        tracks.push(track);
        return Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream);
    });

    vi.stubGlobal('AudioContext', Context);
    vi.stubGlobal('AudioWorkletNode', WorkletNode);
    Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });

    return {
        events,
        contexts,
        tracks,
        framesSent: () => sent,
        uninstall() {
            vi.unstubAllGlobals();
            Reflect.deleteProperty(globalThis.navigator, 'mediaDevices');
        },
    };
}
