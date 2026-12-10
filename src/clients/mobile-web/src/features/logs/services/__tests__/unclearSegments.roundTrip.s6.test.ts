// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D12) — THE UNCLEAR PARTS ROUND TRIP,
 * through the real code at every step:
 *
 *   save  — `LogCommandServiceImpl.createFromVoice` over the real `LogFactory` (three plots: the parts land on the ONE record that
 *           carries his words);
 *   send  — `contentForCreate` (what create_daily_log's `content` carries), checked by the real contract schema;
 *   pull  — the real `reconcileLogs` fed the document the server stored (`content.document`), twice, then a silent pull.
 *
 * They are never a task line, a money row or a labour row, and a record with none carries no key.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));

import { LogCommandServiceImpl } from '../../../../application/services/LogCommandService';
import { contentForCreate } from '../logContentPayload';
import { buildTaskPayloads } from '../logTaskPayloads';
import { reconcileLogs } from '../../../sync/pull/reconcilers/logsReconciler';
import { partEntriesOf } from '../../components/voiceResult/resultModel';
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

const PARTS = [
    { id: 'seg_1', rawText: 'तो बांधावरचा प्रकार', reason: 'unknown_vocabulary', confidence: 0.3, userMessage: 'हे कळलं नाही' },
    { rawText: 'मागच्या बाजूचं उद्या बघू', reason: 'ambiguous_verb' },
];

const response = (over: Partial<AgriLogResponse> = {}): AgriLogResponse => ({
    summary: '', dayOutcome: 'WORK_RECORDED',
    cropActivities: [{ id: 'act-1', title: 'छाटणी', status: 'completed', sourceText: 'छाटणी केली' }],
    irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [],
    fullTranscript: 'आज छाटणी केली, तो बांधावरचा प्रकार, मागच्या बाजूचं उद्या बघू',
    missingSegments: [],
    unclearSegments: PARTS,
    ...over,
} as unknown as AgriLogResponse);

const service = () => new LogCommandServiceImpl({} as LogsRepository);
const KEPT = [
    { id: 'seg_1', rawText: 'तो बांधावरचा प्रकार', reason: 'unknown_vocabulary' },
    { id: 'unclear_2', rawText: 'मागच्या बाजूचं उद्या बघू', reason: 'ambiguous_verb' },
];

let store: Map<string, DexieLogRecord>;
let db: AgriLogDatabase;
const run = (dtos: DailyLogDto[]) => reconcileLogs(db, { dailyLogs: dtos } as unknown as SyncPullResponse, new Map(), new Set());
const dtoOf = (log: DailyLog, document?: Record<string, unknown>): DailyLogDto => ({
    id: log.id, farmId: 'farm-1', plotId: 'plot-a', cropCycleId: 'cycle-1', operatorUserId: 'owner', logDate: log.date,
    createdAtUtc: '2026-12-06T04:00:00.000Z', modifiedAtUtc: '2026-12-06T05:00:00.000Z', tasks: [], verificationEvents: [],
    ...(document && { content: { version: 1, schema: 1, document }, contentVersion: 1 }),
} as DailyLogDto);

beforeEach(() => {
    store = new Map();
    db = {
        logs: {
            get: async (id: string) => store.get(id),
            put: async (row: DexieLogRecord) => { store.set(row.id, row); },
        },
    } as unknown as AgriLogDatabase;
});

