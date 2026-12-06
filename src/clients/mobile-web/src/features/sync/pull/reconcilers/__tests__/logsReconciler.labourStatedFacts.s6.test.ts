/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov findings D6 + D7) — THE LABOUR FACTS BOTH
 * WAYS, through the real code at both ends:
 *
 *   send  — `buildLabourPayloads` (what create_daily_log carries),
 *   pull  — the real `reconcileLogs` (`mapLabourEngagements` + `resolveLabour`) over the in-memory Dexie double the sibling
 *           reconciler tests use, fed the engagement the server hands back for that row (`LabourEngagementDto`, its keys written
 *           only when set — `LabourEngagementDto.cs`).
 *
 * Rules pinned: once the server has answered, its copy wins (absence included: a withheld phrase is simply absent, no error); a
 * later pull does not drop the keys; a rate of 50 per vine with no wage gives NO wage anywhere and changes no total.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { reconcileLogs } from '../logsReconciler';
import { buildLabourPayloads } from '../../../../logs/services/labourPayloads';
import { partEntriesOf } from '../../../../logs/components/voiceResult/resultModel';
import type { AgriLogDatabase, DexieLogRecord } from '../../../../../infrastructure/storage/DexieDatabase';
import type { DailyLog, LabourEvent } from '../../../../../types';
import type { DailyLogDto, LabourEngagementDto, SyncPullResponse } from '../../../../../infrastructure/api/AgriSyncClient';
import type { LabourItemPayload } from '../../../../../application/usecases/sync/CreateDailyLogCommand';

const LOG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ENG = '11111111-1111-4111-8111-111111111111';

/** What the server hands back for a row it stored from this payload: the stated facts only when set (JsonIgnore WhenWritingNull). */
const echo = (row: LabourItemPayload, over: Partial<LabourEngagementDto> = {}): LabourEngagementDto => ({
    labourAssignmentId: row.labourAssignmentId,
    dailyLogId: LOG_ID,
    engagementType: 'Hired',
    workerCount: row.workerCount ?? null,
    maleCount: row.maleCount ?? null,
    femaleCount: row.femaleCount ?? null,
    wagePerPerson: row.wagePerPerson ?? null,
    contractUnit: null,
    contractQuantity: null,
    totalCost: row.totalCost ?? null,
    durationHours: 8,
    timeBasis: 'Assumed',
    shift: null,
    task: row.task ?? null,
    notes: null,
    workerNames: [],
    createdAtUtc: '2026-12-06T04:00:00.000Z',
    linkedActivityId: null,
    attributedOperators: [],
    ...(row.sourceText !== undefined && { sourceText: row.sourceText }),
    ...(row.provenanceVerified !== undefined && { provenanceVerified: row.provenanceVerified }),
    ...(row.gender !== undefined && { gender: row.gender }),
    ...(row.rate !== undefined && { rate: row.rate }),
    ...(row.rateBasis !== undefined && { rateBasis: row.rateBasis }),
    ...over,
});

const dto = (labour: LabourEngagementDto[]): DailyLogDto => ({
    id: LOG_ID, farmId: 'farm-1', plotId: 'plot-1', cropCycleId: 'cycle-1', operatorUserId: 'user-1',
    logDate: '2026-12-06', createdAtUtc: '2026-12-06T04:00:00.000Z', modifiedAtUtc: '2026-12-06T05:00:00.000Z',
    tasks: [], verificationEvents: [], labour,
} as DailyLogDto);

const TOTALS = { totalLabourCost: 0, totalInputCost: 0, totalMachineryCost: 0, totalActivityExpenses: 0, grandTotal: 0 };

/** A log THIS phone made, with one labour row as the voice parse wrote it. */
const ownLog = (row: Partial<LabourEvent>): DailyLog => ({
    id: LOG_ID,
    date: '2026-12-06',
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'] }] },
    dayOutcome: 'WORK_RECORDED',
    cropActivities: [], irrigation: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [],
    labour: [{ id: 'l1', type: 'HIRED', labourAssignmentId: ENG, ...row }],
    meta: { createdAtISO: '2026-12-06T04:00:00.000Z', appVersion: '1.0.18' },
    financialSummary: { ...TOTALS },
} as unknown as DailyLog);

let store: Map<string, DexieLogRecord>;
let db: AgriLogDatabase;
const seed = (log: DailyLog) => store.set(LOG_ID, { id: LOG_ID, schemaVersion: 1, date: log.date, isDeleted: 0, log } as DexieLogRecord);
const run = (dtos: DailyLogDto[], pending: Set<string> = new Set()) =>
    reconcileLogs(db, { dailyLogs: dtos } as unknown as SyncPullResponse, new Map(), pending);
const written = () => store.get(LOG_ID)!.log;
const row = () => written().labour[0];

beforeEach(() => {
    store = new Map();
    db = {
        logs: {
            get: async (id: string) => store.get(id),
            put: async (record: DexieLogRecord) => { store.set(record.id, record); },
        },
    } as unknown as AgriLogDatabase;
});

