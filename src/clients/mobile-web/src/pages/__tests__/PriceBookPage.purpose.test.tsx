// @vitest-environment jsdom
/**
 * spec: S5 lane R (D-206; plan S5 section 3 "Phone") — "हा दर कशाचा?" on the दरपत्रक, through the real page, card and form
 * (only the list read and the outbox call are stubbed; the outbox itself is proven in farmRates/__tests__/farmRatePurpose):
 *   - the chips offered fit the line: day wages only on Work + per day, diesel only on an input, none elsewhere;
 *   - a typed line shows its type; an untyped wage / input line says it is not used for estimates; a machine line does not;
 *   - changing a typed line without touching the type keeps the type (never untyped by accident);
 *   - untyping a typed line sends `none`; a new untyped line sends no `purpose` at all.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FarmRatesView } from '../../features/finance/farmRates/useFarmRates';
import type { FarmRateRow } from '../../features/finance/farmRates/farmRateSchema';

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const FARM = '00000000-0000-4000-8000-0000000000f1';
const MEN = '00000000-0000-4000-8000-000000000201';
const SPRAY = '00000000-0000-4000-8000-000000000202';
const DIESEL = '00000000-0000-4000-8000-000000000203';
const TRACTOR = '00000000-0000-4000-8000-000000000204';
const ROTAVATOR_HOUR = '00000000-0000-4000-8000-000000000205';

const row = (over: Partial<FarmRateRow>): FarmRateRow => ({
    id: `v-${over.rateLineId}-${over.version ?? 1}`, rateLineId: MEN, farmId: FARM, version: 1, kind: 'Work', itemName: 'पुरुष मजूर',
    unit: null, basis: 'PerDay', workerCategory: null, amount: 450, currencyCode: 'INR', effectiveFrom: '2026-11-01',
    season: null, endsOn: null, retired: false, suggestionId: null, createdByUserId: OWNER, createdAtUtc: '2026-11-01T05:00:00.500Z',
    ...over,
});

const RATES: FarmRateRow[] = [
    row({ purpose: 'labour_day_men' }),
    row({ rateLineId: SPRAY, itemName: 'फवारणी', createdAtUtc: '2026-11-02T05:00:00.500Z' }),
    row({ rateLineId: DIESEL, kind: 'Input', itemName: 'डिझेल', unit: 'लिटर', basis: 'PerUnit', amount: 95, createdAtUtc: '2026-11-03T05:00:00.500Z' }),
    row({ rateLineId: TRACTOR, itemName: 'ट्रॅक्टर', amount: 2500, createdAtUtc: '2026-11-04T05:00:00.500Z' }),
    row({ rateLineId: ROTAVATOR_HOUR, itemName: 'नांगरणी', basis: 'PerHour', amount: 900, createdAtUtc: '2026-11-05T05:00:00.500Z' }),
];

const h = vi.hoisted(() => ({
    view: null as unknown as FarmRatesView,
    reload: vi.fn(),
    enqueue: vi.fn(async (input: unknown) => input),
    trigger: vi.fn(async () => undefined),
    language: undefined as string | undefined,
}));

vi.mock('../../features/finance/farmRates/useFarmRates', () => ({ useFarmRates: () => ({ ...h.view, reload: h.reload }) }));
vi.mock('../../application/usecases/sync/SetFarmRateCommand', async importOriginal => {
    const real = await importOriginal<typeof import('../../application/usecases/sync/SetFarmRateCommand')>();
    return { ...real, SetFarmRateCommand: { enqueue: h.enqueue } };
});
vi.mock('../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: h.trigger } }));
vi.mock('../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => (h.language ? { language: h.language } : undefined) }));

import PriceBookPage from '../PriceBookPage';

const view = (over: Partial<FarmRatesView> = {}): FarmRatesView => ({
    loading: false, rows: RATES, mayWrite: true, seeWorkRates: true, queued: [], drafts: [], suggestions: [], fromServer: true,
    machineLineIds: [TRACTOR], ...over,
});

const open = () => render(
    <PriceBookPage currentRoute="finance-price-book" onNavigate={vi.fn()} onBack={vi.fn()} farmId={FARM} selfUserId={OWNER} />,
);
const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const flush = () => new Promise(r => setTimeout(r, 0));
const saved = () => h.enqueue.mock.calls[0][0] as Record<string, unknown>;

beforeEach(() => { h.view = view(); h.language = undefined; });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('the card says what each line is for', () => {
    it('a typed line shows its type; an untyped wage or input line says it is not used for estimates', () => {
        open();
        expect(screen.getByTestId(`rate-purpose-${MEN}`)).toHaveTextContent('मजुरी — पुरुष (दिवसाला)');
        expect(screen.queryByTestId(`rate-untyped-${MEN}`)).toBeNull();
        expect(screen.getByTestId(`rate-untyped-${SPRAY}`)).toHaveTextContent('प्रकार निवडलेला नाही — अंदाजासाठी वापरला जात नाही');
        expect(screen.getByTestId(`rate-untyped-${DIESEL}`)).toHaveTextContent('प्रकार निवडलेला नाही — अंदाजासाठी वापरला जात नाही');
    });

    it('a machine line needs no type (no note), nor does a line that cannot take one (per hour)', () => {
        open();
        expect(screen.queryByTestId(`rate-untyped-${TRACTOR}`)).toBeNull();
        expect(screen.queryByTestId(`rate-untyped-${ROTAVATOR_HOUR}`)).toBeNull();
        expect(screen.queryByTestId(`rate-purpose-${TRACTOR}`)).toBeNull();
    });

    it('English mode: the English twins', () => {
        h.language = 'en';
        open();
        expect(screen.getByTestId(`rate-purpose-${MEN}`)).toHaveTextContent('Wages — men (per day)');
        expect(screen.getByTestId(`rate-untyped-${SPRAY}`)).toHaveTextContent('No type chosen — not used for estimates');
    });
});

describe('the chips offered fit the line', () => {
    it('a work rate per day: the three day wages and "दुसरं काही"; per hour: no chips', () => {
        open();
        fireEvent.click(screen.getByTestId('rate-new'));
        fireEvent.click(screen.getByTestId('rate-kind-Work'));
        expect(screen.getByText('हा दर कशाचा?')).toBeInTheDocument();
        expect(screen.getByTestId('rate-purpose-labour_day_any')).toHaveTextContent('मजुरी — सगळ्यांसाठी (दिवसाला)');
        expect(screen.getByTestId('rate-purpose-labour_day_men')).toHaveTextContent('मजुरी — पुरुष (दिवसाला)');
        expect(screen.getByTestId('rate-purpose-labour_day_women')).toHaveTextContent('मजुरी — महिला (दिवसाला)');
        expect(screen.getByTestId('rate-purpose-none')).toHaveTextContent('दुसरं काही');
        expect(screen.queryByTestId('rate-purpose-diesel_litre')).toBeNull();
        fireEvent.click(screen.getByTestId('rate-basis-PerHour'));
        expect(screen.queryByText('हा दर कशाचा?')).toBeNull();
        expect(screen.queryByTestId('rate-purpose-labour_day_any')).toBeNull();
    });

    it('an input price: only diesel and "दुसरं काही"', () => {
        open();
        fireEvent.click(screen.getByTestId('rate-new'));
        expect(screen.getByTestId('rate-purpose-diesel_litre')).toHaveTextContent('डिझेल (लिटरला)');
        expect(screen.getByTestId('rate-purpose-none')).toBeInTheDocument();
        expect(screen.queryByTestId('rate-purpose-labour_day_any')).toBeNull();
    });
});

describe('what a save sends', () => {
    it('a new day wage typed "महिला" sends labour_day_women', async () => {
        open();
        fireEvent.click(screen.getByTestId('rate-new'));
        fireEvent.click(screen.getByTestId('rate-kind-Work'));
        type('rate-item', 'बाई मजूर');
        fireEvent.click(screen.getByTestId('rate-purpose-labour_day_women'));
        type('rate-amount', '350');
        fireEvent.click(screen.getByTestId('rate-save'));
        await flush();
        expect(saved()).toMatchObject({ kind: 'Work', basis: 'PerDay', purpose: 'labour_day_women', amount: 350 });
    });

    it('a new line left as "दुसरं काही" sends no purpose at all', async () => {
        open();
        fireEvent.click(screen.getByTestId('rate-new'));
        type('rate-item', 'युरिया');
        type('rate-unit', 'पोते');
        type('rate-amount', '1350');
        fireEvent.click(screen.getByTestId('rate-save'));
        await flush();
        expect(saved()).not.toHaveProperty('purpose');
    });

    it('changing only the amount of a typed line keeps its type', async () => {
        open();
        fireEvent.click(screen.getByTestId(`rate-change-${MEN}`));
        expect(screen.getByTestId('rate-purpose-labour_day_men')).toHaveAttribute('aria-pressed', 'true');
        type('rate-amount', '500');
        fireEvent.click(screen.getByTestId('rate-save'));
        await flush();
        expect(saved()).toMatchObject({ rateLineId: MEN, amount: 500, purpose: 'labour_day_men' });
    });

    it('he untypes a typed line ("दुसरं काही"): `none` is sent', async () => {
        open();
        fireEvent.click(screen.getByTestId(`rate-change-${MEN}`));
        fireEvent.click(screen.getByTestId('rate-purpose-none'));
        fireEvent.click(screen.getByTestId('rate-save'));
        await flush();
        expect(saved()).toMatchObject({ rateLineId: MEN, purpose: 'none' });
    });

    it('a typed day wage moved to per hour cannot keep a day-wage type: `none` is sent, never an invalid pair', async () => {
        open();
        fireEvent.click(screen.getByTestId(`rate-change-${MEN}`));
        fireEvent.click(screen.getByTestId('rate-basis-PerHour'));
        fireEvent.click(screen.getByTestId('rate-save'));
        await flush();
        expect(saved()).toMatchObject({ rateLineId: MEN, basis: 'PerHour', purpose: 'none' });
    });

    it('one tap in "दर बदला" types an untyped line (a new version)', async () => {
        open();
        fireEvent.click(screen.getByTestId(`rate-change-${SPRAY}`));
        fireEvent.click(screen.getByTestId('rate-purpose-labour_day_any'));
        fireEvent.click(screen.getByTestId('rate-save'));
        await flush();
        expect(saved()).toMatchObject({ rateLineId: SPRAY, purpose: 'labour_day_any', change: 'set' });
    });

    it('fix round 1 (B002): a machine day rate (Work + PerDay) offers no type chips and sends no purpose', async () => {
        open();
        fireEvent.click(screen.getByTestId(`rate-change-${TRACTOR}`));
        expect(screen.queryByText('हा दर कशाचा?')).toBeNull();
        expect(screen.queryByTestId('rate-purpose-labour_day_any')).toBeNull();
        expect(screen.queryByTestId('rate-purpose-none')).toBeNull();
        type('rate-amount', '2600');
        fireEvent.click(screen.getByTestId('rate-save'));
        await flush();
        expect(saved()).toMatchObject({ rateLineId: TRACTOR, kind: 'Work', basis: 'PerDay', amount: 2600 });
        expect(saved()).not.toHaveProperty('purpose');
    });

    it('fix round 1 (B002): a real labour day line beside it still offers the wage chips', () => {
        open();
        fireEvent.click(screen.getByTestId(`rate-change-${SPRAY}`));
        expect(screen.getByText('हा दर कशाचा?')).toBeInTheDocument();
        expect(screen.getByTestId('rate-purpose-labour_day_men')).toBeInTheDocument();
    });

    it('changing an untyped line without picking a type sends no purpose (the server keeps what it holds)', async () => {
        open();
        fireEvent.click(screen.getByTestId(`rate-change-${SPRAY}`));
        type('rate-amount', '480');
        fireEvent.click(screen.getByTestId('rate-save'));
        await flush();
        expect(saved()).not.toHaveProperty('purpose');
    });
});
