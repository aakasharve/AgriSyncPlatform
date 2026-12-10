// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) — "added later, from what" goes the whole way:
 *
 *   save  — the real `LogCommandServiceImpl.createFromVoice`, then `asAutoSaved` (every record of that recording is marked);
 *   send  — `contentForCreate`, checked by the real contract schema (a record of labour alone still carries the mark);
 *   pull  — the real `reconcileLogs` fed the document the server stored, then a silent pull.
 *
 * A record that was not added later carries no key.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));

import { LogCommandServiceImpl } from '../../../../application/services/LogCommandService';
import { asAutoSaved } from '../../../../app/helpers/autoSavedVoiceLog';
import { addedFromOf } from '../../../../domain/logs/addedFrom';
import { contentForCreate } from '../logContentPayload';
import { reconcileLogs } from '../../../sync/pull/reconcilers/logsReconciler';
import { LogContentSchema } from '../../../../../../../../sync-contract/schemas/payloads/_log_content.zod';
import type { LogsRepository } from '../../../../application/ports';
import type { AgriLogDatabase, DexieLogRecord } from '../../../../infrastructure/storage/DexieDatabase';
import type { DailyLogDto, SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import type { AgriLogResponse, CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../../types';

const CROP = 'crop-grapes';
/** spec: plr-d10 pilot APK day (lane B2) - a plot with no boundary of its own is pending and a spoken record on it is not written (`boundaryPending.ts`); these plots have been walked. */
const MEASURED = {
    boundary: [{ lat: 19, lng: 73 }, { lat: 19, lng: 73.001 }, { lat: 19.001, lng: 73.001 }],
    center: { lat: 19.0003, lng: 73.0007 }, calculatedAreaAcres: 1, drawnAt: '2026-08-01T00:00:00Z', source: 'gps_walk' as const,
};

const grapes = { id: CROP, name: 'Grapes', plots: [{ id: 'plot-a', name: 'Plot A', geoData: MEASURED }, { id: 'plot-b', name: 'Plot B', geoData: MEASURED }] } as unknown as CropProfile;
const owner = { activeOperatorId: 'owner' } as unknown as FarmerProfile;
const twoPlots = { selectedPlotIds: ['plot-a', 'plot-b'], selectedCropIds: [CROP], mode: 'multi', applyPolicy: 'SHARED' } as unknown as LogScope;
const onePlot = { selectedPlotIds: ['plot-a'], selectedCropIds: [CROP], mode: 'single', applyPolicy: 'SHARED' } as unknown as LogScope;

const response = (over: Partial<AgriLogResponse> = {}): AgriLogResponse => ({
    summary: '', dayOutcome: 'WORK_RECORDED',
    cropActivities: [{ id: 'act-1', title: 'छाटणी', status: 'completed', sourceText: 'छाटणी केली' }],
    irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [],
    fullTranscript: 'आज छाटणी केली', missingSegments: [],
    ...over,
} as unknown as AgriLogResponse);

const service = () => new LogCommandServiceImpl({} as LogsRepository);
const FROM = { kind: 'part', part: 'labour' } as const;

let store: Map<string, DexieLogRecord>;
let db: AgriLogDatabase;
const run = (dtos: DailyLogDto[]) => reconcileLogs(db, { dailyLogs: dtos } as unknown as SyncPullResponse, new Map(), new Set());
const dtoOf = (log: DailyLog, document?: Record<string, unknown>): DailyLogDto => ({
    id: log.id, farmId: 'farm-1', plotId: 'plot-a', cropCycleId: 'cycle-1', operatorUserId: 'owner', logDate: log.date,
    createdAtUtc: '2026-12-08T04:00:00.000Z', modifiedAtUtc: '2026-12-08T05:00:00.000Z', tasks: [], verificationEvents: [],
    ...(document && { content: { version: 1, schema: 1, document }, contentVersion: 1 }),
} as DailyLogDto);
const contentOf = (log: DailyLog) => (contentForCreate(log) as { content: Record<string, unknown> }).content;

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
    it('takes the three sources, and a part only for "part"', () => {
        expect(addedFromOf({ kind: 'question' })).toEqual({ kind: 'question' });
        expect(addedFromOf({ kind: 'more' })).toEqual({ kind: 'more' });
        expect(addedFromOf(FROM)).toEqual(FROM);
        expect(addedFromOf({ kind: 'question', part: 'labour', other: 1 })).toEqual({ kind: 'question' });
    });

    it('anything else is no mark, and never throws (it is never guessed)', () => {
        for (const junk of [undefined, null, 'question', 7, [], {}, { kind: 'later' }, { kind: 'part' }, { kind: 'part', part: 'money' }]) {
            expect(addedFromOf(junk), JSON.stringify(junk)).toBeUndefined();
        }
    });
});

describe('save, send, pull', () => {
    it('every record that recording wrote is marked; a recording that was not added later is not', async () => {
        const created = await service().createFromVoice(response(), twoPlots, [grapes], owner);
        const two = [...created, { ...created[0], id: 'second-record' }];
        const marked = asAutoSaved(two, { autoSavedFromVoice: true, addedFrom: FROM });
        expect(marked.map(l => l.addedFrom)).toEqual([FROM, FROM]);

        const plain = asAutoSaved(created, { autoSavedFromVoice: true });
        expect(plain.every(l => l.addedFrom === undefined)).toBe(true);
        expect('addedFrom' in contentOf(plain[0])).toBe(false);
    });

    it('send → pull → silent pull: sent beside the buckets, read back, never dropped', async () => {
        const [log] = asAutoSaved(await service().createFromVoice(response(), onePlot, [grapes], owner), { autoSavedFromVoice: true, addedFrom: FROM });
        const content = contentOf(log);
        expect(content.addedFrom).toEqual(FROM);
        expect(LogContentSchema.safeParse(content).success).toBe(true);

        await run([dtoOf(log, content)]); // a second phone: nothing local
        expect(store.get(log.id)!.log.addedFrom).toEqual(FROM);
        await run([dtoOf(log)]); // a response that states no details never erases it
        expect(store.get(log.id)!.log.addedFrom).toEqual(FROM);
    });

    it('the contract refuses the same shapes the server refuses', () => {
        const check = (addedFrom: unknown) => LogContentSchema.safeParse({ schema: 1, addedFrom }).success;
        expect(check({ kind: 'question' })).toBe(true);
        expect(check({ kind: 'more' })).toBe(true);
        expect(check(FROM)).toBe(true);
        expect(check({ kind: 'part' })).toBe(false);
        expect(check({ kind: 'question', part: 'labour' })).toBe(false);
        expect(check({ kind: 'part', part: 'money' })).toBe(false);
        expect(check({ kind: 'later' })).toBe(false);
        expect(check({ kind: 'more', words: 'x' })).toBe(false);
    });
});
