// @vitest-environment jsdom
/**
 * register G60 (D-204 / D-39, the phone half) - while "which plot" is not answered, the plots of an entry are only where
 * it is kept, so no split of its money is offered anywhere (the server refuses every kind:
 * `ShramSafal.SplitPlotNotDecided`), no plot is told it has a share waiting, and that refusal has its own words.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));
vi.mock('../../../../infrastructure/sync/AttachmentUploadWorker', () => ({ attachmentUploadWorker: { triggerNow: vi.fn() } }));
vi.mock('../../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));
vi.mock('../../../export', () => ({ useExportReport: () => ({ exportReport: vi.fn(async () => true), isExporting: false, error: null }) }));
vi.mock('../../../../i18n/LanguageContext', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../core/session/FarmContext', async (importOriginal) => {
    const value = {
        currentFarmId: 'f0000000-0000-4000-8000-000000000001',
        currentFarm: { farmId: 'f0000000-0000-4000-8000-000000000001', role: 'PrimaryOwner', authorities: [{ name: 'SeeMoney' }, { name: 'ReviewMoney' }], permissions: ['ReviewMoney'] },
        meContext: { me: { userId: 'd0000000-0000-4000-8000-000000000001', displayName: 'रमेश' }, farms: [] },
    };
    return {
        ...(await importOriginal<typeof import('../../../../core/session/FarmContext')>()),
        useOptionalFarmContext: () => value,
        useFarmContext: () => value,
    };
});

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { categorizeRejection } from '../../../../infrastructure/sync/RejectionPolicy';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import LedgerPage from '../../../../pages/LedgerPage';
import { latinLeftovers } from '../../../../pages/__tests__/financeFixtures';
import { ConflictResolutionService } from '../../../sync/conflict/ConflictResolutionService';
import { financeService } from '../../financeService';
import { MoneyQuestionsCard } from '../MoneyQuestionsCard';
import { MoneyQuestionsHost } from '../MoneyQuestionsHost';
import { PlotSplitNotice } from '../PlotSplitNotice';
import { readMoneySnapshot } from '../moneySnapshot';
import { confirmSplit, proposeSplit, sharedExpensesOf, splitEqually, unsplitForPlots } from '../sharedExpense';
import { LOG_1, PLOT_A, PLOT_B, clearPhone, queueRows, recordMoneyId, seedQueueRow, seedRecord, seedServerMoney } from './seed';

const TWO = [PLOT_A, PLOT_B];
const WAGES = recordMoneyId(LOG_1, 'labour', 'l1');
const NOT_DECIDED = 'ShramSafal.SplitPlotNotDecided.InvalidCommand';
const REFUSAL_MR = 'या नोंदीचा प्लॉट ठरलेला नव्हता, म्हणून सर्व्हरने वाटणी घेतली नाही.';
const FIRST_PLOT_MR = 'आधी कोणता प्लॉट ते सांगा';
const SECOND = { timeout: 8000 };
const find = (testId: string) => screen.findByTestId(testId, undefined, SECOND);
const read = async () => sharedExpensesOf(await readMoneySnapshot());

/** A ₹1,000 wage line spoken for two plots; `open` = said elsewhere and not answered (D-204), kept on those two. */
async function wage(open: boolean | 'answered') {
    await seedRecord(LOG_1, TWO, { labour: [{ id: 'l1', amount: 1000 }] });
    if (open !== false) {
        const row = (await getDatabase().logs.get(LOG_1))!;
        const labour = row.log.labour.map(l => ({
            ...l, placeKind: 'otherPlace', placeSaid: 'उसाला', placeAnchor: TWO, ...(open === 'answered' && { placeAnswered: true }),
        }));
        await getDatabase().logs.put({ ...row, log: { ...row.log, labour } });
    }
    await seedServerMoney({ id: WAGES, amount: 1000 });
    await financeService.refreshFromPhone();
}

const refusedSplit = (errorCode: string) => seedQueueRow(
    SyncMutationName.AllocateGlobalExpense,
    { costEntryId: WAGES, allocationBasis: 'custom', allocations: splitEqually(1000, TWO) },
    'REJECTED_USER_REVIEW',
).then(async () => {
    const [row] = await queueRows(SyncMutationName.AllocateGlobalExpense);
    await getDatabase().mutationQueue.update(row.id as number, { errorCode, lastError: 'This money belongs to an entry whose plot has not been answered.' });
});

/** Real time passes before asserting that nothing appeared (outside `act`, which would hold every redraw back). */
async function settle(): Promise<void> {
    const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const was = flags.IS_REACT_ACT_ENVIRONMENT;
    flags.IS_REACT_ACT_ENVIRONMENT = false;
    await new Promise<void>(resolve => setTimeout(resolve, 2500));
    flags.IS_REACT_ACT_ENVIRONMENT = was;
}

beforeEach(async () => { await clearPhone(); await financeService.refreshFromPhone(); });
afterEach(() => cleanup());

