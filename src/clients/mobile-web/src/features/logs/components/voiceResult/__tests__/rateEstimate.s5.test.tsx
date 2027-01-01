// @vitest-environment jsdom
/**
 * S5 stage 1 (D-206, 29 Nov) - the rate-list estimate on the result screen:
 *   - the screen mounts "दरपत्रकातून अंदाज" with THIS recording's records and the farm (mount only, nothing restructured);
 *   - the block: a per-acre rate x the recorded area of the record's plots, read from the crop list in his own unit (20 गुंठे + 1 एकर = 1.5
 *     acres), labelled "प्लॉटचं पूर्ण क्षेत्र धरून", with the rate version and the apart line; no rates on this phone = nothing at all;
 *   - a confirmed line on the record (review B001): neutral "<machine> — दरपत्रकातून" without queue facts; held / refused words while the queue
 *     says so; "<machine> — दरपत्रकातून पक्का" only once the server holds it - in the part list and the feed headline.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
const h = vi.hoisted(() => ({ answer: null as null | Record<string, unknown> }));
vi.mock('../../../../finance/farmRates/farmRatesApi', async (importActual) => {
    const real = await importActual<typeof import('../../../../finance/farmRates/farmRatesApi')>();
    return { ...real, fetchFarmRates: vi.fn(async () => (h.answer ? real.farmRatesFrom(h.answer) : null)), fetchRateSuggestions: vi.fn(async () => []) };
});

import type { DailyLog } from '../../../../../domain/types/log.types';
import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { DexieFarmSetupRepository } from '../../../../../infrastructure/storage/DexieFarmSetupRepository';
import { farmSetupFromDto } from '../../../../../infrastructure/storage/farmSetupRow';
import { FARM_A, MACHINE_A, fullFarmDto } from '../../../../../infrastructure/storage/__tests__/farmSetupFixtures';
import RateEstimateBlock from '../RateEstimateBlock';
import { partEntriesOf, type ConfirmedLineState, type ConfirmedLineStates } from '../resultModel';
import { workDoneOf } from '../../../../../core/navigation/activityFeedEntries';
import { useConfirmedLineStates } from '../../../../finance/estimates/confirmState';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import { clearAuthSession, setAuthSession } from '../../../../../infrastructure/storage/AuthTokenStore';

const rate = (over: Record<string, unknown> = {}) => ({
    id: '00000000-0000-4000-8000-00000000c001', rateLineId: MACHINE_A, farmId: FARM_A, version: 3, kind: 'Work', itemName: 'महिंद्रा 575', unit: null,
    basis: 'PerAcre', workerCategory: null, amount: 800, currencyCode: 'INR', effectiveFrom: '2026-11-01', season: null, endsOn: null, retired: false,
    suggestionId: null, createdByUserId: 'owner', createdAtUtc: '2026-11-01T05:00:00.000Z', ...over,
});

const record = (over: Partial<DailyLog> = {}): DailyLog => ({
    id: 'log-now', date: '2026-11-25', dayOutcome: null, cropActivities: [], irrigation: [], labour: [], inputs: [], activityExpenses: [],
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['p1', 'p2'], selectedPlotNames: ['G1', 'G2'] }] },
    machinery: [{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 3 }],
    ...over,
} as unknown as DailyLog);

beforeEach(async () => {
    h.answer = { mayWrite: true, seeInputPrices: true, seeWorkRates: true, rates: [rate()] };
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.mutationQueue.clear(), db.farmMachines.clear(), db.appMeta.clear(), db.crops.clear(), db.plots.clear(), db.costEntries.clear()]);
    await new DexieFarmSetupRepository(db).replaceFarms([farmSetupFromDto(fullFarmDto(), 'now')!.set]);
    await db.crops.put({ id: 'c1', updatedAtMs: 1, data: { id: 'c1', name: 'Grapes', plots: [
        { id: 'p1', name: 'G1', baseline: { totalArea: 20, unit: 'Guntha' } },
        { id: 'p2', name: 'G2', baseline: { totalArea: 1, unit: 'Acre' } },
    ] } });
});
afterEach(() => { cleanup(); clearAuthSession(); });

describe('the result screen block', () => {
    it('per acre: the record\'s plots\' recorded area (20 गुंठे + 1 एकर = 1.5 acres) x ₹800 = ₹1,200, labelled, with the version and the apart line', async () => {
        // R18 W6.1 (D-244): the result screen shows the record HE just spoke (his stamp), so its estimate keeps the पक्का words.
        setAuthSession({ userId: 'owner', accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
        render(<RateEstimateBlock farmId={FARM_A} logs={[record({ meta: { createdByOperatorId: 'owner' } } as Partial<DailyLog>)]} save={null} />);
        const block = await screen.findByTestId('vr-rate-estimate');
        expect(block).toHaveTextContent('दरपत्रकातून अंदाज');
        await waitFor(() => expect(within(block).getByTestId('vr-rate-estimate-log-now:m1-basis')).toHaveTextContent('1.5 एकर × ₹ 800 एकरी · प्लॉटचं पूर्ण क्षेत्र धरून'));
        expect(within(block).getByTestId('vr-rate-estimate-log-now:m1-amount')).toHaveTextContent('अंदाजे ₹ 1,200');
        expect(within(block).getByTestId('vr-rate-estimate-log-now:m1-source')).toHaveTextContent('दरपत्रकातून · दर आवृत्ती 3');
        expect(within(block).getByTestId('vr-rate-estimate-apart')).toHaveTextContent('हा अंदाज आहे. पक्का केल्याशिवाय तो कोणत्याही एकूण खर्चात धरला जात नाही.');
        expect(within(block).queryByTestId('vr-rate-estimate-total'), 'the result screen block adds no total').not.toBeInTheDocument();
    });

    it('no rates on this phone: nothing at all', async () => {
        h.answer = { mayWrite: true, seeInputPrices: true, seeWorkRates: true, rates: [] };
        render(<RateEstimateBlock farmId={FARM_A} logs={[record()]} />);
        await waitFor(async () => expect(await getDatabase().appMeta.get(`shramsafal_farm_rate_access_v1:${FARM_A}`)).toBeDefined());
        await new Promise(r => setTimeout(r, 50));
        expect(screen.queryByTestId('vr-rate-estimate')).not.toBeInTheDocument();
    });
});

describe('a confirmed line on the record (review B001: "पक्का" only once the server holds it)', () => {
    const mark = { forBucket: 'machinery', forLineId: 'm1', rateLineId: MACHINE_A, rateVersion: 3, basis: 'PerAcre', quantity: 1.5, quantityFrom: 'plotArea', rateAmount: 800, estimate: 1200 };
    const confirmed = record({
        activityExpenses: [{ id: 'conf-1', reason: 'महिंद्रा 575 — दरपत्रकातून', category: 'Machinery', totalAmount: 1200, provenance: 'confirmed', rateConfirmed: mark }],
    } as unknown as Partial<DailyLog>);
    const states = (state: ConfirmedLineState): ConfirmedLineStates => new Map([['conf-1', state]]);
    const expense = (language: 'mr' | 'en', confirms?: ConfirmedLineStates) =>
        partEntriesOf(confirmed, language, false, confirms).filter(e => e.part === 'expense').map(e => e.value);

    it('with no queue facts (any caller that did not read the queue) it is NEUTRAL: never "पक्का"', () => {
        expect(expense('mr')).toEqual(['ट्रॅक्टर — दरपत्रकातून · ₹1200']);
        expect(expense('en')).toEqual(['Tractor — from the rate list · ₹1200']);
        expect(expense('mr').join()).not.toContain('पक्का');
    });

    it('held reads the held words, refused the refused words, sent "पक्का" - in the part list', () => {
        expect(expense('mr', states('held'))).toEqual(['ट्रॅक्टर — पक्का केला, अजून पाठवलेला नाही · ₹1200']);
        expect(expense('mr', states('refused'))).toEqual(['ट्रॅक्टर — पक्का झाला नाही · ₹1200']);
        expect(expense('mr', states('sent'))).toEqual(['ट्रॅक्टर — दरपत्रकातून पक्का · ₹1200']);
        expect(expense('en', states('held'))).toEqual(['Tractor — confirmed, not sent yet · ₹1200']);
        expect(expense('en', states('refused'))).toEqual(['Tractor — not confirmed · ₹1200']);
        expect(expense('en', states('sent'))).toEqual(['Tractor — confirmed from the rate list · ₹1200']);
    });

    // R18: the feed headline shows an amount only for a seat the owner lets see money (fail closed).
    it('the same in the feed headline (a record holding only the confirmed line), for a seat that sees money', () => {
        const only = { ...confirmed, machinery: [] } as DailyLog;
        expect(workDoneOf(only, 'mr', undefined, true)).toBe('यंत्र — दरपत्रकातून · ₹1200');
        expect(workDoneOf(only, 'mr', states('held'), true)).toBe('यंत्र — पक्का केला, अजून पाठवलेला नाही · ₹1200');
        expect(workDoneOf(only, 'mr', states('refused'), true)).toBe('यंत्र — पक्का झाला नाही · ₹1200');
        expect(workDoneOf(only, 'mr', states('sent'), true)).toBe('यंत्र — दरपत्रकातून पक्का · ₹1200');
        expect(workDoneOf(only, 'mr', states('sent'))).toBe('इतर खर्च');
    });

    it('the states come from the real sync queue: held (waiting), refused (parked), sent (applied, or no edit carrying it)', async () => {
        const db = getDatabase();
        const row = (id: string, status: string) => ({
            mutationType: SyncMutationName.ReviseLogContent, status, retryCount: 0, createdAt: '2026-11-25T10:00:00.000Z', deviceId: 'd', clientRequestId: id,
            payload: { dailyLogId: 'log-now', content: { activityExpenses: [{ id: 'conf-1', rateConfirmed: mark }] } },
        });
        const { result } = renderHook(() => useConfirmedLineStates([confirmed]));
        await waitFor(() => expect(result.current.get('conf-1')).toBe('sent'));
        const id = await db.mutationQueue.add(row('a', 'PENDING') as never);
        await waitFor(() => expect(result.current.get('conf-1')).toBe('held'));
        await db.mutationQueue.update(id, { status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.RateConfirm.Conflict' } as never);
        await waitFor(() => expect(result.current.get('conf-1')).toBe('refused'));
        await db.mutationQueue.update(id, { status: 'APPLIED' } as never);
        await waitFor(() => expect(result.current.get('conf-1')).toBe('sent'));
    });

    it('a confirmed line pulled WITHOUT its mark (a seat that reads no work rates) renders as a plain expense line', () => {
        const stripped = record({ activityExpenses: [{ id: 'conf-1', reason: 'महिंद्रा 575 — दरपत्रकातून', category: 'Machinery', items: [], totalAmount: 1200 }] } as unknown as Partial<DailyLog>);
        expect(partEntriesOf(stripped, 'mr').filter(e => e.part === 'expense').map(e => e.value)).toEqual(['महिंद्रा 575 — दरपत्रकातून · ₹1200']);
    });
});