describe('D12 — the unclear parts are kept with the record, sent, and survive a reload and a second phone', () => {
    it('save: a two-plot talk puts them on the ONE record carrying his words, as {id, rawText, reason} only', async () => {
        const logs = await service().createFromVoice(response(), twoPlots, [grapes], owner);
        const carriers = logs.filter(l => l.unclearSegments);
        expect(carriers).toHaveLength(1);
        expect(carriers[0].fullTranscript).toBeTruthy();
        expect(carriers[0].unclearSegments).toEqual(KEPT);
    });

    it('send → pull → pull again → silent pull: the parts are sent, read back, and never dropped', async () => {
        const [log] = await service().createFromVoice(response(), onePlot, [grapes], owner);

        const outcome = contentForCreate(log);
        expect(outcome.kind).toBe('content');
        const content = (outcome as { content: Record<string, unknown> }).content;
        expect(content.unclearSegments).toEqual(KEPT);
        expect(LogContentSchema.safeParse(content).success).toBe(true);

        // A second phone (nothing local) reads them from the server's stored document.
        await run([dtoOf(log, content)]);
        expect(store.get(log.id)!.log.unclearSegments).toEqual(KEPT);
        // A later pull of the same document keeps them.
        await run([dtoOf(log, content)]);
        expect(store.get(log.id)!.log.unclearSegments).toEqual(KEPT);
        // A response that states no details (verify, add-task, an older server) never erases them.
        await run([dtoOf(log)]);
        expect(store.get(log.id)!.log.unclearSegments).toEqual(KEPT);
    });

    it('a server document WITHOUT them (withheld with his words, or removed) is the server\'s answer: none locally', async () => {
        const [log] = await service().createFromVoice(response(), onePlot, [grapes], owner);
        store.set(log.id, { id: log.id, schemaVersion: 1, date: log.date, isDeleted: 0, log } as DexieLogRecord);
        const { unclearSegments: _gone, ...withoutParts } = (contentForCreate(log) as { content: Record<string, unknown> }).content;
        await run([dtoOf(log, withoutParts)]);
        expect(store.get(log.id)!.log.unclearSegments).toBeUndefined();
    });

    it('they are never a task line, a work part, a money row or a labour row', async () => {
        const [log] = await service().createFromVoice(response(), onePlot, [grapes], owner);
        const lines = JSON.stringify(buildTaskPayloads(log));
        expect(lines).not.toContain('बांधावरचा');
        expect(log.labour).toEqual([]);
        expect(log.financialSummary?.grandTotal ?? 0).toBe(0);
        const entries = partEntriesOf(log);
        expect(entries.map(e => e.part)).toEqual(['crop']);
        expect(JSON.stringify(entries)).not.toContain('बांधावरचा');
    });

    it('P9 — parts that alone would push the document over its 64 KB cap never cost the record its details: the last ones are left off the wire (and lost once the server answers)', async () => {
        const huge = Array.from({ length: 50 }, (_, i) => ({ id: `u${i}`, rawText: 'अ'.repeat(1000), reason: 'unknown' as const }));
        const [log] = await service().createFromVoice(response({ unclearSegments: huge }), onePlot, [grapes], owner);
        expect(log.unclearSegments).toHaveLength(50); // only until the server answers
        const outcome = contentForCreate(log);
        expect(outcome.kind).toBe('content');
        const content = (outcome as { content: { unclearSegments?: Array<{ id: string }>; cropActivities?: unknown[] } }).content;
        expect(content.cropActivities).toHaveLength(1);
        expect(content.unclearSegments!.length).toBeGreaterThan(0);
        expect(content.unclearSegments!.length).toBeLessThan(50);
        expect(content.unclearSegments![0].id).toBe('u0'); // the first parts are the ones kept, in order
        expect(LogContentSchema.safeParse(content).success).toBe(true);

        // Once the server answers with what it stored, its shorter list replaces the phone's: the parts left off are gone.
        store.set(log.id, { id: log.id, schemaVersion: 1, date: log.date, isDeleted: 0, log } as DexieLogRecord);
        await run([dtoOf(log, content as Record<string, unknown>)]);
        expect(store.get(log.id)!.log.unclearSegments).toHaveLength(content.unclearSegments!.length);
    });

    it('a talk with no unclear parts writes no key on the record and none on the wire', async () => {
        const [log] = await service().createFromVoice(response({ unclearSegments: undefined }), onePlot, [grapes], owner);
        expect(Object.prototype.hasOwnProperty.call(log, 'unclearSegments')).toBe(false);
        const content = (contentForCreate(log) as { content: Record<string, unknown> }).content;
        expect(Object.prototype.hasOwnProperty.call(content, 'unclearSegments')).toBe(false);
    });
});
