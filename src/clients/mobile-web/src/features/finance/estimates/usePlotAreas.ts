/**
 * S5 stage 1 - the recorded area of each plot, as this phone holds it, for a per-acre estimate. Two stores, read live; the crop list WINS:
 *   - the crop list (`CropProfile.plots[].baseline`): his own area in his own unit ("20 गुंठे"). After a pull it is the server's area in his
 *     unit: the pull keeps it only while it equals the server's acres to 2 places and otherwise overwrites it with the server's acres
 *     (`sync/pull/helpers/plotSchedule.ts`). It wins because it converts exactly (`areaInAcres`) where the server row is rounded to 2 places,
 *     and because a plot edited on this phone and not yet pulled is newer here than the server row;
 *   - else the server's plot row (`areaInAcres`, already acres) for a plot the crop list does not hold.
 * A plot in neither, with 0, or whose crop-list unit is missing or not one the app knows (Acre, Guntha, Are) has NO recorded area: the
 * estimate refuses (never a guess, never a default unit, never a partial sum). An unknown unit does not fall through to the server row
 * either: the plot is known, and its stated area cannot be read.
 */
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { LandUnit } from '../../../domain/types/farm.types';
import type { PlotAreaStated } from './recordEstimate';

const UNITS: ReadonlySet<string> = new Set(['Acre', 'Guntha', 'Are']);

interface StoredPlot { id?: unknown; baseline?: { totalArea?: unknown; unit?: unknown } }

/** Plot id -> recorded area, from the crop list's blobs and the server's plot rows (pure; exported for the tests). */
export function plotAreasFrom(cropBlobs: readonly unknown[], plotRows: ReadonlyArray<{ id: string; payload: unknown }>): Map<string, PlotAreaStated> {
    const out = new Map<string, PlotAreaStated>();
    for (const blob of cropBlobs) {
        const plots = (blob as { plots?: unknown } | null)?.plots;
        if (!Array.isArray(plots)) continue;
        for (const plot of plots as StoredPlot[]) {
            const id = typeof plot?.id === 'string' ? plot.id : '';
            const area = plot?.baseline?.totalArea;
            const unit = plot?.baseline?.unit;
            if (!id || out.has(id) || typeof area !== 'number') continue;
            // Unit missing or unknown: kept as a plot WITHOUT an area (the estimate refuses), never read as acres.
            out.set(id, typeof unit === 'string' && UNITS.has(unit) ? { totalArea: area, unit: unit as LandUnit } : {});
        }
    }
    for (const row of plotRows) {
        const acres = (row.payload as { areaInAcres?: unknown } | null)?.areaInAcres;
        if (!out.has(row.id) && typeof acres === 'number') out.set(row.id, { totalArea: acres, unit: 'Acre' });
    }
    return out;
}

export function usePlotAreas(enabled: boolean): ReadonlyMap<string, PlotAreaStated> {
    const [areas, setAreas] = useState<ReadonlyMap<string, PlotAreaStated>>(() => new Map());
    useEffect(() => {
        if (!enabled) return undefined;
        let alive = true;
        const subscription = liveQuery(async () => {
            const db = getDatabase();
            const [crops, plots] = await Promise.all([
                db.crops.toArray().catch(() => []),
                db.plots.toArray().catch(() => []),
            ]);
            return plotAreasFrom(crops.map(r => r.data), plots.map(p => ({ id: p.id, payload: p.payload })));
        }).subscribe({
            next: next => { if (alive) setAreas(next); },
            error: () => { if (alive) setAreas(new Map()); },
        });
        return () => { alive = false; subscription.unsubscribe(); };
    }, [enabled]);
    return areas;
}
