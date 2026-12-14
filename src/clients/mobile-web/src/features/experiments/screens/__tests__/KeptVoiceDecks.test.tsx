// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (register S2; P9 never block) - the other places he answers a question by voice: the one follow-up of an
// observation, "या प्रयोगातून काय समजलं?" and "आणखी काय तपासायचं आहे?". A clip that cannot be heard is kept, the question is not asked again, and the
// screen says his voice is kept and waiting. Real Dexie (fake-indexeddb) and the real queue; microphone, transcriber and Sathi are stand-ins.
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

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import type { FisReadingType } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { EXP, HASH, reading } from '../../data/__tests__/fisFixtures';
import { getLocalExperiment } from '../../data/experimentsLocal';
import { FinishDeck } from '../FinishDeck';
import { ObjectiveDeck } from '../ObjectiveDeck';
import { ObservationDeck } from '../ObservationDeck';
import { PageHarness, freshDb, queued, seed } from './p7Harness';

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

const KEPT = 'तुमचा आवाज या फोनवर जपून ठेवला आहे.';
const stampOf = { promptVersion: 'fis-observation.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' };
const withFollow: FisReadingType = { ...reading, followUp: { question: 'नेहमीच्या भागाचं वजन किती?', why: 'C1', hint: '', chips: ['माहीत नाही'], criterionId: 'C1' } };
const unheard = () => vi.fn().mockResolvedValue(null);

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
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'लिहून सांगा' }).at(-1)!); });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' })); });
};
const waiting = () => getDatabase().fisPendingAi.where('status').equals('waiting').toArray();

