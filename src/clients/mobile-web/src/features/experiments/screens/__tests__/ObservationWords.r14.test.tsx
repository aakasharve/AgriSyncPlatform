// @vitest-environment jsdom
// spec: R14 B11 + B11b (round 2 card 3 = A; merge-gate ruling 2, 14 Dec) - an observation shows HIS WORDS first, in big letters. Under heard
// words a ▶ plays his own recording, kept on this phone ONLY while voice keeping is on, as a marked row of the day-log clip table (voiceClips).
// Switch off: no ▶; the D-31 words stand where it would be and a tap explains (D-220 C). Not heard: the approved line, then "परत सांगा" and
// "लिहा"; both set the kept row aside (marked done, never deleted). Real Dexie (fake-indexeddb) and the real queue; the microphone, the
// transcriber, Sathi and the consent read are stand-ins.
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../../shared/hooks/useUiPref', () => ({ useUiPref: (_k: string, d: unknown) => [d, vi.fn()] as const }));
vi.mock('../../../../application/use-cases/CaptureAttachment', () => ({ captureAttachment: vi.fn() }));

import { agriSyncClient } from '../../../../infrastructure/api/AgriSyncClient';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { findClipForRecording, latestUnlinkedClipSince } from '../../../../infrastructure/voice/clipLogLink';
import { markCoreConsentOnThisDevice } from '../../../consent/separation/coreConsentGate';
import { publishPlaybackSwitch, resetPlaybackSwitchForTests } from '../../../logs/components/voiceResult/playbackSwitch';
import type { AudioData } from '../../../../types';
import { EXP, FARM, HASH, reading } from '../../data/__tests__/fisFixtures';
import { getLocalExperiment } from '../../data/experimentsLocal';
import { addObservation, recordObservationForSathi } from '../../data/experimentCommands';
import { keepObservationClip } from '../../data/observationClips';
import { ObservationDeck } from '../ObservationDeck';
import { ObservationWords } from '../ObservationWords';
import { PageHarness, freshDb, seed } from './p7Harness';

configure({ asyncUtilTimeout: 15000 });
vi.setConfig({ testTimeout: 60000 });

class FakeMediaRecorder {
    state = 'inactive';
    mimeType = 'audio/webm';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) });
        this.onstop?.();
    }
}

const NOT_HEARD = 'शब्द ऐकू आले नाहीत. आवाज जपून ठेवला आहे.';
const OFF_WORDS = 'मूळ आवाज उपलब्ध नाही.';
const WORDS = 'आज प्रयोगाच्या भागात ३१२ ग्रॅम';
const TODAY = '2026-11-30';
const stampOf = { promptVersion: 'fis-observation.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' };

async function click(testId: string) {
    const target = await screen.findByTestId(testId);
    await act(async () => { fireEvent.click(target); });
}
async function speak(id: string) {
    await click(`${id}-mic-btn`);
    await waitFor(() => expect(screen.getByTestId(`${id}-mic`)).toHaveAttribute('data-recording', 'true'));
    await click(`${id}-mic-btn`);
}
const typeWords = async (text: string) => {
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' })); });
};
/** The server's answer to "is voice keeping on?" (`fullHistoryJournal`). */
const voiceKeeping = (on: boolean) => vi.spyOn(agriSyncClient, 'getConsent').mockResolvedValue({ fullHistoryJournal: on } as never);
const unheard = () => vi.fn().mockResolvedValue(null);
const heard = (text = WORDS) => vi.fn().mockResolvedValue(text);
const sathi = () => vi.fn().mockResolvedValue({ reading, source: 'sathi', ...stampOf });
const audioOf = (at: string): AudioData => ({ blob: new Blob(['voice'], { type: 'audio/webm' }), base64: 'dm9pY2U=', mimeType: 'audio/webm', recordedAtUtc: at, durationMs: 6000 });

/** A spoken observation that could not be heard: its clip waits on a `fisPendingAi` row. Returns its id. */
const keptUnheard = () => recordObservationForSathi(getDatabase(), {
    experimentId: EXP, farmId: FARM, planItemId: null, dayNumber: 0, recordedAtUtc: '2026-11-30T06:00:00.000Z', said: null, saidMode: 'voice',
    outcome: null, followUp: null, audio: new Blob(['v'], { type: 'audio/webm' }), language: 'mr',
});

