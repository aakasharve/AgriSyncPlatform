/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (Task W9.2, D-245; doctrine P4) - the corners on the boundary screen while they are
 * being taken, and what happens to them when the shape on the map is dragged. Pure.
 *
 * A corner placed on the map has no accuracy and no time: it was placed, not read. A WALKED corner moved on the map
 * becomes such a corner, and keeps the phone's reading in `from` only while the screen is open - to draw "आधी इथे होता"
 * and to put it back. `from` is never saved or sent (`plainCorner`).
 */
import type { BoundaryPoint, LatLng } from '../../../domain/plotBoundary/boundaryGeometry';
import { cornerAccuracyWord } from '../../../domain/plotBoundary/cornerReadings';

export type DraftCorner = BoundaryPoint & { from?: BoundaryPoint };

const round7 = (value: number): number => Math.round(value * 1e7) / 1e7;

export const mapPoint = (p: LatLng): BoundaryPoint => ({ lat: round7(p.lat), lng: round7(p.lng), accuracyMeters: null, capturedAtUtc: null });

/** The corner as it is saved: lat, lng, and the phone's accuracy and time (both `null` for a corner placed on the map). */
export const plainCorner = (c: DraftCorner): BoundaryPoint => ({ lat: c.lat, lng: c.lng, accuracyMeters: c.accuracyMeters, capturedAtUtc: c.capturedAtUtc });

const samePlace = (a: LatLng, b: LatLng): boolean => a.lat === b.lat && a.lng === b.lng;

/**
 * The corners after the shape on the map changed (`ring` is the shape as Google now holds it). A corner still where it
 * was keeps everything it had. One dragged to a new place is a corner placed on the map; if it had been walked, it keeps
 * that reading in `from` (dragged back onto it, it is the walked corner again). A corner added in the middle of a side
 * is a plain placed corner.
 */
export function followShapeEdit(list: readonly DraftCorner[], ring: readonly LatLng[]): DraftCorner[] {
    const sameCount = ring.length === list.length;
    return ring.map((p, i) => {
        const next = mapPoint(p);
        const kept = list.find(old => samePlace(old, next));
        if (kept) return kept;
        const replaced = sameCount ? list[i] : undefined;
        const from = replaced?.from ?? (replaced && replaced.accuracyMeters !== null ? plainCorner(replaced) : undefined);
        if (from && samePlace(from, next)) return from;
        return from ? { ...next, from } : next;
    });
}

/** Every walked corner moved on the map goes back to where the phone read it. */
export const putBackMoved = (list: readonly DraftCorner[]): DraftCorner[] => list.map(c => c.from ?? c);

/**
 * How a corner looks: read well (good) or less well (ok) by the phone; on a walked ring, placed on the map (fixed); on a
 * drawn ring, placed on the map like all the others (placed).
 */
export type CornerTone = 'good' | 'ok' | 'fixed' | 'placed';

export function cornerTone(corner: Pick<BoundaryPoint, 'accuracyMeters'>, walked: boolean): CornerTone {
    if (corner.accuracyMeters === null) return walked ? 'fixed' : 'placed';
    return cornerAccuracyWord(corner.accuracyMeters) === 'accurate' ? 'good' : 'ok';
}

/** The ring colour of a numbered corner on the map and on the squared sheet. */
export const CORNER_RING: Record<CornerTone, string> = {
    good: '#047857',
    placed: '#047857',
    ok: '#B45309',
    fixed: '#1D4ED8',
};
