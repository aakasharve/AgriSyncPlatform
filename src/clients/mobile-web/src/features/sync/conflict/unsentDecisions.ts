/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G60, review fix round 3 (F2) - NO SCREEN CLAIMS A CONFIRMATION THAT DID NOT GO. The screen he says it on reads
 * what really happened to the queued row: was the LATEST decision made on this phone about a record (confirm, doubt) or a
 * bill (approval) kept back, refused, or run out of its tries? Read live, so one that ends in the background corrects a
 * screen that is already open. One he removed himself is not listed.
 */
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { QueueRowWithFacts } from '../../../infrastructure/sync/queueRowFacts';
import { DECISIONS, WAITED_FOR, field, onItsWay, recordNamed } from '../../../infrastructure/sync/recordSubjects';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { VERSION_CONFLICT_CODE } from '../../approval/approvalQueue';
import { approvalWords } from '../../approval/approvalWords';
import { notSentWords } from './decisionWords';

export interface UnsentDecision {
    rowId: number;
    /** Why, in his language, one line each. */
    lines: readonly string[];
}

export type UnsentDecisions = ReadonlyMap<string, UnsentDecision>;

const NONE: UnsentDecisions = new Map();

/** The record a confirm or doubt is about; the expense a bill's approval is about. */
const decidedThing = (row: QueueRowWithFacts): string =>
    row.mutationType === SyncMutationName.ApproveCostEntry ? field(row, 'costEntryId') : recordNamed(row);

/** Ended without reaching the server, and not removed by him. */
const didNotGo = (row: QueueRowWithFacts): boolean => !onItsWay(row) && row.status !== 'APPLIED' && row.status !== 'REJECTED_DROPPED';

/** Of these records / bills: those whose latest decision did not go. A queue that cannot be read lists none. */
export async function readUnsentDecisions(ids: readonly string[], language: string | null | undefined): Promise<UnsentDecisions> {
    if (ids.length === 0 || typeof indexedDB === 'undefined') return NONE;
    try {
        const rows: QueueRowWithFacts[] = await getDatabase().mutationQueue.where('mutationType').anyOf([...DECISIONS]).toArray();
        const latest = new Map<string, QueueRowWithFacts>();
        for (const row of rows.sort((a, b) => (a.id as number) - (b.id as number))) {
            if (ids.includes(decidedThing(row))) latest.set(decidedThing(row), row);
        }
        const found = new Map<string, UnsentDecision>();
        for (const [thing, row] of latest) {
            if (!didNotGo(row)) continue;
            const stale = row.mutationType === SyncMutationName.VerifyLogV2 && row.errorCode === VERSION_CONFLICT_CODE;
            found.set(thing, {
                rowId: row.id as number,
                lines: [...(stale ? [approvalWords(language === 'en' ? 'en' : 'mr').changedTitle] : []), await notSentWords(row, language)],
            });
        }
        return found.size > 0 ? found : NONE;
    } catch (error) {
        console.warn('unsentDecisions: the sync queue could not be read', error);
        return NONE;
    }
}

/**
 * register G71 (fix round 1) - of these records / bills: those whose latest decision from this phone THE SERVER HAS TAKEN (the
 * queued row is applied). Everything else - waiting, kept back, refused - is not "approved". A queue that cannot be read lists none.
 */
export async function readTakenDecisions(ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0 || typeof indexedDB === 'undefined') return new Set();
    try {
        const rows: QueueRowWithFacts[] = await getDatabase().mutationQueue.where('mutationType').anyOf([...DECISIONS]).toArray();
        const latest = new Map<string, QueueRowWithFacts>();
        for (const row of rows.sort((a, b) => (a.id as number) - (b.id as number))) {
            if (ids.includes(decidedThing(row))) latest.set(decidedThing(row), row);
        }
        return new Set([...latest].filter(([, row]) => row.status === 'APPLIED').map(([thing]) => thing));
    } catch (error) {
        console.warn('unsentDecisions: the sync queue could not be read', error);
        return new Set();
    }
}

export function useUnsentDecisions(ids: readonly string[], language: string | null | undefined): UnsentDecisions {
    const key = ids.join(',');
    const [unsent, setUnsent] = useState<UnsentDecisions>(NONE);

    useEffect(() => {
        if (!key || typeof indexedDB === 'undefined') {
            setUnsent(NONE);
            return undefined;
        }
        let alive = true;
        let turn = 0;
        const read = () => {
            turn += 1;
            const mine = turn;
            void readUnsentDecisions(key.split(','), language).then(next => { if (alive && mine === turn) setUnsent(next); });
        };
        // The outbox is only watched for a change here; the words are read outside the watch (register G44: `anyOf`).
        const watch = liveQuery(() => getDatabase().mutationQueue.where('mutationType').anyOf([...WAITED_FOR]).toArray())
            .subscribe({ next: read, error: read });
        // A pull changes no outbox row, but it changes what the phone shows, and so the words.
        window.addEventListener('agrisync:sync-reconciled', read);
        return () => {
            alive = false;
            watch.unsubscribe();
            window.removeEventListener('agrisync:sync-reconciled', read);
        };
    }, [key, language]);

    return unsent;
}