const undo: Array<() => void> = [];
/** jsdom has no object URLs: a stand-in that records what was asked, put back after the test. */
function stubObjectUrls() {
    const created = vi.fn((_blob: Blob) => 'blob:obs');
    const statics = URL as unknown as Record<string, unknown>;
    const before = { createObjectURL: statics.createObjectURL, revokeObjectURL: statics.revokeObjectURL };
    Object.assign(statics, { createObjectURL: created, revokeObjectURL: vi.fn() });
    undo.push(() => Object.assign(statics, before));
    return created;
}

beforeEach(async () => {
    vi.stubGlobal('matchMedia', (m: string) => ({ matches: m.includes('reduce'), media: m, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    });
    resetPlaybackSwitchForTests();
    await freshDb();
    await Promise.all([getDatabase().voiceClips.clear(), getDatabase().uiPrefs.clear()]);
    await markCoreConsentOnThisDevice();
});
afterEach(async () => {
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    cleanup();
    while (undo.length > 0) undo.pop()!();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('R14 B11: the observation card, words first', () => {
    it('heard words show first in big letters, with no play button', async () => {
        voiceKeeping(true);
        publishPlaybackSwitch(true);
        render(<ObservationWords said={WORDS} spoken clip={null} testId="w" />);
        const words = screen.getByTestId('w-text');
        expect(words).toHaveTextContent(WORDS);
        expect(words.className).toMatch(/text-\[(19|2\d)px\]/);
        expect(screen.getByTestId('w')).toHaveAttribute('data-heard', 'yes');
        expect(screen.getByTestId('w').firstElementChild).toBe(words);
        // nothing behind it: no ▶ and no line about playing
        expect(screen.queryByTestId('w-play')).toBeNull();
        expect(screen.queryByTestId('w-off')).toBeNull();
    });

    it('not heard: the approved line with परत सांगा and लिहा', async () => {
        publishPlaybackSwitch(false);
        const onSayAgain = vi.fn();
        const onWrite = vi.fn();
        render(<ObservationWords said={null} onSayAgain={onSayAgain} onWrite={onWrite} testId="w" />);
        expect(screen.getByTestId('w')).toHaveAttribute('data-heard', 'no');
        expect(screen.getByTestId('w-line')).toHaveTextContent(NOT_HEARD);
        expect(screen.getByTestId('w-say-again')).toHaveTextContent('परत सांगा');
        expect(screen.getByTestId('w-write')).toHaveTextContent('लिहा');
        // the picture shows no ▶ here, and no "original voice unavailable" either
        expect(screen.queryByTestId('w-play')).toBeNull();
        expect(screen.queryByTestId('w-off')).toBeNull();
        await click('w-write');
        await click('w-say-again');
        expect(onWrite).toHaveBeenCalledTimes(1);
        expect(onSayAgain).toHaveBeenCalledTimes(1);
    });

    it('परत सांगा sets the kept row aside (status done, row still there) and opens the deck', async () => {
        await seed();
        const id = await keptUnheard();
        const onObserve = vi.fn();
        render(<PageHarness start={(await getLocalExperiment(getDatabase(), EXP, TODAY))!} today={TODAY} onObserve={onObserve} />);
        expect(screen.getByTestId(`journey-words-${id}-line`)).toHaveTextContent(NOT_HEARD);
        expect(screen.queryByTestId(`journey-voice-kept-${id}`)).toBeNull();
        await click(`journey-words-${id}-say-again`);
        await waitFor(() => expect(onObserve).toHaveBeenCalledTimes(1));
        expect(onObserve.mock.calls[0][0]?.typingFirst).toBeFalsy();
        const rows = await getDatabase().fisPendingAi.toArray();
        expect(rows.map(r => [r.observationId, r.status, r.audio != null])).toEqual([[id, 'done', true]]);
        // set aside, it leaves the journey (he is saying it again)
        await waitFor(() => expect(screen.queryByTestId(`journey-${id}`)).toBeNull());
    });

    it('in the deck, परत सांगा restarts at the record card with a new observation id', async () => {
        const e = await seed();
        render(<ObservationDeck experiment={e} today={TODAY} onDone={vi.fn()} onClose={vi.fn()} api={{ fisObservation: vi.fn() }} transcribe={unheard()} />);
        await speak('obs-said');
        expect(await screen.findByTestId('obs-not-heard-line')).toHaveTextContent(NOT_HEARD);
        expect(screen.queryByTestId('obs-voice-kept')).toBeNull();
        const [first] = await getDatabase().fisPendingAi.toArray();
        await click('obs-not-heard-say-again');
        expect(await screen.findByTestId('obs-said-mic-btn')).toBeInTheDocument();
        expect(screen.queryByTestId('obs-saved')).toBeNull();
        await waitFor(async () => expect((await getDatabase().fisPendingAi.get(first.id!))?.status).toBe('done'));
        await speak('obs-said');
        await screen.findByTestId('obs-not-heard-line');
        const rows = await getDatabase().fisPendingAi.toArray();
        expect(rows).toHaveLength(2);
        const again = rows.find(r => r.id !== first.id)!;
        expect(again.status).toBe('waiting');
        expect(again.observationId).not.toBe(first.observationId);
    });

    it('लिहा opens the deck with the typing box open', async () => {
        const e = await seed();
        // in the deck's saved card
        const fisObservation = sathi();
        const view = render(<ObservationDeck experiment={e} today={TODAY} onDone={vi.fn()} onClose={vi.fn()} api={{ fisObservation }} transcribe={unheard()} />);
        await speak('obs-said');
        await screen.findByTestId('obs-not-heard-line');
        const [first] = await getDatabase().fisPendingAi.toArray();
        await click('obs-not-heard-write');
        expect(await screen.findByTestId('obs-said-kb-text')).toBeInTheDocument();
        await waitFor(async () => expect((await getDatabase().fisPendingAi.get(first.id!))?.status).toBe('done'));
        await typeWords(WORDS);
        await waitFor(() => expect(fisObservation).toHaveBeenCalledTimes(1));
        expect(fisObservation.mock.calls[0][0]).toMatchObject({ said: WORDS, saidMode: 'typed' });
        expect(fisObservation.mock.calls[0][0].observationId).not.toBe(first.observationId);
        view.unmount();

        // on the experiment page: the deck is asked to open with the typing box
        const id = await keptUnheard();
        const onObserve = vi.fn();
        const page = render(<PageHarness start={(await getLocalExperiment(getDatabase(), EXP, TODAY))!} today={TODAY} onObserve={onObserve} />);
        await click(`journey-words-${id}-write`);
        await waitFor(() => expect(onObserve).toHaveBeenCalledWith({ typingFirst: true }));
        page.unmount();

        // and the deck so opened shows the typing box at once
        render(<ObservationDeck experiment={e} today={TODAY} onDone={vi.fn()} onClose={vi.fn()} api={{ fisObservation: sathi() }} typingFirst />);
        expect(await screen.findByTestId('obs-said-kb-text')).toBeInTheDocument();
    });

    it("the journey row and the deck's cards use the same words", async () => {
        const e = await seed();
        const deck = render(<ObservationDeck experiment={e} today={TODAY} onDone={vi.fn()} onClose={vi.fn()} api={{ fisObservation: sathi() }} typingFirst />);
        await typeWords(WORDS);
        const inDeck = await screen.findByTestId('obs-words-text');
        const deckWords = { text: inDeck.textContent, cls: inDeck.className };
        deck.unmount();

        const id = await addObservation({
            experimentId: EXP, planItemId: null, dayNumber: 0, recordedAtUtc: '2026-11-30T07:00:00.000Z', said: WORDS, saidMode: 'typed', outcome: null,
            followUp: null, reading: null, reviewed: false, stamp: null,
        });
        render(<PageHarness start={(await getLocalExperiment(getDatabase(), EXP, TODAY))!} today={TODAY} />);
        const inJourney = screen.getByTestId(`journey-words-${id}-text`);
        expect({ text: inJourney.textContent, cls: inJourney.className }).toEqual(deckWords);
    });
});

describe('R14 B11b (ruling 2): his recording under heard words', () => {
    it('kept on this phone as a marked clip while voice keeping is on, and ▶ plays it under his words', async () => {
        voiceKeeping(true);
        const createObjectURL = stubObjectUrls();
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
        vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
        const fisObservation = sathi();
        const e = await seed();
        const deck = render(<ObservationDeck experiment={e} today={TODAY} onDone={vi.fn()} onClose={vi.fn()} api={{ fisObservation }} transcribe={heard()} />);
        await speak('obs-said');
        expect(await screen.findByTestId('obs-words-text')).toHaveTextContent(WORDS);
        const play = await screen.findByTestId('obs-words-play');
        // under the words, never above them
        expect(screen.getByTestId('obs-words-text').compareDocumentPosition(play) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await waitFor(() => expect(fisObservation).toHaveBeenCalledTimes(1));
        const observationId = fisObservation.mock.calls[0][0].observationId as string;
        const clips = await getDatabase().voiceClips.toArray();
        expect(clips).toHaveLength(1);
        expect(clips[0]).toMatchObject({ experimentObservationId: observationId, farmId: FARM, status: 'recorded' });
        expect(clips[0].localBlob).toBeDefined();
        expect(clips[0].dailyLogId).toBeUndefined();
        expect(clips[0].pendingAiJobId).toBeUndefined();

        // saved, the observation carries the same id as its clip
        await click('obs-outcome-same');
        await click('obs-save');
        await screen.findByTestId('obs-saved');
        deck.unmount();
        const page = await getLocalExperiment(getDatabase(), EXP, TODAY);
        expect(page!.observations.map(o => o.id)).toEqual([observationId]);

        // the journey draws the same ▶, and a tap plays his recording
        render(<PageHarness start={page!} today={TODAY} />);
        await click(`journey-words-${observationId}-play`);
        await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    });

    it('voice keeping off: nothing is kept, no ▶; the D-31 words stand there and a tap explains', async () => {
        voiceKeeping(false);
        const e = await seed();
        render(<ObservationDeck experiment={e} today={TODAY} onDone={vi.fn()} onClose={vi.fn()} api={{ fisObservation: sathi() }} transcribe={heard()} />);
        await speak('obs-said');
        expect(await screen.findByTestId('obs-words-text')).toHaveTextContent(WORDS);
        const off = await screen.findByTestId('obs-words-off');
        expect(off).toHaveTextContent(OFF_WORDS);
        expect(screen.queryByTestId('obs-words-play')).toBeNull();
        await act(async () => { await new Promise(r => setTimeout(r, 200)); });
        expect(await getDatabase().voiceClips.count()).toBe(0);
        await click('obs-words-off');
        expect(await screen.findByTestId('playback-off-sheet')).toBeInTheDocument();
    });

    it('typed words draw neither a ▶ nor the off words', async () => {
        voiceKeeping(false);
        publishPlaybackSwitch(false);
        render(<ObservationWords said={WORDS} spoken={false} clip={null} testId="w" />);
        expect(screen.getByTestId('w-text')).toHaveTextContent(WORDS);
        expect(screen.queryByTestId('w-play')).toBeNull();
        expect(screen.queryByTestId('w-off')).toBeNull();
    });

    it('the marked clip is never taken for a day-log recording, and is not kept without voice keeping or core consent', async () => {
        const at = '2026-11-30T06:30:00.000Z';
        voiceKeeping(false);
        expect(await keepObservationClip(getDatabase(), { observationId: 'obs-a', farmId: FARM, audio: audioOf(at) })).toBeNull();
        vi.restoreAllMocks();
        voiceKeeping(true);
        await getDatabase().uiPrefs.clear();
        expect(await keepObservationClip(getDatabase(), { observationId: 'obs-a', farmId: FARM, audio: audioOf(at) })).toBeNull();
        expect(await getDatabase().voiceClips.count()).toBe(0);

        await markCoreConsentOnThisDevice();
        const kept = await keepObservationClip(getDatabase(), { observationId: 'obs-a', farmId: FARM, audio: audioOf(at) });
        expect(kept).toMatchObject({ experimentObservationId: 'obs-a', recordedAtUtc: at, durationMs: 6000 });
        expect(await findClipForRecording({ recordedAtUtc: at })).toBeUndefined();
        expect(await latestUnlinkedClipSince('2026-11-30T00:00:00.000Z')).toBeUndefined();

        // the same lookups still find an ordinary recording (the check above is not empty by accident)
        await getDatabase().voiceClips.put({ ...kept!, id: 'day-log-clip', experimentObservationId: undefined, recordedAtUtc: '2026-11-30T06:40:00.000Z' });
        expect((await findClipForRecording({ recordedAtUtc: '2026-11-30T06:40:00.000Z' }))?.id).toBe('day-log-clip');
        expect((await latestUnlinkedClipSince('2026-11-30T00:00:00.000Z'))?.id).toBe('day-log-clip');
    });
});
