/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G8; doctrine P4, P10) - a record filled for a past day is never saved with today's weather.
 * `confirmAndSave` is the one write boundary: what it leaves on the record is what is stored and what is queued.
 */
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';

import { LogCommandServiceImpl } from '../LogCommandService';
import { getDateKey } from '../../../core/domain/services/DateKeyService';
import type { LogsRepository } from '../../ports';
import type { DailyLog, WeatherStamp } from '../../../types';

const stampNow = (): WeatherStamp => ({
    id: 'w', timestampLocal: new Date().toISOString(), timestampProvider: new Date().toISOString(), provider: 'tomorrow.io', tempC: 27,
    humidity: 60, windKph: 4, precipMm: 0, cloudCoverPct: 10, conditionText: 'Clear', iconCode: 'clear_day', rainProbNext6h: 0,
});

const record = (id: string, date: string): DailyLog => ({
    id, date, context: { selection: [] }, dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [],
    weatherStamp: stampNow(),
    financialSummary: { totalLabourCost: 0, totalInputCost: 0, totalMachineryCost: 0, grandTotal: 0 },
} as unknown as DailyLog);

describe('the one write boundary keeps only the weather of the record\'s own day', () => {
    it('a record dated before today is stored, and handed on to the queue, with no weather', async () => {
        const saved: DailyLog[] = [];
        const repo = { batchSave: vi.fn(async (logs: DailyLog[]) => { saved.push(...logs); }), getAll: vi.fn(async () => []) } as unknown as LogsRepository;
        const logs = [record('past', '2026-01-05'), record('today', getDateKey())];

        await new LogCommandServiceImpl(repo).confirmAndSave(logs);

        expect(saved.map(l => [l.id, l.weatherStamp !== undefined])).toEqual([['past', false], ['today', true]]);
        expect(logs[0].weatherStamp).toBeUndefined(); // the same array goes on to enqueueLogsForSync
    });
});
