// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (P9 never block; D-209a; D-207; approved prototype v3 planCard) - the creation deck when his voice cannot be
// heard now, the reminder switch's permission ask, the plan card's add and remove, and the bank questions in English mode. Real Dexie
// (fake-indexeddb), the real queue, the real waiting work; the microphone, the network state, the transcriber and the Sathi calls are stand-ins.
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { setReminderWish } from '../../../../infrastructure/storage/ReminderWishStore';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import type { FisQuestionsResponseType } from '../../../../../../../../sync-contract/schemas/fis-api.zod';
import { runFisPending, type FisPendingApi } from '../../data/fisPendingWorker';
import { FARM, HASH, PLOT, draft, question } from '../../data/__tests__/fisFixtures';
import { bankQuestions } from '../../model/questionBank';
import { CreationDeck, type CreationDeps } from '../CreationDeck';

// role queries over a whole deck are slow in jsdom on a busy machine: give the finds room
configure({ asyncUtilTimeout: 15000 });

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

const questions: FisQuestionsResponseType = {
    experimentType: 'nutrition', typeLabel: 'पीक पोषण', typeEn: 'Crop nutrition', understood: { change: 'सोयाबीनचं पाणी', expectation: 'मणी मोठे' },
    known: [], match: null, matchChecked: true, questions: [{ ...question('change'), text: 'नेमकं काय देणार?' }], source: 'sathi',
    promptVersion: 'fis-questions.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite',
};

function makeDeps(over: Partial<CreationDeps> = {}): CreationDeps {
    return {
        db: getDatabase(),
        api: {
            fisQuestions: vi.fn().mockResolvedValue(questions),
            fisDraft: vi.fn().mockResolvedValue({ draft, source: 'sathi', retryAfterSeconds: null, promptVersion: 'fis-draft.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' }),
        },
        isOnline: () => true,
        transcribe: vi.fn().mockResolvedValue(null),
        askReminderPermission: vi.fn().mockResolvedValue('granted'),
        language: 'mr',
        ...over,
    };
}

const workerApi = (): FisPendingApi => ({ fisQuestions: vi.fn(), fisDraft: vi.fn(), fisObservation: vi.fn() });
const queued = async (type: string) => getDatabase().mutationQueue.where('mutationType').equals(type).toArray();
const mount = (deps: CreationDeps, onBack?: () => void) =>
    render(<CreationDeck farmId={FARM} plotId={PLOT} cropCycleId={null} onDone={vi.fn()} onOpenExisting={vi.fn()} onBack={onBack} deps={deps} />);

