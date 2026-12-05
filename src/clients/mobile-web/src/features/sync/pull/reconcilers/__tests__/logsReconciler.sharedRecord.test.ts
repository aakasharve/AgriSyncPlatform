/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; doctrine P1, P3, P4, P7) - one record over several plots comes down with
 * the server's row for each plot, how many plots it covers and the weather of its day. The phone keeps them as sent:
 * an absent key states nothing, `[]` states "none", a null part stays absent. Nothing is filled in.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { VersionRegistry } from '../../../../../core/contracts/VersionRegistry';
import type { DailyLog, WeatherStamp } from '../../../../../types';
import type { DailyLogDto, SyncPullResponse } from '../../../../../infrastructure/api/dtos';
import type { DailyLogPlotEntryDto, PulledWeatherStampDto } from '../../../../../infrastructure/api/sharedRecordDtos';
import { getDatabase, resetDatabase, type AgriLogDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { reconcileLogs } from '../logsReconciler';
import type { PlotLookupEntry } from '../profileAndCropsReconciler';

const A = 'plot-a';
const B = 'plot-b';
const DAY = '2026-11-20';
const LOG = 'log-shared';

const lookup = new Map<string, PlotLookupEntry>([
    [A, { cropId: 'crop-1', cropName: 'द्राक्ष', plotName: 'द्राक्ष 1' }],
    [B, { cropId: 'crop-2', cropName: 'ऊस', plotName: 'ऊस 1' }],
]);

const rowA: DailyLogPlotEntryDto = {
    plotId: A, cropCycleId: 'cycle-a', cropName: 'द्राक्ष', dayZeroDate: '2026-10-01', dayZeroSource: 'schedule',
    scheduleTemplateId: 'template-1', dayOfSeason: 50, stageName: 'फुलोरा',
    scheduleChecks: [{ taskId: 'task-1', outcome: 'Late', scheduleSubscriptionId: 'sub-1', prescribedTaskId: 'step-1', deltaDays: 2 }],
    derivedAtUtc: '2026-11-20T05:00:00Z',
};
const rowB: DailyLogPlotEntryDto = {
    plotId: B, cropCycleId: null, cropName: null, dayZeroDate: null, dayZeroSource: null, scheduleTemplateId: null,
    dayOfSeason: null, stageName: null, scheduleChecks: null, derivedAtUtc: '2026-11-20T05:00:00Z',
};

const stamp: PulledWeatherStampDto = {
    id: 'ws-server', plotId: null, timestampLocal: '2026-11-20T09:30:00+05:30', timestampProvider: '2026-11-20T04:00:00Z',
    provider: 'tomorrow.io', tempC: 27, humidity: 60, windKph: 6, precipMm: 0, cloudCoverPct: 10, conditionText: 'Clear',
    iconCode: 'clear_day', rainProbNext6h: 0, windGustKph: null, soilMoistureVolumetric0To10: null, uvIndex: null, alerts: null,
};

const dto = (over: Partial<DailyLogDto> = {}): DailyLogDto => ({
    id: LOG, farmId: 'farm-1', scope: 'MultiPlot', plotIds: [A, B], plotId: null, cropCycleId: null, operatorUserId: 'user-1',
    logDate: DAY, createdAtUtc: '2026-11-20T04:00:00.000Z', modifiedAtUtc: '2026-11-20T06:00:00.000Z', tasks: [], verificationEvents: [],
    ...over,
});

const pullOf = (log: DailyLogDto): SyncPullResponse => ({
    serverTimeUtc: '2026-11-20T06:00:00.000Z', nextCursorUtc: '2026-11-20T06:00:00.000Z', farms: [], plots: [], cropCycles: [],
    dailyLogs: [log], attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [], priceConfigs: [],
    plannedActivities: [], auditEvents: [],
});

const held: WeatherStamp = {
    id: 'ws-phone', timestampLocal: '2026-11-20T08:00:00+05:30', timestampProvider: '2026-11-20T02:30:00.000Z', provider: 'tomorrow.io',
    tempC: 22, humidity: 80, windKph: 2, precipMm: 0, cloudCoverPct: 90, conditionText: 'Fog', iconCode: 'fog', rainProbNext6h: 0,
};

let db: AgriLogDatabase;

async function seed(over: Partial<DailyLog>) {
    const log = {
        id: LOG, date: DAY, context: { selection: [] }, dayOutcome: 'WORK_RECORDED',
        cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [],
        financialSummary: { totalLabourCost: 0, totalInputCost: 0, totalMachineryCost: 0, grandTotal: 0 },
        ...over,
    } as DailyLog;
    await db.logs.put({ id: LOG, schemaVersion: VersionRegistry.DB_SCHEMA_VERSION, log, date: log.date, isDeleted: 0 });
}

async function pull(over: Partial<DailyLogDto> = {}): Promise<DailyLog> {
    await reconcileLogs(db, pullOf(dto(over)), lookup, new Set());
    return (await db.logs.get(LOG))!.log;
}

beforeEach(async () => {
    await getDatabase().delete();
    await resetDatabase();
    db = getDatabase();
});

describe('a record over several plots comes down with each plot\'s own row (D-205)', () => {
    it('keeps the server\'s rows on the record, with the day they were sent for; a null part stays absent', async () => {
        const log = await pull({ sharedPlotCount: 2, plotEntries: [rowA, rowB] });

        expect(log.sharedPlotCount).toBe(2);
        expect(log.plotEntries).toStrictEqual([
            {
                plotId: A, recordDate: DAY, cropCycleId: 'cycle-a', cropName: 'द्राक्ष', dayZeroDate: '2026-10-01', dayZeroSource: 'schedule',
                scheduleTemplateId: 'template-1', dayOfSeason: 50, stageName: 'फुलोरा',
                scheduleChecks: [{ taskId: 'task-1', outcome: 'Late', scheduleSubscriptionId: 'sub-1', prescribedTaskId: 'step-1', deltaDays: 2 }],
                derivedAtUtc: '2026-11-20T05:00:00Z',
            },
            { plotId: B, recordDate: DAY, derivedAtUtc: '2026-11-20T05:00:00Z' },
        ]);
    });

    it('keeps, on each check, the words of the work line it is about; a check whose line was not sent has none', async () => {
        const log = await pull({
            sharedPlotCount: 2,
            tasks: [{ id: 'TASK-1', activityType: 'Spraying', occurredAtUtc: '2026-11-20T04:00:00Z' }],
            plotEntries: [{ ...rowA, scheduleChecks: [{ taskId: 'task-1', outcome: 'OnTime' }, { taskId: 'task-gone', outcome: 'OnTime' }] }],
        });
        expect(log.plotEntries![0].scheduleChecks).toStrictEqual([
            { taskId: 'task-1', outcome: 'OnTime', workLine: 'Spraying' },
            { taskId: 'task-gone', outcome: 'OnTime' },
        ]);
    });

    it('a person sent only one of the plots still hears that the record covers three', async () => {
        const log = await pull({ plotIds: [A], sharedPlotCount: 3, plotEntries: [rowA] });
        expect(log.sharedPlotCount).toBe(3);
        expect(log.context.selection.flatMap(s => s.selectedPlotIds)).toEqual([A]);
    });

    it('a server that sends neither adds nothing', async () => {
        const log = await pull();
        expect(log.plotEntries).toBeUndefined();
        expect(log.sharedPlotCount).toBeUndefined();
    });

    it('silence keeps the rows this phone holds; an empty list replaces them', async () => {
        const rows = [{ plotId: A, recordDate: DAY, cropName: 'द्राक्ष', derivedAtUtc: 'x' }];
        await seed({ plotEntries: rows, sharedPlotCount: 2 });
        expect((await pull()).plotEntries).toEqual(rows);
        expect((await pull({ modifiedAtUtc: '2026-11-20T07:00:00.000Z', plotEntries: [] })).plotEntries).toEqual([]);
    });

    it('a count the server no longer states is not kept', async () => {
        await seed({ sharedPlotCount: 2 });
        const log = await pull({ scope: 'Plot', plotIds: [A], plotId: A, cropCycleId: 'cycle-a' });
        expect(log.sharedPlotCount).toBeUndefined();
    });
});

describe('the pulled record keeps the server\'s weather of its day', () => {
    it('keeps the stamp as sent', async () => {
        const log = await pull({ weatherStamp: stamp });
        expect(log.weatherStamp).toStrictEqual({
            id: 'ws-server', timestampLocal: '2026-11-20T09:30:00+05:30', timestampProvider: '2026-11-20T04:00:00Z', provider: 'tomorrow.io',
            tempC: 27, humidity: 60, windKph: 6, precipMm: 0, cloudCoverPct: 10, conditionText: 'Clear', iconCode: 'clear_day', rainProbNext6h: 0,
        });
    });

    it('the server\'s stamp stands over the one the phone held; silence keeps the phone\'s', async () => {
        await seed({ weatherStamp: held });
        expect((await pull()).weatherStamp).toEqual(held);
        expect((await pull({ modifiedAtUtc: '2026-11-20T07:00:00.000Z', weatherStamp: stamp })).weatherStamp?.id).toBe('ws-server');
    });

    it('a reading from a made-up or unknown provider is not kept', async () => {
        expect((await pull({ weatherStamp: { ...stamp, provider: 'mock' } })).weatherStamp).toBeUndefined();
        expect((await pull({ modifiedAtUtc: '2026-11-20T07:00:00.000Z', weatherStamp: { ...stamp, provider: 'guess' } })).weatherStamp).toBeUndefined();
    });
});
