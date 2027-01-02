// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — pilot lane RATE; widened by S5 stage 1 (D-206). The "अंदाजे" cost from the rate list on
 * the money home, KEPT APART from confirmed money:
 *   - "दरपत्रकातून अंदाजे खर्च": "3 तास × ₹ 900 तासाला", "अंदाजे ₹ 2,700", "दरपत्रकातून · दर आवृत्ती 1"; a line that states its cost is not here;
 *   - a rate the record cannot use (per trip): the rate, and "no estimate", never an amount;
 *   - the card says it is not counted until confirmed; every money figure is IDENTICAL with and without estimates, and nothing is written;
 *   - the confirm: "हा खर्च बरोबर" saves ONE marked line through ONE updateLog; a seat the server would refuse sees no button, only who
 *     confirms; anything else that cannot confirm says nothing (review B004); a rate changed between the show and the tap is shown again with
 *     "दर बदलला आहे…" and nothing is saved;
 *   - a confirmed line not sent yet: "पक्का केला — अजून पाठवलेला नाही", totals unchanged;
 *   - nothing to estimate, no rates, or a seat that does not read work rates: no card at all; English mode is English only.
 * R18 W6.1 (founder D-244): these records carry no maker stamp and were not made on this phone, so they are SOMEONE ELSE's: the owner approves
 * their cost ("खर्च मंजूर करा", "मंजूर केला — अजून पाठवलेला नाही"); his own records keep the पक्का words (`wordRule.d244.test.tsx`).
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en', answer: null as null | Record<string, unknown>, farmCtx: null as null | Record<string, unknown> }));
vi.mock('../../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../../../../core/session/FarmContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => h.farmCtx,
}));
vi.mock('../../farmRates/farmRatesApi', async (importActual) => {
    const real = await importActual<typeof import('../../farmRates/farmRatesApi')>();
    return { ...real, fetchFarmRates: vi.fn(async () => (h.answer ? real.farmRatesFrom(h.answer) : null)), fetchRateSuggestions: vi.fn(async () => []) };
});

import { MachineEstimateCard } from '../MachineEstimateCard';
import FinanceManagerHome from '../../../../pages/FinanceManagerHome';
import type { DailyLog, FarmerProfile, MachineryEvent } from '../../../../types';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { DexieFarmSetupRepository } from '../../../../infrastructure/storage/DexieFarmSetupRepository';
import { farmSetupFromDto } from '../../../../infrastructure/storage/farmSetupRow';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { FARM_A, MACHINE_A, fullFarmDto } from '../../../../infrastructure/storage/__tests__/farmSetupFixtures';
import { mergeFarmRates } from '../../farmRates/farmRatesStore';
import { financeService } from '../../financeService';
import { financeSelectors } from '../../financeSelectors';
import type { RateConfirmSaver } from '../../estimates/rateConfirmSaver';

configure({ asyncUtilTimeout: 5000 });

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const DEVANAGARI = /[ऀ-ॿ]/;
const rate = (over: Record<string, unknown> = {}) => ({
    id: '00000000-0000-4000-8000-00000000c001', rateLineId: MACHINE_A, farmId: FARM_A, version: 1, kind: 'Work', itemName: 'महिंद्रा 575', unit: null,
    basis: 'PerHour', workerCategory: null, amount: 900, currencyCode: 'INR', effectiveFrom: '2026-11-01', season: null, endsOn: null, retired: false,
    suggestionId: null, createdByUserId: OWNER, createdAtUtc: '2026-11-01T05:00:00.000Z', ...over,
});
const answer = (rates: unknown[], over: Record<string, unknown> = {}) => ({ mayWrite: true, seeInputPrices: true, seeWorkRates: true, rates, ...over });

const machine = (over: Partial<MachineryEvent> = {}): MachineryEvent => ({ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 3, ...over });
const log = (id: string, date: string, machinery: MachineryEvent[], over: Partial<DailyLog> = {}): DailyLog => ({
    id, date, context: { selection: [] }, dayOutcome: null, cropActivities: [], irrigation: [], labour: [], inputs: [], machinery, ...over,
} as unknown as DailyLog);

