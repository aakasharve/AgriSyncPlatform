/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 * The area, the centre and the self-crossing check the farmer sees before saving.
 */
import { describe, expect, it } from 'vitest';
import {
    EARTH_RADIUS_METRES, MAX_CORNERS, areaAcresOf, crossesItself, gunthaOfAcres, measureBoundary, openRing,
    sphericalAreaSquareMetres, type LatLng,
} from '../boundaryGeometry';

const LAT = 20;
const LNG = 74;
const METRE_LAT = 180 / (Math.PI * EARTH_RADIUS_METRES);
const METRE_LNG = METRE_LAT / Math.cos((LAT * Math.PI) / 180);

/** A corner so many metres east and north of the field's first corner. */
const at = (east: number, north: number): LatLng => ({ lat: LAT + north * METRE_LAT, lng: LNG + east * METRE_LNG });
const square = (side: number): LatLng[] => [at(0, 0), at(side, 0), at(side, side), at(0, side)];

describe('area', () => {
    it('measures a 100 m square as one hectare on the sphere of radius 6378137 m', () => {
        expect(Math.abs(sphericalAreaSquareMetres(square(100)) - 10_000)).toBeLessThan(2);
        expect(areaAcresOf(square(100))).toBeCloseTo(2.471, 2);
    });

    it('does not depend on the direction walked or on the first corner being repeated at the end', () => {
        const ring = square(100);
        const expected = areaAcresOf(ring);
        expect(areaAcresOf([...ring].reverse())).toBeCloseTo(expected, 9);
        expect(areaAcresOf([...ring, ring[0]])).toBeCloseTo(expected, 9);
    });

    it('is zero for fewer than three corners', () => {
        expect(sphericalAreaSquareMetres([at(0, 0), at(10, 0)])).toBe(0);
    });

    it('counts 40 guntha to the acre', () => {
        expect(gunthaOfAcres(1.25)).toBe(50);
    });
});

describe('a ring that crosses itself', () => {
    it('is seen in a bow-tie and not in a square or an L-shaped field', () => {
        expect(crossesItself([at(0, 0), at(100, 100), at(100, 0), at(0, 100)])).toBe(true);
        expect(crossesItself(square(100))).toBe(false);
        expect(crossesItself([at(0, 0), at(100, 0), at(100, 40), at(40, 40), at(40, 100), at(0, 100)])).toBe(false);
    });

    it('is seen when a line runs back over the one before it', () => {
        expect(crossesItself([at(0, 0), at(100, 0), at(50, 0), at(50, 100)])).toBe(true);
    });

    it('is not claimed for corners taken along a straight bund', () => {
        expect(crossesItself([at(0, 0), at(30, 0), at(70, 0), at(100, 0), at(100, 100), at(0, 100)])).toBe(false);
    });
});

describe('measureBoundary', () => {
    const faultOf = (points: LatLng[]) => {
        const result = measureBoundary(points);
        return result.ok === false ? result.fault : 'ok';
    };

    it('gives the area, the open ring and the middle of the ground', () => {
        const result = measureBoundary([...square(100), at(0, 0)]);
        if (result.ok === false) throw new Error(result.fault);
        expect(result.measurement.ring).toHaveLength(4);
        expect(result.measurement.areaAcres).toBeCloseTo(2.471, 2);
        expect(result.measurement.centre.lat).toBeCloseTo(at(50, 50).lat, 5);
        expect(result.measurement.centre.lng).toBeCloseTo(at(50, 50).lng, 5);
    });

    it('takes the middle of the ground, not the average of the corners', () => {
        const crowded = [at(0, 0), at(20, 0), at(40, 0), at(60, 0), at(80, 0), at(100, 0), at(100, 100), at(0, 100)];
        const result = measureBoundary(crowded);
        if (result.ok === false) throw new Error(result.fault);
        expect(result.measurement.centre.lat).toBeCloseTo(at(50, 50).lat, 5);
    });

    it('refuses with the reason', () => {
        expect(faultOf([at(0, 0), at(100, 0)])).toBe('points');
        expect(faultOf([at(0, 0), at(0, 0), at(100, 0), at(100, 0)])).toBe('points');
        expect(faultOf(Array.from({ length: MAX_CORNERS + 1 }, (_, i) => at(i, i * i)))).toBe('points');
        expect(faultOf([{ lat: 0, lng: 0 }, at(100, 0), at(100, 100)])).toBe('position');
        expect(faultOf([{ lat: 95, lng: LNG }, at(100, 0), at(100, 100)])).toBe('position');
        expect(faultOf([at(0, 0), at(100, 100), at(100, 0), at(0, 100)])).toBe('crossing');
        expect(faultOf(square(3))).toBe('area_small');
        expect(faultOf(square(5_000))).toBe('area_large');
    });

    it('treats a corner taken twice in a row as one corner', () => {
        expect(openRing([at(0, 0), at(0, 0), at(10, 0), at(10, 10), at(0, 0)])).toHaveLength(3);
    });
});
