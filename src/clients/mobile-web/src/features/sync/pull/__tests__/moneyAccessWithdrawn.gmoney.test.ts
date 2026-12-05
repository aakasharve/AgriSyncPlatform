// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY, second independent review (finding 4) - money a pull takes off the phone because he may no
 * longer see it leaves the open money pages too: the pull says so, and the money cache reads the phone again, also when
 * a read was already under way.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ accessToken: 'test-token', userId: '11111111-1111-4111-8111-111111111111' }),
}));

import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { financeSelectors } from '../../../finance/financeSelectors';
import { financeService } from '../../../finance/financeService';
import { reconcileSyncPull } from '../SyncPullReconciler';

const FARM = '55555555-5555-4555-8555-555555555551';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SPENT = '60000000-0000-4000-8000-0000000000e1';
const WITHDRAWN = 'agrisync:finance-records-withdrawn';

const pull = (over: Partial<SyncPullResponse> = {}): SyncPullResponse => ({
    serverTimeUtc: '2026-12-05T07:00:00.000Z', nextCursorUtc: '2026-12-05T07:00:00.000Z',
    farms: [], plots: [], cropCycles: [], dailyLogs: [], attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [],
    priceConfigs: [], plannedActivities: [], auditEvents: [], operators: [], scheduleTemplates: [], activityCategories: [],
    costCategories: [], referenceDataVersionHash: 'h',
    ...over,
} as SyncPullResponse);

const seeMoney = (may: boolean) => [{ farmId: FARM, ownRecordsOnly: false, seeMoney: may, seeWages: may }] as never;
const total = () => financeSelectors.peekEffectiveMoneyEvents().reduce((s, e) => s + e.effectiveAmount, 0);
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const heard = vi.fn();

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.costEntries.clear(), db.financeCorrections.clear(), db.mutationQueue.clear(), db.appMeta.clear()]);
    await db.costEntries.put({
        id: SPENT, farmId: FARM, updatedAt: '2026-12-04T08:00:00Z',
        payload: { id: SPENT, farmId: FARM, categoryId: 'fertilizer', amount: 900, entryDate: '2026-12-04', createdByUserId: OTHER, createdAtUtc: '2026-12-04T08:00:00Z', direction: 'Expense' },
    });
    await financeService.refreshFromPhone();
    expect(total()).toBe(900);
    heard.mockReset();
    window.addEventListener(WITHDRAWN, heard);
});
afterEach(() => { window.removeEventListener(WITHDRAWN, heard); vi.restoreAllMocks(); });

describe('finding 4 - money taken off the phone for lost access leaves the open pages', () => {
    it('the pull that takes it says so, and the cache drops it', async () => {
        await reconcileSyncPull(pull({ accessScopes: seeMoney(false) }));
        expect(await getDatabase().costEntries.count()).toBe(0);
        expect(heard).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(total()).toBe(0), { timeout: 3000 });
    });

    it('a pull that takes nothing says nothing', async () => {
        await reconcileSyncPull(pull({ accessScopes: seeMoney(true) }));
        expect(heard).not.toHaveBeenCalled();
    });

    it('a read already under way when the money leaves is followed by one more', async () => {
        const db = getDatabase();
        const read = db.costEntries.toArray.bind(db.costEntries);
        let release = (): void => undefined;
        const gate = new Promise<void>(resolve => { release = resolve; });
        vi.spyOn(db.costEntries, 'toArray').mockImplementationOnce((async () => { const rows = await read(); await gate; return rows; }) as never);

        const underWay = financeService.refreshFromPhone();
        await sleep(30);
        await db.costEntries.clear();
        window.dispatchEvent(new CustomEvent(WITHDRAWN));
        release();
        await underWay;

        await vi.waitFor(() => expect(total()).toBe(0), { timeout: 3000 });
    });
});