// An element is always waited for OUTSIDE `act`: inside it React renders nothing until the wait is over.
async function click(testId: string) {
    const target = await screen.findByTestId(testId);
    await act(async () => { fireEvent.click(target); });
}
async function speak() {
    await click('idea-mic-btn');
    await waitFor(() => expect(screen.getByTestId('idea-mic')).toHaveAttribute('data-recording', 'true'));
    await click('idea-mic-btn');
}
async function typeInto(text: string, keyboard = 'लिहून सांगा', keep = 'हे ठेवा') {
    const open = await screen.findByRole('button', { name: keyboard });
    await act(async () => { fireEvent.click(open); });
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: keep })); });
}
const activeCard = () => document.querySelector('section.fis-ask') as HTMLElement;
async function toReview() {
    await typeInto('नवी कल्पना');
    await waitFor(() => expect(activeCard()).not.toBeNull());
    await typeInto('एक लिटर');
    await screen.findByTestId('creation-reminders');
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
afterEach(async () => { await act(async () => { await new Promise(r => setTimeout(r, 250)); }); cleanup(); vi.unstubAllGlobals(); });

describe('a spoken idea that cannot be heard now (P9)', () => {
    it('offline: the clip is kept, the card says "साथी नंतर समजून घेईल", nothing is queued and he is not told to say it again or type', async () => {
        const deps = makeDeps({ isOnline: () => false });
        mount(deps);
        await speak();
        expect(await screen.findByText('साथी नंतर समजून घेईल')).toBeInTheDocument();
        expect(screen.getByTestId('idea-voice-kept')).toHaveTextContent('तुमचा आवाज या फोनवर जपून ठेवला आहे.');
        expect(screen.queryByText('आवाज ऐकू आला नाही. परत बोला किंवा लिहून सांगा.')).toBeNull();
        expect(screen.queryByText('साथीला समजलं')).toBeNull();
        const rows = await getDatabase().fisPendingAi.toArray();
        expect(rows.map(r => [r.kind, r.status, r.said, r.audio !== null, r.farmId])).toEqual([['idea', 'waiting', null, true, FARM]]);
        expect(await getDatabase().mutationQueue.count()).toBe(0);
        expect(deps.transcribe).not.toHaveBeenCalled();
        expect(deps.api.fisQuestions).not.toHaveBeenCalled();
    });

    it('online but nothing heard: the clip is kept the same way', async () => {
        const deps = makeDeps();
        mount(deps);
        await speak();
        expect(await screen.findByText('साथी नंतर समजून घेईल')).toBeInTheDocument();
        expect(deps.transcribe).toHaveBeenCalledTimes(1);
        expect(await getDatabase().fisPendingAi.where('status').equals('waiting').count()).toBe(1);
    });

    it('once the waiting work has heard it, the open deck goes on to the questions with his words', async () => {
        let online = false;
        const deps = makeDeps({ isOnline: () => online });
        mount(deps);
        await speak();
        await screen.findByText('साथी नंतर समजून घेईल');
        online = true;
        const api = workerApi();
        await act(async () => { await runFisPending(getDatabase(), api, { isOnline: () => true, transcribe: vi.fn().mockResolvedValue('सोयाबीन आंबवून दिलं तर') }); });
        expect(await screen.findByText('साथीला समजलं')).toBeInTheDocument();
        expect(deps.api.fisQuestions).toHaveBeenCalledTimes(1);
        expect((deps.api.fisQuestions as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({ ideaText: 'सोयाबीन आंबवून दिलं तर', ideaMode: 'voice' });
        // the match check is his to see: the waiting work only hears
        expect(api.fisQuestions).not.toHaveBeenCalled();
        expect(await queued(SyncMutationName.ExperimentCreate)).toHaveLength(0);
    });

    it('closed and reopened after it was heard, it resumes with his words', async () => {
        const first = mount(makeDeps({ isOnline: () => false }));
        await speak();
        await screen.findByText('साथी नंतर समजून घेईल');
        first.unmount();
        await runFisPending(getDatabase(), workerApi(), { isOnline: () => true, transcribe: vi.fn().mockResolvedValue('आंबवलेलं सोयाबीन') });
        const deps = makeDeps();
        mount(deps);
        expect(await screen.findByText('साथीला समजलं')).toBeInTheDocument();
        expect(screen.getByText('“आंबवलेलं सोयाबीन”')).toBeInTheDocument();
        expect(deps.api.fisQuestions).toHaveBeenCalledTimes(1);
    });

    it('he may leave it waiting, or say it again (which sets the waiting clip aside)', async () => {
        const onBack = vi.fn();
        mount(makeDeps({ isOnline: () => false }), onBack);
        await speak();
        await click('creation-pending-leave');
        expect(onBack).toHaveBeenCalledTimes(1);
        await click('idea-redo');
        await screen.findByTestId('idea-mic-btn');
        await waitFor(async () => expect((await getDatabase().fisPendingAi.toArray()).map(r => r.status)).toEqual(['done']));
    });
});

describe('the review card', () => {
    it('turning "त्या दिवशी फोनवर आठवण" on asks the phone for permission there and then; turning it off asks nothing', async () => {
        const deps = makeDeps();
        mount(deps);
        await toReview();
        const toggle = () => screen.getByTestId('creation-reminders');
        expect(toggle()).toHaveAttribute('aria-checked', 'true');
        await click('creation-reminders');
        expect(toggle()).toHaveAttribute('aria-checked', 'false');
        expect(deps.askReminderPermission).not.toHaveBeenCalled();
        await click('creation-reminders');
        expect(toggle()).toHaveAttribute('aria-checked', 'true');
        expect(deps.askReminderPermission).toHaveBeenCalledTimes(1);
    });

    it('he switched reminders off on this phone: the card starts off, and confirming asks nothing', async () => {
        setReminderWish(false);
        const deps = makeDeps();
        mount(deps);
        await toReview();
        expect(screen.getByTestId('creation-reminders')).toHaveAttribute('aria-checked', 'false');
        await click('creation-confirm');
        await waitFor(async () => expect(await queued(SyncMutationName.ExperimentConfirm)).toHaveLength(1));
        expect(deps.askReminderPermission).not.toHaveBeenCalled();
        localStorage.clear();
    });

    it('a card saved before he switched reminders off opens with them off, and confirming turns nothing back on', async () => {
        mount(makeDeps());
        await toReview();
        expect(screen.getByTestId('creation-reminders')).toHaveAttribute('aria-checked', 'true');
        await act(async () => { await new Promise(r => setTimeout(r, 250)); });
        cleanup();
        setReminderWish(false);
        const deps = makeDeps();
        mount(deps);
        await waitFor(() => expect(screen.getByTestId('creation-reminders')).toHaveAttribute('aria-checked', 'false'));
        await click('creation-confirm');
        await waitFor(async () => expect(await queued(SyncMutationName.ExperimentConfirm)).toHaveLength(1));
        expect(deps.askReminderPermission).not.toHaveBeenCalled();
        localStorage.clear();
    });

    it('he adds and removes plan points, and version 1 is confirmed with exactly those', async () => {
        mount(makeDeps());
        await toReview();
        expect(screen.queryByTestId('plan-add')).toBeNull();
        await click('plan-edit');
        await click('plan-add');
        expect(screen.getByTestId('plan-add')).toHaveTextContent('जोडा');
        expect(within(screen.getByTestId('creation-plan')).getByText('आणखी निरीक्षण')).toBeInTheDocument();
        expect(screen.getByTestId('plan-day-p3')).toHaveTextContent('१४');
        await click('plan-remove-p1');
        expect(screen.queryByTestId('plan-day-p1')).toBeNull();
        await click('creation-confirm');
        await waitFor(async () => expect(await queued(SyncMutationName.ExperimentConfirm)).toHaveLength(1));
        const [confirm] = await queued(SyncMutationName.ExperimentConfirm);
        expect((confirm.payload as { draft: { plan: { id: string; day: number }[] } }).draft.plan.map(p => [p.id, p.day])).toEqual([['p2', 7], ['p3', 14]]);
    });
});

describe('English mode', () => {
    it('offline bank questions are asked in English only', async () => {
        h.language = 'en';
        mount(makeDeps({ isOnline: () => false, language: 'en' }));
        await typeInto('A new idea', 'Type it instead', 'Keep this');
        await waitFor(() => expect(activeCard()).not.toBeNull());
        expect(within(activeCard()).getByText(bankQuestions('general', 'en')[0].text)).toBeInTheDocument();
        expect(activeCard().textContent ?? '').not.toMatch(/\p{Script=Devanagari}/u);
    });

    it('bank questions sent by the server are shown in English too', async () => {
        h.language = 'en';
        const bank: FisQuestionsResponseType = { ...questions, source: 'bank', understood: { change: '', expectation: '' }, typeLabel: 'Crop nutrition', questions: bankQuestions('nutrition', 'mr') };
        mount(makeDeps({ language: 'en', api: { ...makeDeps().api, fisQuestions: vi.fn().mockResolvedValue(bank) } }));
        await typeInto('A new idea', 'Type it instead', 'Keep this');
        await waitFor(() => expect(activeCard()).not.toBeNull());
        expect(within(activeCard()).getByText(bankQuestions('nutrition', 'en')[0].text)).toBeInTheDocument();
        expect(activeCard().textContent ?? '').not.toMatch(/\p{Script=Devanagari}/u);
    });
});
