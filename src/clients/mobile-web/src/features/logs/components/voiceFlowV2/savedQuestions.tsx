/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3; founder decisions D-226 / D-227 / D-228) - the question cards of the
 * saved screen beside the R14 farm-job card: asked about the talk he just made, only while this screen is open (as the B9 card,
 * founder gate G2), each until he answers it. Read from the RECORDS this phone holds (nothing from the parse, nothing new from the
 * server), and every answer that changes the record is a new record version (P3) through the app router's ONE edit path
 * (`rateConfirmSaver` -> `saveSpokenCorrection`), from the record as this phone holds it at the tap - the B9 card's path.
 *   - D-226 machine money (`machineMoneyQuestion`), only for a seat that sees the farm's money;
 *   - D-227 spray tanks (`sprayTankQuestion`);
 *   - D-228 "सरी सोडल्या" on a no-water day (`furrowQuestion`).
 */
import React, { useCallback, useMemo, useState } from 'react';
import { idGenerator } from '../../../../core/domain/services/IdGenerator';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { DailyLog } from '../../../../types';
import type { RateConfirmSaver } from '../../../finance/estimates/rateConfirmSaver';
import { QUESTION_ANSWERED_REASON } from '../correction/correctionCapabilities';
import { saveSpokenCorrection } from '../correction/saveCorrection';
import { furrowQuestionsOf, furrowWaterUpdates, type FurrowAnswer, type FurrowQuestion } from '../voiceResult/furrowQuestion';
import {
    machineMoneyQuestionsOf, moneyPurposeUpdates, noMoneyQuestionsOf, noMoneyUpdates, type MachineMoneyQuestion, type NoMoneyQuestion,
} from '../voiceResult/machineMoneyQuestion';
import type { PartKey } from '../voiceResult/resultModel';
import { sprayTankQuestionsOf, sprayTankUpdates, type SprayTankQuestion } from '../voiceResult/sprayTankQuestion';
import FurrowQuestionCard from './FurrowQuestionCard';
import { MachineMoneyAsk, NoMoneyCard, type MachineMoneyReply, type NoMoneyReply } from './MachineMoneyCard';
import { SprayTankAsk, type SprayTankReply } from './SprayTankCard';

export interface SavedQuestionsInput {
    /** The recording on screen: an answer is remembered for it alone. */
    recordingKey: string;
    /** The records of the talk he just made, as this phone holds them. */
    logs: readonly DailyLog[];
    language: string | undefined;
    /** The router's ONE edit path; null = not set (an answer that saves then says it was not saved, never pretends). */
    saver: RateConfirmSaver | null;
    /** "परत सांगा": the microphone for that part. */
    onTellMore: (part: PartKey) => void;
    /** The farm: its setup gives the spray tank, its rate list the machine's rate. */
    farmId: string | null;
    /** Where the talk was, in the screen's words ("द्राक्ष · G1"). */
    place: string;
    /** This seat sees the farm's money (the server's rule): else nothing about money is asked. */
    seesMoney: boolean;
    /** "दुसरं": the change screen of that record. */
    onEdit: (logId: string) => void;
}

export interface SavedQuestions {
    /** A question is still open (the screen then does not close itself). */
    open: boolean;
    cards: React.ReactNode;
}

/** One record's change: computed from the record as stored at the tap. */
export interface RecordEdit { logId: string; updatesOf: (log: DailyLog) => Partial<DailyLog> }

/**
 * Saves each record's change as a new version, one record after another. `false` when there is no edit path or a save failed (what
 * was saved before it stays: each change is computed from the stored record, so pressing again only does what is left).
 */
export async function saveRecordEdits(saver: RateConfirmSaver | null, language: string | undefined, logs: readonly DailyLog[], edits: readonly RecordEdit[]): Promise<boolean> {
    if (!saver) return false;
    for (const edit of edits) {
        const shown = logs.find(l => l.id === edit.logId);
        if (!shown) continue;
        let stored: DailyLog | undefined;
        try {
            stored = (await getDatabase().logs.get(edit.logId))?.log;
        } catch {
            stored = undefined;
        }
        const now = stored ?? shown;
        const updates = edit.updatesOf(now);
        if (Object.keys(updates).length === 0) continue;
        const outcome = await saveSpokenCorrection({ ...saver, language: language === 'en' ? 'en' : 'mr' }, now, updates, QUESTION_ANSWERED_REASON);
        if (!outcome.ok) return false;
    }
    return true;
}

