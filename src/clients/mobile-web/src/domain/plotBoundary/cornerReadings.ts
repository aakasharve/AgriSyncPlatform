/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2; doctrine P4)
 *
 * One corner from the readings the phone gave while the farmer stood on it. Pure.
 *
 * A reading worse than `MAX_CORNER_ACCURACY_METRES` is not used at all; the rest are averaged, a better reading weighing
 * more (1 / accuracy squared). The accuracy kept for the corner is the same weighted mean of the phone's own figures:
 * never smaller than the best single reading, because a few seconds of readings share the same error and averaging them
 * does not honestly make the phone more accurate than it said it was.
 */
import { isRealPosition, type BoundaryPoint } from './boundaryGeometry';

export const MAX_CORNER_ACCURACY_METRES = 20;
/** A corner read this well or better is called अचूक; up to `MAX_CORNER_ACCURACY_METRES` थोडं कमी अचूक (R18 W9.2, D-245). */
export const ACCURATE_CORNER_METRES = 8;

export type CornerAccuracyWord = 'accurate' | 'lessAccurate' | 'refused';

/**
 * The plain word for how far off the phone said it may be. Read on the WHOLE metres the screen shows (rounded up, as
 * `metresText` does), so the word and the figure next to it never disagree: 8.4 m shows as 9 m and is not called अचूक.
 * A figure that is not a number is refused, never called good.
 */
export function cornerAccuracyWord(metres: number): CornerAccuracyWord {
    const shown = Math.ceil(metres);
    if (shown <= ACCURATE_CORNER_METRES) return 'accurate';
    if (shown <= MAX_CORNER_ACCURACY_METRES) return 'lessAccurate';
    return 'refused';
}

/** A phone that says "0 m" is not believed to be perfect: it weighs as 1 m, so it cannot silence every other reading. */
const FINEST_WEIGHED_METRES = 1;

export interface PositionReading {
    lat: number;
    lng: number;
    /** The phone's own figure for how far off it may be. */
    accuracyMeters: number;
    timestampMs: number;
}

export type CornerResult =
    | { ok: true; corner: BoundaryPoint & { accuracyMeters: number; capturedAtUtc: string }; readingsUsed: number }
    | { ok: false; reason: 'no_reading' }
    | { ok: false; reason: 'poor_accuracy'; bestAccuracyMeters: number };

const isUsableReading = (r: PositionReading): boolean =>
    isRealPosition(r) && Number.isFinite(r.accuracyMeters) && r.accuracyMeters >= 0 && Number.isFinite(r.timestampMs);

export function combineReadings(readings: readonly PositionReading[]): CornerResult {
    // The same fix can reach the screen twice (the watch and a one-off read): it counts once.
    const unique = new Map<string, PositionReading>();
    for (const r of readings) {
        if (isUsableReading(r)) unique.set(`${r.timestampMs}:${r.lat}:${r.lng}`, r);
    }
    const real = [...unique.values()];
    if (real.length === 0) return { ok: false, reason: 'no_reading' };

    const good = real.filter(r => r.accuracyMeters <= MAX_CORNER_ACCURACY_METRES);
    if (good.length === 0) {
        return { ok: false, reason: 'poor_accuracy', bestAccuracyMeters: Math.min(...real.map(r => r.accuracyMeters)) };
    }

    let weights = 0;
    let lat = 0;
    let lng = 0;
    let accuracy = 0;
    let latest = 0;
    for (const r of good) {
        const w = 1 / Math.max(r.accuracyMeters, FINEST_WEIGHED_METRES) ** 2;
        weights += w;
        lat += w * r.lat;
        lng += w * r.lng;
        accuracy += w * r.accuracyMeters;
        latest = Math.max(latest, r.timestampMs);
    }
    return {
        ok: true,
        readingsUsed: good.length,
        corner: {
            lat: Math.round((lat / weights) * 1e7) / 1e7,
            lng: Math.round((lng / weights) * 1e7) / 1e7,
            accuracyMeters: Math.round((accuracy / weights) * 10) / 10,
            capturedAtUtc: new Date(latest).toISOString(),
        },
    };
}

/** The corners' accuracies, as a range: `null` when none was read by GPS (a boundary drawn on the map). */
export function accuracyRangeOf(points: readonly BoundaryPoint[]): { bestMeters: number; worstMeters: number } | null {
    const values = points.map(p => p.accuracyMeters).filter((a): a is number => typeof a === 'number' && Number.isFinite(a));
    return values.length === 0 ? null : { bestMeters: Math.min(...values), worstMeters: Math.max(...values) };
}
