/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G8, D-205; doctrine P4, P7, P10) - a saved record moved to another day or other plots keeps
 * his words and quantities, and drops what was worked out for the old day or old plots until the server says it again.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../infrastructure/sync/MutationQueue', () => ({ mutationQueue: { enqueue: vi.fn() } }));
vi.mock('../../../features/logs/components/correction/correctionCapabilities', () => ({ canQueueLabourCountOffline: () => false }));
vi.mock('../../../features/logs/services/logSyncMutationService', () => ({
    resolveLogFarmId: vi.fn(async () => 'farm-1'),
    wholeOrOmitted: (value: number | undefined) => value,
    finiteOrOmitted: (value: number | undefined) => value,
}));

import { updateLog } from '../UpdateLog';
import type { DailyLog } from '../../../domain/types/log.types';
import type { WeatherStamp } from '../../../domain/types/weather.types';
import type { FarmerProfile } from '../../../domain/types/farm.types';
import type { LogsRepository } from '../../ports';

const stamp = { id: 'w', timestampLocal: 'x', timestampProvider: '2026-11-20T04:00:00Z', provider: 'tomorrow.io', tempC: 27 } as unknown as WeatherStamp;
const selection = (ids: string[]) => ({ selection: [{ cropId: 'c', cropName: 'द्राक्ष', selectedPlotIds: ids, selectedPlotNames: ids }] });

const shared = (): DailyLog => ({
    id: 'log-1', date: '2026-11-20', context: selection(['a', 'b']), dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [],
    inputs: [], machinery: [], weatherStamp: stamp, phaseAtLogTime: 'CROP_CYCLE', dayNumberAtLogTime: 12, sharedPlotCount: 2,
    plotEntries: [{ plotId: 'a', recordDate: '2026-11-20', derivedAtUtc: 'x' }],
    financialSummary: { totalLabourCost: 0, totalInputCost: 0, totalMachineryCost: 0, grandTotal: 500 },
} as unknown as DailyLog);

let saved: DailyLog | undefined;
async function change(updates: Partial<DailyLog>): Promise<DailyLog> {
    const repo = { getById: vi.fn(async () => shared()), save: vi.fn(async (log: DailyLog) => { saved = log; }) } as unknown as LogsRepository;
    const result = await updateLog({ logId: 'log-1', updatedData: updates, actorId: 'u', reason: 'x' }, repo, { activeOperatorId: 'u' } as unknown as FarmerProfile);
    expect(result.success).toBe(true);
    return saved!;
}

beforeEach(() => { saved = undefined; });

describe('a saved record that is moved', () => {
    it('to another day: today\'s weather, phase and the old day\'s per-plot rows are dropped; the plot count stays', async () => {
        const log = await change({ date: '2026-11-18' });
        expect(log).not.toHaveProperty('weatherStamp');
        expect(log).not.toHaveProperty('phaseAtLogTime');
        expect(log).not.toHaveProperty('dayNumberAtLogTime');
        expect(log).not.toHaveProperty('plotEntries');
        expect(log.sharedPlotCount).toBe(2);
        expect(log.financialSummary?.grandTotal).toBe(500);
    });

    it('to other plots: the old plots\' rows and count are dropped; the day\'s weather stays', async () => {
        const log = await change({ context: selection(['c']) });
        expect(log).not.toHaveProperty('plotEntries');
        expect(log).not.toHaveProperty('sharedPlotCount');
        expect(log).not.toHaveProperty('phaseAtLogTime');
        expect(log.weatherStamp).toEqual(stamp);
    });

    it('a change that moves nothing keeps everything', async () => {
        const log = await change({ cropActivities: [], context: selection(['b', 'a']) });
        expect(log.plotEntries).toHaveLength(1);
        expect(log.sharedPlotCount).toBe(2);
        expect(log.weatherStamp).toEqual(stamp);
        expect(log.dayNumberAtLogTime).toBe(12);
    });
});
