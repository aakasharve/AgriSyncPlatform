/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-18) - asks on its own, after a save: first a possible repeat, then a
 * several-plot split, for money entered on this phone in the last day. Review fix B007: only on a quiet screen (nothing
 * open, nothing being typed, untouched for a moment), never while he records or the app is working, and ONE question:
 * the next may come on its own only for money entered after it. Saving was already done and waits for nothing; whatever
 * is not answered stays in the वही and on the money home.
 */
import React, { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { systemClock } from '../../../core/domain/services/Clock';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { useMicOpen } from '../../../shared/utils/recordingPathBusy';
import { MoneyQuestionsProvider, useMoneyQuestions, type MoneyQuestions, type MoneySheet } from './MoneyQuestions';
import { markAskedOnItsOwn, readQuestionMarks } from './questionMarks';
import { screenIsBusy, useQuietScreen } from './quietScreen';

const JUST_ENTERED_MS = 24 * 60 * 60 * 1000;
const justNow = (instant: string | undefined): boolean => !!instant && Date.now() - Date.parse(instant) < JUST_ENTERED_MS;
const timeOf = (instant: string | undefined): number => Date.parse(instant ?? '') || 0;

/** `at`: when the money behind the question was entered (or the server flagged it). */
interface Candidate { key: string; sheet: MoneySheet; at: number }

/** What may still be put to him unasked, in the order it would be. */
function unasked(q: MoneyQuestions): Candidate[] {
    const asked = new Set(q.snapshot.marks.asked);
    const repeats: Candidate[] = q.repeats.filter(p => p.state === 'asking').flatMap(p => {
        const flagged = p.newer.entryIds.concat(p.earlier.entryIds).map(id => q.snapshot.marks.serverRepeat[id]);
        const times = [p.newer.queuedAt, ...flagged].filter(justNow).map(timeOf);
        return times.length > 0 ? [{ key: `repeat:${p.key}`, sheet: { kind: 'repeat' as const, pairKey: p.key }, at: Math.max(...times) }] : [];
    });
    // An expense that may be a repeat is not split before that is answered.
    const inRepeat = new Set(q.repeats.flatMap(p => p.earlier.entryIds.concat(p.newer.entryIds)));
    const splits: Candidate[] = q.shared
        .filter(x => x.state === 'pending' && !x.proposal && justNow(x.queuedAt) && !inRepeat.has(x.costEntryId))
        .map(x => ({ key: `split:${x.costEntryId}`, sheet: { kind: 'split' as const, costEntryId: x.costEntryId }, at: timeOf(x.queuedAt) }));
    return [...repeats, ...splits].filter(c => !asked.has(c.key));
}

/** Kept for this run: the phone's own mark is read back a moment after the question opens. */
interface Run { keys: Set<string>; lastAt: number }

const AskOnce: React.FC<{ busy: boolean; run: React.MutableRefObject<Run> }> = ({ busy, run }) => {
    const q = useMoneyQuestions();
    const micOpen = useMicOpen();
    const since = Math.max(run.current.lastAt, timeOf(q?.snapshot.marks.askedOnItsOwnAt));
    const next = q && !busy && !micOpen && !q.sheetOpen
        ? unasked(q).find(c => c.at > since && !run.current.keys.has(c.key)) : undefined;
    const quiet = useQuietScreen(!!next);
    useEffect(() => {
        // Looked at once more at the moment of opening: something may have opened since the last look.
        if (!quiet || !next || !q || screenIsBusy()) return;
        const now = systemClock.nowISO();
        run.current.lastAt = timeOf(now);
        run.current.keys.add(next.key);
        void markAskedOnItsOwn(now).catch(error => console.warn('Could not remember that a question opened', error));
        q.open(next.sheet);
        // `next.key` is the question; `q` is rebuilt on every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [quiet, next?.key]);
    return null;
};

/**
 * Was any money entered on this phone, or flagged by the server, in the last day? This host is over every screen: until
 * the answer is yes there is nothing it could ask, and it reads no seat and no money table.
 * The outbox is read with `anyOf`, NOT `equals`, on purpose (`financeService.ownCorrectionQuery` says why).
 */
function useEnteredLately(): boolean {
    const [lately, setLately] = useState(false);
    useEffect(() => {
        let alive = true;
        const subscription = liveQuery(async () => {
            const sent = await getDatabase().mutationQueue.where('mutationType').anyOf([SyncMutationName.AddCostEntry]).toArray();
            if (sent.some(row => justNow(row.createdAt))) return true;
            return Object.values((await readQuestionMarks()).serverRepeat).some(justNow);
        }).subscribe({
            next: value => { if (alive) setLately(value); },
            error: () => { if (alive) setLately(false); }, // unreadable: nothing is asked on its own
        });
        return () => { alive = false; subscription.unsubscribe(); };
    }, []);
    return lately;
}

export const MoneyQuestionsHost: React.FC<{ busy: boolean; nameOf?: (userId: string) => string | undefined }> = ({ busy, nameOf }) => {
    const lately = useEnteredLately();
    const micOpen = useMicOpen();
    const run = useRef<Run>({ keys: new Set<string>(), lastAt: 0 });
    if (!lately) return null;
    return (
        <MoneyQuestionsProvider nameOf={nameOf} hidden={busy || micOpen}>
            <AskOnce busy={busy} run={run} />
        </MoneyQuestionsProvider>
    );
};
