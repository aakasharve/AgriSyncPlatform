/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 * One corner from several GPS readings, and the refusal when the phone is too unsure.
 */
import { describe, expect, it } from 'vitest';
import { ACCURATE_CORNER_METRES, MAX_CORNER_ACCURACY_METRES, accuracyRangeOf, combineReadings, cornerAccuracyWord, type PositionReading } from '../cornerReadings';

const T = Date.UTC(2026, 11, 7, 4, 0, 0);
const reading = (lat: number, accuracyMeters: number, offsetMs = 0): PositionReading =>
    ({ lat, lng: 74, accuracyMeters, timestampMs: T + offsetMs });

describe('combineReadings', () => {
    it('lets the better reading weigh more', () => {
        const result = combineReadings([reading(20.0, 5), reading(20.0001, 10, 1000)]);
        if (result.ok === false) throw new Error(result.reason);
        // weights 1/25 and 1/100: four parts of the first, one of the second.
        expect(result.corner.lat).toBeCloseTo(20.00002, 7);
        expect(result.corner.accuracyMeters).toBe(6);
        expect(result.corner.capturedAtUtc).toBe(new Date(T + 1000).toISOString());
        expect(result.readingsUsed).toBe(2);
    });

    it('never claims better than the best single reading', () => {
        const result = combineReadings([reading(20, 8), reading(20, 8, 1), reading(20, 8, 2), reading(20, 8, 3)]);
        if (result.ok === false) throw new Error(result.reason);
        expect(result.corner.accuracyMeters).toBe(8);
    });

    it('leaves out readings worse than 20 m and accepts exactly 20 m', () => {
        const result = combineReadings([reading(20.0, 20), reading(21.0, 21, 1)]);
        if (result.ok === false) throw new Error(result.reason);
        expect(result.corner.lat).toBe(20);
        expect(result.readingsUsed).toBe(1);
    });

    it('refuses when every reading is worse than 20 m, and says how bad the best one was', () => {
        expect(combineReadings([reading(20, 42), reading(20, 25, 1)]))
            .toEqual({ ok: false, reason: 'poor_accuracy', bestAccuracyMeters: 25 });
    });

    it('refuses when there is no real reading', () => {
        expect(combineReadings([])).toEqual({ ok: false, reason: 'no_reading' });
        expect(combineReadings([{ lat: 0, lng: 0, accuracyMeters: 3, timestampMs: T }])).toEqual({ ok: false, reason: 'no_reading' });
    });

    it('counts the same fix once', () => {
        const same = reading(20, 5);
        const result = combineReadings([same, { ...same }]);
        if (result.ok === false) throw new Error(result.reason);
        expect(result.readingsUsed).toBe(1);
    });
});

describe('accuracyRangeOf', () => {
    const corner = (accuracyMeters: number | null) => ({ lat: 20, lng: 74, accuracyMeters, capturedAtUtc: null });

    it('gives the best and the worst corner, or nothing for a drawn boundary', () => {
        expect(accuracyRangeOf([corner(4), corner(11.5), corner(null)])).toEqual({ bestMeters: 4, worstMeters: 11.5 });
        expect(accuracyRangeOf([corner(null), corner(null)])).toBeNull();
    });
});

describe('cornerAccuracyWord (R18 W9.2)', () => {
    it('reads the whole metres the screen shows: up to 8 accurate, 9 to 20 a little less, over 20 refused', () => {
        expect(ACCURATE_CORNER_METRES).toBe(8);
        expect(MAX_CORNER_ACCURACY_METRES).toBe(20);
        expect(cornerAccuracyWord(3)).toBe('accurate');
        expect(cornerAccuracyWord(8)).toBe('accurate');
        // 8.4 m is shown as 9 m (rounded up), so it must not be called accurate.
        expect(cornerAccuracyWord(8.4)).toBe('lessAccurate');
        expect(cornerAccuracyWord(15)).toBe('lessAccurate');
        expect(cornerAccuracyWord(20)).toBe('lessAccurate');
        expect(cornerAccuracyWord(20.1)).toBe('refused');
        expect(cornerAccuracyWord(25)).toBe('refused');
        expect(cornerAccuracyWord(Number.NaN)).toBe('refused');
    });
});
