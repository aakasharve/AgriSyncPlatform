// @vitest-environment jsdom
/**
 * spec: S5 lane R (D-206; plan S5 section 3 "Phone") — what a rate line is for, through the REAL outbox (MutationQueue + the
 * contract's payload check, fake-indexeddb) and the REAL store / pull path:
 *   - `purpose` is sent when he chose one and read back from the server's row after a pull and after the REST read;
 *   - a value this phone does not know keeps the row (untyped), never throws, never counts it as unreadable (P11);
 *   - an invalid pair (a day wage on an input, diesel on work) is never queued;
 *   - the phone's rule matches the contract's `setFarmRateCarriesItsValues` on every kind × basis × purpose.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, type AgriLogDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { reconcileFinance } from '../../../sync/pull/reconcilers/financeReconciler';
import { SetFarmRateCommand, carriesItsValues, type SetFarmRateInput } from '../../../../application/usecases/sync/SetFarmRateCommand';
import { setFarmRateCarriesItsValues } from '../../../../../../../../sync-contract/schemas/payloads/set_farm_rate.zod';
import { mergeFarmRates, readFarmRates, readUnreadableFarmRates } from '../farmRatesStore';
import { parseFarmRates } from '../farmRateSchema';
import { FARM_RATE_BASES, FARM_RATE_KINDS } from '../farmRateSchema';
import { purposeOf, purposeToSend, purposesFor } from '../farmRatePurpose';

const FARM = 'aaaaaaaa-0000-4000-8000-00000000000a';
const OWNER = '22222222-2222-4222-8222-222222222222';
const LINE = 'cccccccc-0000-4000-8000-00000000000c';
const AT = '2026-12-06T06:00:00.000Z';

const serverRow = (id: string, over: Record<string, unknown> = {}) => ({
    id, rateLineId: LINE, farmId: FARM, version: 1, kind: 'Work', itemName: 'पुरुष मजूर', unit: null, basis: 'PerDay',
    workerCategory: null, amount: 450, currencyCode: 'INR', effectiveFrom: '2026-12-01', season: null, endsOn: null, retired: false,
    suggestionId: null, createdByUserId: OWNER, createdAtUtc: '2026-12-01T05:00:00.5Z', ...over,
});

const wage = (over: Partial<SetFarmRateInput> = {}): SetFarmRateInput => ({
    farmId: FARM, rateLineId: LINE, change: 'set', kind: 'Work', itemName: 'पुरुष मजूर', basis: 'PerDay', amount: 450,
    effectiveFrom: '2026-12-01', ...over,
});

const queued = (db: AgriLogDatabase) => db.mutationQueue.where('mutationType').equals(SyncMutationName.SetFarmRate).toArray();
const pull = (farmRates: unknown[]) => ({ costEntries: [], financeCorrections: [], priceConfigs: [], farmRates }) as unknown as SyncPullResponse;

let db: AgriLogDatabase;

beforeEach(async () => {
    db = getDatabase();
    await db.open();
    await Promise.all(db.tables.map(t => t.clear()));
});

describe('reading a row', () => {
    it('a known type is read; `none`, absent and an unknown word are untyped', () => {
        expect(purposeOf({ purpose: 'labour_day_women' })).toBe('labour_day_women');
        expect(purposeOf({ purpose: 'diesel_litre' })).toBe('diesel_litre');
        expect(purposeOf({ purpose: 'none' })).toBeUndefined();
        expect(purposeOf({ purpose: null })).toBeUndefined();
        expect(purposeOf({})).toBeUndefined();
        expect(purposeOf({ purpose: 'tractor_hour_v9' })).toBeUndefined();
    });

    it('an unknown future word keeps the row, untyped, with its raw word (not counted as unreadable, no throw)', async () => {
        const { rows, unreadable } = parseFarmRates([serverRow('v1', { purpose: 'labour_day_children' })]);
        expect(unreadable).toBe(0);
        expect(rows).toHaveLength(1);
        expect(rows[0].purpose).toBe('labour_day_children');
        expect(purposeOf(rows[0])).toBeUndefined();

        await expect(mergeFarmRates(db, [serverRow('v1', { purpose: 'labour_day_children' })], AT)).resolves.toBe(0);
        const held = await readFarmRates(FARM, db);
        expect(held.map(r => [r.id, r.purpose])).toEqual([['v1', 'labour_day_children']]);
        expect(await readUnreadableFarmRates(FARM, db)).toBe(0);
    });

    it('an older server sends no purpose: the row reads as before, untyped', () => {
        const { rows } = parseFarmRates([serverRow('v1')]);
        expect(rows).toHaveLength(1);
        expect(purposeOf(rows[0])).toBeUndefined();
    });
});

describe('sending a type through the real outbox, and reading it back', () => {
    it('the chosen type is in the queued set_farm_rate payload, and the server\'s answer reads back typed (pull and REST)', async () => {
        const payload = await SetFarmRateCommand.enqueue(wage({ purpose: 'labour_day_men' }), AT);
        expect(payload.purpose).toBe('labour_day_men');
        const rows = await queued(db);
        expect(rows).toHaveLength(1);
        expect((rows[0].payload as Record<string, unknown>).purpose).toBe('labour_day_men');
        expect((rows[0].payload as Record<string, unknown>).farmRateId).toBe(payload.farmRateId);

        // The server's new version comes back on the pull with the purpose it stored.
        await reconcileFinance(db, pull([serverRow(payload.farmRateId, { purpose: 'labour_day_men' })]), AT);
        const afterPull = await readFarmRates(FARM, db);
        expect(afterPull.map(r => purposeOf(r))).toEqual(['labour_day_men']);

        // And on the REST read (the whole list of the farm).
        await mergeFarmRates(db, [serverRow(payload.farmRateId, { purpose: 'labour_day_men' }), serverRow('v2', { version: 2, amount: 500, purpose: 'labour_day_men' })], AT, FARM);
        expect((await readFarmRates(FARM, db)).map(r => [r.version, purposeOf(r)])).toEqual([[1, 'labour_day_men'], [2, 'labour_day_men']]);
    });

    it('an untype is sent as `none`; a change that names no type carries no purpose key at all', async () => {
        const cleared = await SetFarmRateCommand.enqueue(wage({ purpose: 'none' }), AT);
        const plain = await SetFarmRateCommand.enqueue(wage({ amount: 480 }), AT);
        const rows = await queued(db);
        const byId = new Map(rows.map(r => [(r.payload as { farmRateId: string }).farmRateId, r.payload as Record<string, unknown>]));
        expect(byId.get(cleared.farmRateId)?.purpose).toBe('none');
        expect(byId.get(plain.farmRateId)).not.toHaveProperty('purpose');
    });

    it('a stop (retire) never carries a purpose (the server copies the line\'s)', async () => {
        const payload = await SetFarmRateCommand.enqueue({ farmId: FARM, rateLineId: LINE, change: 'retire', purpose: 'labour_day_men' }, AT);
        expect(payload).not.toHaveProperty('purpose');
    });

    it('an invalid pair is refused before the outbox, with the rule\'s words; nothing is queued', async () => {
        await expect(SetFarmRateCommand.enqueue(wage({ kind: 'Input', basis: 'PerUnit', unit: 'पोते', purpose: 'labour_day_any' }), AT))
            .rejects.toThrow('set_farm_rate: a rate names what it is for, its kind, basis, amount and from-date.');
        await expect(SetFarmRateCommand.enqueue(wage({ purpose: 'diesel_litre' }), AT))
            .rejects.toThrow('set_farm_rate: a rate names what it is for, its kind, basis, amount and from-date.');
        await expect(SetFarmRateCommand.enqueue(wage({ basis: 'PerHour', purpose: 'labour_day_men' }), AT)).rejects.toThrow();
        expect(await queued(db)).toHaveLength(0);
    });
});

describe('the rule', () => {
    it('chips per line: day wages on Work + PerDay, diesel on Input + PerUnit, nothing elsewhere', () => {
        expect(purposesFor('Work', 'PerDay')).toEqual(['labour_day_any', 'labour_day_men', 'labour_day_women']);
        expect(purposesFor('Input', 'PerUnit')).toEqual(['diesel_litre']);
        for (const basis of ['PerHour', 'PerAcre', 'PerTrip', 'PerTask'] as const) expect(purposesFor('Work', basis)).toEqual([]);
    });

    it('what a save sends: his type; `none` only when the line HAD one; nothing for a line that had none', () => {
        expect(purposeToSend('labour_day_men', undefined, 'Work', 'PerDay')).toBe('labour_day_men');
        expect(purposeToSend('labour_day_men', 'labour_day_men', 'Work', 'PerDay')).toBe('labour_day_men');
        expect(purposeToSend(undefined, 'labour_day_men', 'Work', 'PerDay')).toBe('none');
        expect(purposeToSend('labour_day_men', 'labour_day_men', 'Work', 'PerHour')).toBe('none');
        expect(purposeToSend(undefined, undefined, 'Work', 'PerDay')).toBeUndefined();
        expect(purposeToSend('diesel_litre', undefined, 'Work', 'PerDay')).toBeUndefined();
    });

    it('fix round 1 (B002): a machine line takes no type — no chips, nothing sent, even when a wage is picked', () => {
        expect(purposesFor('Work', 'PerDay', true)).toEqual([]);
        expect(purposeToSend('labour_day_men', undefined, 'Work', 'PerDay', true)).toBeUndefined();
        expect(purposeToSend(undefined, 'labour_day_men', 'Work', 'PerDay', true)).toBeUndefined();
        expect(purposesFor('Work', 'PerDay', false)).toHaveLength(3);
    });

    it('the phone\'s check equals the contract\'s on every kind × basis × purpose', () => {
        const purposes = [undefined, 'labour_day_any', 'labour_day_men', 'labour_day_women', 'diesel_litre', 'none'] as const;
        let compared = 0;
        for (const kind of FARM_RATE_KINDS) {
            for (const basis of FARM_RATE_BASES) {
                for (const purpose of purposes) {
                    const input = {
                        ...wage({ kind, basis }),
                        ...(kind === 'Input' ? { unit: 'लिटर' } : {}),
                        ...(purpose ? { purpose } : {}),
                    };
                    const contract = setFarmRateCarriesItsValues({
                        ...input, farmRateId: LINE, currencyCode: 'INR', changedAtUtc: AT,
                    } as Parameters<typeof setFarmRateCarriesItsValues>[0]);
                    expect([kind, basis, purpose, carriesItsValues(input)]).toEqual([kind, basis, purpose, contract]);
                    compared++;
                }
            }
        }
        expect(compared).toBe(2 * 6 * 6);
    });
});
