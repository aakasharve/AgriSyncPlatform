// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY review fixes B001, B005-B008 - what he sees: "same purchase" waits for the server and says
 * when it did not happen; the drawer uses the same flow; the plot entry is the one kept; a left-behind split can be made
 * again; a money question comes up alone, on a quiet screen; the split date is the farm's date.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));
vi.mock('../../../../infrastructure/sync/AttachmentUploadWorker', () => ({ attachmentUploadWorker: { triggerNow: vi.fn() } }));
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

import { __resetBackStackForTests, registerBackDismiss } from '../../../../core/navigation/backStack';
import { landSpeak, requestSpeak, resetSpeakStoreForTests } from '../../../../core/speak/speakStore';
import { mutationQueue } from '../../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { latinLeftovers } from '../../../../pages/__tests__/financeFixtures';
import { MoneyLensDrawer } from '../../components/MoneyLensDrawer';
import { financeService } from '../../financeService';
import { MoneyQuestionsCard } from '../MoneyQuestionsCard';
import { MoneyQuestionsHost } from '../MoneyQuestionsHost';
import { SplitSummary } from '../SplitSummary';
import type { SharedExpense } from '../sharedExpense';
import {
    BILL_1, FARM, LOG_1, LOG_2, PHOTO_1, PLOT_A, PLOT_B, PLOT_C, clearPhone, queueRows, recordMoneyId, seedCorrection,
    seedDayLedger, seedPhoto, seedQueuedMoney, seedRecord, seedServerMoney,
} from './seed';

const THREE = [PLOT_A, PLOT_B, PLOT_C];
const WAGES = recordMoneyId(LOG_1, 'labour', 'l1');
const UREA = recordMoneyId(LOG_2, 'input', 'i1');
const BILLED = '60000000-0000-4000-8000-000000000001';
const DIESEL = '60000000-0000-4000-8000-000000000021';
const DIESEL_2 = '60000000-0000-4000-8000-000000000022';
const LONG = { timeout: 8000 };

const find = (testId: string) => screen.findByTestId(testId, undefined, LONG);
/**
 * Real time passes, with React working as it does on the phone. NOT inside `act`: act holds every redraw back until it
 * ends, so "nothing appeared" would be true whatever the screen does.
 */
async function pause(ms: number): Promise<void> {
    const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const was = flags.IS_REACT_ACT_ENVIRONMENT;
    flags.IS_REACT_ACT_ENVIRONMENT = false;
    await new Promise<void>(resolve => setTimeout(resolve, ms));
    flags.IS_REACT_ACT_ENVIRONMENT = was;
}
/** Longer than the quiet a question waits for. */
const QUIET_PASSED = 3000;
const corrections = () => queueRows(SyncMutationName.CorrectCostEntry);

async function spokenForPlots(amount = 1000) {
    await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount }] });
    await seedQueuedMoney({ id: WAGES, amount });
}

async function billAndSpokenUrea() {
    await seedRecord(LOG_2, [PLOT_A], { inputs: [{ id: 'i1', amount: 900 }] });
    await seedQueuedMoney({ id: UREA, amount: 900, category: 'fertilizer', description: 'युरिया', createdAt: new Date(Date.now() - 60_000).toISOString() });
    await seedPhoto(PHOTO_1, 'Bill', FARM, 'pending');
    await seedQueuedMoney({ id: BILLED, amount: 900, category: 'fertilizer', description: `${BILL_1}:total`, attachments: [PHOTO_1], vendorName: 'कृषी केंद्र' });
}

beforeEach(async () => {
    __resetBackStackForTests();
    resetSpeakStoreForTests();
    URL.createObjectURL = vi.fn(() => 'blob:local-bill');
    await clearPhone();
    await financeService.refreshFromPhone();
});
afterEach(() => cleanup());

