/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2; doctrine P9)
 *
 * Where each plot's latest saved boundary stands with the server, live, for the plot card: still waiting, refused, or no
 * longer being sent by itself. A boundary the server has says nothing here.
 */
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { getDatabase, type MutationQueueItem } from '../../../infrastructure/storage/DexieDatabase';
import { outboxRowsOfTypes } from '../../../infrastructure/sync/outboxLiveRead';
import { MAX_AUTO_RETRY_COUNT } from '../../../infrastructure/sync/retryCap';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

export type BoundarySendState = 'waiting' | 'refused' | 'gaveUp';

const NONE: ReadonlyMap<string, BoundarySendState> = new Map();

function stateOf(row: MutationQueueItem): BoundarySendState | null {
    if (row.status === 'PENDING' || row.status === 'SENDING') return 'waiting';
    if (row.status === 'FAILED') return row.retryCount >= MAX_AUTO_RETRY_COUNT ? 'gaveUp' : 'waiting';
    return row.status === 'REJECTED_USER_REVIEW' ? 'refused' : null;
}

export function usePlotBoundarySendStates(): ReadonlyMap<string, BoundarySendState> {
    const [states, setStates] = useState(NONE);
    useEffect(() => {
        let alive = true;
        let unsubscribe = () => {};
        try {
            const db = getDatabase();
            const sub = liveQuery(() => outboxRowsOfTypes(db, [SyncMutationName.SetPlotBoundary])).subscribe({
                next: rows => {
                    if (!alive) return;
                    const next = new Map<string, BoundarySendState>();
                    // Oldest first, so the latest save of a plot has the last word.
                    [...rows].sort((a, b) => (a.id ?? 0) - (b.id ?? 0)).forEach(row => {
                        const plotId = (row.payload as { plotId?: string } | null)?.plotId;
                        if (!plotId) return;
                        const state = stateOf(row);
                        if (state) next.set(plotId, state);
                        else next.delete(plotId);
                    });
                    setStates(next);
                },
                error: () => { if (alive) setStates(NONE); },
            });
            unsubscribe = () => sub.unsubscribe();
        } catch {
            setStates(NONE);
        }
        return () => { alive = false; unsubscribe(); };
    }, []);
    return states;
}
