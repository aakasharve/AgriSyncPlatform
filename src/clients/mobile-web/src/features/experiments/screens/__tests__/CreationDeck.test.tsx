// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P6) - the creation deck with the one-experiment-per-idea match (D-209a). Real Dexie (fake-indexeddb),
// the real queue; only the Sathi calls, the network state, the transcriber and the phone's permission ask are stand-ins.
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { reconcileExperiments } from '../../../sync/pull/reconcilers/experimentsReconciler';
import type { FisQuestionType } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import type { FisQuestionsResponseType } from '../../../../../../../../sync-contract/schemas/fis-api.zod';
import { EXP, FARM, HASH, PLOT, draft, question, serverExperiment } from '../../data/__tests__/fisFixtures';
import { CreationDeck, type CreationDeps } from '../CreationDeck';

// role queries over a whole deck are slow in jsdom on a busy machine: give the finds room
configure({ asyncUtilTimeout: 5000 });

const q = (key: string, text: string, extra: Partial<FisQuestionType> = {}): FisQuestionType => ({ ...question(key), text, hint: `${key} असं`, ...extra });
const QS: FisQuestionType[] = [
    q('change', 'नेमकं काय, किती आणि किती वेळा देणार?', { fills: [{ key: 'other_changes', cues: ['नेहमीसारख'] }] }),
    q('other_changes', 'त्याच वेळी आणखी काही बदलणार का?'),
    q('baseline', 'जो फरक बघायचा आहे, तो आत्ता किती आहे?'),
];
const answers = (match: FisQuestionsResponseType['match']): FisQuestionsResponseType => ({
    experimentType: 'nutrition', typeLabel: 'पीक पोषण', typeEn: 'Crop nutrition', understood: { change: 'सोयाबीनचं पाणी', expectation: 'मणी मोठे' },
    known: [], match, matchChecked: true, questions: QS, source: 'sathi', promptVersion: 'fis-questions.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite',
});

const queued = async (type: string) => getDatabase().mutationQueue.where('mutationType').equals(type).toArray();
const pull = (experiments: unknown) => ({ experiments } as unknown as SyncPullResponse);

function makeDeps(over: Partial<CreationDeps> = {}): CreationDeps {
    return {
        db: getDatabase(),
        api: { fisQuestions: vi.fn().mockResolvedValue(answers(null)), fisDraft: vi.fn().mockResolvedValue({ draft, source: 'sathi', retryAfterSeconds: null, promptVersion: 'fis-draft.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' }) },
        isOnline: () => true,
        transcribe: vi.fn().mockResolvedValue(null),
        askReminderPermission: vi.fn().mockResolvedValue('granted'),
        language: 'mr',
        ...over,
    };
}

const onDone = vi.fn();
const onOpenExisting = vi.fn();
const mount = (deps: CreationDeps) => render(<CreationDeck farmId={FARM} plotId={PLOT} cropCycleId={null} onDone={onDone} onOpenExisting={onOpenExisting} deps={deps} />);

async function typeInto(text: string) {
    const kb = await screen.findByRole('button', { name: 'लिहून सांगा' });
    await act(async () => { fireEvent.click(kb); });
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' })); });
}
const activeCard = () => document.querySelector('section.fis-ask') as HTMLElement;
const answerActive = async (text: string) => { await waitFor(() => expect(activeCard()).not.toBeNull()); await typeInto(text); };

beforeEach(async () => {
    vi.stubGlobal('matchMedia', (m: string) => ({ matches: m.includes('reduce'), media: m, addEventListener() {}, removeEventListener() {} }));
    await resetDatabase();
    const db = getDatabase();
    await Promise.all(db.tables.map(t => t.clear()));
    onDone.mockReset();
    onOpenExisting.mockReset();
});
// let the deck's queued writes land before the next test closes the database
afterEach(async () => { await act(async () => { await new Promise(r => setTimeout(r, 250)); }); cleanup(); vi.unstubAllGlobals(); });

