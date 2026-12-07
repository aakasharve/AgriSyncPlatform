// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026) - the Home money card's "या आठवड्यात" runs Monday to today,
// like the हजेरी week.
import { describe, expect, it } from 'vitest';
import { getWeekStartKey } from '../DateKeyService';

describe('getWeekStartKey', () => {
    it.each([
        ['2026-12-07', '2026-12-07'], // Monday is its own week start
        ['2026-12-09', '2026-12-07'], // Wednesday
        ['2026-12-13', '2026-12-07'], // Sunday still belongs to Monday's week
        ['2027-01-02', '2026-12-28'], // across a month and a year
    ])('%s -> %s', (day, monday) => {
        expect(getWeekStartKey(day)).toBe(monday);
    });
});
