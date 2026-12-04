/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b; register F305) - the group label of each plot as this phone's copy of
 * the SERVER'S plots holds it (`db.plots`), kept live. A save writes that copy only after the server accepted it, so the group list shows
 * the server's answer at once, before the next pull reaches the crop list.
 */
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';
import { groupNameOf } from './groupsOfCrop';

const NONE: ReadonlyMap<string, string | null> = new Map();

/** Plot id -> its stored group (null = none). A plot this copy does not hold is not in the map: the caller keeps what it has. */
export function useStoredPlotGroups(plotIds: readonly string[]): ReadonlyMap<string, string | null> {
    const [groups, setGroups] = useState<ReadonlyMap<string, string | null>>(NONE);
    const key = plotIds.join('|');
    useEffect(() => {
        let alive = true;
        const ids = key ? key.split('|') : [];
        const subscription = liveQuery(async () => getDatabase().plots.bulkGet(ids)).subscribe({
            next: rows => {
                if (!alive) return;
                const next = new Map<string, string | null>();
                for (const row of rows) if (row) next.set(row.id, groupNameOf((row.payload ?? {}) as { groupName?: string | null }));
                setGroups(next);
            },
            error: () => { if (alive) setGroups(NONE); },
        });
        return () => { alive = false; subscription.unsubscribe(); };
    }, [key]);
    return groups;
}