describe('B001 - "same purchase" on screen', () => {
    it('stays open as waiting, says when it did not happen, and sends it again on his word', async () => {
        await billAndSpokenUrea();
        render(<MoneyQuestionsHost busy={false} />);
        await find('repeat-sheet');
        fireEvent.click(screen.getByTestId('repeat-same'));
        fireEvent.click(screen.getByTestId('repeat-keep-earlier'));
        await waitFor(async () => expect(await corrections()).toHaveLength(1), LONG);

        expect(await find('repeat-sending')).toHaveTextContent('सर्व्हरच्या उत्तराची वाट');
        expect(screen.queryByTestId('repeat-same')).toBeNull();
        expect(latinLeftovers(screen.getByTestId('repeat-sheet'))).toEqual([]);

        const [row] = await corrections();
        await act(() => mutationQueue.markRejectedUserReview(row.id as number, 'refused', 'ShramSafal.CostEntryNotFound'));
        expect(await find('repeat-failed')).toHaveTextContent('अजून झालं नाही');
        fireEvent.click(screen.getByTestId('repeat-retry'));
        await waitFor(async () => expect((await corrections())[0].status).toBe('PENDING'), LONG);

        const [again] = await corrections();
        await act(() => mutationQueue.markApplied(again.id as number));
        await waitFor(() => expect(screen.queryByTestId('repeat-sheet')).toBeNull(), LONG);
    });

    it('the drawer\'s "दुहेरी नोंद" asks which entry it repeats, and names it', async () => {
        await seedServerMoney({ id: DIESEL, amount: 900, category: 'fuel', description: 'डिझेल', date: '2026-10-27' });
        await seedServerMoney({ id: DIESEL_2, amount: 900, category: 'fuel', description: 'डिझेल पंप', date: '2026-10-27' });
        await financeService.refreshFromPhone();
        render(<MoneyLensDrawer isOpen onClose={vi.fn()} />);
        fireEvent.click(screen.getAllByText('दुरुस्त करा')[0]);
        fireEvent.click(await find('mark-double'));
        expect(await find('same-as-sheet')).toHaveTextContent('ही कोणत्या नोंदीची पुन्हा नोंद आहे?');
        expect(await corrections()).toEqual([]);

        fireEvent.click(screen.getAllByTestId(/^same-as-pick-/)[0]);
        await find('repeat-sheet');
        const kept = screen.getAllByTestId(/^repeat-keep-/);
        expect(kept).toHaveLength(2);
        fireEvent.click(kept[0]);
        await waitFor(async () => expect(await corrections()).toHaveLength(1), LONG);
        const payload = (await corrections())[0].payload as { costEntryId: string; duplicateOfCostEntryId: string; correctedAmount: number };
        expect(payload.correctedAmount).toBe(0);
        expect([payload.costEntryId, payload.duplicateOfCostEntryId].sort()).toEqual([DIESEL, DIESEL_2]);
        expect(await find('repeat-sending')).toBeInTheDocument();
    });
});

describe('B005 - the plot entry is the one kept', () => {
    it('the other card offers no keep button and says why', async () => {
        await seedRecord(LOG_2, THREE, { inputs: [{ id: 'i1', amount: 900 }] });
        await seedServerMoney({ id: UREA, amount: 900, category: 'fertilizer', description: 'युरिया', createdAt: '2026-10-27T08:00:00Z' });
        await seedDayLedger(UREA, [[PLOT_A, 500], [PLOT_B, 300], [PLOT_C, 100]]);
        await seedPhoto(PHOTO_1, 'Bill', 'farm');
        await seedServerMoney({ id: BILLED, amount: 900, category: 'fertilizer', description: `${BILL_1}:total`, attachments: [PHOTO_1], createdAt: '2026-10-27T15:00:00Z' });
        render(<MoneyQuestionsCard />);
        fireEvent.click(await find(`repeat-open-${BILLED}`));
        fireEvent.click(screen.getByTestId('repeat-same'));
        expect(screen.getByTestId('repeat-keep-earlier')).toBeInTheDocument();
        expect(screen.queryByTestId('repeat-keep-newer')).toBeNull();
        expect(screen.getByTestId('repeat-blocked-newer')).toHaveTextContent('दुसऱ्या नोंदीवर प्लॉटची वाटणी आहे');
    });
});

