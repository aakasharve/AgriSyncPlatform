/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G49 review 5 Dec; doctrine P1, P4) - the day the schedule editor may pre-fill for a plot: ONLY the
 * day the server will count from when he names none. That is the day of the schedule the plot follows now, else the start of
 * its current crop season as this phone holds it. Never an older day left in the phone's crop list. Where the phone cannot
 * know it - it holds no season for the plot, or the server refused the choice - the answer is '' and the box stays empty.
 */
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { getDatabase, type AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { dayOneOfRegistration, findSendablePendingPlot } from '../../sync/plots/pendingPlots';
import { toDayKey } from './scheduleDates';
import { currentCycleByPlot, isNeverSent, mainRow, readFollowedByPlot } from './scheduleSubscriptions';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The current season's day 1: the server's newest season of the plot, else the one a plot made on this phone is on its way with. R16 L5:
 * a season that began with land preparation counts from the day 1 he picked (none yet = no day), never from its preparation day.
 */
async function seasonStart(db: AgriLogDatabase, plotId: string): Promise<string | null> {
    const seasons = (await db.cropCycles.where('plotId').equals(plotId).toArray().catch(() => []))
        .map(record => record.payload as { startDate?: string; preparationStartedOn?: string | null; dayOneOn?: string | null })
        .filter(season => !!toDayKey(season.startDate))
        .sort((a, b) => (toDayKey(a.startDate) ?? '').localeCompare(toDayKey(b.startDate) ?? ''));
    if (seasons.length > 0) {
        const newest = seasons[seasons.length - 1];
        return toDayKey(newest.preparationStartedOn ? newest.dayOneOn ?? undefined : newest.startDate) ?? null;
    }
    const pending = await findSendablePendingPlot(plotId).catch(() => null);
    return pending ? toDayKey(dayOneOfRegistration(pending) ?? undefined) ?? null : null;
}

/** null = a plot of this phone only (no server counts for it); '' = the phone cannot know the server's day. */
export async function editorDayZero(db: AgriLogDatabase, plotId: string): Promise<string | null> {
    if (!GUID_RE.test(plotId)) return null;
    const current = (await currentCycleByPlot(db)).get(plotId);
    const main = mainRow((await readFollowedByPlot(db)).get(plotId) ?? [], current);
    if (main?.refused) return '';
    // The row's own day counts - except on a choice that never left the phone, where only a day HE typed will go up.
    if (main?.referenceDate && (!isNeverSent(main) || main.dayZeroEntered)) return toDayKey(main.referenceDate) ?? '';
    return (await seasonStart(db, plotId)) ?? '';
}

/** `editorDayZero` for the plot on the editor, kept current; '' while it is being read. */
export function useEditorDayZero(plotId: string): string | null {
    const [read, setRead] = useState<{ plotId: string; day: string } | null>(null);
    useEffect(() => {
        if (!GUID_RE.test(plotId)) return undefined;
        let alive = true;
        let latest = 0;
        let unsubscribe = () => {};
        const unknown = () => { if (alive) setRead({ plotId, day: '' }); };
        try {
            const db = getDatabase();
            // Only the two stores are watched; the day is worked out outside the live query (a phone-made plot asks the browser's crypto).
            const sub = liveQuery(() => Promise.all([
                db.scheduleSubscriptions.where('plotId').equals(plotId).toArray(),
                db.cropCycles.where('plotId').equals(plotId).toArray(),
            ])).subscribe({
                next: () => {
                    const run = ++latest;
                    editorDayZero(db, plotId).then(
                        day => { if (alive && run === latest) setRead({ plotId, day: day ?? '' }); },
                        () => { if (run === latest) unknown(); },
                    );
                },
                error: unknown,
            });
            unsubscribe = () => sub.unsubscribe();
        } catch {
            unknown();
        }
        return () => { alive = false; unsubscribe(); };
    }, [plotId]);
    if (!GUID_RE.test(plotId)) return null;
    return read?.plotId === plotId ? read.day : '';
}
