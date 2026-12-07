/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2; doctrine P4)
 *
 * The one rule for a plot's edge on the phone. Pure: no React, no storage, no map library, no clock.
 *
 * It is the server's rule (`ShramSafal.Domain/Farms/PlotBoundaryGeometry.cs`), step for step, so the number the farmer
 * sees before saving is the number the server will store: an open ring of 3 to 200 corners; a corner that repeats the
 * one before it is one corner; no line may cross or touch another; area on a sphere of radius 6378137 m, from 0.01 to
 * 5000 acres; the centre is the centre of the enclosed ground, not the average of the corners.
 *
 * The server measures again and its figures are the ones kept. Nothing here is ever sent as an area.
 */

export const EARTH_RADIUS_METRES = 6_378_137;
export const SQUARE_METRES_PER_ACRE = 4_046.8564224;
export const GUNTHA_PER_ACRE = 40;
export const MIN_CORNERS = 3;
export const MAX_CORNERS = 200;
export const MIN_AREA_ACRES = 0.01;
export const MAX_AREA_ACRES = 5_000;

/** One corner. Accuracy and time are `null` when the phone had none (a corner tapped on the map). */
export interface BoundaryPoint {
    lat: number;
    lng: number;
    accuracyMeters: number | null;
    capturedAtUtc: string | null;
}

export interface LatLng {
    lat: number;
    lng: number;
}

export type BoundaryFault = 'points' | 'position' | 'crossing' | 'area_small' | 'area_large';

export interface BoundaryMeasurement<P extends LatLng = LatLng> {
    ring: P[];
    areaAcres: number;
    centre: LatLng;
}

export type BoundaryMeasureResult<P extends LatLng = LatLng> =
    | { ok: true; measurement: BoundaryMeasurement<P> }
    | { ok: false; fault: BoundaryFault };

/** Radians squared: about 4 cm2 on the ground. Below it three points are on one line. */
const ON_THE_LINE = 1e-17;

const radians = (degrees: number): number => (degrees * Math.PI) / 180;
const degrees = (rad: number): number => (rad * 180) / Math.PI;
const wrapDegrees = (d: number): number => (d > 180 ? d - 360 : d < -180 ? d + 360 : d);
const roundTo = (value: number, places: number): number => {
    const factor = 10 ** places;
    return Math.round(value * factor) / factor;
};

/** (0,0) is what a phone with no fix reports; it is in the sea off Africa, never a field. */
export const isRealPosition = (p: LatLng): boolean =>
    Number.isFinite(p.lat) && Number.isFinite(p.lng)
    && p.lat >= -90 && p.lat <= 90 && p.lng >= -180 && p.lng <= 180
    && !(p.lat === 0 && p.lng === 0);

const samePlace = (a: LatLng, b: LatLng): boolean => a.lat === b.lat && a.lng === b.lng;

/** The ring with repeats taken out: a point that repeats the one before it (or the first) is one corner. */
export function openRing<P extends LatLng>(points: readonly P[]): P[] {
    const ring: P[] = [];
    for (const point of points) {
        if (ring.length === 0 || !samePlace(ring[ring.length - 1], point)) ring.push(point);
    }
    while (ring.length > 1 && samePlace(ring[0], ring[ring.length - 1])) ring.pop();
    return ring;
}

interface Flat { x: number; y: number }

/** A flat local drawing of the ring around its first corner (field size: far below a phone's own error). */
function flatten(ring: readonly LatLng[]): Flat[] {
    const origin = ring[0];
    const shrink = Math.cos(radians(origin.lat));
    return ring.map(p => ({ x: radians(wrapDegrees(p.lng - origin.lng)) * shrink, y: radians(p.lat - origin.lat) }));
}

function side(a: Flat, b: Flat, p: Flat): number {
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    return Math.abs(cross) <= ON_THE_LINE ? 0 : Math.sign(cross);
}

/** Only asked of a point already on the line through a and b. */
const between = (a: Flat, b: Flat, p: Flat): boolean =>
    p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);

const runsBack = (corner: Flat, from: Flat, to: Flat): boolean =>
    side(corner, from, to) === 0 && (from.x - corner.x) * (to.x - corner.x) + (from.y - corner.y) * (to.y - corner.y) > 0;