beforeEach(async () => {
    vi.stubGlobal('matchMedia', (m: string) => ({ matches: m.includes('reduce'), media: m, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    });
    await freshDb();
});
afterEach(async () => { await act(async () => { await new Promise(r => setTimeout(r, 300)); }); cleanup(); vi.unstubAllGlobals(); });

describe('the observation deck', () => {
    it('a follow-up answered by voice but not heard is kept, and the question is not asked again', async () => {
        const fisObservation = vi.fn().mockResolvedValue({ reading: withFollow, source: 'sathi', ...stampOf });
        const e = await seed();
        render(<ObservationDeck experiment={e} today="2026-11-30" onDone={vi.fn()} onClose={vi.fn()} api={{ fisObservation }} transcribe={unheard()} />);
        await typeWords('प्रयोगाच्या भागात ३१२ ग्रॅम');
        await screen.findByTestId('obs-follow');
        await speak('obs-follow');
        expect(await screen.findByTestId('obs-voice-kept')).toHaveTextContent(KEPT);
        expect(screen.getByTestId('obs-saved')).toHaveTextContent('साथी नंतर समजून घेईल');
        expect(screen.queryByTestId('obs-follow-mic-btn')).toBeNull();
        expect(fisObservation).toHaveBeenCalledTimes(1);
        const rows = await waiting();
        expect(rows.map(r => [r.kind, r.said, r.addQueued, r.followAudio != null, r.observation?.followUp?.mode])).toEqual([['observation', 'प्रयोगाच्या भागात ३१२ ग्रॅम', false, true, 'voice']]);
        expect(await queued(SyncMutationName.ExperimentObservationAdd)).toHaveLength(0);
    });

    it('an observation spoken but not heard says his voice is kept', async () => {
        const e = await seed();
        render(<ObservationDeck experiment={e} today="2026-11-30" onDone={vi.fn()} onClose={vi.fn()} api={{ fisObservation: vi.fn() }} transcribe={unheard()} />);
        await speak('obs-said');
        // R14 B11 (round 2 card 3): the approved not-heard line, with "परत सांगा" / "लिहा" (ObservationWords.r14.test.tsx)
        expect(await screen.findByTestId('obs-not-heard-line')).toHaveTextContent('शब्द ऐकू आले नाहीत. आवाज जपून ठेवला आहे.');
        expect(screen.queryByTestId('obs-voice-kept')).toBeNull();
        expect((await waiting()).map(r => [r.kind, r.said, r.audio != null])).toEqual([['observation', null, true]]);
    });
});

describe('the finish deck', () => {
    it('keeps an unheard conclusion, asks only the outcome, and does not claim the experiment is finished', async () => {
        const e = await seed();
        render(<FinishDeck experiment={e} onDone={vi.fn()} onClose={vi.fn()} transcribe={unheard()} />);
        await click('finish-kind-done');
        await speak('finish-said');
        expect(await screen.findByTestId('finish-voice-kept')).toHaveTextContent(KEPT);
        expect(screen.queryByTestId('finish-said-mic-btn')).toBeNull();
        await click('finish-outcome-up');
        await click('finish-save');
        const saved = await screen.findByTestId('finish-saved');
        expect(saved).toHaveTextContent('साथी नंतर समजून घेईल');
        expect(saved).not.toHaveTextContent('प्रयोग पूर्ण');
        expect((await waiting()).map(r => [r.kind, r.close?.kind, r.close?.outcome, r.audio != null])).toEqual([['close', 'done', 'up', true]]);
        expect(await queued(SyncMutationName.ExperimentClose)).toHaveLength(0);
    });

    it('left before the outcome, the page says the voice is kept and the deck does not ask for the conclusion again; "परत सांगा" sets it aside', async () => {
        const e = await seed();
        const first = render(<FinishDeck experiment={e} onDone={vi.fn()} onClose={vi.fn()} transcribe={unheard()} />);
        await click('finish-kind-done');
        await speak('finish-said');
        await screen.findByTestId('finish-voice-kept');
        first.unmount();
        render(<PageHarness start={(await getLocalExperiment(getDatabase(), EXP, '2026-11-30'))!} today="2026-11-30" />);
        expect(screen.getByTestId('experiment-kept-close')).toHaveTextContent('निष्कर्षाचा आवाज या फोनवर जपून ठेवला आहे');
        await click('experiment-finish');
        expect(await screen.findByTestId('finish-voice-kept')).toHaveTextContent(KEPT);
        expect(screen.queryByTestId('finish-said-mic-btn')).toBeNull();
        expect(screen.getByTestId('finish-outcome')).toBeInTheDocument();
        await click('finish-say-again');
        expect(await screen.findByTestId('finish-said-mic-btn')).toBeInTheDocument();
        await waitFor(async () => expect(await waiting()).toHaveLength(0));
    });

    it('with the outcome chosen, the page shows it waiting and offers no second finish', async () => {
        const e = await seed();
        const first = render(<FinishDeck experiment={e} onDone={vi.fn()} onClose={vi.fn()} transcribe={unheard()} />);
        await click('finish-kind-stopped');
        await speak('finish-said');
        await click('finish-outcome-same');
        await click('finish-save');
        await screen.findByTestId('finish-saved');
        first.unmount();
        render(<PageHarness start={(await getLocalExperiment(getDatabase(), EXP, '2026-11-30'))!} today="2026-11-30" />);
        expect(screen.getByTestId('experiment-kept-close')).toBeInTheDocument();
        expect(screen.queryByTestId('experiment-finish')).toBeNull();
        await click('experiment-kept-close-redo');
        expect(await screen.findByTestId('finish-kind-done')).toBeInTheDocument();
        await waitFor(async () => expect(await waiting()).toHaveLength(0));
    });
});

describe('the new objective deck', () => {
    it('keeps an unheard objective and asks only where it goes', async () => {
        const e = await seed({}, '2026-12-03');
        render(<ObjectiveDeck experiment={e} today="2026-12-03" onDone={vi.fn()} onClose={vi.fn()} transcribe={unheard()} />);
        await speak('objective-said');
        expect(await screen.findByTestId('objective-voice-kept')).toHaveTextContent(KEPT);
        expect(screen.queryByTestId('objective-said-mic-btn')).toBeNull();
        await click('objective-choice-same');
        await click('objective-save');
        const saved = await screen.findByTestId('objective-saved');
        expect(saved).toHaveTextContent('साथी नंतर समजून घेईल');
        expect(saved).not.toHaveTextContent('उद्दिष्ट जोडलं');
        expect((await waiting()).map(r => [r.kind, r.objective?.placement, r.objective?.dayNumber])).toEqual([['objective', 'same', 3]]);
        expect(await queued(SyncMutationName.ExperimentObjectiveAdd)).toHaveLength(0);
    });
});

describe('the experiment page', () => {
    it('an idea with a kept voice answer says so and opens its questions again', async () => {
        const db = getDatabase();
        const e = await seed({ status: 'idea', versions: [], startDate: null });
        await db.fisPendingAi.add({
            kind: 'answer', experimentId: EXP, observationId: null, farmId: e.farmId, status: 'waiting', createdAt: 'x', updatedAt: 'x', attempts: 0,
            audio: new Blob(['v']), said: null, saidMode: 'voice', recordedAtUtc: '2026-11-30T06:00:00.000Z', language: 'mr', readingId: null, observation: null,
            addQueued: false,
            answer: { answerId: '66666666-6666-4666-8666-666666666668', question: { key: 'change', group: 'understanding', text: 'नेमकं काय?', hint: '', why: '', purpose: '', chips: [], noComparison: [], fills: [] }, questionSource: 'bank', promptVersion: null, promptHash: null },
        });
        const onReview = vi.fn();
        render(<PageHarness start={(await getLocalExperiment(db, EXP, '2026-11-30'))!} today="2026-11-30" onReview={onReview} />);
        expect(screen.getByTestId('experiment-kept-answers')).toHaveTextContent('साथी नंतर समजून घेईल');
        await click('experiment-open-questions');
        expect(onReview).toHaveBeenCalledTimes(1);
    });
});
