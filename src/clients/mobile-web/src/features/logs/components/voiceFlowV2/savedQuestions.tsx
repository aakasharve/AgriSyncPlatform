/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3; founder decisions D-226 / D-227 / D-228) - the question cards of the
 * saved screen beside the R14 farm-job card: asked about the talk he just made, only while this screen is open (as the B9 card,
 * founder gate G2), each until he answers it. Read from the RECORDS this phone holds (nothing from the parse, nothing new from the
 * server), and every answer that changes the record is a new record version (P3) through the app router's ONE edit path
 * (`rateConfirmSaver` -> `saveSpokenCorrection`), from the record as this phone holds it at the tap - the B9 card's path.
 */
import React, { useMemo, useState } from 'react';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { DailyLog } from '../../../../types';
import type { RateConfirmSaver } from '../../../finance/estimates/rateConfirmSaver';
import { QUESTION_ANSWERED_REASON } from '../correction/correctionCapabilities';
import { saveSpokenCorrection } from '../correction/saveCorrection';
import { furrowQuestionsOf, furrowWaterUpdates, type FurrowAnswer, type FurrowQuestion } from '../voiceResult/furrowQuestion';
import type { PartKey } from '../voiceResult/resultModel';
import FurrowQuestionCard from './FurrowQuestionCard';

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
    const { recordingKey, logs, language, saver, onTellMore } = input;
    const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
    const keyOf = (key: string): string => `${recordingKey}|${key}`;
    const markDone = (key: string) => setDone(prev => new Set(prev).add(`${recordingKey}|${key}`));

    const furrowsAll = useMemo(() => furrowQuestionsOf(logs, language), [logs, language]);
    const furrows = furrowsAll.filter(q => !done.has(keyOf(q.key)));

    const answerFurrow = async (q: FurrowQuestion, answer: FurrowAnswer): Promise<boolean> => {
        if (answer === 'again') { onTellMore('crop'); return true; }
        if (answer === 'work') { markDone(q.key); return true; }
        const saved = await saveRecordEdits(saver, language, logs, q.targets.map(t => ({ logId: t.logId, updatesOf: log => furrowWaterUpdates(log, t.rowIds) })));
        if (saved) markDone(q.key);
        return saved;
    };

    const cards = (
        <>
            {furrows.map(q => <FurrowQuestionCard key={q.key} question={q} onAnswer={a => answerFurrow(q, a)} />)}
        </>
    );
    return { open: furrows.length > 0, cards };
}