function touch(a: Flat, b: Flat, c: Flat, d: Flat): boolean {
    const c1 = side(a, b, c);
    const d1 = side(a, b, d);
    const a1 = side(c, d, a);
    const b1 = side(c, d, b);
    return (c1 * d1 < 0 && a1 * b1 < 0)
        || (c1 === 0 && between(a, b, c))
        || (d1 === 0 && between(a, b, d))
        || (a1 === 0 && between(c, d, a))
        || (b1 === 0 && between(c, d, b));
}

/**
 * Does the closed line cross or touch itself? Every pair of edges: two that share no corner may not even touch; two that
 * share one may not run back over each other. Fewer than three corners cannot cross.
 */
export function crossesItself(points: readonly LatLng[]): boolean {
    const ring = openRing(points);
    if (ring.length < MIN_CORNERS) return false;
    const flat = flatten(ring);
    const n = flat.length;
    for (let i = 0; i < n; i++) {
        const a = flat[i];
        const b = flat[(i + 1) % n];
        if (runsBack(b, a, flat[(i + 2) % n])) return true;
        for (let j = i + 2; j < n; j++) {
            if (i === 0 && j === n - 1) continue;
            if (touch(a, b, flat[j], flat[(j + 1) % n])) return true;
        }
    }
    return false;
}

/** Area on the sphere: the sum of the signed triangles each edge makes with the pole. 0 for fewer than three corners. */
export function sphericalAreaSquareMetres(points: readonly LatLng[]): number {
    if (points.length < MIN_CORNERS) return 0;
    const halfColatitudeTan = (lat: number) => Math.tan((Math.PI / 2 - radians(lat)) / 2);
    let total = 0;
    let previousTan = halfColatitudeTan(points[points.length - 1].lat);
    let previousLng = radians(points[points.length - 1].lng);
    for (const point of points) {
        const tan = halfColatitudeTan(point.lat);
        const lng = radians(point.lng);
        const t = tan * previousTan;
        const delta = lng - previousLng;
        total += 2 * Math.atan2(t * Math.sin(delta), 1 + t * Math.cos(delta));
        previousTan = tan;
        previousLng = lng;
    }
    return Math.abs(total) * EARTH_RADIUS_METRES * EARTH_RADIUS_METRES;
}

export const areaAcresOf = (points: readonly LatLng[]): number => sphericalAreaSquareMetres(openRing(points)) / SQUARE_METRES_PER_ACRE;

export const gunthaOfAcres = (acres: number): number => acres * GUNTHA_PER_ACRE;

/** The centre of the enclosed ground. The ring must enclose some ground (a measured ring always does). */
function centreOf(ring: readonly LatLng[]): LatLng {
    const origin = ring[0];
    const flat = flatten(ring);
    let twiceArea = 0;
    let x = 0;
    let y = 0;
    for (let i = 0; i < flat.length; i++) {
        const a = flat[i];
        const b = flat[(i + 1) % flat.length];
        const cross = a.x * b.y - b.x * a.y;
        twiceArea += cross;
        x += (a.x + b.x) * cross;
        y += (a.y + b.y) * cross;
    }
    return {
        lat: roundTo(origin.lat + degrees(y / (3 * twiceArea)), 7),
        lng: roundTo(wrapDegrees(origin.lng + degrees(x / (3 * twiceArea) / Math.cos(radians(origin.lat)))), 7),
    };
}

/** The whole check, in the server's order. `areaAcres` is to 4 places and `centre` to 7, as the server keeps them. */
export function measureBoundary<P extends LatLng>(points: readonly P[]): BoundaryMeasureResult<P> {
    if (points.length < MIN_CORNERS || points.length > MAX_CORNERS) return { ok: false, fault: 'points' };
    if (!points.every(isRealPosition)) return { ok: false, fault: 'position' };

    const ring = openRing(points);
    if (ring.length < MIN_CORNERS) return { ok: false, fault: 'points' };
    if (crossesItself(ring)) return { ok: false, fault: 'crossing' };

    const areaAcres = sphericalAreaSquareMetres(ring) / SQUARE_METRES_PER_ACRE;
    if (areaAcres < MIN_AREA_ACRES) return { ok: false, fault: 'area_small' };
    if (areaAcres > MAX_AREA_ACRES) return { ok: false, fault: 'area_large' };

    return { ok: true, measurement: { ring, areaAcres: roundTo(areaAcres, 4), centre: centreOf(ring) } };
}