describe('D6 — labour facts round trip: sent, read back on pull, kept by a later pull', () => {
    const said = { count: 5, femaleCount: 5, sourceText: 'पाच बायका खुरपणीला होत्या', provenanceVerified: false, gender: 'female' as const };

    it('the keys are sent, read back into the local row, and a second pull does not drop them', async () => {
        const local = ownLog(said);
        const [sent] = buildLabourPayloads(local);
        expect(sent).toMatchObject({ sourceText: said.sourceText, provenanceVerified: false, gender: 'female' });

        seed(local);
        await run([dto([echo(sent)])]);
        expect(row()).toMatchObject({ sourceText: said.sourceText, provenanceVerified: false, gender: 'female', count: 5 });

        await run([dto([echo(sent)])]);
        expect(row()).toMatchObject({ sourceText: said.sourceText, provenanceVerified: false, gender: 'female' });
    });

    it('a CLEAN device (Phone B) gets them from the pull alone', async () => {
        const [sent] = buildLabourPayloads(ownLog(said));
        await run([dto([echo(sent)])]);
        expect(row().sourceText).toBe(said.sourceText);
        expect(row().gender).toBe('female');
    });

    it('a WITHHELD phrase (the key simply absent) is absent locally, without an error; the server copy wins over the local one', async () => {
        const local = ownLog(said);
        const [sent] = buildLabourPayloads(local);
        const { sourceText: _withheld, ...withoutPhrase } = echo(sent);
        seed(local);
        await expect(run([dto([withoutPhrase as LabourEngagementDto])])).resolves.not.toThrow();
        expect(Object.prototype.hasOwnProperty.call(row(), 'sourceText')).toBe(false);
        expect(row().provenanceVerified).toBe(false); // the other facts still came
        // And nothing on the result screen reads a quote that is not there.
        expect(partEntriesOf(written()).find(e => e.part === 'labour')?.quote).toBeUndefined();
    });

    it('an UNSENT local change keeps its own values until the server answers (the pending log is not touched)', async () => {
        const local = ownLog(said);
        seed(local);
        const [sent] = buildLabourPayloads(local);
        await run([dto([echo(sent, { sourceText: 'दुसरं काही' })])], new Set([LOG_ID]));
        expect(row().sourceText).toBe(said.sourceText);
    });

    it('a gender word this phone cannot hold is dropped (not stated), never guessed', async () => {
        const [sent] = buildLabourPayloads(ownLog({ count: 2 }));
        await run([dto([echo(sent, { gender: 'बायका' })])]);
        expect(Object.prototype.hasOwnProperty.call(row(), 'gender')).toBe(false);
    });
});

describe('D7 — a rate is not a wage, on the wire, on the pull and on the screen', () => {
    it('50 per vine with no wage: NO wage is sent, NO wage is read back, no total changes, and the screen shows a rate', async () => {
        const local = ownLog({ count: 4, rate: 50, rateBasis: 'per_vine' });
        const [sent] = buildLabourPayloads(local);
        expect(Object.prototype.hasOwnProperty.call(sent, 'wagePerPerson')).toBe(false);

        seed(local);
        await run([dto([echo(sent)])]);
        await run([dto([echo(sent)])]); // and again: a later pull keeps it a rate
        expect(Object.prototype.hasOwnProperty.call(row(), 'wagePerPerson')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(row(), 'totalCost')).toBe(false);
        expect(row()).toMatchObject({ rate: 50, rateBasis: 'per_vine' });
        expect(written().financialSummary).toEqual(TOTALS);

        const money = partEntriesOf(written()).filter(e => e.part === 'expense').map(e => e.value).join(' | ');
        expect(money).toContain('₹50 प्रति वेल');
        expect(money).not.toContain('प्रत्येकी');
        expect(money).not.toMatch(/₹200/); // never 50 × 4
    });

    it('a pull of a row that has a rate and no wage shows no wage, on a clean device too', async () => {
        await run([dto([echo({ labourAssignmentId: ENG, engagementType: 'hired_daily', workerCount: 6, rate: 350, rateBasis: 'per_person_day' })])]);
        expect(Object.prototype.hasOwnProperty.call(row(), 'wagePerPerson')).toBe(false);
        const money = partEntriesOf(written(), 'en').filter(e => e.part === 'expense').map(e => e.value).join(' | ');
        expect(money).toContain('₹350 per person per day');
        expect(money).not.toContain('each');
    });

    it('rateBasis "other" (and a word this phone does not know) is tolerated: amount with the plain rate word, no unit, no wage', async () => {
        await run([dto([echo({ labourAssignmentId: ENG, engagementType: 'hired_daily', workerCount: 3, rate: 20, rateBasis: 'other' })])]);
        expect(row()).toMatchObject({ rate: 20, rateBasis: 'other' });
        expect(Object.prototype.hasOwnProperty.call(row(), 'wagePerPerson')).toBe(false);
        expect(partEntriesOf(written()).filter(e => e.part === 'expense').map(e => e.value)).toEqual(['मजूर · ₹20 दर']);

        await run([dto([echo({ labourAssignmentId: ENG, engagementType: 'hired_daily', workerCount: 3, rate: 20, rateBasis: 'per_crate' })])]);
        expect(row().rateBasis).toBe('other');
    });

    it('a stated wage stays the wage and a different rate beside it is shown as a rate, never summed', async () => {
        await run([dto([echo({ labourAssignmentId: ENG, engagementType: 'hired_daily', workerCount: 6, wagePerPerson: 400, rate: 30, rateBasis: 'per_row' })])]);
        expect(row()).toMatchObject({ wagePerPerson: 400, rate: 30, rateBasis: 'per_row' });
        expect(partEntriesOf(written()).filter(e => e.part === 'expense').map(e => e.value)).toEqual(['मजूर · ₹400 प्रत्येकी · ₹30 प्रति ओळ']);
    });
});