describe('G60 - no split is offered while the plot is not decided', () => {
    it('the expense is marked undecided, waits on no plot, and neither a split nor a suggestion can be made', async () => {
        await wage(true);
        const [expense] = await read();

        expect(expense).toMatchObject({ costEntryId: WAGES, state: 'pending', placeUndecided: true });
        expect(unsplitForPlots([expense], TWO)).toEqual([]);
        await expect(confirmSplit(expense, splitEqually(1000, TWO))).rejects.toThrow('not decided');
        await expect(proposeSplit(expense, splitEqually(1000, TWO), {})).rejects.toThrow('not decided');
        expect(await queueRows(SyncMutationName.AllocateGlobalExpense)).toEqual([]);
    });

    it('once he has answered the plot, the split is offered as before', async () => {
        await wage('answered');
        const [expense] = await read();

        expect(expense.placeUndecided).toBeUndefined();
        expect(unsplitForPlots([expense], TWO)).toHaveLength(1);
        render(<MoneyQuestionsCard />);
        expect(await find('money-questions')).toHaveTextContent('वाटणी बाकी: १ खर्च');
    });

    it('the money home, a plot\'s money and the question after saving say and ask nothing', async () => {
        await wage(true);
        render(<><MoneyQuestionsCard /><PlotSplitNotice plotIds={TWO} /><MoneyQuestionsHost busy={false} /></>);
        await settle();

        expect(screen.queryByTestId('money-questions')).toBeNull();
        expect(screen.queryByTestId('plot-split-notice')).toBeNull();
        expect(screen.queryByTestId('split-sheet')).toBeNull();
    });

    it('its row in the वही reads as money on no plot, with no split button', async () => {
        await wage(true);
        render(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
        const row = await find(`ledger-row-${WAGES}`);
        await settle();

        expect(row).toHaveTextContent('प्लॉटवर वाटलेला नाही');
        expect(screen.queryByTestId(`split-chip-${WAGES}`)).toBeNull();
        expect(screen.queryByTestId(`split-open-${WAGES}`)).toBeNull();
    });

    it('a split the server refused for this is shown with why, and no way to split until the plot is told', async () => {
        await wage(true);
        await refusedSplit(NOT_DECIDED);
        render(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
        expect(await find(`split-chip-${WAGES}`)).toHaveTextContent('वाटणी स्वीकारली नाही');
        const button = screen.getByTestId(`split-open-${WAGES}`);
        expect(button).toHaveTextContent('वाटणी पाहा');

        fireEvent.click(button);

        const sheet = await find('split-sheet');
        expect(sheet).toHaveTextContent(FIRST_PLOT_MR);
        for (const id of ['split-question', 'split-equal', 'split-custom', 'split-confirm']) expect(screen.queryByTestId(id)).toBeNull();
        expect(latinLeftovers(sheet)).toEqual([]);
    });

    it('after the plot is told, that refusal still reads in its own words, and he may split again', async () => {
        await wage('answered');
        await refusedSplit(NOT_DECIDED);
        render(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
        fireEvent.click(await find(`split-open-${WAGES}`));

        const sheet = await find('split-sheet');
        await waitFor(() => expect(sheet).toHaveTextContent(REFUSAL_MR), SECOND);
        expect(sheet).not.toHaveTextContent('सर्व्हरने ही वाटणी घेतली नाही. पुन्हा वाटा.');
        expect(screen.getByTestId('split-equal')).toBeInTheDocument();
    });

    it.each<[boolean | 'answered', string]>([[true, 'undecided'], ['answered', 'decided']])(
        'a split still waiting to go says it will be counted on the plots only once the plot is told (%s: %s)', async (open) => {
            await wage(open);
            await seedQueueRow(SyncMutationName.AllocateGlobalExpense, { costEntryId: WAGES, allocationBasis: 'custom', allocations: splitEqually(1000, TWO) });
            expect((await read())[0].state).toBe('waiting');
            render(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
            fireEvent.click(await find(`split-open-${WAGES}`));
            const summary = await find(`split-summary-${WAGES}`);

            if (open === true) {
                expect(summary).toHaveTextContent('या नोंदीचा प्लॉट ठरलेला नाही. ही वाटणी कोणत्याही प्लॉटच्या खर्चात धरलेली नाही.');
                expect(summary).not.toHaveTextContent('प्लॉटच्या खर्चात धरली जाईल');
                expect(latinLeftovers(await find('split-sheet'))).toEqual([]);
            } else {
                expect(summary).toHaveTextContent('प्लॉटच्या खर्चात धरली जाईल');
            }
        });

    it('the "not sent" page says it in his language, and the same split is never re-sent by itself', async () => {
        await refusedSplit(NOT_DECIDED);

        const mr = (await ConflictResolutionService.list('mr'))[0].hint;
        const en = (await ConflictResolutionService.list('en'))[0].hint;

        expect(mr).toContain(REFUSAL_MR);
        expect(mr).toContain(FIRST_PLOT_MR);
        expect(en).toContain('The plot of this entry was not decided, so the server did not take the split.');
        expect(categorizeRejection({ errorCode: 'ShramSafal.SplitPlotNotDecided' })).toBe('PERMANENT');
        expect(categorizeRejection({ errorCode: NOT_DECIDED })).toBe('PERMANENT');
    });
});
