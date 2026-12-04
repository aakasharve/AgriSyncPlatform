// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (register S2; P9 never block) - a question answered BY VOICE that cannot be heard now (offline, or nothing
// came back): the clip is kept, he is not asked that question again, the card says his voice is kept and waiting, and the words are used once heard.
// Real Dexie (fake-indexeddb), the real queue, the real waiting work; the microphone, the network state, the transcriber and the Sathi calls are
// stand-ins.
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import type { FisQuestionType } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import type { FisQuestionsResponseType } from '../../../../../../../../sync-contract/schemas/fis-api.zod';
import { runFisPending, type FisPendingApi } from '../../data/fisPendingWorker';
import { FARM, HASH, PLOT, draft, question } from '../../data/__tests__/fisFixtures';
import { bankQuestions } from '../../model/questionBank';
import { CreationDeck, type CreationDeps } from '../CreationDeck';

// role queries over a whole deck are slow in jsdom on a busy machine: give the finds room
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
const LATER = 'साथी नंतर समजून घेईल';

const q = (key: string, text: string, extra: Partial<FisQuestionType> = {}): FisQuestionType => ({ ...question(key), text, ...extra });
const QS: FisQuestionType[] = [q('change', 'नेमकं काय देणार?'), q('baseline', 'आत्ता किती आहे?')];
const asked: FisQuestionsResponseType = {
    experimentType: 'nutrition', typeLabel: 'पीक पोषण', typeEn: 'Crop nutrition', understood: { change: 'सोयाबीनचं पाणी', expectation: 'मणी मोठे' },
    known: [], match: null, matchChecked: true, questions: QS, source: 'sathi', promptVersion: 'fis-questions.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite',
};
const drafted = { draft, source: 'sathi' as const, retryAfterSeconds: null, promptVersion: 'fis-draft.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' };

function makeDeps(over: Partial<CreationDeps> = {}): CreationDeps {
    return {
        db: getDatabase(),
        api: { fisQuestions: vi.fn().mockResolvedValue(asked), fisDraft: vi.fn().mockResolvedValue(drafted) },
        isOnline: () => true,
        transcribe: vi.fn().mockResolvedValue(null),
        askReminderPermission: vi.fn().mockResolvedValue('granted'),
        language: 'mr',
        ...over,
    };
}
const workerApi = (): FisPendingApi => ({ fisQuestions: vi.fn(), fisDraft: vi.fn().mockResolvedValue(drafted), fisObservation: vi.fn() });
const queued = async (type: string) => getDatabase().mutationQueue.where('mutationType').equals(type).toArray();
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- queued payloads are read field by field in the assertions
const payloads = async (type: string) => (await queued(type)).map(r => r.payload as Record<string, any>);
const mount = (deps: CreationDeps) => render(<CreationDeck farmId={FARM} plotId={PLOT} cropCycleId={null} onDone={vi.fn()} onOpenExisting={vi.fn()} deps={deps} />);

async function click(testId: string) {
    const target = await screen.findByTestId(testId);
    await act(async () => { fireEvent.click(target); });
}
/** Records one clip on the mic named `id`. */
async function speak(id: string) {
    await click(`${id}-mic-btn`);
    await waitFor(() => expect(screen.getByTestId(`${id}-mic`)).toHaveAttribute('data-recording', 'true'));
    await click(`${id}-mic-btn`);
}
async function typeInto(text: string, keyboard = 'लिहून सांगा', keep = 'हे ठेवा') {
    const open = await screen.findByRole('button', { name: keyboard });
    await act(async () => { fireEvent.click(open); });
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: keep })); });
}
async function toFirstQuestion() {
    await typeInto('नवी कल्पना');
    await screen.findByTestId('q-change-mic-btn');
}

