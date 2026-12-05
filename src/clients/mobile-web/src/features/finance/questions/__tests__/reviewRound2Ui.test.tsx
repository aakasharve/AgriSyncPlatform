// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY, second independent review - what he sees: neither correction surface saves an empty or
 * zero amount; a correction on its way says so on its row; one the server did not take says so at once, without leaving
 * the page, and its amount goes back; an entry on its way to nothing cannot be picked as the one kept.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
vi.mock('../../../../infrastructure/sync/AttachmentUploadWorker', () => ({ attachmentUploadWorker: { triggerNow: vi.fn() } }));
vi.mock('../../../export', () => ({
    useExportReport: () => ({ exportReport: vi.fn(async () => true), isExporting: false, error: null }),
    ExportButton: () => null,
}));
vi.mock('../../../../i18n/LanguageContext', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../core/session/FarmContext', async (importOriginal) => {
    const held = {
        currentFarmId: 'f0000000-0000-4000-8000-000000000001',
        currentFarm: { farmId: 'f0000000-0000-4000-8000-000000000001', role: 'PrimaryOwner', authorities: [{ name: 'SeeMoney' }, { name: 'ReviewMoney' }], permissions: ['ReviewMoney'] },
        meContext: { me: { userId: 'd0000000-0000-4000-8000-000000000001', displayName: 'रमेश' }, farms: [] },
    };
    return {
        ...(await importOriginal<typeof import('../../../../core/session/FarmContext')>()),
        useOptionalFarmContext: () => held,
        useFarmContext: () => held,
    };
});

import { mutationQueue } from '../../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import FinanceManagerHome from '../../../../pages/FinanceManagerHome';
import LedgerPage from '../../../../pages/LedgerPage';
import { latinLeftovers } from '../../../../pages/__tests__/financeFixtures';
import CostCorrectionSheet from '../../components/CostCorrectionSheet';
import { MoneyLensDrawer } from '../../components/MoneyLensDrawer';
import { financeService } from '../../financeService';
import { keepOne, pairOf } from '../possibleRepeat';
import { readMoneySnapshot } from '../moneySnapshot';
import { clearPhone, queueRows, seedServerMoney } from './seed';

const A = '60000000-0000-4000-8000-0000000000a1';
const B = '60000000-0000-4000-8000-0000000000b1';
const C = '60000000-0000-4000-8000-0000000000c1';
const LONG = { timeout: 8000 };
const ABOVE_ZERO = 'रक्कम ० पेक्षा जास्त हवी.';
const WAITING = 'दुरुस्ती पाठवायची बाकी';
const REFUSED = 'दुरुस्ती स्वीकारली नाही';

const find = (testId: string) => screen.findByTestId(testId, undefined, LONG);
const corrections = () => queueRows(SyncMutationName.CorrectCostEntry);

beforeEach(async () => {
    await clearPhone();
    await financeService.refreshFromPhone();
});
afterEach(() => cleanup());

describe('finding 1 - an empty or zero amount cannot be saved', () => {
    it.each(['', '0', '-3'])('the correction sheet, with "%s" typed: the save stays shut and says why', typed => {
        render(<CostCorrectionSheet costEntryId={A} originalAmount={900} category="Input" onClose={vi.fn()} onCorrected={vi.fn()} />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'चुकली होती' } });
        fireEvent.change(screen.getByRole('spinbutton'), { target: { value: typed } });
        expect(screen.getByText('दुरुस्ती जतन करा')).toBeDisabled();
        expect(screen.getByTestId('correction-amount-problem')).toHaveTextContent(ABOVE_ZERO);
        fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '600' } });
        expect(screen.getByText('दुरुस्ती जतन करा')).toBeEnabled();
        expect(screen.queryByTestId('correction-amount-problem')).toBeNull();
    });

    it.each(['', '0'])('the money drawer, with "%s" typed: the save stays shut and nothing is queued', async typed => {
        await seedServerMoney({ id: A, amount: 900 });
        await financeService.refreshFromPhone();
        render(<MoneyLensDrawer isOpen onClose={vi.fn()} />);
        fireEvent.click(await screen.findByText('दुरुस्त करा', undefined, LONG));
        fireEvent.change(screen.getByRole('spinbutton'), { target: { value: typed } });
        expect(screen.getByText('दुरुस्ती जतन करा')).toBeDisabled();
        expect(screen.getByTestId('lens-amount-problem')).toHaveTextContent(ABOVE_ZERO);
        fireEvent.click(screen.getByText('दुरुस्ती जतन करा'));
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(await corrections()).toEqual([]);
    });
});