describe('CreationDeck', () => {
    it('idea by keyboard waits for the match answer before experiment.create', async () => {
        let resolve!: (r: FisQuestionsResponseType) => void;
        const deps = makeDeps({ api: { ...makeDeps().api, fisQuestions: vi.fn(() => new Promise<FisQuestionsResponseType>(r => { resolve = r; })) } });
        await reconcileExperiments(getDatabase(), pull([serverExperiment()]));
        mount(deps);
        await typeInto('आंबवलेलं सोयाबीन ठिबकने');
        expect(await screen.findByText('श्रम साथी समजून घेत आहे')).toBeInTheDocument();
        expect(await queued(SyncMutationName.ExperimentCreate)).toHaveLength(0);
        await act(async () => { resolve(answers({ experimentId: EXP, reason: 'तोच बदल त्याच प्लॉटवर' })); });
        expect(await screen.findByText('हा तुमचा चालू प्रयोग आहे')).toBeInTheDocument();
        expect(await queued(SyncMutationName.ExperimentCreate)).toHaveLength(0);
    });

    it('match shows MatchCard; "हो" queues one observation.add on that experiment and no create', async () => {
        await reconcileExperiments(getDatabase(), pull([serverExperiment()]));
        mount(makeDeps({ api: { ...makeDeps().api, fisQuestions: vi.fn().mockResolvedValue(answers({ experimentId: EXP, reason: 'तोच बदल त्याच प्लॉटवर' })) } }));
        await typeInto('आंबवलेलं सोयाबीन ठिबकने');
        expect(await screen.findByText('आंबवलेल्या सोयाबीनचा परिणाम')).toBeInTheDocument();
        expect(screen.getByText('साथीने मांडलं')).toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'हो, त्यातच जोडा' })); });
        await waitFor(() => expect(onOpenExisting).toHaveBeenCalledWith(EXP));
        const obs = await queued(SyncMutationName.ExperimentObservationAdd);
        expect(obs).toHaveLength(1);
        expect(obs[0].payload).toMatchObject({ experimentId: EXP, said: 'आंबवलेलं सोयाबीन ठिबकने', saidMode: 'typed', reading: null, reviewed: false });
        expect(await queued(SyncMutationName.ExperimentCreate)).toHaveLength(0);
    });

    it('"नवीन प्रयोग" queues one create (with the start kind he chose) once the questions begin', async () => {
        await reconcileExperiments(getDatabase(), pull([serverExperiment()]));
        mount(makeDeps({ api: { ...makeDeps().api, fisQuestions: vi.fn().mockResolvedValue(answers({ experimentId: EXP, reason: 'तोच बदल' })) } }));
        await typeInto('नवी कल्पना');
        const fresh = await screen.findByRole('button', { name: 'नवीन प्रयोग' });
        await act(async () => { fireEvent.click(fresh); });
        const started = await screen.findByRole('button', { name: 'सुरू केलाय' });
        await act(async () => { fireEvent.click(started); });
        await answerActive('दर आठवड्याला एक लिटर');
        await waitFor(async () => expect(await queued(SyncMutationName.ExperimentCreate)).toHaveLength(1));
        const [create] = await queued(SyncMutationName.ExperimentCreate);
        expect(create.payload).toMatchObject({ ideaText: 'नवी कल्पना', ideaMode: 'typed', startKind: 'started', plotId: PLOT });
        expect(await queued(SyncMutationName.ExperimentObservationAdd)).toHaveLength(0);
    });

    it('offline with a running experiment lists its title, no Sathi line', async () => {
        await reconcileExperiments(getDatabase(), pull([serverExperiment()]));
        const deps = makeDeps({ isOnline: () => false });
        mount(deps);
        await typeInto('नवी कल्पना');
        expect(await screen.findByText('हे चालू प्रयोगातच जोडायचे का?')).toBeInTheDocument();
        expect(screen.getByText('आंबवलेल्या सोयाबीनचा परिणाम')).toBeInTheDocument();
        expect(screen.queryByText('साथीने मांडलं')).toBeNull();
        expect(deps.api.fisQuestions).not.toHaveBeenCalled();
    });

    // 7 Dec 2026: the first answerer is not shown the plot's other experiments, so the server says the repeat check was not made.
    it('when nobody checked for a repeat, he is shown the running experiment himself; "नवीन प्रयोग" goes on to Sathi\'s questions', async () => {
        await reconcileExperiments(getDatabase(), pull([serverExperiment()]));
        mount(makeDeps({ api: { ...makeDeps().api, fisQuestions: vi.fn().mockResolvedValue({ ...answers(null), matchChecked: false }) } }));
        await typeInto('नवी कल्पना');
        expect(await screen.findByText('आंबवलेल्या सोयाबीनचा परिणाम')).toBeInTheDocument();
        expect(screen.getByText('हे चालू प्रयोगातच जोडायचे का?')).toBeInTheDocument();
        expect(screen.queryByText('साथीने मांडलं')).toBeNull();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'नवीन प्रयोग' })); });
        const started = await screen.findByRole('button', { name: 'सुरू केलाय' });
        await act(async () => { fireEvent.click(started); });
        await waitFor(() => expect(within(activeCard()).getByText('नेमकं काय, किती आणि किती वेळा देणार?')).toBeInTheDocument());
    });

    it('a repeat check that found nothing goes straight to the questions', async () => {
        await reconcileExperiments(getDatabase(), pull([serverExperiment()]));
        mount(makeDeps());
        await typeInto('नवी कल्पना');
        expect(await screen.findByText('साथीला समजलं')).toBeInTheDocument();
        expect(screen.queryByTestId('match-card')).toBeNull();
    });

    it('not checked and nothing running on the plot: straight to the questions', async () => {
        mount(makeDeps({ api: { ...makeDeps().api, fisQuestions: vi.fn().mockResolvedValue({ ...answers(null), matchChecked: false }) } }));
        await typeInto('नवी कल्पना');
        expect(await screen.findByText('साथीला समजलं')).toBeInTheDocument();
        expect(screen.queryByTestId('match-card')).toBeNull();
    });

    it('questions render as flashcards with "असं सांगा"', async () => {
        mount(makeDeps());
        await typeInto('नवी कल्पना');
        expect(await screen.findByText('साथीला समजलं')).toBeInTheDocument();
        await waitFor(() => expect(activeCard()).not.toBeNull());
        const card = within(activeCard());
        expect(card.getByText('नेमकं काय, किती आणि किती वेळा देणार?')).toBeInTheDocument();
        expect(card.getByText('असं सांगा')).toBeInTheDocument();
        expect(card.getByText('change असं')).toBeInTheDocument();
        expect(card.getByText('प्रश्न १/३')).toBeInTheDocument();
    });

    it('changed answer queues a second answer.save with a new answerId', async () => {
        mount(makeDeps());
        await typeInto('नवी कल्पना');
        await answerActive('एक लिटर');
        await act(async () => { fireEvent.click(screen.getByTestId('q-change-edit')); });
        await answerActive('दोन लिटर');
        await waitFor(async () => {
            const saves = (await queued(SyncMutationName.ExperimentAnswerSave)).filter(r => (r.payload as { answer: { key: string } }).answer.key === 'change');
            expect(saves).toHaveLength(2);
            expect(new Set(saves.map(r => (r.payload as { answerId: string }).answerId)).size).toBe(2);
            expect(saves.map(r => (r.payload as { answer: { text: string } }).answer.text)).toEqual(['एक लिटर', 'दोन लिटर']);
        });
    });

    it('auto-filled question is skipped and says so', async () => {
        mount(makeDeps());
        await typeInto('नवी कल्पना');
        await answerActive('एक लिटर, बाकी सगळं नेहमीसारखं');
        expect(await screen.findByText('या उत्तरातून “त्याच वेळी आणखी काही बदलणार का?” याचंही उत्तर मिळालं — ते विचारणार नाही.')).toBeInTheDocument();
        await waitFor(() => expect(within(activeCard()).getByText('जो फरक बघायचा आहे, तो आत्ता किती आहे?')).toBeInTheDocument());
        expect(screen.queryByText('त्याच वेळी आणखी काही बदलणार का?', { selector: 'h2' })).toBeNull();
    });

    it('confirm enqueues experiment.confirm once even on double tap', async () => {
        const deps = makeDeps();
        mount(deps);
        await typeInto('नवी कल्पना');
        await answerActive('एक लिटर');
        await answerActive('नाही');
        await answerActive('तीनशे ग्रॅम');
        const go = await screen.findByRole('button', { name: 'हो, सुरू करा' });
        await act(async () => { fireEvent.click(go); fireEvent.click(go); });
        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
        const confirms = await queued(SyncMutationName.ExperimentConfirm);
        expect(confirms).toHaveLength(1);
        const [create] = await queued(SyncMutationName.ExperimentCreate);
        expect(onDone).toHaveBeenCalledWith(create.clientRequestId);
        expect(confirms[0].clientRequestId).not.toBe(create.clientRequestId);
        expect(deps.askReminderPermission).toHaveBeenCalledTimes(1);
    });

    it('offline: bank questions, and the draft waits with "साथी नंतर समजून घेईल" and no confirm', async () => {
        const deps = makeDeps({ isOnline: () => false });
        mount(deps);
        await typeInto('नवी कल्पना');
        await waitFor(() => expect(activeCard()).not.toBeNull());
        for (let i = 0; i < 7 && !screen.queryByText('साथी नंतर समजून घेईल'); i += 1) {
            if (!activeCard()) break;
            await act(async () => { fireEvent.click(within(activeCard()).getByTestId(/^q-[a-z_]+-unknown$/)); });
        }
        expect(await screen.findByText('साथी नंतर समजून घेईल')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'हो, सुरू करा' })).toBeNull();
        expect(deps.api.fisDraft).not.toHaveBeenCalled();
        const waiting = await getDatabase().fisPendingAi.toArray();
        expect(waiting.filter(r => r.kind === 'draft')).toHaveLength(1);
        expect(await queued(SyncMutationName.ExperimentConfirm)).toHaveLength(0);
    });

    it('app reopen resumes at the same card', async () => {
        const deps = makeDeps();
        const first = mount(deps);
        await typeInto('नवी कल्पना');
        await answerActive('एक लिटर');
        await waitFor(() => expect(within(activeCard()).getByText('त्याच वेळी आणखी काही बदलणार का?')).toBeInTheDocument());
        first.unmount();
        mount(deps);
        await waitFor(() => expect(activeCard()).not.toBeNull());
        expect(within(activeCard()).getByText('त्याच वेळी आणखी काही बदलणार का?')).toBeInTheDocument();
        expect(deps.api.fisQuestions).toHaveBeenCalledTimes(1);
    });

    it('an answer given while the create is still landing is kept (a slow phone never loses it)', async () => {
        const deps = makeDeps();
        mount(deps);
        await typeInto('नवी कल्पना');
        // a slow phone: the create's own write of the moved deck row is held until the next answer is in
        const table = getDatabase().fisDrafts;
        const realPut = table.put.bind(table);
        let release!: () => void;
        const held = new Promise<void>(r => { release = r; });
        let holding = true;
        const put = vi.spyOn(table, 'put').mockImplementation(((row: { created?: boolean }, key?: unknown) => {
            if (holding && row.created === true) { holding = false; return held.then(() => realPut(row as never, key as never)); }
            return realPut(row as never, key as never);
        }) as unknown as typeof table.put);
        await answerActive('एक लिटर');
        await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ created: true })));
        await answerActive('नाही');
        await act(async () => { release(); });
        // the create has landed: only the created row is left under the experiment's own id
        await waitFor(async () => {
            const rows = await table.toArray();
            expect(rows.map(r => (r as { created?: boolean }).created === true)).toEqual([true]);
        });
        await act(async () => { await new Promise(r => setTimeout(r, 100)); });
        expect(within(activeCard()).getByText('जो फरक बघायचा आहे, तो आत्ता किती आहे?')).toBeInTheDocument();
        expect(screen.getByTestId('q-other_changes-stamp')).toBeInTheDocument();
        const [kept] = await table.toArray();
        expect((kept as { answers: { key: string }[] }).answers.map(a => a.key)).toEqual(['change', 'other_changes']);
        put.mockRestore();
    });

    it('no screen text contains "AI"', async () => {
        mount(makeDeps());
        expect(document.body.textContent ?? '').not.toMatch(/\bAI\b/i);
        await typeInto('नवी कल्पना');
        await answerActive('एक लिटर');
        await answerActive('नाही');
        await answerActive('तीनशे ग्रॅम');
        await screen.findByRole('button', { name: 'हो, सुरू करा' });
        expect(document.body.textContent ?? '').not.toMatch(/\bAI\b/i);
    });
});
