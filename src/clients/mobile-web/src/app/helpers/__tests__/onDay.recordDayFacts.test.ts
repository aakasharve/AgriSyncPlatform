/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G8; doctrine P4) - "त्या दिवसाचं काम सांगा": a record put on another day takes none of what
 * was worked out for today with it (today's weather, today's crop phase and day number).
 */
import { describe, expect, it } from 'vitest';

import { onDay } from '../onDay';
import type { DailyLog, WeatherStamp } from '../../../types';

const stamp: WeatherStamp = {
    id: 'w', timestampLocal: '2026-01-07T09:00:00+05:30', timestampProvider: '2026-01-07T03:30:00Z', provider: 'tomorrow.io', tempC: 27,
    humidity: 60, windKph: 4, precipMm: 0, cloudCoverPct: 10, conditionText: 'Clear', iconCode: 'clear_day', rainProbNext6h: 0,
};
const built = (): DailyLog => ({
    id: 'log', date: '2026-01-07', context: { selection: [] }, weatherStamp: stamp, phaseAtLogTime: 'CROP_CYCLE', dayNumberAtLogTime: 40,
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [],
} as unknown as DailyLog);

describe('a record put on the day he chose', () => {
    it('drops the weather, phase and day number worked out for another day', () => {
        const moved = onDay(built(), '2026-01-05');
        expect(moved.date).toBe('2026-01-05');
        expect(moved).not.toHaveProperty('weatherStamp');
        expect(moved).not.toHaveProperty('phaseAtLogTime');
        expect(moved).not.toHaveProperty('dayNumberAtLogTime');
    });

    it('keeps weather that was really read on that day', () => {
        const filed = { ...built(), date: '2026-01-08' };
        expect(onDay(filed, '2026-01-07').weatherStamp).toEqual(stamp);
    });

    it('is the same record when the day does not change', () => {
        const log = built();
        expect(onDay(log, '2026-01-07')).toBe(log);
    });
});