const LOGS = [
    log('l1', '2026-11-25', [machine()]),
    log('l2', '2026-11-24', [machine({ id: 'm2', rentalCost: 1500 })]),
];

const saver = () => {
    const updateLog = vi.fn(async (_id: string, updates: Partial<DailyLog>) => ({ success: true, log: { ...LOGS[0], ...updates } as DailyLog }));
    return { updateLog, setHistory: vi.fn(), profile: {} as FarmerProfile } satisfies RateConfirmSaver;
};

/** The primary owner, as the server answers him: he checks money entries (ReviewMoney), all plots. */
const OWNER_CTX = { farms: [{ farmId: FARM_A, role: 'PrimaryOwner', permissions: ['ReviewMoney', 'SeeMoney'], plotScope: 'AllPlots' }] };

beforeEach(async () => {
    h.language = 'mr';
    h.answer = answer([rate()]);
    h.farmCtx = OWNER_CTX;
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.mutationQueue.clear(), db.farmMachines.clear(), db.farmWaterSources.clear(), db.farmPowerTimes.clear(), db.plotWater.clear(),
        db.appMeta.clear(), db.costEntries.clear()]);
    await new DexieFarmSetupRepository(db).replaceFarms([farmSetupFromDto(fullFarmDto(), 'now')!.set]);
});
afterEach(() => cleanup());

