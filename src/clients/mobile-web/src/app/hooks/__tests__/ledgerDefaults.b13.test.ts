/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: S5 lane R (B13; doctrine P4) — the invented default machine money is gone.
 *
 *   - a brand-new farmer's ledger defaults carry no machine money (the phone used to seed ₹1000 rent / ₹100 fuel);
 *   - through the REAL save (`LogCommandServiceImpl.confirmAndSave` → money capture → outbox, fake-indexeddb): a machine row
 *     that states no money saves with no rent or fuel money at all; a rent and fuel he typed are kept exactly.
 */
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { LogCommandServiceImpl } from '../../../application/services/LogCommandService';
import { readHeldMoney } from '../../../features/finance/heldMoney';
import { PREVIEW_LEDGER_DEFAULTS } from '../../../features/oversight/preview/previewAppFixtures';
import type { LogsRepository } from '../../../application/ports';
import type { DailyLog, MachineryEvent } from '../../../types';
import { FIRST_LEDGER_DEFAULTS } from '../ledgerDefaults';

const FARM_ID = '44444444-4444-4444-8444-444444444444';

vi.mock('../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: {
        getCurrentFarmId: () => FARM_ID,
        setCurrentFarmId: vi.fn(),
        clearCurrentFarmId: vi.fn(),
    },
}));

const fakeRepo = { batchSave: vi.fn().mockResolvedValue(undefined) } as unknown as LogsRepository;

function machineLog(id: string, machinery: MachineryEvent[]): DailyLog {
    return {
        id,
        date: '2026-12-06',
        context: { selection: [{ cropId: 'FARM_GLOBAL', cropName: 'Farm-wide', selectedPlotIds: [], selectedPlotNames: [] }] },
        cropActivities: [], irrigation: [], labour: [], inputs: [], machinery,
    } as unknown as DailyLog;
}

const moneyRows = async (logId: string) => {
    const queued = (await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.AddCostEntry).toArray())
        .map(r => r.payload as { amount: number; categoryId: string; logId?: string; description?: string });
    // Money kept on this phone instead of queued (no farm known): there must be none here, the farm is known.
    const held = (await readHeldMoney()).filter(r => r.payload.logId === logId).map(r => r.payload);
    return { queued, held };
};

describe('B13 — no invented machine money', () => {
    beforeEach(async () => {
        await getDatabase().mutationQueue.clear();
        await getDatabase().farms.put({ id: FARM_ID, payload: { id: FARM_ID }, updatedAt: '2026-12-06T00:00:00.000Z' });
        vi.clearAllMocks();
    });

    it('a new farmer\'s ledger defaults (and the preview\'s copy of them) carry no machine money', () => {
        expect(FIRST_LEDGER_DEFAULTS).not.toHaveProperty('machinery');
        expect(JSON.stringify(FIRST_LEDGER_DEFAULTS)).not.toMatch(/RentalCost|FuelCost|1000/);
        expect(PREVIEW_LEDGER_DEFAULTS).toBe(FIRST_LEDGER_DEFAULTS);
    });

    it('a machine row that states no money saves with no rent or fuel money', async () => {
        const log = machineLog('log-b13-none', [{ id: 'm1', type: 'tractor', hoursUsed: 2 } as MachineryEvent]);
        await new LogCommandServiceImpl(fakeRepo).confirmAndSave([log]);
        // The machine step makes no money event at all (synchronous), so nothing can arrive later.
        const { queued, held } = await moneyRows(log.id);
        expect(queued).toEqual([]);
        expect(held).toEqual([]);
        expect(log.machinery[0].rentalCost).toBeUndefined();
        expect(log.machinery[0].fuelCost).toBeUndefined();
    });

    it('rent and fuel he typed are kept exactly (₹1,500 + ₹250 = one ₹1,750 machine entry)', async () => {
        const log = machineLog('log-b13-typed', [{ id: 'm2', type: 'tractor', hoursUsed: 2, rentalCost: 1500, fuelCost: 250 } as MachineryEvent]);
        await new LogCommandServiceImpl(fakeRepo).confirmAndSave([log]);
        await vi.waitFor(async () => {
            const { queued, held } = await moneyRows(log.id);
            expect(queued.length + held.length).toBe(1);
        }, { timeout: 5000, interval: 5 });
        const { queued, held } = await moneyRows(log.id);
        expect(held).toEqual([]);
        expect(queued).toHaveLength(1);
        expect(queued[0].amount).toBe(1750);
        expect(queued[0].categoryId).toBe('machinery_rent');
        expect(log.machinery[0]).toMatchObject({ rentalCost: 1500, fuelCost: 250 });
    });
});