export function useSavedQuestions(input: SavedQuestionsInput): SavedQuestions {
    const { recordingKey, logs, language, saver, onTellMore, farmId, place, seesMoney, onEdit } = input;
    const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
    const keyOf = (key: string): string => `${recordingKey}|${key}`;
    const markDone = useCallback((key: string) => setDone(prev => {
        const k = `${recordingKey}|${key}`;
        return prev.has(k) ? prev : new Set(prev).add(k);
    }), [recordingKey]);
    const saveThenClose = async (key: string, edits: readonly RecordEdit[]): Promise<boolean> => {
        const saved = await saveRecordEdits(saver, language, logs, edits);
        if (saved) markDone(key);
        return saved;
    };

    const moneyAll = useMemo(() => (seesMoney ? machineMoneyQuestionsOf(logs, language) : []), [logs, language, seesMoney]);
    const noMoneyAll = useMemo(() => (seesMoney ? noMoneyQuestionsOf(logs, language) : []), [logs, language, seesMoney]);
    const tanksAll = useMemo(() => sprayTankQuestionsOf(logs), [logs]);
    const furrowsAll = useMemo(() => furrowQuestionsOf(logs, language), [logs, language]);
    const money = moneyAll.filter(q => !done.has(keyOf(q.key)));
    const noMoney = noMoneyAll.filter(q => !done.has(keyOf(q.key)));
    const tanks = tanksAll.filter(q => !done.has(keyOf(q.key)));
    const furrows = furrowsAll.filter(q => !done.has(keyOf(q.key)));

    // D-226: his amount never changes - an answer says only what the money was for; "दुसरं" opens the change screen.
    const answerMoney = async (q: MachineMoneyQuestion, reply: MachineMoneyReply): Promise<boolean> => {
        if (reply.kind === 'later') { markDone(q.key); return true; }
        if (reply.kind === 'other') { markDone(q.key); onEdit(q.targets[0].logId); return true; }
        return saveThenClose(q.key, q.targets.map(t => ({ logId: t.logId, updatesOf: log => moneyPurposeUpdates(log, t.expenseIds, reply.purpose) })));
    };
    // D-226: only the amounts he typed become lines.
    const answerNoMoney = async (q: NoMoneyQuestion, reply: NoMoneyReply): Promise<boolean> => {
        if (reply.kind === 'later') { markDone(q.key); return true; }
        return saveThenClose(q.key, [{ logId: q.logId, updatesOf: log => noMoneyUpdates(log, q.machineLine.id, reply.answer, () => idGenerator.generate()) }]);
    };
    // D-227: "आठवत नाही" writes nothing (an unknown is never a number).
    const answerTanks = async (q: SprayTankQuestion, reply: SprayTankReply): Promise<boolean> => {
        if (reply.kind === 'dontRemember') { markDone(q.key); return true; }
        return saveThenClose(q.key, q.targets.map(t => ({ logId: t.logId, updatesOf: log => sprayTankUpdates(log, t.rowIds, reply) })));
    };
    // D-228.
    const answerFurrow = async (q: FurrowQuestion, answer: FurrowAnswer): Promise<boolean> => {
        if (answer === 'again') { onTellMore('crop'); return true; }
        if (answer === 'work') { markDone(q.key); return true; }
        return saveThenClose(q.key, q.targets.map(t => ({ logId: t.logId, updatesOf: log => furrowWaterUpdates(log, t.rowIds) })));
    };

    const cards = (
        <>
            {money.map(q => <MachineMoneyAsk key={q.key} farmId={farmId} question={q} onAnswer={r => answerMoney(q, r)} />)}
            {noMoney.map(q => <NoMoneyCard key={q.key} question={q} onAnswer={r => answerNoMoney(q, r)} />)}
            {tanks.map(q => <SprayTankAsk key={q.key} farmId={farmId} logs={logs} question={q} place={place} onAnswer={r => answerTanks(q, r)} />)}
            {furrows.map(q => <FurrowQuestionCard key={q.key} question={q} onAnswer={a => answerFurrow(q, a)} />)}
        </>
    );
    return { open: money.length + noMoney.length + tanks.length + furrows.length > 0, cards };
}