describe('the अंदाजे cost from the rate list, apart from confirmed money', () => {
    it('his rate x his hours, with the rate version; a line that stated its cost is not here; the apart line', async () => {
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={null} />);
        const card = await screen.findByTestId('machine-estimate');
        expect(card).toHaveTextContent('दरपत्रकातून अंदाजे खर्च');
        const row = within(card).getByTestId('machine-estimate-l1:m1');
        expect(row).toHaveTextContent('महिंद्रा 575');
        expect(within(row).getByTestId('machine-estimate-l1:m1-basis')).toHaveTextContent('3 तास × ₹ 900 तासाला');
        expect(within(row).getByTestId('machine-estimate-l1:m1-amount')).toHaveTextContent('अंदाजे ₹ 2,700');
        expect(within(row).getByTestId('machine-estimate-l1:m1-source')).toHaveTextContent('दरपत्रकातून · दर आवृत्ती 1');
        expect(within(card).queryByTestId('machine-estimate-l2:m2')).not.toBeInTheDocument();
        expect(within(card).getByTestId('machine-estimate-total')).toHaveTextContent('अंदाजे एकूण ₹ 2,700');
        expect(within(card).getByTestId('machine-estimate-apart')).toHaveTextContent('हा अंदाज आहे. मंजूर केल्याशिवाय तो कोणत्याही एकूण खर्चात धरला जात नाही.');
    });

    it('a rate the record cannot use says so, with no amount; a per-acre rate with no plot area is refused with words', async () => {
        h.answer = answer([rate({ basis: 'PerTrip', amount: 1500 })]);
        const { unmount } = render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={null} />);
        const row = await screen.findByTestId('machine-estimate-l1:m1');
        expect(row).toHaveTextContent('दर ₹ 1,500');
        expect(row).toHaveTextContent('नोंदीत किती ते सांगितलेलं नाही, म्हणून अंदाज नाही.');
        expect(row).not.toHaveTextContent('अंदाजे ₹');
        expect(screen.queryByTestId('machine-estimate-total')).not.toBeInTheDocument();
        unmount();
        await getDatabase().appMeta.clear();
        h.answer = answer([rate({ basis: 'PerAcre', amount: 800 })]);
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={null} />);
        expect(await screen.findByTestId('machine-estimate-l1:m1-refused')).toHaveTextContent('प्लॉटचं क्षेत्र लिहिलेलं नाही, म्हणून अंदाज नाही.');
    });

    it('no rate on the machine, or a seat that does not read work rates: no card at all', async () => {
        h.answer = answer([]);
        const { unmount } = render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} />);
        await waitFor(async () => expect(await getDatabase().appMeta.get(`shramsafal_farm_rate_access_v1:${FARM_A}`)).toBeDefined());
        expect(screen.queryByTestId('machine-estimate')).not.toBeInTheDocument();
        unmount();
        await getDatabase().appMeta.clear();
        h.answer = answer([rate()], { seeWorkRates: false, mayWrite: false });
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} />);
        await waitFor(async () => expect(await getDatabase().appMeta.get(`shramsafal_farm_rate_access_v1:${FARM_A}`)).toBeDefined());
        await new Promise(r => setTimeout(r, 50));
        expect(screen.queryByTestId('machine-estimate')).not.toBeInTheDocument();
    });

    it('English mode is English only (his machine name aside)', async () => {
        h.language = 'en';
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={saver()} />);
        const card = await screen.findByTestId('machine-estimate');
        expect(card).toHaveTextContent('Estimated cost from the rate list');
        expect(card).toHaveTextContent('3 hr × ₹ 900 per hour');
        expect(card).toHaveTextContent('about ₹ 2,700');
        expect(card).toHaveTextContent('from the rate list · rate version 1');
        expect(card).toHaveTextContent('This cost is right');
        expect((card.textContent ?? '').replace(/महिंद्रा 575/g, '')).not.toMatch(DEVANAGARI);
    });

    it('every money figure is IDENTICAL with and without estimates, and showing them writes nothing anywhere (review B006)', async () => {
        const db = getDatabase();
        await db.costEntries.put({ id: '00000000-0000-4000-8000-00000000e001', farmId: FARM_A, updatedAt: 'now',
            payload: { id: '00000000-0000-4000-8000-00000000e001', farmId: FARM_A, categoryId: 'fertilizer', amount: 500, entryDate: '2026-11-20', direction: 'Expense' } });
        await financeService.refreshFromPhone();
        // The money home's own figures: "एकूण खर्च", "तपासणी बाकी" and every pipeline tile.
        const figures = () => [screen.getByTestId('fin-quick-spent'), screen.getByTestId('fin-quick-waiting'), ...screen.queryAllByTestId(/^fin-tile-/)]
            .map(el => `${el.getAttribute('data-testid')}=${el.textContent}`);
        // The ledger's figures every other money view reads (the ledger, reports, a plot's day cost): totals, trusted totals, the breakdown, buckets.
        const ledger = () => JSON.stringify({
            cost: financeSelectors.getTotalCost(), income: financeSelectors.getTotalIncome(), trusted: financeSelectors.getTrustedTotals(),
            breakdown: financeSelectors.peekBreakdown(), buckets: financeSelectors.getPipelineBuckets(),
            events: financeSelectors.peekEffectiveMoneyEvents().map(e => [e.id, e.amount]),
        }, (key, value) => (key === 'createdAt' ? undefined : value)); // the read's own clock stamp is not a money figure
        // What is stored: money rows, records, the queue (no estimate is ever written, so no view can reach one).
        const stored = async () => JSON.stringify([await db.costEntries.toArray(), await db.logs.toArray(), await db.mutationQueue.toArray()]);

        const without = render(<FinanceManagerHome currentRoute="finance-manager" onNavigate={vi.fn()} onBack={vi.fn()} farmId={FARM_A} logs={[]} />);
        await screen.findByTestId('fin-quick-spent');
        const figuresWithout = figures();
        expect(screen.getByTestId('fin-quick-spent').textContent).toContain('500');
        const ledgerWithout = ledger();
        const storedWithout = await stored();
        without.unmount();

        render(<FinanceManagerHome currentRoute="finance-manager" onNavigate={vi.fn()} onBack={vi.fn()} farmId={FARM_A} logs={LOGS} />);
        expect(await screen.findByTestId('machine-estimate')).toHaveTextContent('अंदाजे ₹ 2,700');
        expect(figures()).toEqual(figuresWithout);
        expect(ledger()).toBe(ledgerWithout);
        expect(await stored()).toBe(storedWithout);
        expect(ledger()).not.toContain('2700');
    });
});

