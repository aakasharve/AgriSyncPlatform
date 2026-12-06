// @vitest-environment jsdom
/**
 * spec: S5 lane R fix round 1 (review test gap a, B003) — the changes list through the REAL money drawer, on a real phone
 * store (fake-indexeddb: the record with its mark, the pulled entry and corrections, the server's stored access scopes):
 *   - the seat's money door is the codebase's own (`seeMoneyDoor`): a seat whose scope says no money gets nothing, and with no
 *     answer at all the door refuses by default;
 *   - the line's id is looked up lower-cased (an upper-case id from the server still finds its history);
 *   - a plot's share of a split expense (`sharedPart`) lists nothing (corrections act on the whole);
 *   - names: "me" by the signed-in person's name, others through `nameOf`; a seat without see wages loses a wage's rate.
 * Only the breakdown (what the drawer lists) and the correction write are stubbed.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, type AgriLogDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { moneyEntryIdFor } from '../../moneyEntryIdentity';
import { recordMoneySourceKey } from '../../recordMoneyLines';
import { dayIn } from '../../questions/questionWords';

const FARM = 'aaaaaaaa-0000-4000-8000-00000000000a';
const ME = '11111111-1111-4111-8111-111111111111';
const MUNIM = '22222222-2222-4222-8222-222222222222';
const LOG = 'log-drawer-1';
const LINE = 'exp-drawer-1';
const MONEY = moneyEntryIdFor(recordMoneySourceKey(LOG, 'activity-expense', LINE));
const SHARED = 'dddddddd-0000-4000-8000-00000000000d';

const h = vi.hoisted(() => ({
    farmCtx: null as unknown,
    lines: [] as unknown[],
}));

vi.mock('../../financeCommandService', () => ({ financeCommandService: { applyAdjustment: vi.fn() } }));
vi.mock('../../questions/MarkDoubleButton', () => ({ MarkDoubleButton: () => null }));
vi.mock('../../financeSelectors', () => ({
    financeSelectors: {
        peekBreakdown: () => ({ totals: { totalExpense: 0, totalIncome: 0, unverifiedTotal: 0 }, lines: h.lines }),
    },
}));
vi.mock('../../../../core/session/FarmContext', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => h.farmCtx,
}));

import { MoneyLensDrawer } from '../MoneyLensDrawer';

const line = (id: string, over: Record<string, unknown> = {}) => ({
    id, farmId: FARM, category: 'Machinery', sourceType: 'VoiceLog', dateTime: '2026-12-02T00:00:00Z', effectiveAmount: 1750,
    amount: 1750, notes: '', trustStatus: 'Unverified', reviewStatus: 'OK', adjustments: [], ...over,
});

const scope = (over: Record<string, unknown> = {}) => ({
    farmId: FARM, ownRecordsOnly: false, seeMoney: true, seeWages: true, seeAttendance: true, seeTests: true, seeCompliance: true,
    seeFarmOverview: true, ...over,
});

let db: AgriLogDatabase;

async function holdScopes(scopes: unknown[]) {
    await db.appMeta.put({ key: 'shramsafal_access_scopes_v1', value: { receivedAtUtc: '2026-12-06T00:00:00Z', scopes }, updatedAt: '2026-12-06T00:00:00Z' });
}

async function holdStory(forBucket = 'machinery') {
    await db.logs.put({
        id: LOG, schemaVersion: 1, date: '2026-12-02', isDeleted: 0,
        log: {
            id: LOG, date: '2026-12-02', meta: { farmId: FARM },
            activityExpenses: [{ id: LINE, reason: 'ट्रॅक्टर — दरपत्रकातून', category: 'Machinery', items: [], totalAmount: 1750,
                rateConfirmed: { forBucket, rateVersion: 3, estimate: 1800, confirmedByUserId: ME, confirmedAtUtc: '2026-12-02T06:00:00Z' } }],
        },
    } as never);
    for (const id of [MONEY, SHARED]) {
        await db.costEntries.put({ id, farmId: FARM, payload: { id, farmId: FARM, amount: 1750, categoryId: 'machinery_rent' }, updatedAt: 'x' } as never);
    }
    await db.financeCorrections.put({ id: 'c1', costEntryId: MONEY, payload: { id: 'c1', costEntryId: MONEY, originalAmount: 1750, correctedAmount: 1700,
        correctedByUserId: MUNIM, correctedAtUtc: '2026-12-03T06:00:00Z', reason: 'तास कमी' }, updatedAt: 'x' } as never);
    await db.financeCorrections.put({ id: 'c2', costEntryId: SHARED, payload: { id: 'c2', costEntryId: SHARED, originalAmount: 1000, correctedAmount: 900,
        correctedByUserId: MUNIM, correctedAtUtc: '2026-12-03T06:00:00Z', reason: 'बिल' }, updatedAt: 'x' } as never);
}

const open = () => render(<MoneyLensDrawer isOpen onClose={() => {}} nameOf={id => (id === MUNIM ? 'सुनील' : undefined)} />);
const historyTestId = `lens-history-${MONEY.toUpperCase()}`;

beforeEach(async () => {
    db = getDatabase();
    await db.open();
    await Promise.all(db.tables.map(t => t.clear()));
    h.farmCtx = { currentFarmId: FARM, currentFarm: null, farms: [{ farmId: FARM, role: 'Mukadam', authorities: [] }], meContext: { me: { userId: ME, displayName: 'अशोक' } } };
    // The server sends the id upper-cased here on purpose: the drawer must look it up lower-cased.
    h.lines = [line(MONEY.toUpperCase()), line(SHARED, { sharedPart: { wholeAmount: 1000 } })];
});
afterEach(() => cleanup());

describe('the changes list in the real drawer', () => {
    it('a seat that sees money: the confirmed line (me by name) and the correction (others through nameOf); the plot share lists nothing', async () => {
        await holdScopes([scope()]);
        await holdStory();
        open();
        await waitFor(() => expect(screen.getByTestId(`${historyTestId}-confirm`)).toBeInTheDocument());
        expect(screen.getByTestId(`${historyTestId}-confirm`)).toHaveTextContent('पक्का केला ₹१,७५० · अशोक');
        expect(screen.getByTestId(`${historyTestId}-confirm`)).toHaveTextContent('दर आवृत्ती ३ · अंदाज होता ₹१,८००');
        expect(screen.getByTestId(`${historyTestId}-correction-c1`)).toHaveTextContent('₹१,७५० → ₹१,७०० · सुनील');
        expect(screen.queryByTestId(`lens-history-${SHARED}`)).toBeNull();
        expect(screen.getByTestId(`lens-part-${SHARED}`)).toBeInTheDocument();
    });

    it('a seat whose scope says no money gets nothing', async () => {
        await holdScopes([scope({ seeMoney: false, seeWages: false })]);
        await holdStory();
        open();
        // Let every read land, then check nothing was drawn.
        await new Promise(r => setTimeout(r, 300));
        expect(screen.queryByTestId(historyTestId)).toBeNull();
        expect(document.body.textContent).not.toContain('या खर्चातले बदल');
    });

    it('no stored answer and no see-money authority: the door refuses by default', async () => {
        await holdStory();
        open();
        await new Promise(r => setTimeout(r, 300));
        expect(screen.queryByTestId(historyTestId)).toBeNull();
    });

    it('no stored answer, but /me/context gives see money: the list shows', async () => {
        h.farmCtx = { ...(h.farmCtx as object), farms: [{ farmId: FARM, role: 'Mukadam', authorities: [{ name: 'SeeMoney' }] }] };
        await holdStory();
        open();
        await waitFor(() => expect(screen.getByTestId(`${historyTestId}-confirm`)).toBeInTheDocument());
    });

    it('fix round 2 (m1): no stored scope and /me/context gives SeeMoney only: a wage’s rate version and estimate are hidden', async () => {
        h.farmCtx = { ...(h.farmCtx as object), farms: [{ farmId: FARM, role: 'Mukadam', authorities: [{ name: 'SeeMoney' }] }] };
        await holdStory('labour');
        open();
        await waitFor(() => expect(screen.getByTestId(`${historyTestId}-confirm`)).toBeInTheDocument());
        expect(screen.getByTestId(`${historyTestId}-confirm`).textContent).toBe(`पक्का केला ₹१,७५० · अशोक · ${dayIn('2026-12-02', 'mr')}`);
    });

    it('fix round 2 (m1): no stored scope, /me/context gives SeeMoney and SeeWages: shown', async () => {
        h.farmCtx = { ...(h.farmCtx as object), farms: [{ farmId: FARM, role: 'Mukadam', authorities: [{ name: 'SeeMoney' }, { name: 'SeeWages' }] }] };
        await holdStory('labour');
        open();
        await waitFor(() => expect(screen.getByTestId(`${historyTestId}-confirm`)).toBeInTheDocument());
        expect(screen.getByTestId(`${historyTestId}-confirm`)).toHaveTextContent('दर आवृत्ती ३ · अंदाज होता ₹१,८००');
    });

    it('fix round 2 (m1): an own-records-only seat (even with see money and see wages) gets no wage rate', async () => {
        await holdScopes([scope({ ownRecordsOnly: true })]);
        await holdStory('labour');
        open();
        await waitFor(() => expect(screen.getByTestId(`${historyTestId}-confirm`)).toBeInTheDocument());
        expect(screen.getByTestId(`${historyTestId}-confirm`).textContent).toBe(`पक्का केला ₹१,७५० · अशोक · ${dayIn('2026-12-02', 'mr')}`);
    });

    it('fix round 2 (m1): a seat with see wages sees the wage rate version and estimate', async () => {
        await holdScopes([scope()]);
        await holdStory('labour');
        open();
        await waitFor(() => expect(screen.getByTestId(`${historyTestId}-confirm`)).toBeInTheDocument());
        expect(screen.getByTestId(`${historyTestId}-confirm`)).toHaveTextContent('दर आवृत्ती ३ · अंदाज होता ₹१,८००');
    });

    it('a seat without see wages: a confirmed WAGE line keeps amount, who, when — no rate version, no estimate', async () => {
        await holdScopes([scope({ seeWages: false })]);
        await holdStory('labour');
        open();
        await waitFor(() => expect(screen.getByTestId(`${historyTestId}-confirm`)).toBeInTheDocument());
        const text = screen.getByTestId(`${historyTestId}-confirm`).textContent ?? '';
        expect(text).toContain('पक्का केला ₹१,७५० · अशोक');
        expect(text).not.toContain('दर आवृत्ती');
        expect(text).not.toContain('अंदाज होता');
    });
});
