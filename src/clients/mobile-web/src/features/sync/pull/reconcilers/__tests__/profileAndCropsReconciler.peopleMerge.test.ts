// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (Task W1.1, T9) - a pull names only the people its own rows name, so the people list
 * is MERGED by id across pulls: a second pull without Shankar keeps Shankar (his records never turn into "अज्ञात"),
 * a renamed person takes the new name, and a worker's phone is still trimmed to himself by the scope reconciler.
 *
 * Through the REAL reconcilers over fake-indexeddb.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import type { SyncOperatorDto, SyncPullResponse } from '../../../../../infrastructure/api/AgriSyncClient';
import type { FarmAccessScopeDto } from '../../../../../infrastructure/api/dtos';
import type { FarmOperator } from '../../../../../types';
import { reconcileProfileAndCrops } from '../profileAndCropsReconciler';
import { reconcileAccessScopes } from '../accessScopeReconciler';

const FARM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER = '99999999-9999-4999-8999-999999999999';
const SHANKAR = '22222222-2222-4222-8222-222222222222';
const GANESH = '33333333-3333-4333-8333-333333333333';
const FIRST_PULL_AT = '2026-12-30T05:00:00.000Z';
const SECOND_PULL_AT = '2026-12-31T05:00:00.000Z';

const person = (userId: string, displayName: string, role = 'Worker'): SyncOperatorDto => ({ userId, displayName, role });

const pull = (operators: SyncOperatorDto[]): SyncPullResponse => ({
    serverTimeUtc: SECOND_PULL_AT,
    nextCursorUtc: SECOND_PULL_AT,
    farms: [{ id: FARM, name: 'शेत', ownerUserId: OWNER, createdAtUtc: FIRST_PULL_AT, modifiedAtUtc: FIRST_PULL_AT }],
    plots: [],
    cropCycles: [],
    dailyLogs: [],
    attachments: [],
    costEntries: [],
    financeCorrections: [],
    dayLedgers: [],
    priceConfigs: [],
    plannedActivities: [],
    auditEvents: [],
    operators,
} as unknown as SyncPullResponse);

const storedPeople = async (): Promise<FarmOperator[]> =>
    ((await getDatabase().farmerProfile.get('self'))?.data as { operators?: FarmOperator[] } | undefined)?.operators ?? [];

/** The name a screen gives a record made by `id`: the people list's name, else the app's word for nobody. */
const nameOnRecord = async (id: string): Promise<string> =>
    (await storedPeople()).find(o => o.id === id)?.name || 'अज्ञात';

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const db = getDatabase();
    await db.open();
    await Promise.all(db.tables.map(t => t.clear()));
    localStorage.clear();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the people list merges across pulls (T9)', () => {
    it('second pull without Shankar keeps Shankar, with his first download time', async () => {
        vi.setSystemTime(new Date(FIRST_PULL_AT));
        await reconcileProfileAndCrops(pull([person(OWNER, 'मालक', 'PrimaryOwner'), person(SHANKAR, 'शंकर')]));
        vi.setSystemTime(new Date(SECOND_PULL_AT));
        await reconcileProfileAndCrops(pull([person(OWNER, 'मालक', 'PrimaryOwner'), person(GANESH, 'गणेश')]));

        const people = await storedPeople();
        expect(people.map(o => o.id).sort()).toEqual([GANESH, OWNER, SHANKAR].sort());
        expect(await nameOnRecord(SHANKAR)).toBe('शंकर');
        expect(await nameOnRecord(SHANKAR)).not.toBe('अज्ञात');
        // Kept as stored: the 7-day labour cache still ages him from his own download, not from this pull.
        expect(people.find(o => o.id === SHANKAR)?.downloadedAtUtc).toBe(FIRST_PULL_AT);
        expect(people.find(o => o.id === GANESH)?.downloadedAtUtc).toBe(SECOND_PULL_AT);
        // The owner still heads the list and names the profile.
        expect(people[0].id).toBe(OWNER);
        expect(((await getDatabase().farmerProfile.get('self'))?.data as { name?: string } | undefined)?.name).toBe('मालक');
    });

    it('a renamed person takes the new name', async () => {
        vi.setSystemTime(new Date(FIRST_PULL_AT));
        await reconcileProfileAndCrops(pull([person(OWNER, 'मालक', 'PrimaryOwner'), person(SHANKAR, 'शंकर')]));
        vi.setSystemTime(new Date(SECOND_PULL_AT));
        await reconcileProfileAndCrops(pull([person(SHANKAR, 'शंकर पाटील')]));

        const people = await storedPeople();
        expect(people.filter(o => o.id === SHANKAR)).toHaveLength(1);
        expect(await nameOnRecord(SHANKAR)).toBe('शंकर पाटील');
        expect(people.find(o => o.id === SHANKAR)?.downloadedAtUtc).toBe(SECOND_PULL_AT);
        expect(await nameOnRecord(OWNER)).toBe('मालक');
    });

    it('worker phone keeps only himself after the scope trim', async () => {
        vi.setSystemTime(new Date(FIRST_PULL_AT));
        await reconcileProfileAndCrops(pull([person(OWNER, 'मालक', 'PrimaryOwner'), person(SHANKAR, 'शंकर'), person(GANESH, 'गणेश')]));
        vi.setSystemTime(new Date(SECOND_PULL_AT));
        const second = pull([person(SHANKAR, 'शंकर')]);
        await reconcileProfileAndCrops(second);
        const ownRecordsOnly: FarmAccessScopeDto = {
            farmId: FARM, ownRecordsOnly: true, seeMoney: false, seeWages: false, seeAttendance: false,
            seeTests: false, seeCompliance: false, seeFarmOverview: false,
        };
        await reconcileAccessScopes(getDatabase(), { ...second, accessScopes: [ownRecordsOnly] } as SyncPullResponse, {
            userId: SHANKAR, pendingLogIds: new Set(), receivedAtUtc: SECOND_PULL_AT,
        });

        const people = await storedPeople();
        expect(people).toHaveLength(1);
        expect(people[0].id).toBe(SHANKAR);
        expect(people[0].name).toBe('शंकर');
    });
});