describe('findings 1 and 2 - a row says where its correction stands', () => {
    const correct = () => mutationQueue.enqueue(SyncMutationName.CorrectCostEntry, {
        costEntryId: A, financeCorrectionId: '90000000-0000-4000-8000-000000000001', correctedAmount: 600, currencyCode: 'INR', reason: 'Owner correction',
    });

    it('वही: waiting is said on the row; refused is said at once and the amount goes back', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await correct();
        render(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);

        await waitFor(() => expect(screen.getByTestId(`ledger-row-${A}`)).toHaveTextContent(WAITING), LONG);
        expect(screen.getByTestId(`ledger-row-${A}`)).toHaveTextContent('₹ 600');
        expect(screen.getByTestId('ledger-out')).toHaveTextContent('₹ 600');

        const [row] = await corrections();
        await mutationQueue.markRejectedUserReview(row.id as number, 'refused', 'ShramSafal.BillPrice.Conflict');

        await waitFor(() => expect(screen.getByTestId(`ledger-row-${A}`)).toHaveTextContent(REFUSED), LONG);
        expect(screen.getByTestId(`ledger-row-${A}`)).toHaveTextContent('₹ 900');
        expect(screen.getByTestId('ledger-out')).toHaveTextContent('₹ 900');
        expect(screen.getByTestId(`ledger-row-${A}`)).not.toHaveTextContent(WAITING);
        expect(latinLeftovers(screen.getByTestId(`ledger-correction-${A}`))).toEqual([]);
    });

    it('पैसे व हिशोब: its total goes back too, without leaving the page, and the page then settles', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await correct();
        await financeService.refreshFromPhone();
        render(<FinanceManagerHome currentRoute="finance-manager" onNavigate={vi.fn()} />);
        await waitFor(() => expect(screen.getByTestId('fin-quick-spent')).toHaveTextContent('₹ 600'), LONG);

        const [row] = await corrections();
        await mutationQueue.markRejectedUserReview(row.id as number, 'refused', 'ShramSafal.InvalidCommand');

        await waitFor(() => expect(screen.getByTestId('fin-quick-spent')).toHaveTextContent('₹ 900'), LONG);
        // No endless re-read: the cache falls quiet.
        await new Promise(resolve => setTimeout(resolve, 500));
        const told = vi.fn();
        window.addEventListener('agrisync:finance-cache-updated', told);
        await new Promise(resolve => setTimeout(resolve, 500));
        window.removeEventListener('agrisync:finance-cache-updated', told);
        expect(told).not.toHaveBeenCalled();
    });

    it('the money drawer: the same words on the same line', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await correct();
        await financeService.refreshFromPhone();
        render(<MoneyLensDrawer isOpen onClose={vi.fn()} />);
        expect(await find(`lens-correction-${A}`)).toHaveTextContent(WAITING);

        const [row] = await corrections();
        await mutationQueue.markRejectedUserReview(row.id as number, 'refused', 'ShramSafal.InvalidCommand');

        await waitFor(() => expect(screen.getByTestId(`lens-correction-${A}`)).toHaveTextContent(REFUSED), LONG);
    });
});

describe('finding 8 - an entry on its way to nothing cannot be picked', () => {
    it('says why on its card and offers only the other', async () => {
        for (const [id, hour] of [[A, '08'], [B, '09'], [C, '10']]) {
            await seedServerMoney({ id, amount: 900, category: 'fuel', description: `डिझेल ${hour}`, createdAt: `2026-10-27T${hour}:00:00Z` });
        }
        await keepOne(pairOf(await readMoneySnapshot(), [A], [B])!, 'newer'); // A is on its way to nothing
        await financeService.refreshFromPhone();
        render(<MoneyLensDrawer isOpen onClose={vi.fn()} filters={{ sourceId: A }} />);
        fireEvent.click(await screen.findByText('दुरुस्त करा', undefined, LONG));
        fireEvent.click(await find('mark-double'));
        fireEvent.click(await find(`same-as-pick-${C}`));
        await find('repeat-sheet');

        expect(screen.getByTestId('repeat-blocked-earlier')).toHaveTextContent('ही नोंद स्वतःच काढली जात आहे, म्हणून ती धरता येत नाही.');
        expect(screen.queryByTestId('repeat-keep-earlier')).toBeNull();
        expect(screen.getByTestId('repeat-keep-newer')).toBeInTheDocument();
    });
});
