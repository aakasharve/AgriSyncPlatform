// spec: farmer-experiments-fis-2026-11-30 (Task P6) - the creation deck's state, kept in `fisDrafts` on every change so the app reopens at the same card.
//
// Stages: idea -> think1 (questions + the match check) -> match? -> q (one flashcard per question) -> think2 (draft) -> review | pending.
// D-209a, one experiment per idea: `experiment.create` is queued only after "नवीन प्रयोग", after a `match: null` answer, or offline when the plot has no
// running experiment - and only when the first answer is saved (so the start kind he picks on the summary card goes with it). "हो, त्यातच जोडा"
// queues one `experiment.observation.add` on that experiment (his idea words, no reading, unreviewed) and creates nothing.
// Before the create, the deck row is kept under a locally minted key; at the create it moves to the experiment's own id and keeps the `versionId`
// minted by `createExperiment`, so confirm queues ONE mutation however often it is pressed. Each answer gets its own answerId (`saveAnswer`).
// Offline, or Sathi unavailable: the fixed bank's `general` questions; the draft waits (`fisPendingAi` kind 'draft') and shows the pending line.
// A spoken idea that cannot be heard now is never turned away (P9): its clip is kept (`fisPendingAi` kind 'idea') with the row at 'pending', nothing is
// created, and once `runFisPending` has heard it the deck goes on from think1 (the questions and the match check, with him there). A draft that arrives
// later opens the review card. The list and the experiment page open one particular deck again by its row key (`resumeId`).
// Register S2: a QUESTION answered by voice that cannot be heard now is kept the same way (`fisPendingAi` kind 'answer', `keptVoice` on the row): it
// is not asked again, nothing without words is sent, and the draft waits until every kept answer is written down. He may still answer it another way
// ("बदला"), which sets the clip aside.
// Turning the reminder switch on asks the phone's permission there and then (R1); confirm with it on asks too.
// If he switched reminders off on this phone, the card starts off: nothing turns them on but his own tap.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { FisDraftRow, FisPendingAiRow } from '../../../infrastructure/storage/experimentRows';
import type { AudioData } from '../../../domain/types/farm.types';
import type { FisAnswerType, FisDraftType, FisQuestionType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import type {
    FisDraftRequestType, FisDraftResponseType, FisQuestionsRequestType, FisQuestionsResponseType,
} from '../../../../../../../sync-contract/schemas/fis-api.zod';
import {
    addObservation, confirmExperiment, createExperiment, keepAnswerVoice, keepIdeaForSathi, mintFisId, saveAnswer, setAsideKeptAnswer, setAsideWaitingIdea,
} from '../data/experimentCommands';
import { getLocalExperiment, getLocalExperiments, localToday } from '../data/experimentsLocal';
import { FIS_WAITING_WORK_EVENT } from '../data/fisPendingWorker';
import { dayIndex } from '../model/experimentModel';
import { answersAfter, nextOpenQuestion, withHeardAnswers } from '../model/keptVoice';
import { addPlanItem as withPlanItem, removePlanItem as withoutPlanItem } from '../model/planEdit';
import { reminderWish } from '../../../infrastructure/storage/ReminderWishStore';
import { bankQuestions, localiseBankQuestions } from '../model/questionBank';
import type { MatchChoice } from './MatchCard';

export type CreationStage = 'idea' | 'think1' | 'match' | 'q' | 'think2' | 'review' | 'pending';
type ExperimentType = FisQuestionsResponseType['experimentType'];

export interface CreationApi {
    fisQuestions(request: FisQuestionsRequestType): Promise<FisQuestionsResponseType>;
    fisDraft(request: FisDraftRequestType): Promise<FisDraftResponseType>;
}

export interface CreationDeps {
    db: AgriLogDatabase;
    api: CreationApi;
    isOnline: () => boolean;
    /** The heard words of a clip, or null when nothing was heard. */
    transcribe: (audio: AudioData, farmId: string) => Promise<string | null>;
    /** R1's in-flow ask (features/experiments/reminders/reminderPermission.ts). */
    askReminderPermission: () => Promise<unknown>;
    language: 'mr' | 'en';
}

/** What the questions answer said about the idea (the summary card). Bank questions carry no understanding. */
export interface QuestionsInfo {
    typeLabel: string | null;
    understood: { change: string; expectation: string } | null;
    known: string[];
    promptVersion: string | null;
    promptHash: string | null;
}

/** The deck's row in `fisDrafts`: P-a's FisDraftRow plus the deck's own place. */
export interface CreationRow extends FisDraftRow {
    fisDeck: 1;
    stage: CreationStage;
    /** true once `experiment.create` is queued (the row then sits under the experiment's id). */
    created: boolean;
    match: { experimentId: string; reason: string } | null;
    matchChoices: MatchChoice[];
    info: QuestionsInfo | null;
    editKey: string | null;
    remindersOn: boolean;
}

export interface CreationPlace {
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    /** The deck to open again (its `fisDrafts` key), chosen on the list or the experiment page; absent = this plot's latest unfinished one. */
    resumeId?: string;
}

const IDEA_MAX = 2000;
const ANSWER_MAX = 600;
const nowIso = (): string => new Date().toISOString();

/** A spoken idea kept for later: nothing is created and nothing is asked before his words are heard. */
export function ideaWaiting(row: Pick<CreationRow, 'stage' | 'created' | 'questions'>): boolean {
    return row.stage === 'pending' && !row.created && row.questions.length === 0;
}

/** The questions he will be asked (an auto-filled one is skipped). */
export function askedQuestions(row: Pick<CreationRow, 'questions' | 'answers'>): FisQuestionType[] {
    const auto = new Set(row.answers.filter(a => a.mode === 'auto').map(a => a.key));
    return row.questions.filter(q => !auto.has(q.key));
}

/** The question on screen now: the one being changed, else the first with no answer and no kept voice answer. */
export function activeQuestion(row: Pick<CreationRow, 'questions' | 'answers' | 'editKey' | 'keptVoice'>): FisQuestionType | null {
    if (row.editKey) return row.questions.find(q => q.key === row.editKey) ?? null;
    return nextOpenQuestion(row.questions, row.answers, row.keptVoice);
}

function freshRow(place: CreationPlace): CreationRow {
    return {
        experimentId: mintFisId(), farmId: place.farmId, plotId: place.plotId, cropCycleId: place.cropCycleId, ideaText: '', ideaMode: 'typed',
        startKind: 'now', matchDecision: null, questions: [], questionSource: null, answers: [], draft: null, draftStamp: null, experimentType: null,
        versionId: '', confirmedAtUtc: null, updatedAt: nowIso(),
        fisDeck: 1, stage: 'idea', created: false, match: null, matchChoices: [], info: null, editKey: null,
        remindersOn: reminderWish() !== false, // off on this phone stays off until he turns it on
    };
}

const isDeckRow = (r: FisDraftRow): r is CreationRow => (r as Partial<CreationRow>).fisDeck === 1;

export interface CreationApiOut {
    row: CreationRow | null;
    busy: boolean;
    notice: string | null;
    confirmed: boolean;
    /** The question key just answered (its stamp and burst play once). */
    justAnswered: string | null;
    /** The card to scroll to. */
    goTo: string | null;
    startIdea(text: string, mode: 'voice' | 'typed'): void;
    ideaAudio(audio: AudioData): void;
    redoIdea(): void;
    joinExisting(experimentId: string): void;
    chooseNew(): void;
    setStartKind(kind: 'now' | 'started'): void;
    answer(key: string, text: string, mode: FisAnswerType['mode']): void;
    answerAudio(key: string, audio: AudioData): void;
    edit(key: string): void;
    /** Leaves a kept voice answer as it is (he opened it to change it and decided not to). */
    keepAsIs(): void;
    shiftDay(planItemId: string, delta: number): void;
    addPlanItem(): void;
    removePlanItem(planItemId: string): void;
    setReminders(on: boolean): void;
    confirm(): Promise<string | null>;
    scrollTo(cardId: string): void;
}

export function useCreation(place: CreationPlace, deps: CreationDeps, words: { voiceNotHeard: string; addedWhat: string; addedHow: string }, on: {
    onOpenExisting: (experimentId: string) => void;
    reducedMotion: boolean;
}): CreationApiOut {
    const [row, setRow] = useState<CreationRow | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [confirmed, setConfirmed] = useState(false);
    const [justAnswered, setJustAnswered] = useState<string | null>(null);
    const [goTo, setGoTo] = useState<string | null>(null);
    const rowRef = useRef<CreationRow | null>(null);
    const chain = useRef<Promise<unknown>>(Promise.resolve());
    const confirming = useRef(false);
    const alive = useRef(true);
    const depsRef = useRef(deps);
    depsRef.current = deps;
    const { db } = deps;

    const later = useCallback((f: () => void, ms: number) => { setTimeout(() => { if (alive.current) f(); }, on.reducedMotion ? 0 : ms); }, [on.reducedMotion]);

    /** Every write goes through one chain, in order (a row never comes back under a key it has left). */
    const write = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
        const p = chain.current.then(fn, fn);
        chain.current = p.catch(() => undefined);
        return p;
    }, []);

    const save = useCallback((next: CreationRow): Promise<unknown> => {
        // a change made from a row read before the create landed is moved onto the created row
        const cur = rowRef.current;
        const base = cur?.created && !next.created ? { ...next, experimentId: cur.experimentId, versionId: cur.versionId, created: true } : next;
        const stamped: CreationRow = { ...base, updatedAt: nowIso() };
        rowRef.current = stamped;
        if (alive.current) setRow(stamped);
        // a write of the key the row has already left is dropped (the create carried its content over)
        return write(async () => {
            if (rowRef.current?.created && !stamped.created) return;
            // a draft the waiting work has just brought is never written over by a deck that has not read it yet
            const held = stamped.stage === 'pending' && !stamped.draft ? await db.fisDrafts.get(stamped.experimentId) : undefined;
            await db.fisDrafts.put(held?.draft ? { ...stamped, draft: held.draft, draftStamp: held.draftStamp } : stamped);
        });
    }, [db, write]);

    const goToActive = useCallback((r: CreationRow) => {
        const q = activeQuestion(r);
        if (q) setGoTo(`q-${q.key}`);
    }, []);

    // ---- the questions (with the match check) ---------------------------------------------------------------------------------------------------
    /** The plot's running experiments, for him to compare himself when nobody else has (D-209a). */
    const runningChoices = useCallback(async (plotId: string): Promise<MatchChoice[]> =>
        (await getLocalExperiments(db, { plotId })).filter(e => e.status === 'running')
            .map(e => ({ experimentId: e.id, title: e.version?.title ?? e.ideaText })), [db]);

    const offlineQuestions = useCallback(async (r: CreationRow) => {
        const matchChoices = await runningChoices(r.plotId);
        const next: CreationRow = {
            ...r, questions: bankQuestions('general', depsRef.current.language), questionSource: 'bank', experimentType: 'general', match: null, matchChoices,
            info: { typeLabel: null, understood: null, known: [], promptVersion: null, promptHash: null },
            stage: matchChoices.length > 0 ? 'match' : 'q',
        };
        await save(next);
        if (next.stage === 'match') setGoTo('match'); else { setGoTo('got'); later(() => goToActive(next), 1400); }
    }, [goToActive, later, runningChoices, save]);

    const askQuestions = useCallback(async (r: CreationRow) => {
        const d = depsRef.current;
        if (!d.isOnline()) { await offlineQuestions(r); return; }
        let res: FisQuestionsResponseType;
        try {
            res = await d.api.fisQuestions({
                farmId: r.farmId, plotId: r.plotId, cropCycleId: r.cropCycleId, ideaText: r.ideaText, ideaMode: r.ideaMode, varietyHint: null, language: d.language,
            });
        } catch {
            await offlineQuestions(r);
            return;
        }
        let matchChoices: MatchChoice[] = [];
        if (res.match) {
            const e = await getLocalExperiment(db, res.match.experimentId);
            matchChoices = [{ experimentId: res.match.experimentId, title: e?.version?.title ?? e?.ideaText ?? '' }];
        } else if (!res.matchChecked) {
            matchChoices = await runningChoices(r.plotId); // Sathi was not shown them (or was down): same as offline
        }
        const stage = matchChoices.length > 0 ? 'match' : 'q';
        const next: CreationRow = {
            ...(rowRef.current ?? r), questionSource: res.source, experimentType: res.experimentType, match: res.match, matchChoices,
            // the server's bank holds Marathi only: its bank questions are shown in his language
            questions: res.source === 'bank' ? localiseBankQuestions(res.questions, res.experimentType, d.language) : res.questions,
            info: {
                typeLabel: res.typeLabel, understood: res.understood, known: res.known,
                promptVersion: res.promptVersion ?? null, promptHash: res.promptHash ?? null,
            },
            stage,
        };
        await save(next);
        if (next.stage === 'match') setGoTo('match'); else { setGoTo('got'); later(() => goToActive(next), 1400); }
    }, [db, goToActive, later, offlineQuestions, runningChoices, save]);

    // ---- a spoken idea kept for later -------------------------------------------------------------------------------------------------------------
    const keepIdeaForLater = useCallback(async (audio: AudioData) => {
        const r = rowRef.current;
        if (!r || r.stage !== 'idea') return;
        const next: CreationRow = { ...r, ideaText: '', ideaMode: 'voice', stage: 'pending', keptIdea: true, updatedAt: nowIso() };
        // his clip is stored first; only then does the card say Sathi will understand it later
        await write(() => keepIdeaForSathi(db, next, { audio: audio.blob, recordedAtUtc: audio.recordedAtUtc ?? nowIso(), language: depsRef.current.language }));
        rowRef.current = next;
        if (alive.current) { setNotice(null); setRow(next); setGoTo('pending'); }
    }, [db, write]);

    /** The words of kept voice answers heard meanwhile are taken into the deck. */
    const takeHeard = useCallback(async () => {
        const before = rowRef.current;
        if (!before?.keptVoice?.length) return;
        const rows = await db.fisPendingAi.where('experimentId').equals(before.experimentId).toArray();
        const now = rowRef.current;
        if (!now) return;
        const merged = withHeardAnswers(now, rows);
        if (merged !== now) await save(merged);
    }, [db, save]);

    /** What has arrived for a waiting deck: heard voice answers; a kept idea's heard words go on to the questions; a draft opens the review card. */
    const takeArrived = useCallback(async () => {
        await takeHeard();
        const waiting = rowRef.current;
        if (!waiting || waiting.stage !== 'pending') return;
        const stored = await db.fisDrafts.get(waiting.experimentId);
        const r = rowRef.current;
        if (!stored || !r || r.stage !== 'pending' || r.experimentId !== stored.experimentId) return;
        if (ideaWaiting(r)) {
            if (stored.ideaText.trim().length === 0) return;
            const next: CreationRow = { ...r, ideaText: stored.ideaText, ideaMode: 'voice', stage: 'think1' };
            void save(next);
            setGoTo('t1');
            void askQuestions(next);
            return;
        }
        if (!stored.draft) return;
        void save({ ...r, draft: stored.draft, draftStamp: stored.draftStamp, stage: 'review' });
        setGoTo('r-title');
    }, [askQuestions, db, save, takeHeard]);

    useEffect(() => {
        const onArrived = () => { void takeArrived(); };
        window.addEventListener(FIS_WAITING_WORK_EVENT, onArrived);
        return () => window.removeEventListener(FIS_WAITING_WORK_EVENT, onArrived);
    }, [takeArrived]);

    // ---- the draft ------------------------------------------------------------------------------------------------------------------------------
    const pendingDraft = useCallback(async (r: CreationRow) => {
        // the waiting row is stored first; only then does the card say Sathi will understand it later
        await write(async () => {
            const waiting = await db.fisPendingAi.where('experimentId').equals(r.experimentId).toArray();
            if (waiting.some(w => w.kind === 'draft' && w.status === 'waiting')) return;
            const now = nowIso();
            const pending: FisPendingAiRow = {
                kind: 'draft', experimentId: r.experimentId, observationId: null, farmId: r.farmId, status: 'waiting', createdAt: now, updatedAt: now,
                attempts: 0, audio: null, said: null, saidMode: 'typed', recordedAtUtc: now, language: depsRef.current.language, readingId: null,
                observation: null, addQueued: false,
            };
            await db.fisPendingAi.add(pending);
        });
        await save({ ...(rowRef.current ?? r), stage: 'pending' });
        setGoTo('pending');
    }, [db, save, write]);

    const askDraft = useCallback(async (r: CreationRow) => {
        const d = depsRef.current;
        // never asked without an answer he gave by voice: it waits for those words
        if (!d.isOnline() || (rowRef.current ?? r).keptVoice?.length) { await pendingDraft(r); return; }
        let res: FisDraftResponseType;
        try {
            res = await d.api.fisDraft({
                farmId: r.farmId, plotId: r.plotId, cropCycleId: r.cropCycleId, experimentId: r.experimentId, ideaText: r.ideaText, startKind: r.startKind,
                experimentType: (r.experimentType ?? 'general') as ExperimentType, questions: r.questions, answers: r.answers, language: d.language,
            });
        } catch {
            await pendingDraft(r);
            return;
        }
        if (res.source !== 'sathi' || !res.draft) { await pendingDraft(r); return; }
        await save({
            ...(rowRef.current ?? r), draft: res.draft, stage: 'review',
            draftStamp: { promptVersion: res.promptVersion ?? null, promptHash: res.promptHash ?? null, model: res.model ?? null },
        });
        setGoTo('r-title');
    }, [pendingDraft, save]);

    // ---- load or resume -------------------------------------------------------------------------------------------------------------------------
    const loaded = useRef(false);
    useEffect(() => {
        alive.current = true;
        if (loaded.current) return () => { alive.current = false; };
        loaded.current = true;
        void (async () => {
            const all = await db.fisDrafts.toArray();
            const mine = all.filter(isDeckRow)
                .filter(r => r.farmId === place.farmId && r.confirmedAtUtc === null
                    && (place.resumeId ? r.experimentId === place.resumeId : r.plotId === place.plotId))
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
            if (!mine) { const r = freshRow(place); rowRef.current = r; setRow(r); setGoTo('idea'); return; }
            // A card saved before he switched reminders off on this phone must not turn them back on at confirm.
            let r: CreationRow = { ...mine, remindersOn: mine.remindersOn && reminderWish() !== false };
            if (r.stage === 'pending' && r.draft) r = { ...r, stage: 'review' };
            if (r.questionSource === 'bank') r = { ...r, questions: localiseBankQuestions(r.questions, r.experimentType, depsRef.current.language) };
            if (r.keptVoice?.length) r = withHeardAnswers(r, await db.fisPendingAi.where('experimentId').equals(r.experimentId).toArray());
            rowRef.current = r;
            setRow(r);
            if (r.stage === 'think1') void askQuestions(r);
            else if (r.stage === 'think2' || (r.stage === 'q' && !activeQuestion(r))) void askDraft(r);
            else if (ideaWaiting(r)) { setGoTo('pending'); void takeArrived(); }
            else if (r.stage === 'q') goToActive(r);
            else setGoTo(r.stage === 'review' ? 'r-title' : r.stage === 'match' ? 'match' : r.stage === 'pending' ? 'pending' : 'idea');
        })();
        return () => { alive.current = false; };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps -- load once per mount

    // ---- the create (lazy, once) ----------------------------------------------------------------------------------------------------------------
    const ensureCreated = useCallback((): Promise<CreationRow> => write(async () => {
        const r = rowRef.current!;
        if (r.created) return r;
        const experimentId = await createExperiment(db, {
            farmId: r.farmId, plotId: r.plotId, cropCycleId: r.cropCycleId, ideaText: r.ideaText, ideaMode: r.ideaMode, startKind: r.startKind,
        });
        const made = await db.fisDrafts.get(experimentId);
        const ids = { experimentId, versionId: made?.versionId ?? mintFisId(), created: true } as const;
        const before = rowRef.current!;
        const moved: CreationRow = { ...before, ...ids, updatedAt: nowIso() };
        await db.fisDrafts.put(moved);
        await db.fisDrafts.delete(r.experimentId);
        // an answer he gave while this create was landing (a slow phone) is in a newer row: it is carried onto the created row, never written over
        const latest = rowRef.current!;
        const landed: CreationRow = latest === before ? moved : { ...latest, ...ids, updatedAt: nowIso() };
        rowRef.current = landed;
        if (alive.current) setRow(landed);
        if (landed !== moved) await db.fisDrafts.put(landed);
        return landed;
    }), [db, write]);

    // ---- actions --------------------------------------------------------------------------------------------------------------------------------
    const startIdea = useCallback((text: string, mode: 'voice' | 'typed') => {
        const r = rowRef.current;
        if (!r || r.stage !== 'idea') return;
        setNotice(null);
        const next: CreationRow = { ...r, ideaText: text.slice(0, IDEA_MAX), ideaMode: mode, stage: 'think1' };
        void save(next);
        setGoTo('t1');
        void askQuestions(next);
    }, [askQuestions, save]);

    const ideaAudio = useCallback((audio: AudioData) => {
        setBusy(true);
        const d = depsRef.current;
        const hearing = d.isOnline() ? d.transcribe(audio, place.farmId).catch(() => null) : Promise.resolve(null);
        void hearing
            .then(async text => {
                if (text && text.trim()) startIdea(text.trim(), 'voice'); else await keepIdeaForLater(audio);
            })
            // only when the clip could not even be stored: nothing is claimed
            .catch(() => setNotice(words.voiceNotHeard))
            .finally(() => setBusy(false));
    }, [keepIdeaForLater, place.farmId, startIdea, words.voiceNotHeard]);

    const redoIdea = useCallback(() => {
        const r = rowRef.current;
        if (!r || r.created) return;
        // saying it again replaces a clip still waiting to be heard
        void write(() => setAsideWaitingIdea(db, r.experimentId));
        void save({ ...freshRow(place), experimentId: r.experimentId });
        setGoTo('idea');
    }, [db, place, save, write]);

    const joinExisting = useCallback((experimentId: string) => {
        const r = rowRef.current;
        if (!r || r.created || busy) return;
        setBusy(true);
        void (async () => {
            const e = await getLocalExperiment(db, experimentId);
            const day = e?.startDate ? Math.max(0, dayIndex(e.startDate, localToday())) : 0;
            await addObservation({
                experimentId, planItemId: null, dayNumber: day, recordedAtUtc: nowIso(), said: r.ideaText, saidMode: r.ideaMode, outcome: null,
                followUp: null, reading: null, reviewed: false, stamp: null,
            });
            await write(() => db.fisDrafts.delete(r.experimentId));
            if (alive.current) setBusy(false);
            on.onOpenExisting(experimentId);
        })();
    }, [busy, db, on, write]);

    const chooseNew = useCallback(() => {
        const r = rowRef.current;
        if (!r || r.stage !== 'match') return;
        const next: CreationRow = { ...r, stage: 'q', matchDecision: r.match ? { experimentId: r.match.experimentId, accepted: false } : null };
        void save(next);
        setGoTo('got');
        later(() => goToActive(next), 1400);
    }, [goToActive, later, save]);

    const setStartKind = useCallback((kind: 'now' | 'started') => {
        const r = rowRef.current;
        if (!r || r.created) return;
        void save({ ...r, startKind: kind });
    }, [save]);

    /** How many times each question has been answered in this deck: a clip still being heard never replaces a later answer. */
    const turns = useRef(new Map<string, number>());
    const nextTurn = (key: string): number => { const n = (turns.current.get(key) ?? 0) + 1; turns.current.set(key, n); return n; };

    const answer = useCallback((key: string, text: string, mode: FisAnswerType['mode']) => {
        const r = rowRef.current;
        if (!r || !['q', 'review', 'pending'].includes(r.stage)) return;
        const question = r.questions.find(q => q.key === key);
        if (!question) return;
        setNotice(null);
        nextTurn(key);
        const answered: FisAnswerType = { key, text: text.slice(0, ANSWER_MAX), mode };
        // a voice answer kept for this question is replaced by this one
        const replaced = r.keptVoice?.includes(key) ?? false;
        const kept = (r.keptVoice ?? []).filter(k => k !== key);
        // a changed answer drops the fills it made before; the new words fill again
        const answers = answersAfter(r.questions, r.answers, answered, kept);
        const rest = { ...r, answers, keptVoice: kept, editKey: null };
        const done = nextOpenQuestion(r.questions, answers, kept) === null;
        // with a voice answer still not written down there is nothing to think about yet
        const thinks = done && kept.length === 0;
        const next: CreationRow = { ...rest, stage: thinks ? 'think2' : 'q', draft: done ? null : r.draft };
        void save(next);
        setJustAnswered(key);
        later(() => setJustAnswered(null), 800);
        if (thinks) setGoTo('t2'); else if (!done) later(() => goToActive(next), 480);
        void (async () => {
            const created = await ensureCreated();
            if (replaced) await write(() => setAsideKeptAnswer(db, created.experimentId, key));
            const stamp = { questionSource: (created.questionSource ?? 'bank') as 'sathi' | 'bank', promptVersion: created.info?.promptVersion ?? null, promptHash: created.info?.promptHash ?? null };
            await saveAnswer({ experimentId: created.experimentId, question, answer: answered, ...stamp });
            for (const filled of answers.filter(a => a.mode === 'auto' && a.fromKey === key)) {
                const fq = created.questions.find(x => x.key === filled.key);
                if (fq) await saveAnswer({ experimentId: created.experimentId, question: fq, answer: filled, ...stamp });
            }
            if (done) await askDraft(rowRef.current ?? created);
        })();
    }, [askDraft, db, ensureCreated, goToActive, later, save, write]);

    /** His voice answer could not be heard now: it is kept, and he goes on to the next question. */
    const keepVoiceAnswer = useCallback(async (key: string, audio: AudioData) => {
        const before = rowRef.current;
        if (!before || !['q', 'review', 'pending'].includes(before.stage) || !before.questions.some(q => q.key === key)) return;
        await ensureCreated();
        const { next, done } = await write(async () => {
            const r = rowRef.current!;
            const question = r.questions.find(q => q.key === key)!;
            const kept = [...(r.keptVoice ?? []).filter(k => k !== key), key];
            const answers = r.answers.filter(a => a.key !== key && !(a.mode === 'auto' && a.fromKey === key));
            const last = nextOpenQuestion(r.questions, answers, kept) === null;
            const row: CreationRow = { ...r, answers, keptVoice: kept, editKey: null, stage: 'q', draft: last ? null : r.draft, updatedAt: nowIso() };
            // his clip is stored first; only then does the card say it is kept
            await keepAnswerVoice(db, row, {
                question, questionSource: r.questionSource ?? 'bank', promptVersion: r.info?.promptVersion ?? null, promptHash: r.info?.promptHash ?? null,
                audio: audio.blob, recordedAtUtc: audio.recordedAtUtc ?? nowIso(), language: depsRef.current.language,
            });
            rowRef.current = row;
            if (alive.current) setRow(row);
            return { next: row, done: last };
        });
        setNotice(null);
        setJustAnswered(key);
        later(() => setJustAnswered(null), 800);
        if (done) await askDraft(rowRef.current ?? next); else later(() => goToActive(next), 480);
    }, [askDraft, db, ensureCreated, goToActive, later, write]);

    const answerAudio = useCallback((key: string, audio: AudioData) => {
        setBusy(true);
        const d = depsRef.current;
        const turn = nextTurn(key);
        const hearing = d.isOnline() ? d.transcribe(audio, place.farmId).catch(() => null) : Promise.resolve(null);
        void hearing
            .then(async text => {
                // he answered it another way while this clip was being heard: that answer stands
                if (turns.current.get(key) !== turn) return;
                if (text && text.trim()) answer(key, text.trim(), 'voice'); else await keepVoiceAnswer(key, audio);
            })
            // only when the clip could not even be stored: nothing is claimed
            .catch(() => setNotice(words.voiceNotHeard))
            .finally(() => setBusy(false));
    }, [answer, keepVoiceAnswer, place.farmId, words.voiceNotHeard]);

    const edit = useCallback((key: string) => {
        const r = rowRef.current;
        if (!r || !['q', 'review', 'pending'].includes(r.stage) || confirmed) return;
        void save({ ...r, editKey: key, stage: 'q' });
        setGoTo(`q-${key}`);
    }, [confirmed, save]);

    const keepAsIs = useCallback(() => {
        const r = rowRef.current;
        if (!r || r.stage !== 'q' || !r.editKey) return;
        const next: CreationRow = { ...r, editKey: null };
        void save(next);
        if (activeQuestion(next)) goToActive(next); else void askDraft(next);
    }, [askDraft, goToActive, save]);

    const shiftDay = useCallback((planItemId: string, delta: number) => {
        const r = rowRef.current;
        if (!r?.draft || r.stage !== 'review') return;
        const plan = r.draft.plan.map(p => (p.id === planItemId && p.day !== null ? { ...p, day: Math.min(365, Math.max(0, p.day + delta)) } : p));
        const draft: FisDraftType = { ...r.draft, plan };
        void save({ ...r, draft });
    }, [save]);

    const editDraft = useCallback((change: (draft: FisDraftType) => FisDraftType) => {
        const r = rowRef.current;
        if (!r?.draft || r.stage !== 'review' || confirming.current) return;
        void save({ ...r, draft: change(r.draft) });
    }, [save]);

    const addPlanItem = useCallback(() => editDraft(d => withPlanItem(d, { what: words.addedWhat, how: words.addedHow })), [editDraft, words.addedHow, words.addedWhat]);

    const removePlanItem = useCallback((planItemId: string) => editDraft(d => withoutPlanItem(d, planItemId)), [editDraft]);

    const setReminders = useCallback((v: boolean) => {
        const r = rowRef.current;
        if (!r || confirmed) return;
        void save({ ...r, remindersOn: v });
        if (v) void depsRef.current.askReminderPermission();
    }, [confirmed, save]);

    const confirm = useCallback(async (): Promise<string | null> => {
        const r = rowRef.current;
        if (!r?.draft || r.stage !== 'review' || confirming.current) return null;
        confirming.current = true;
        await chain.current;
        const current = rowRef.current!;
        await confirmExperiment(db, { experimentId: current.experimentId, draft: current.draft!, startDate: localToday(), remindersOn: current.remindersOn, stamp: current.draftStamp });
        if (current.remindersOn) { try { await depsRef.current.askReminderPermission(); } catch { /* the reminder switch stays as he set it */ } }
        if (alive.current) setConfirmed(true);
        return current.experimentId;
    }, [db]);

    const scrollTo = useCallback((cardId: string) => { setGoTo(null); setTimeout(() => setGoTo(cardId), 0); }, []);

    return {
        row, busy, notice, confirmed, justAnswered, goTo,
        startIdea, ideaAudio, redoIdea, joinExisting, chooseNew, setStartKind, answer, answerAudio, edit, keepAsIs, shiftDay, addPlanItem, removePlanItem,
        setReminders, confirm, scrollTo,
    };
}
