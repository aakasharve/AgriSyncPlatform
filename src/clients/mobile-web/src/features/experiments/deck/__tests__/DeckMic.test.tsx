// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P4) - the deck's voice-first input: one big mic, the keyboard beside it, answer tiles above.
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioData } from '../../../../domain/types/farm.types';

const h = vi.hoisted(() => ({ bigButtonLabels: [] as string[] }));

vi.mock('../../../../shared/components/ui/placeUi', async importOriginal => {
    const orig = await importOriginal<typeof import('../../../../shared/components/ui/placeUi')>();
    const BigButton: typeof orig.BigButton = props => {
        h.bigButtonLabels.push(String(props.testId ?? ''));
        return <orig.BigButton {...props} />;
    };
    return { ...orig, BigButton };
});

import { DeckMic } from '../DeckMic';

const trackStop = vi.fn();
const fakeStream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;

class FakeMediaRecorder {
    static made: FakeMediaRecorder[] = [];
    state = 'inactive';
    mimeType = 'audio/webm';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    constructor() { FakeMediaRecorder.made.push(this); }
    start() { this.state = 'recording'; }
    stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) });
        this.onstop?.();
    }
}

beforeEach(() => {
    FakeMediaRecorder.made = [];
    h.bigButtonLabels = [];
    trackStop.mockReset();
    Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue(fakeStream) } });
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const base = { id: 'idea', label: 'बोलून सांगा', sub: 'साथी ऐकेल आणि लिहून घेईल' };

describe('DeckMic', () => {
    it('typing then "हे ठेवा" calls onText trimmed; empty shows "आधी काहीतरी लिहा."', () => {
        const onText = vi.fn();
        render(<DeckMic {...base} onAudio={vi.fn()} onText={onText} />);
        fireEvent.click(screen.getByRole('button', { name: 'लिहून सांगा' }));
        fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' }));
        expect(onText).not.toHaveBeenCalled();
        expect(screen.getByText('आधी काहीतरी लिहा.')).toBeInTheDocument();
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '   सोयाबीन पाणी ठिबकने  ' } });
        fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' }));
        expect(onText).toHaveBeenCalledTimes(1);
        expect(onText).toHaveBeenCalledWith('सोयाबीन पाणी ठिबकने');
    });

    it('mic stop yields one AudioData audio/webm', async () => {
        const onAudio = vi.fn<(a: AudioData) => void>();
        render(<DeckMic {...base} onAudio={onAudio} onText={vi.fn()} />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'बोलून सांगा' })); });
        expect(FakeMediaRecorder.made).toHaveLength(1);
        expect(screen.getByText('ऐकतोय… झालं की थांबा')).toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'थांबा' })); });
        await waitFor(() => expect(onAudio).toHaveBeenCalledTimes(1));
        const audio = onAudio.mock.calls[0][0];
        expect(audio.mimeType).toBe('audio/webm');
        expect(audio.blob.type).toBe('audio/webm');
        expect(audio.base64.length).toBeGreaterThan(0);
        expect(trackStop).toHaveBeenCalled();
    });

    it('a mic that will not open falls back to the keyboard, never a dead button', async () => {
        Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' })) } });
        render(<DeckMic {...base} onAudio={vi.fn()} onText={vi.fn()} />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'बोलून सांगा' })); });
        expect(screen.getByRole('textbox')).toBeInTheDocument();
    });

    it('a tile answers through onChip', () => {
        const onChip = vi.fn();
        render(<DeckMic {...base} chips={['हो', 'नाही']} onChip={onChip} onAudio={vi.fn()} onText={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'नाही' }));
        expect(onChip).toHaveBeenCalledWith('नाही');
    });

    it('buttons render placeUi BigButton', () => {
        render(<DeckMic {...base} onAudio={vi.fn()} onText={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'लिहून सांगा' }));
        expect(h.bigButtonLabels).toEqual(expect.arrayContaining(['idea-kb-keep', 'idea-kb-cancel']));
    });

    it('no element text contains "AI"', () => {
        render(<DeckMic {...base} chips={['हो']} onAudio={vi.fn()} onText={vi.fn()} />);
        expect(document.body.textContent ?? '').not.toMatch(/\bAI\b/i);
        fireEvent.click(screen.getByRole('button', { name: 'लिहून सांगा' }));
        expect(document.body.textContent ?? '').not.toMatch(/\bAI\b/i);
    });
});