describe('B006 - a left-behind split', () => {
    it('is offered again, with words that say so', async () => {
        await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount: 1000 }] });
        await seedServerMoney({ id: WAGES, amount: 1000 });
        await seedCorrection(WAGES, 600);
        await seedDayLedger(WAGES, []);
        render(<MoneyQuestionsCard />);
        const open = await find(`split-open-${WAGES}`);
        expect(open).toHaveTextContent('पुन्हा वाटा');
        fireEvent.click(open);
        const sheet = screen.getByTestId('split-sheet');
        expect(sheet).toHaveTextContent('नवी रक्कम पुन्हा वाटा');
        expect(sheet).not.toHaveTextContent('अजून करता येत नाही');
        expect(screen.getByTestId('split-equal')).toBeInTheDocument();
        expect(screen.getByTestId('split-custom')).toBeInTheDocument();
        expect(latinLeftovers(sheet)).toEqual([]);
    });
});

describe('B007 - one question, on a quiet screen', () => {
    const asked = () => screen.queryByTestId('split-sheet');

    it('not over a receipt or correction sheet; once it is gone, then', async () => {
        await spokenForPlots();
        const sheet = <div className="fixed inset-0 z-[200] flex bg-black/60"><p>पावती</p></div>;
        const view = render(<>{sheet}<MoneyQuestionsHost busy={false} /></>);
        await pause(QUIET_PASSED);
        expect(asked()).toBeNull();
        view.rerender(<><MoneyQuestionsHost busy={false} /></>);
        expect(await find('split-sheet')).toBeInTheDocument();
    });

    it('not while the speak picker is open', async () => {
        await spokenForPlots();
        requestSpeak({ purpose: 'addToDay', returnTo: { route: 'main', mainView: 'log' } });
        render(<MoneyQuestionsHost busy={false} />);
        await pause(QUIET_PASSED);
        expect(asked()).toBeNull();
        act(() => { landSpeak({ kind: 'cancelled' }); });
        expect(await find('split-sheet')).toBeInTheDocument();
    });

    it('not while any sheet is registered for the phone\'s back, nor while he is typing', async () => {
        await spokenForPlots();
        const closeSheet = registerBackDismiss(() => {});
        const view = render(<><input data-testid="form-field" /><MoneyQuestionsHost busy={false} /></>);
        await pause(QUIET_PASSED);
        expect(asked()).toBeNull();
        screen.getByTestId('form-field').focus();
        closeSheet();
        await pause(QUIET_PASSED);
        expect(asked()).toBeNull();
        screen.getByTestId('form-field').blur();
        expect(await find('split-sheet')).toBeInTheDocument();
        view.unmount();
    });

    it('not the instant the screen appears', async () => {
        await spokenForPlots();
        render(<MoneyQuestionsHost busy={false} />);
        await pause(500);
        expect(asked()).toBeNull();
        expect(await find('split-sheet')).toBeInTheDocument();
    });

    it('one question: answering it brings up no second one, and newer money is asked about again', async () => {
        await billAndSpokenUrea();
        await spokenForPlots();
        render(<MoneyQuestionsHost busy={false} />);
        await find('repeat-sheet');
        fireEvent.click(screen.getByTestId('repeat-separate'));
        await waitFor(() => expect(screen.queryByTestId('repeat-sheet')).toBeNull(), LONG);
        await pause(QUIET_PASSED);
        expect(asked()).toBeNull();

        const NEXT_LOG = '10000000-0000-4000-8000-000000000003';
        await seedRecord(NEXT_LOG, [PLOT_A, PLOT_B], { labour: [{ id: 'l1', amount: 700 }] });
        await seedQueuedMoney({ id: recordMoneyId(NEXT_LOG, 'labour', 'l1'), amount: 700, createdAt: new Date(Date.now() + 1000).toISOString() });
        expect(await find('split-sheet')).toHaveTextContent('₹७००');
    });
});

describe('B008 - the date a split was made', () => {
    it('is the farm\'s own date, not the server clock\'s', () => {
        const expense = {
            costEntryId: WAGES, farmId: FARM, logId: LOG_1, dateKey: '2026-10-27', amount: 1000, category: 'Labour', note: '',
            correctionIds: [], plots: [], state: 'confirmed', shares: [], splitAt: '2026-10-27T20:00:00Z', onServer: true,
        } as SharedExpense;
        render(<SplitSummary expense={expense} q={{ language: 'mr', nameOf: () => undefined }} />);
        expect(screen.getByTestId(`split-summary-${WAGES}`)).toHaveTextContent('२८ ऑक्टोबर');
    });
});