describe('the confirm', () => {
    it('"हा खर्च बरोबर" saves ONE marked line through ONE updateLog', async () => {
        const s = saver();
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={s} />);
        fireEvent.click(await screen.findByTestId('machine-estimate-l1:m1-confirm'));
        await waitFor(() => expect(s.updateLog).toHaveBeenCalledTimes(1));
        const updates = (s.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>])[1];
        expect(updates.activityExpenses).toHaveLength(1);
        expect(updates.activityExpenses?.[0]).toMatchObject({
            category: 'Machinery', reason: 'महिंद्रा 575 — दरपत्रकातून', totalAmount: 2700, provenance: 'confirmed',
            rateConfirmed: { forLineId: 'm1', rateLineId: MACHINE_A, rateVersion: 1, basis: 'PerHour', quantity: 3, quantityFrom: 'saidHours', rateAmount: 900, estimate: 2700 },
        });
    });

    it('"बदला": another amount and an optional reason; the mark keeps the estimate', async () => {
        const s = saver();
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={s} />);
        fireEvent.click(await screen.findByTestId('machine-estimate-l1:m1-change'));
        const sheet = await screen.findByTestId('rate-confirm-sheet');
        expect(sheet).toHaveTextContent('खर्च मंजूर करा');
        expect(sheet).toHaveTextContent('कारण (हवं तर)');
        fireEvent.change(within(sheet).getByTestId('rate-confirm-amount'), { target: { value: '2500' } });
        fireEvent.click(within(sheet).getByTestId('rate-confirm-save'));
        await waitFor(() => expect(s.updateLog).toHaveBeenCalledTimes(1));
        const line = (s.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>])[1].activityExpenses?.[0];
        expect([line?.totalAmount, line?.rateConfirmed?.estimate]).toEqual([2500, 2700]);
        expect(line?.rateConfirmed).not.toHaveProperty('reason');
    });

    it('the owner sees no false "who confirms" sentence: no save path yet, rights not known yet, or a line that cannot be confirmed (review B004)', async () => {
        // No save path yet (the router has not set it): nothing.
        const first = render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={null} />);
        await screen.findByTestId('machine-estimate-l1:m1-amount');
        expect(screen.queryByTestId('machine-estimate-l1:m1-confirm')).not.toBeInTheDocument();
        expect(screen.queryByTestId('machine-estimate-l1:m1-no-right')).not.toBeInTheDocument();
        first.unmount();
        // Rights not known yet (no farm answer): nothing.
        h.farmCtx = null;
        const second = render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={saver()} />);
        await screen.findByTestId('machine-estimate-l1:m1-amount');
        expect(screen.queryByTestId('machine-estimate-l1:m1-confirm')).not.toBeInTheDocument();
        expect(screen.queryByTestId('machine-estimate-l1:m1-no-right')).not.toBeInTheDocument();
        second.unmount();
        // His machine line without its own id (the mark could not name it): the estimate, no button, no sentence.
        h.farmCtx = OWNER_CTX;
        render(<MachineEstimateCard farmId={FARM_A} logs={[log('l3', '2026-11-25', [machine({ id: '' })])]} save={saver()} />);
        await screen.findByTestId('machine-estimate-l3:0-amount');
        expect(screen.queryByTestId('machine-estimate-l3:0-confirm')).not.toBeInTheDocument();
        expect(screen.queryByTestId('machine-estimate-l3:0-no-right')).not.toBeInTheDocument();
    });

    it('a chosen-plots seat, even with the review-money right, cannot confirm (the server rule): no buttons, who confirms it (review minor 3)', async () => {
        h.farmCtx = { farms: [{ farmId: FARM_A, role: 'Mukadam', permissions: ['ReviewMoney', 'SeeMoney'], plotScope: 'ChosenPlots' }] };
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={saver()} />);
        const row = await screen.findByTestId('machine-estimate-l1:m1');
        await waitFor(() => expect(within(row).getByTestId('machine-estimate-l1:m1-no-right')).toBeInTheDocument());
        expect(within(row).queryByTestId('machine-estimate-l1:m1-confirm')).not.toBeInTheDocument();
        expect(within(row).queryByTestId('machine-estimate-l1:m1-change')).not.toBeInTheDocument();
    });

    it('a seat without the review-money right sees no button, only who confirms it', async () => {
        h.farmCtx = { farms: [{ farmId: FARM_A, role: 'Worker', permissions: ['SeeMoney'] }] };
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={saver()} />);
        const row = await screen.findByTestId('machine-estimate-l1:m1');
        expect(within(row).queryByTestId('machine-estimate-l1:m1-confirm')).not.toBeInTheDocument();
        expect(within(row).queryByTestId('machine-estimate-l1:m1-change')).not.toBeInTheDocument();
        expect(within(row).getByTestId('machine-estimate-l1:m1-no-right')).toHaveTextContent('पैशांच्या नोंदी तपासणारी व्यक्ती हा खर्च पक्का करेल.');
    });

    it('the rate changed between the show and the tap: the new estimate is shown, "दर बदलला आहे…", nothing saved', async () => {
        const s = saver();
        render(<MachineEstimateCard farmId={FARM_A} logs={LOGS} save={s} />);
        const confirm = await screen.findByTestId('machine-estimate-l1:m1-confirm');
        await mergeFarmRates(getDatabase(), [rate({ id: '00000000-0000-4000-8000-00000000c002', version: 2, amount: 1000, effectiveFrom: '2026-11-20' })], 'now', FARM_A);
        fireEvent.click(confirm);
        expect(await screen.findByTestId('machine-estimate-l1:m1-notice')).toHaveTextContent('दर बदलला आहे. नवा अंदाज पाहून पुन्हा पक्का करा.');
        expect(screen.getByTestId('machine-estimate-l1:m1-amount')).toHaveTextContent('अंदाजे ₹ 3,000');
        expect(screen.getByTestId('machine-estimate-l1:m1-source')).toHaveTextContent('दर आवृत्ती 2');
        expect(s.updateLog).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('machine-estimate-l1:m1-confirm'));
        await waitFor(() => expect(s.updateLog).toHaveBeenCalledTimes(1));
        expect((s.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>])[1].activityExpenses?.[0].rateConfirmed).toMatchObject({ rateVersion: 2, estimate: 3000 });
    });

    it('a confirmed line not sent yet reads "मंजूर केला — अजून पाठवलेला नाही" (another\'s record, D-244); no second estimate; totals unchanged', async () => {
        const line = { id: 'conf-1', reason: 'महिंद्रा 575 — दरपत्रकातून', category: 'Machinery', items: [], totalAmount: 2700, provenance: 'confirmed',
            rateConfirmed: { forBucket: 'machinery', forLineId: 'm1', rateLineId: MACHINE_A, rateVersion: 1, basis: 'PerHour', quantity: 3, quantityFrom: 'saidHours', rateAmount: 900, estimate: 2700 } };
        const confirmed = log('l1', '2026-11-25', [machine()], { activityExpenses: [line] } as Partial<DailyLog>);
        await getDatabase().mutationQueue.add({
            deviceId: 'd', clientRequestId: 'r1', clientCommandId: 'c1', mutationType: SyncMutationName.ReviseLogContent, status: 'PENDING',
            payload: { dailyLogId: 'l1', baseVersion: 1, content: { schema: 1, activityExpenses: [line] } }, createdAt: '2026-11-25T06:00:00.000Z', updatedAt: 'x', retryCount: 0,
        });
        render(<FinanceManagerHome currentRoute="finance-manager" onNavigate={vi.fn()} onBack={vi.fn()} farmId={FARM_A} logs={[confirmed]} />);
        const held = await screen.findByTestId('machine-estimate-held-l1:conf-1');
        expect(held).toHaveTextContent('मंजूर केला — अजून पाठवलेला नाही');
        expect(screen.queryByTestId('machine-estimate-l1:m1')).not.toBeInTheDocument();
        expect(screen.queryByTestId('machine-estimate-total')).not.toBeInTheDocument();
        expect(screen.getByTestId('fin-home-empty')).toBeInTheDocument();
    });
});
