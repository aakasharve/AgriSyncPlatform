// @vitest-environment jsdom
/**
 * spec: S5 lane R fix round 2 (m2) — `useMoneyHistories` lists nothing until BOTH reads of this opening have landed (the
 * entries' facts AND the records' marks), so a confirm line is never pushed in late; closing forgets both, so reopening after
 * the record was removed shows no confirm line. Real Dexie (fake-indexeddb); only the marks read is held back by the test.
 */
import 'fake-indexeddb/auto';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, type AgriLogDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { moneyEntryIdFor } from '../../moneyEntryIdentity';
import { recordMoneySourceKey } from '../../recordMoneyLines';

const h = vi.hoisted(() => ({ gate: null as Promise<void> | null }));

vi.mock('../../moneyHistory', async importOriginal => {
    const real = await importOriginal<typeof import('../../moneyHistory')>();
    return {
        ...real,
        // The marks read waits for the test to open its gate (when one is set), then reads the real tables.
        readRateMarks: async (db?: AgriLogDatabase) => {
            const marks = await real.readRateMarks(db);
            if (h.gate) await h.gate;
            return marks;
        },
    };
});

import { useMoneyHistories } from '../MoneyHistoryLines';

const FARM = 'aaaaaaaa-0000-4000-8000-00000000000a';
const LOG = 'log-hook-1';
const LINE = 'exp-hook-1';
const MONEY = moneyEntryIdFor(recordMoneySourceKey(LOG, 'activity-expense', LINE));

let db: AgriLogDatabase;

async function holdStory() {
    await db.logs.put({
        id: LOG, schemaVersion: 1, date: '2026-12-02', isDeleted: 0,
        log: { id: LOG, date: '2026-12-02', meta: { farmId: FARM }, activityExpenses: [{ id: LINE, reason: 'x', items: [], totalAmount: 1750, rateConfirmed: { forBucket: 'machinery', rateVersion: 3, estimate: 1800 } }] },
    } as never);
    await db.costEntries.put({ id: MONEY, farmId: FARM, payload: { id: MONEY, farmId: FARM, amount: 1750 }, updatedAt: 'x' } as never);
    await db.financeCorrections.put({ id: 'c1', costEntryId: MONEY, payload: { id: 'c1', costEntryId: MONEY, originalAmount: 1750, correctedAmount: 1700, reason: 'तास' }, updatedAt: 'x' } as never);
}

beforeEach(async () => {
    db = getDatabase();
    await db.open();
    await Promise.all(db.tables.map(t => t.clear()));
    h.gate = null;
});
afterEach(() => cleanup());

describe('useMoneyHistories (m2)', () => {
    it('the marks read finishing after the facts: nothing is listed until both are in, then the whole history at once', async () => {
        await holdStory();
        let release: () => void = () => {};
        h.gate = new Promise<void>(r => { release = r; });
        const { result } = renderHook(() => useMoneyHistories([MONEY], true));
        // Give the facts read every chance to land: still nothing (not even the correction alone).
        await new Promise(r => setTimeout(r, 300));
        expect(result.current.size).toBe(0);
        await act(async () => { release(); });
        await waitFor(() => expect(result.current.get(MONEY)?.confirm).toBeDefined());
        expect(result.current.get(MONEY)).toMatchObject({ confirm: { amount: 1750, rateVersion: 3, estimate: 1800 }, corrections: [{ id: 'c1' }] });
    });

    it('closing forgets the marks: reopening after the record was removed shows no confirm line', async () => {
        await holdStory();
        const { result, rerender } = renderHook(({ open }) => useMoneyHistories([MONEY], open), { initialProps: { open: true } });
        await waitFor(() => expect(result.current.get(MONEY)?.confirm).toBeDefined());
        rerender({ open: false });
        expect(result.current.size).toBe(0);
        await db.logs.delete(LOG);
        rerender({ open: true });
        await waitFor(() => expect(result.current.get(MONEY)?.corrections).toHaveLength(1));
        expect(result.current.get(MONEY)?.confirm).toBeUndefined();
    });
});