beforeEach(async () => {
    h.language = 'mr';
    vi.stubGlobal('matchMedia', (m: string) => ({ matches: m.includes('reduce'), media: m, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    });
    await resetDatabase();
    await Promise.all(getDatabase().tables.map(t => t.clear()));
});
// let the deck's queued writes land before the next test closes the database
afterEach(async () => { await act(async () => { await new Promise(r => setTimeout(r, 300)); }); cleanup(); vi.unstubAllGlobals(); });

describe('a question answered by voice that cannot be heard now', () => {
    it('offline: the clip is kept, the card says it is kept and waiting, the next question comes, nothing is asked of the transcriber', async () => {
        const deps = makeDeps({ isOnline: () => false });
        mount(deps);
        await typeInto('नवी कल्पना');
        await screen.findByTestId('q-change-mic-btn');
        await speak('q-change');
        // the next question of the offline bank, never the same one again
        await screen.findByTestId('q-comparison-mic-btn');
        expect(screen.queryByTestId('q-change-mic-btn')).toBeNull();
        expect(screen.getByTestId('q-change-stamp')).toHaveTextContent(KEPT);
        expect(screen.getByTestId('q-change-voice-kept')).toHaveTextContent(LATER);
        expect(screen.queryByText('आवाज ऐकू आला नाही. परत बोला किंवा लिहून सांगा.')).toBeNull();
        expect(deps.transcribe).not.toHaveBeenCalled();
        const rows = await getDatabase().fisPendingAi.toArray();
        expect(rows.map(r => [r.kind, r.status, r.said, r.audio !== null, r.answer?.question.key])).toEqual([['answer', 'waiting', null, true, 'change']]);
        // the experiment exists, but no answer without words is sent
        expect(await queued(SyncMutationName.ExperimentCreate)).toHaveLength(1);
        expect(await queued(SyncMutationName.ExperimentAnswerSave)).toHaveLength(0);
        const [deck] = await getDatabase().fisDrafts.toArray();
        expect(deck.keptVoice).toEqual(['change']);
    });

    it('online but nothing heard: kept the same way, and reopening the deck does not ask it again', async () => {
        const deps = makeDeps();
        const first = mount(deps);
        await toFirstQuestion();
        await speak('q-change');
        await screen.findByTestId('q-baseline-mic-btn');
        expect(deps.transcribe).toHaveBeenCalledTimes(1);
        await act(async () => { await new Promise(r => setTimeout(r, 200)); });
        first.unmount();
        mount(makeDeps());
        await screen.findByTestId('q-baseline-mic-btn');
        expect(screen.queryByTestId('q-change-mic-btn')).toBeNull();
        expect(screen.getByTestId('q-change-stamp')).toHaveTextContent(KEPT);
    });

    it('with every question answered, no draft is asked while a voice answer waits; once heard, the words are saved and used', async () => {
        const deps = makeDeps();
        mount(deps);
        await toFirstQuestion();
        await speak('q-change');
        await screen.findByTestId('q-baseline-mic-btn');
        await typeInto('तीनशे ग्रॅम');
        expect(await screen.findByTestId('pending-voice-kept')).toHaveTextContent(KEPT);
        expect(deps.api.fisDraft).not.toHaveBeenCalled();
        expect((await getDatabase().fisPendingAi.where('status').equals('waiting').toArray()).map(r => r.kind).sort()).toEqual(['answer', 'draft']);

        const api = workerApi();
        await act(async () => { await runFisPending(getDatabase(), api, { isOnline: () => true, transcribe: vi.fn().mockResolvedValue('आंबवलेलं सोयाबीन एक लिटर') }); });
        await screen.findByTestId('creation-reminders');
        const saved = await payloads(SyncMutationName.ExperimentAnswerSave);
        expect(saved.map(p => [p.answer.key, p.answer.mode, p.answer.text]).sort()).toEqual([
            ['baseline', 'typed', 'तीनशे ग्रॅम'], ['change', 'voice', 'आंबवलेलं सोयाबीन एक लिटर'],
        ]);
        expect((api.fisDraft as ReturnType<typeof vi.fn>).mock.calls[0][0].answers.map((a: { key: string; text: string }) => [a.key, a.text])).toEqual([
            ['change', 'आंबवलेलं सोयाबीन एक लिटर'], ['baseline', 'तीनशे ग्रॅम'],
        ]);
        expect(screen.getByTestId('q-change-stamp')).toHaveTextContent('आंबवलेलं सोयाबीन एक लिटर');
        expect(screen.queryByTestId('q-change-voice-kept')).toBeNull();
    });

    it('he may change his mind: answering it another way sets the waiting clip aside (kept, never sent)', async () => {
        const deps = makeDeps();
        mount(deps);
        await toFirstQuestion();
        await speak('q-change');
        await screen.findByTestId('q-baseline-mic-btn');
        await click('q-change-edit');
        // he may also leave it as it is
        await click('q-change-keep');
        await screen.findByTestId('q-baseline-mic-btn');
        await click('q-change-edit');
        await typeInto('दोन लिटर');
        await waitFor(async () => expect((await payloads(SyncMutationName.ExperimentAnswerSave)).map(p => p.answer.text)).toEqual(['दोन लिटर']));
        await waitFor(async () => expect((await getDatabase().fisPendingAi.toArray()).map(r => [r.kind, r.status, r.audio !== null])).toEqual([['answer', 'done', true]]));
        expect((await getDatabase().fisDrafts.toArray())[0].keptVoice).toEqual([]);
    });
});

describe('a bank answer after the language changes', () => {
    it('a tapped ready answer and "माहीत नाही" are shown in English in English mode', async () => {
        const first = mount(makeDeps({ isOnline: () => false }));
        await typeInto('नवी कल्पना');
        await screen.findByTestId('q-change-mic-btn');
        await typeInto('दोन ओळी');
        await screen.findByTestId('q-comparison-mic-btn');
        const mrChip = bankQuestions('general', 'mr')[1].chips[0];
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: mrChip })); });
        await screen.findByTestId('q-baseline-unknown');
        await click('q-baseline-unknown');
        await screen.findByTestId('q-min_effect-mic-btn');
        await act(async () => { await new Promise(r => setTimeout(r, 300)); });
        first.unmount();

        h.language = 'en';
        mount(makeDeps({ isOnline: () => false, language: 'en' }));
        await screen.findByTestId('q-min_effect-mic-btn');
        expect(screen.getByTestId('q-comparison-stamp')).toHaveTextContent(bankQuestions('general', 'en')[1].chips[0]);
        expect(screen.getByTestId('q-comparison-stamp').textContent ?? '').not.toMatch(/\p{Script=Devanagari}/u);
        expect(screen.getByTestId('q-baseline-stamp')).toHaveTextContent('Do not know');
        expect(screen.getByTestId('q-baseline-stamp').textContent ?? '').not.toMatch(/\p{Script=Devanagari}/u);
        // what he tapped stays stored as he tapped it
        expect((await getDatabase().fisDrafts.toArray())[0].answers.find(a => a.key === 'comparison')?.text).toBe(mrChip);
    });
});
