/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G8; doctrine P1, P4) - a record carries weather only of ITS OWN day, read on the farm's
 * (India) calendar. The phone can only read the weather of now.
 */
import { describe, expect, it } from 'vitest';

import { dropWeatherOfAnotherDay, weatherOfRecordDay } from '../recordWeather';
import { buildWeatherStampPayload } from '../../../../features/logs/services/weatherStampPayload';
import type { DailyLog, WeatherStamp } from '../../../../types';

const stamp = (timestampProvider: string): WeatherStamp => ({
    id: 'w', timestampLocal: timestampProvider, timestampProvider, provider: 'tomorrow.io', tempC: 27, humidity: 60, windKph: 4,
    precipMm: 0, cloudCoverPct: 10, conditionText: 'Clear', iconCode: 'clear_day', rainProbNext6h: 0,
});

describe('the weather of a record\'s own day', () => {
    it('is judged on the farm\'s calendar: 20:00 UTC on the 19th is the 20th in India', () => {
        const night = stamp('2026-11-19T20:00:00Z');
        expect(weatherOfRecordDay(night, '2026-11-20')).toBe(night);
        expect(weatherOfRecordDay(night, '2026-11-19')).toBeUndefined();
    });

    it('a reading with no readable time is of no day (never assumed to be today\'s)', () => {
        const today = new Date().toISOString().slice(0, 10);
        expect(weatherOfRecordDay(stamp(''), today)).toBeUndefined();
        expect(weatherOfRecordDay(stamp('not a time'), today)).toBeUndefined();
        expect(weatherOfRecordDay(undefined, today)).toBeUndefined();
    });

    it('is taken off a record of another day, in place; a record of that day keeps it', () => {
        const past = { date: '2026-11-18', weatherStamp: stamp('2026-11-20T04:00:00Z') } as DailyLog;
        const same = { date: '2026-11-20', weatherStamp: stamp('2026-11-20T04:00:00Z') } as DailyLog;
        dropWeatherOfAnotherDay([past, same]);
        expect(past).not.toHaveProperty('weatherStamp');
        expect(same.weatherStamp).toBeDefined();
    });

    it('never goes to the server on a record of another day', () => {
        const today = stamp('2026-11-20T04:00:00Z');
        expect(buildWeatherStampPayload(today, '2026-11-20')).toMatchObject({ tempC: 27 });
        expect(buildWeatherStampPayload(today, '2026-11-18')).toBeUndefined();
    });
});
