// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B1) — Sathi's follow-up question, spoken: the REAL slot, card, answer
 * recording and recorder, on a stand-in sound engine (`fakeAudioEngine`). Only the network (`apiFetch`), the sync read-out and
 * the engine itself are stand-ins.
 *   - An engine that never gives sound: the card says the mic did not start ("माइक सुरू करता आला नाही"), not that the voice could not
 *     be sent, and nothing is sent.
 *   - A suspended engine is woken by his tap: quiet sound reaches the server, and a reply with no words says "काही ऐकू आलं नाही".
 * The stand-in server refuses a WAV with under 0.3 s of sound, as `LiveWordsAudio` does (the 400 seen on 14 Dec at 10:10:11).
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeAudioEngine, type FakeEngine } from '../../../../../infrastructure/voice/__tests__/fakeAudioEngine';

const h = vi.hoisted(() => ({
    apiFetch: vi.fn(),
    observers: [] as Array<{ cb: IntersectionObserverCallback; el: Element | null }>,
}));
vi.mock('../../../../../shared/utils/haptics', () => {
    const f = { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), selection: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() };
    return { hapticFeedback: f, default: f, vibrate: vi.fn() };
});
vi.mock('../../../../../infrastructure/api/apiFetch', () => ({ apiFetch: h.apiFetch }));
vi.mock('../../voiceResult/useRecordingTrust', () => ({ useLogSyncState: () => 'onServer', isLogCreateWaiting: async () => false }));
vi.mock('../../../services/dfesAnswerSignal', () => ({ notifyDfesAnswered: vi.fn(), subscribeDfesAnswered: () => () => undefined }));
vi.mock('../../../../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => ({ language: 'mr' }) }));

import { ProductPurposeSlot } from '../ProductPurposeSlot';
import { __resetProductPurposeStoreForTests } from '../../../services/productPurposeStore';
import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import { PRODUCT_PURPOSE_MR as W } from '../productPurposeWords';
import type { DailyLog } from '../../../../../types';

const LOG = { id: 'log-1', date: '2026-11-28', inputs: [] } as unknown as DailyLog;
const item = { inputEventId: 'ev-1', mixIndex: 0, productName: 'Uthane M-45', catalogProductId: 'p-mancozeb-75-wp', statedReason: null, purposeStated: false, ask: true, answer: null };
const reply = (status: number, body?: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body ?? {} }) as unknown as Response;
/** 0.3 s of 16 kHz 16-bit mono, after the 44-byte header: the least `LiveWordsAudio` hears. */
const LEAST_WAV_BYTES = 44 + 0.3 * 16000 * 2;

function serve(heardText: string) {
    h.apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
        if (path === '/shramsafal/ai/answer-words') {
            const audio = (init?.body as FormData).get('audio') as Blob;
            return audio.size < LEAST_WAV_BYTES ? reply(400) : reply(200, { text: heardText, seq: 1 });
        }
        if ((init?.method ?? 'GET') === 'POST') return reply(500);
        return reply(200, { dailyLogId: 'log-1', mayAnswer: true, items: [item] });
    });
}
const heardCalls = () => h.apiFetch.mock.calls.filter(([path]) => path === '/shramsafal/ai/answer-words');

async function openTheCard() {
    render(<ProductPurposeSlot enabled farmId="farm-1" log={LOG}>{() => null}</ProductPurposeSlot>);
    await screen.findByTestId('pq-slot');
    await waitFor(() => expect(h.observers.some(o => o.el !== null)).toBe(true));
    act(() => {
        for (const o of h.observers) o.cb([{ isIntersecting: true, intersectionRatio: 0.7, target: o.el } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    await screen.findByTestId('pq-overlay');
}

let engine: FakeEngine;
beforeEach(() => {
    h.apiFetch.mockReset();
    h.observers = [];
    __resetProductPurposeStoreForTests();
    __resetBackStackForTests();
    vi.stubGlobal('IntersectionObserver', class {
        private readonly rec: { cb: IntersectionObserverCallback; el: Element | null };
        constructor(cb: IntersectionObserverCallback) { this.rec = { cb, el: null }; h.observers.push(this.rec); }
        observe(el: Element) { this.rec.el = el; }
        disconnect() { h.observers = h.observers.filter(o => o !== this.rec); }
        unobserve() { /* not used */ }
        takeRecords() { return []; }
    });
});
afterEach(() => { cleanup(); engine?.uninstall(); vi.unstubAllGlobals(); document.body.style.overflowY = ''; });

describe('the follow-up mic says when it did not start', () => {
    it('follow-up face shows the mic words, not the send words', async () => {
        engine = installFakeAudioEngine({ opensAs: 'suspended', resumeWorks: false });
        serve('भुरीसाठी');
        await openTheCard();
        fireEvent.click(screen.getByTestId('vr-answer-speak'));
        expect(await screen.findByTestId('pq-listening')).toBeInTheDocument();

        const said = await screen.findByTestId('pq-not-heard', {}, { timeout: 3000 });
        expect(said).toHaveTextContent(W.micRefused);
        expect(said).not.toHaveTextContent(W.notSent);
        expect(heardCalls()).toHaveLength(0); // an empty recording is never sent
        expect(engine.tracks[0].stop).toHaveBeenCalled(); // the microphone is released
        expect(engine.contexts[0].close).toHaveBeenCalled();
        expect(screen.getAllByTestId('vr-answer-option').length).toBeGreaterThan(0); // the choices stay
        expect(screen.getByTestId('vr-answer-speak')).toBeInTheDocument(); // and he can tap the mic again
    });

    it('a suspended engine is woken by the tap: quiet sound is sent, and no words is "nothing heard", not a mic failure', async () => {
        engine = installFakeAudioEngine({ opensAs: 'suspended', resumeWorks: true, frames: 'silence' });
        serve('');
        await openTheCard();
        fireEvent.click(screen.getByTestId('vr-answer-speak'));
        // He speaks for about half a second (the stand-in sends a frame every 8 ms while the engine runs).
        await waitFor(() => expect(engine.framesSent()).toBeGreaterThan(60), { timeout: 3000 });
        fireEvent.click(screen.getByTestId('pq-mic-stop'));

        const said = await screen.findByTestId('pq-not-heard', {}, { timeout: 3000 });
        expect(said).toHaveTextContent(W.nothingHeard);
        expect(said).not.toHaveTextContent(W.micRefused);
        expect(heardCalls()).toHaveLength(1);
    });
});
