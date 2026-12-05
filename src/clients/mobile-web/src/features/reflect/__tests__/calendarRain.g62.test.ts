/**
 * register G62 (a) - the calendar's rain mark follows the farm weather the records of THAT day carry (their own stamp,
 * observed on their day), not the old single `weatherSnapshot` field (the phone's reading of "now"), which no real
 * record is given: rain went unmarked.
 */
import { describe, expect, it } from 'vitest';
import { buildCalendarDay } from '../overview/calendarModel';
import { selectAll, toViewScope } from '../overview/reflectSelection';
import { CROPS, TODAY, TODAY_KEY, log } from './reflectFixtures';

const all = toViewScope(CROPS, selectAll(CROPS));

const stamp = (over: Record<string, unknown> = {}) => ({
    id: 'w', timestampLocal: `${TODAY_KEY}T09:00:00+05:30`, timestampProvider: `${TODAY_KEY}T03:30:00Z`, provider: 'tomorrow.io',
    tempC: 24, humidity: 90, windKph: 8, precipMm: 6, cloudCoverPct: 95, conditionText: 'Rain', iconCode: 'rain', ...over,
});

const rainyWith = (extra: Record<string, unknown>) => buildCalendarDay({
    date: TODAY, history: [log({ id: 'a', plotIds: ['g1'], ...extra })], crops: CROPS, scope: all, dueTasks: [], today: TODAY,
}).rainy;

describe('G62 - the calendar rain mark', () => {
    it.each(['rain', 'storm'])('marks a day whose record carries the farm weather "%s"', iconCode => {
        expect(rainyWith({ weatherStamp: stamp({ iconCode }) })).toBe(true);
    });

    it('marks it also when the reading is recorded against one plot of the farm', () => {
        expect(rainyWith({ weatherStamp: stamp({ plotId: 'c1' }) })).toBe(true);
    });

    it('does not mark a dry day', () => {
        expect(rainyWith({ weatherStamp: stamp({ iconCode: 'cloudy' }) })).toBe(false);
    });

    it.each([
        ['a made-up reading', { weatherStamp: stamp({ provider: 'mock' }) }],
        ['a reading observed on another day', { weatherStamp: stamp({ timestampProvider: '2026-10-27T03:30:00Z' }) }],
        ['the phone\'s reading of "now" kept on an old record', { weatherSnapshot: { current: { iconCode: 'rain' } } }],
    ])('is not drawn from %s', (_what, extra) => {
        expect(rainyWith(extra)).toBe(false);
    });
});
