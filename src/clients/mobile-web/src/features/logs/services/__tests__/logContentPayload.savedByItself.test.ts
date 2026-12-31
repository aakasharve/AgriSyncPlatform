// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (W3.1, founder D-240 = B) — "saved by itself" goes the whole way, like `addedFrom`:
 *
 *   send — `contentForCreate` writes the mark only when the log holds it, checked by the real contract schema;
 *   pull — the real `reconcileLogs` fed the document the server stored (a second phone), then a silent pull that must not erase it.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));

import { LogCommandServiceImpl } from '../../../../application/services/LogCommandService';
import { savedByItselfAt, savedByItselfOf } from '../../../../domain/logs/savedByItself';
import { contentForCreate } from '../logContentPayload';
import { reconcileLogs } from '../../../sync/pull/reconcilers/logsReconciler';
import { LogContentSchema } from '../../../../../../../../sync-contract/schemas/payloads/_log_content.zod';
import type { LogsRepository } from '../../../../application/ports';
import type { AgriLogDatabase, DexieLogRecord } from '../../../../infrastructure/storage/DexieDatabase';
import type { DailyLogDto, SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import type { AgriLogResponse, CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../../types';

const CROP = 'crop-grapes';
const MEASURED = {
    boundary: [{ lat: 19, lng: 73 }, { lat: 19, lng: 73.001 }, { lat: 19.001, lng: 73.001 }],
    center: { lat: 19.0003, lng: 73.0007 }, calculatedAreaAcres: 1, drawnAt: '2026-08-01T00:00:00Z', source: 'gps_walk' as const,
};
const grapes = { id: CROP, name: 'Grapes', plots: [{ id: 'plot-a', name: 'Plot A', geoData: MEASURED }] } as unknown as CropProfile;
const owner = { activeOperatorId: 'owner' } as unknown as FarmerProfile;
const onePlot = { selectedPlotIds: ['plot-a'], selectedCropIds: [CROP], mode: 'single', applyPolicy: 'SHARED' } as unknown as LogScope;
const response = {
    summary: '', dayOutcome: 'WORK_RECORDED',
    cropActivities: [{ id: 'act-1', title: 'छाटणी', status: 'completed', sourceText: 'छाटणी केली' }],
    irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [],
    fullTranscript: 'आज छाटणी केली', missingSegments: [],
} as unknown as AgriLogResponse;
const MARK = { spokenAtUtc: '2026-12-31T04:45:00.000Z' };

let store: Map<string, DexieLogRecord>;
let db: AgriLogDatabase;
const run = (dtos: DailyLogDto[]) => reconcileLogs(db, { dailyLogs: dtos } as unknown as SyncPullResponse, new Map(), new Set());
const dtoOf = (log: DailyLog, document?: Record<string, unknown>): DailyLogDto => ({
    id: log.id, farmId: 'farm-1', plotId: 'plot-a', cropCycleId: 'cycle-1', operatorUserId: 'mukadam', logDate: log.date,
    createdAtUtc: '2026-12-31T05:00:00.000Z', modifiedAtUtc: '2026-12-31T05:01:00.000Z', tasks: [], verificationEvents: [],
    ...(document && { content: { version: 1, schema: 1, document }, contentVersion: 1 }),
} as DailyLogDto);
const contentOf = (log: DailyLog) => (contentForCreate(log) as { content: Record<string, unknown> }).content;
const made = async () => (await new LogCommandServiceImpl({} as LogsRepository).createFromVoice(response, onePlot, [grapes], owner))[0];

beforeEach(() => {
    store = new Map();
    db = {
        logs: {
            get: async (id: string) => store.get(id),
            put: async (row: DexieLogRecord) => { store.set(row.id, row); },
        },
    } as unknown as AgriLogDatabase;
});

describe('the reader', () => {
    it('takes only the one strict shape, never a guess', () => {
        expect(savedByItselfOf(MARK)).toEqual(MARK);
        for (const junk of [undefined, null, true, 'yes', 1, {}, [], { spokenAtUtc: '2026-12-31T04:45:00' }, { spokenAtUtc: 'x' }, { ...MARK, x: 1 }]) {
            expect(savedByItselfOf(junk), JSON.stringify(junk)).toBeUndefined();
        }
    });

    it('a spoken instant is normalised to UTC with Z; an unreadable one is no mark', () => {
        expect(savedByItselfAt('2026-12-31T10:15:00+05:30')).toEqual({ spokenAtUtc: '2026-12-31T04:45:00.000Z' });
        expect(savedByItselfAt('not a time')).toBeUndefined();
        expect(savedByItselfAt(undefined)).toBeUndefined();
    });
});

describe('send and pull', () => {
    it('the payload writes the mark only when the log holds it, and the contract takes it', async () => {
        const plain = await made();
        expect('savedByItself' in contentOf(plain)).toBe(false);

        const content = contentOf({ ...plain, savedByItself: MARK });
        expect(content.savedByItself).toEqual(MARK);
        expect(LogContentSchema.safeParse(content).success).toBe(true);
    });

    it('another phone reads it from the stored document; a silent pull leaves the phone copy alone', async () => {
        const log = { ...(await made()), savedByItself: MARK };
        await run([dtoOf(log, contentOf(log))]);
        expect(store.get(log.id)!.log.savedByItself).toEqual(MARK);

        await run([dtoOf(log)]); // states no details
        expect(store.get(log.id)!.log.savedByItself).toEqual(MARK);
    });
});
