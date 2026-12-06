// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, lane A review round 1) — the phone's clean-up of an
 * EARLIER copy follows the server's projection (`ReadScopeProjection`, `MoneyMention.InRecord`) for what this lane added:
 *   - a stated RATE is a wage: `rate` and `rateBasis` go without see wages (and without see money), and `wageWithheld` says so;
 *   - a row that states a rate states money: the record's words go for a seat without day wages, his row phrase included, even
 *     when no money word is in it ("पन्नास वेलीला");
 *   - the parts not understood are his words: their `rawText` goes with the rest of his words (D12).
 * A real Dexie, as the pull fills it; the failing case of the review is replayed (see wages removed after a pull).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import type { AgriLogDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import type { FarmAccessScopeDto } from '../../../../../infrastructure/api/dtos';
import type { SyncPullResponse } from '../../../../../infrastructure/api/AgriSyncClient';
import type { DailyLog } from '../../../../../types';
import { reconcileAccessScopes } from '../accessScopeReconciler';
import { partEntriesOf } from '../../../../logs/components/voiceResult/resultModel';

vi.mock('../../../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => FARM, setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

const ME = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const FARM = 'aaaaaaaa-0000-4000-8000-00000000000a';
const AT = '2026-12-06T06:00:00.000Z';
const P2 = 'p2000000-0000-4000-8000-000000000002';

const scope = (over: Partial<FarmAccessScopeDto> = {}): FarmAccessScopeDto => ({
    farmId: FARM, ownRecordsOnly: false, seeMoney: true, seeWages: true, seeAttendance: true, seeTests: true,
    seeCompliance: true, seeFarmOverview: true, ...over,
});

function ownersLog(id: string, crew: Record<string, unknown>, extra: Record<string, unknown> = {}): DailyLog {
    return {
        id, date: '2026-12-06',
        context: { selection: [{ cropId: 'grapes', selectedPlotIds: [], selectedPlotNames: [] }] },
        dayOutcome: null, cropActivities: [], irrigation: [], inputs: [], machinery: [], activityExpenses: [],
        labour: [{ id: `${id}-crew`, type: 'HIRED', count: 6, ...crew }],
        meta: { createdAtISO: AT, createdByOperatorId: OWNER, farmId: FARM },
        ...extra,
    } as unknown as DailyLog;
}

async function putLog(db: AgriLogDatabase, log: DailyLog) {
    await db.logs.put({ id: log.id, schemaVersion: 2, log, date: log.date, createdByOperatorId: OWNER, isDeleted: 0, serverModifiedAtUtc: AT });
}

const run = (db: AgriLogDatabase, scopes: FarmAccessScopeDto[]) =>
    reconcileAccessScopes(db, { accessScopes: scopes } as unknown as SyncPullResponse, { userId: ME, pendingLogIds: new Set(), receivedAtUtc: AT });

const crewOf = async (db: AgriLogDatabase, id: string) => (await db.logs.get(id))!.log.labour[0] as unknown as Record<string, unknown>;

describe('accessScopeReconciler - a rate is a wage, and its row states money (D7)', () => {
    let db: AgriLogDatabase;
    beforeEach(async () => {
        db = getDatabase();
        await db.open();
        await Promise.all(db.tables.map(t => t.clear()));
        localStorage.clear();
        await db.farms.put({ id: FARM, payload: { id: FARM, ownerUserId: OWNER }, updatedAt: AT });
    });

    it('THE REVIEW CASE: see wages removed after a pull - rate 350 per_person_day goes, its basis goes, the wage is said to be held back', async () => {
        await putLog(db, ownersLog('rate-log', { rate: 350, rateBasis: 'per_person_day' }));
        await run(db, [scope()]);
        expect(await crewOf(db, 'rate-log')).toMatchObject({ rate: 350, rateBasis: 'per_person_day' }); // still seen

        await run(db, [scope({ seeWages: false })]);
        const crew = await crewOf(db, 'rate-log');
        expect(crew.rate).toBeUndefined();
        expect(crew.rateBasis).toBeUndefined();
        expect(crew.wageWithheld).toBe(true);
        expect(crew.count).toBe(6);
        const log = (await db.logs.get('rate-log'))!.log;
        expect(log.amountsWithheld).toBe(true);
        const money = partEntriesOf(log).filter(e => e.part === 'expense').map(e => e.value).join(' | ');
        expect(money).not.toContain('350');
        expect(money).toContain('नियमानुसार दिसत नाही');
    });

    it('without see money the rate and its basis go too (with every other amount), the wage said to be held back', async () => {
        await putLog(db, ownersLog('rate-log', { rate: 50, rateBasis: 'per_vine', totalCost: 1200 }));
        await run(db, [scope({ seeMoney: false, seeWages: false })]);
        const crew = await crewOf(db, 'rate-log');
        expect(crew.rate).toBeUndefined();
        expect(crew.rateBasis).toBeUndefined();
        expect(crew.totalCost).toBeUndefined();
        expect(crew.wageWithheld).toBe(true);
        expect(crew.totalCostWithheld).toBe(true);
    });

    it('a day-wage-ruled-out seat (chosen plots) loses the rate as well', async () => {
        // A record on HIS chosen plot (a record outside his plots goes whole: `purgeOutsidePlots`).
        await db.plots.put({ id: P2, farmId: FARM, payload: { id: P2, farmId: FARM, name: 'प्लॉट-दोन' }, updatedAt: AT });
        await putLog(db, ownersLog('rate-log', { rate: 50, rateBasis: 'per_vine' }, {
            context: { selection: [{ cropId: 'grapes', selectedPlotIds: [P2], selectedPlotNames: ['प्लॉट-दोन'] }] },
        }));
        await run(db, [scope({ plotScope: 'ChosenPlots', plotIds: [P2] })]);
        const crew = await crewOf(db, 'rate-log');
        expect(crew.rate).toBeUndefined();
        expect(crew.wageWithheld).toBe(true);
    });

    it('a row whose only money is a rate ("पन्नास वेलीला", no money word): his phrase and the record\'s words go without see wages', async () => {
        await putLog(db, ownersLog('vine-log', { rate: 50, rateBasis: 'per_vine', sourceText: 'पन्नास वेलीला' },
            { fullTranscript: 'सहा गडी, पन्नास वेलीला' }));
        await run(db, [scope({ seeWages: false })]);
        const log = (await db.logs.get('vine-log'))!.log;
        const crew = log.labour[0] as unknown as Record<string, unknown>;
        expect(crew.sourceText).toBeUndefined();
        expect(log.fullTranscript).toBeUndefined();
        expect(log.wordsWithheldForMoney).toBe(true);
        expect(JSON.stringify(log)).not.toContain('पन्नास');
    });

    it('a seat that sees wages keeps the rate, its basis and the phrase', async () => {
        await putLog(db, ownersLog('vine-log', { rate: 50, rateBasis: 'per_vine', sourceText: 'पन्नास वेलीला' }));
        await run(db, [scope()]);
        expect(await crewOf(db, 'vine-log')).toMatchObject({ rate: 50, rateBasis: 'per_vine', sourceText: 'पन्नास वेलीला' });
    });
});

describe('accessScopeReconciler - the parts not understood are his words (D12)', () => {
    let db: AgriLogDatabase;
    beforeEach(async () => {
        db = getDatabase();
        await db.open();
        await Promise.all(db.tables.map(t => t.clear()));
        localStorage.clear();
        await db.farms.put({ id: FARM, payload: { id: FARM, ownerUserId: OWNER }, updatedAt: AT });
    });

    it('words withheld for money: each part\'s rawText goes (id and reason stay); a copy already trimmed is trimmed again', async () => {
        const unclearSegments = [{ id: 'u1', rawText: 'तो बांधावरचा प्रकार', reason: 'unknown_vocabulary' }];
        await putLog(db, ownersLog('w-log', { wagePerPerson: 400 }, { fullTranscript: 'सहा गडी चारशे', unclearSegments }));
        await run(db, [scope({ seeWages: false })]);
        let log = (await db.logs.get('w-log'))!.log;
        expect(log.unclearSegments).toEqual([{ id: 'u1', reason: 'unknown_vocabulary' }]);
        expect(JSON.stringify(log)).not.toContain('बांधावरचा');

        // An earlier build trimmed the words but left the parts: the next pull sees words still held and trims them.
        const older = { ...log, unclearSegments } as DailyLog;
        await db.logs.update('w-log', { log: older });
        await run(db, [scope({ seeWages: false })]);
        log = (await db.logs.get('w-log'))!.log;
        expect(log.unclearSegments).toEqual([{ id: 'u1', reason: 'unknown_vocabulary' }]);
    });
});
