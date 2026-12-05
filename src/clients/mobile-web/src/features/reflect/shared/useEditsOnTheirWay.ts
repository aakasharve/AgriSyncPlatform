/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G62, review fix round 2 (B007) - which records' changes are really waiting to be sent, live from the outbox:
 * the only records where a held-back schedule line may be said to show again. Watched only while some record has one
 * held back. Nothing known, or an unreadable outbox, means the note is not said.
 */
import { liveQuery } from 'dexie';
import { useCallback, useEffect, useState } from 'react';
import type { DailyLog } from '../../../domain/types/log.types';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { readEditsOnTheirWay } from '../../sync/pull/internal/pendingMutations';
import type { EditOnItsWay } from './plotRecordContext';

const NONE: ReadonlySet<string> = new Set();

export function useEditsOnTheirWay(history: readonly DailyLog[]): EditOnItsWay {
    const wanted = history.some(log => log.plotEntries?.some(row => (row.scheduleChecksWithheld?.length ?? 0) > 0));
    const [waiting, setWaiting] = useState<ReadonlySet<string>>(NONE);

    useEffect(() => {
        if (!wanted) return;
        let alive = true;
        const watch = liveQuery(() => readEditsOnTheirWay(getDatabase())).subscribe({
            next: ids => { if (alive) setWaiting(ids); },
            error: () => { if (alive) setWaiting(NONE); },
        });
        return () => { alive = false; watch.unsubscribe(); setWaiting(NONE); };
    }, [wanted]);

    return useCallback((logId: string) => waiting.has(logId), [waiting]);
}
