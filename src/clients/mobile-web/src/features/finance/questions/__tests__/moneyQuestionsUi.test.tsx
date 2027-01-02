// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-18, D-19, D-41) - what he sees and can press: the split question in the
 * founder's own words, equal / different / later over three plots, a possible repeat shown side by side (never merged),
 * "बिल पाहा" and a bill attached later from the वही, one language per screen, and nothing at all for a seat that may not
 * see the farm's money.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ language: 'mr', seat: 'owner' as 'owner' | 'viewer' | 'worker' }));

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));
vi.mock('../../../../infrastructure/sync/AttachmentUploadWorker', () => ({ attachmentUploadWorker: { triggerNow: vi.fn() } }));
vi.mock('../../../export', () => ({ useExportReport: () => ({ exportReport: vi.fn(async () => true), isExporting: false, error: null }) }));
vi.mock('../../../../i18n/LanguageContext', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../../../../core/session/FarmContext', async (importOriginal) => {
    const seats = {
        owner: { role: 'PrimaryOwner', authorities: [{ name: 'SeeMoney' }, { name: 'ReviewMoney' }], permissions: ['ReviewMoney'] },
        viewer: { role: 'Mukadam', authorities: [{ name: 'SeeMoney' }], permissions: [] },
        worker: { role: 'Worker', authorities: [], permissions: [] },
    };
    // One object per seat, as the real context holds still between renders.
    const held = new Map<string, unknown>();
    const value = () => {
        if (!held.has(h.seat)) {
            held.set(h.seat, {
                currentFarmId: 'f0000000-0000-4000-8000-000000000001',
                currentFarm: { farmId: 'f0000000-0000-4000-8000-000000000001', ...seats[h.seat] },
                meContext: { me: { userId: h.seat === 'owner' ? 'd0000000-0000-4000-8000-000000000001' : 'u-mukadam', displayName: 'रमेश' }, farms: [] },
            });
        }
        return held.get(h.seat);
    };
    return {
        ...(await importOriginal<typeof import('../../../../core/session/FarmContext')>()),
        useOptionalFarmContext: value,
        useFarmContext: value,
    };
});

import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import LedgerPage from '../../../../pages/LedgerPage';
import { latinLeftovers } from '../../../../pages/__tests__/financeFixtures';
import { MoneyLensDrawer } from '../../components/MoneyLensDrawer';
import { financeService } from '../../financeService';
import { MoneyQuestionsCard } from '../MoneyQuestionsCard';
import { MoneyQuestionsHost } from '../MoneyQuestionsHost';
import { PlotSplitNotice } from '../PlotSplitNotice';
import { readQuestionMarks } from '../questionMarks';
import {
    BILL_1, FARM, LOG_1, LOG_2, PHOTO_1, PLOT_A, PLOT_B, PLOT_C, clearPhone, queueRows, recordMoneyId, seedDayLedger,
    seedPhoto, seedQueuedMoney, seedRecord, seedServerMoney,
} from './seed';

const THREE = [PLOT_A, PLOT_B, PLOT_C];
const WAGES = recordMoneyId(LOG_1, 'labour', 'l1');
const UREA = recordMoneyId(LOG_2, 'input', 'i1');
const BILLED = '60000000-0000-4000-8000-000000000001';
const SECOND = { timeout: 8000 };

const allocations = async () => (await queueRows(SyncMutationName.AllocateGlobalExpense)).map(r => r.payload);
const find = (testId: string) => screen.findByTestId(testId, undefined, SECOND);
/**
 * Real time passes - longer than the quiet a question waits for - before asserting that nothing appeared. NOT inside
 * `act`: act holds every redraw back until it ends, so "nothing appeared" would be true whatever the screen does.
 */
async function settle(): Promise<void> {
    const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const was = flags.IS_REACT_ACT_ENVIRONMENT;
    flags.IS_REACT_ACT_ENVIRONMENT = false;
    await new Promise<void>(resolve => setTimeout(resolve, 3000));
    flags.IS_REACT_ACT_ENVIRONMENT = was;
}
const DEVANAGARI = /[ऀ-ॿ]/;
/** The seeded work is dated 27 Oct 2026: shown without its year in 2026, with it from 2027 on (a date of another year names it). */
const OCT_27 = new Date().getFullYear() === 2026 ? '२७ ऑक्टोबर' : '२७ ऑक्टोबर, २०२६';

async function spokenForPlots(plots: string[], amount: number) {
    await seedRecord(LOG_1, plots, { labour: [{ id: 'l1', amount }] });
    await seedQueuedMoney({ id: WAGES, amount });
}

async function billAndSpokenUrea() {
    await seedRecord(LOG_2, [PLOT_A], { inputs: [{ id: 'i1', amount: 900 }] });
    await seedQueuedMoney({ id: UREA, amount: 900, category: 'fertilizer', description: 'युरिया', createdAt: new Date(Date.now() - 60_000).toISOString() });
    await seedPhoto(PHOTO_1, 'Bill', FARM, 'pending');
    await seedQueuedMoney({ id: BILLED, amount: 900, category: 'fertilizer', description: `${BILL_1}:total`, attachments: [PHOTO_1], vendorName: 'कृषी केंद्र' });
}

beforeEach(async () => {
    h.language = 'mr';
    h.seat = 'owner';
    URL.createObjectURL = vi.fn(() => 'blob:local-bill');
    await clearPhone();
    await financeService.refreshFromPhone();
});
afterEach(() => cleanup());

describe('the split question, asked once after he saves', () => {
    it('two plots: the founder\'s own question, and वेगळी वाटणी fills the other plot', async () => {
        await spokenForPlots([PLOT_A, PLOT_B], 3000);
        render(<MoneyQuestionsHost busy={false} />);
        expect(await find('split-question')).toHaveTextContent('₹३,००० दोन्ही प्लॉटसाठी आहेत. खर्च कसा वाटायचा?');
        expect(screen.getByTestId('split-context')).toHaveTextContent(`${OCT_27} · फवारणी · ₹३,००० · थॉम्पसन आणि सोनाका`);
        expect(screen.getByTestId('split-equal')).toHaveTextContent('समान वाटा');
        expect(screen.getByTestId('split-custom')).toHaveTextContent('वेगळी वाटणी');
        expect(screen.getByTestId('split-later')).toHaveTextContent('नंतर ठरवू');

        fireEvent.click(screen.getByTestId('split-custom'));
        fireEvent.change(screen.getByTestId(`split-amount-${PLOT_A}`), { target: { value: '2500' } });
        expect(screen.getByTestId(`split-rest-${PLOT_B}`)).toHaveTextContent('₹५००');
        fireEvent.click(screen.getByTestId('split-confirm'));
        await waitFor(async () => expect(await allocations()).toEqual([{
            costEntryId: WAGES, allocationBasis: 'custom',
            allocations: [{ plotId: PLOT_A, amount: 2500 }, { plotId: PLOT_B, amount: 500 }],
        }]), SECOND);
        await waitFor(() => expect(screen.queryByTestId('split-sheet')).toBeNull(), SECOND);
    });

    it('three plots, समान वाटा: each plot\'s part is shown before he confirms, and nothing is sent until then', async () => {
        await spokenForPlots(THREE, 1000);
        render(<MoneyQuestionsHost busy={false} />);
        expect(await find('split-question')).toHaveTextContent('₹१,००० या ३ प्लॉटसाठी आहेत. खर्च कसा वाटायचा?');
        fireEvent.click(screen.getByTestId('split-equal'));
        expect(screen.getByTestId(`split-part-${PLOT_A}`)).toHaveTextContent('₹३३३.३४');
        expect(screen.getByTestId(`split-part-${PLOT_C}`)).toHaveTextContent('₹३३३.३३');
        expect(await allocations()).toEqual([]);
        fireEvent.click(screen.getByTestId('split-confirm'));
        await waitFor(async () => expect(await allocations()).toHaveLength(1), SECOND);
    });

    it('three plots, parts above the whole cannot be confirmed', async () => {
        await spokenForPlots(THREE, 1000);
        render(<MoneyQuestionsHost busy={false} />);
        await find('split-question');
        fireEvent.click(screen.getByTestId('split-custom'));
        fireEvent.change(screen.getByTestId(`split-amount-${PLOT_A}`), { target: { value: '800' } });
        fireEvent.change(screen.getByTestId(`split-amount-${PLOT_B}`), { target: { value: '300' } });
        expect(screen.getByTestId('split-problem')).toHaveTextContent('बेरीज ₹१,००० पेक्षा जास्त होते.');
        expect(screen.getByTestId('split-confirm')).toBeDisabled();
    });

    it('नंतर ठरवू: nothing is sent and he is not asked again on his own', async () => {
        await spokenForPlots(THREE, 1000);
        const view = render(<MoneyQuestionsHost busy={false} />);
        await find('split-question');
        fireEvent.click(screen.getByTestId('split-later'));
        await waitFor(() => expect(screen.queryByTestId('split-sheet')).toBeNull(), SECOND);
        await waitFor(async () => expect((await readQuestionMarks()).asked).toContain(`split:${WAGES}`), SECOND);
        expect(await allocations()).toEqual([]);
        view.unmount();
        render(<MoneyQuestionsHost busy={false} />);
        await settle();
        expect(screen.queryByTestId('split-sheet')).toBeNull();
    });

    it('waits while he is recording or reading the result', async () => {
        await spokenForPlots(THREE, 1000);
        const view = render(<MoneyQuestionsHost busy />);
        await settle();
        expect(screen.queryByTestId('split-sheet')).toBeNull();
        view.rerender(<MoneyQuestionsHost busy={false} />);
        expect(await find('split-sheet')).toBeInTheDocument();
    });

    it('a seat that sees money but may not confirm can only suggest, and is told it stays on this phone', async () => {
        h.seat = 'viewer';
        await spokenForPlots(THREE, 1000);
        render(<MoneyQuestionsHost busy={false} />);
        await find('split-question');
        fireEvent.click(screen.getByTestId('split-equal'));
        expect(screen.getByTestId('split-sheet')).toHaveTextContent('ही सूचना सध्या फक्त या फोनवर राहते');
        expect(screen.getByTestId('split-confirm')).toHaveTextContent('ही वाटणी सुचवा');
        fireEvent.click(screen.getByTestId('split-confirm'));
        await waitFor(async () => expect((await readQuestionMarks()).proposals[WAGES]).toMatchObject({ byUserId: 'u-mukadam' }), SECOND);
        expect(await allocations()).toEqual([]);
    });
});

describe('one language per screen', () => {
    it('Marathi mode: no English on the split question', async () => {
        await spokenForPlots(THREE, 1000);
        render(<MoneyQuestionsHost busy={false} />);
        const sheet = await find('split-sheet');
        fireEvent.click(screen.getByTestId('split-custom'));
        expect(latinLeftovers(sheet)).toEqual([]);
    });

    it('English mode: no Marathi words of the app on the split question (names stay as he typed them)', async () => {
        h.language = 'en';
        await spokenForPlots([PLOT_A, PLOT_B], 3000);
        render(<MoneyQuestionsHost busy={false} />);
        const sheet = await find('split-sheet');
        expect(screen.getByTestId('split-question')).toHaveTextContent('₹3,000 is for both plots. How should the expense be split?');
        fireEvent.click(screen.getByTestId('split-equal'));
        const typedByHim = ['थॉम्पसन', 'सोनाका'];
        const left = typedByHim.reduce((text, name) => text.split(name).join(''), sheet.textContent ?? '');
        expect(DEVANAGARI.test(left)).toBe(false);
    });
});

describe('a possible repeat is shown side by side and asked, never merged', () => {
    it('shows both entries and changes nothing until he answers; दोन वेगळ्या keeps both', async () => {
        await billAndSpokenUrea();
        render(<MoneyQuestionsHost busy={false} />);
        const sheet = await find('repeat-sheet');
        expect(sheet).toHaveTextContent('ही त्याच खरेदीची नोंद आहे का?');
        expect(within(screen.getByTestId('repeat-earlier')).getByText('₹९००')).toBeInTheDocument();
        expect(screen.getByTestId('repeat-earlier')).toHaveTextContent('युरिया');
        expect(screen.getByTestId('repeat-newer')).toHaveTextContent('कृषी केंद्र');
        expect(screen.getByTestId('repeat-newer')).toHaveTextContent('बिलातून');
        expect(latinLeftovers(sheet)).toEqual([]);
        expect(await queueRows(SyncMutationName.CorrectCostEntry)).toEqual([]);

        fireEvent.click(screen.getByTestId('repeat-separate'));
        await waitFor(async () => expect((await readQuestionMarks()).separate).toHaveLength(1), SECOND);
        expect(await queueRows(SyncMutationName.CorrectCostEntry)).toEqual([]);
    });

    it('एकच खरेदी asks which one counts, then corrects only the other', async () => {
        await billAndSpokenUrea();
        render(<MoneyQuestionsHost busy={false} />);
        await find('repeat-sheet');
        fireEvent.click(screen.getByTestId('repeat-same'));
        expect(screen.getByTestId('repeat-which')).toHaveTextContent('ती पुसली जाणार नाही');
        expect(await queueRows(SyncMutationName.CorrectCostEntry)).toEqual([]);
        fireEvent.click(screen.getByTestId('repeat-keep-newer'));
        await waitFor(async () => expect(await queueRows(SyncMutationName.CorrectCostEntry)).toHaveLength(1), SECOND);
        expect((await queueRows(SyncMutationName.CorrectCostEntry))[0].payload).toMatchObject({ costEntryId: UREA, correctedAmount: 0, duplicateOfCostEntryId: BILLED });
    });

    it('a seat that may not change money is not offered "same purchase"', async () => {
        h.seat = 'viewer';
        await billAndSpokenUrea();
        render(<MoneyQuestionsHost busy={false} />);
        await find('repeat-sheet');
        expect(screen.queryByTestId('repeat-same')).toBeNull();
        expect(screen.getByTestId('repeat-sheet')).toHaveTextContent('मालकांनी ठरवायचं');
    });
});

describe('in the वही', () => {
    async function ledgerData() {
        await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount: 1000 }] });
        await seedServerMoney({ id: WAGES, amount: 1000 });
        await seedRecord(LOG_2, [PLOT_A], { inputs: [{ id: 'i1', amount: 700 }] });
        await seedServerMoney({ id: UREA, amount: 700, category: 'fertilizer', description: 'युरिया', plotId: PLOT_A });
        await seedPhoto(PHOTO_1, 'Bill', FARM);
        await seedServerMoney({ id: BILLED, amount: 450, category: 'fuel', description: 'डिझेल', attachments: [PHOTO_1], vendorName: 'पंप', date: '2026-10-26' });
        await financeService.refreshFromPhone();
    }
    const ledger = () => render(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);

    it('a shared expense is marked वाटणी बाकी, counted once, and can be split from its row', async () => {
        await ledgerData();
        ledger();
        const chip = await find(`split-chip-${WAGES}`);
        expect(chip).toHaveTextContent('वाटणी बाकी');
        expect(screen.getByTestId(`ledger-row-${WAGES}`)).not.toHaveTextContent('प्लॉटवर वाटलेला नाही');
        expect(screen.getByTestId('ledger-out')).toHaveTextContent('₹ 2,150');
        expect(screen.getAllByTestId(`ledger-row-${WAGES}`)).toHaveLength(1);
        fireEvent.click(screen.getByTestId(`split-open-${WAGES}`));
        expect(screen.getByTestId('split-question')).toHaveTextContent('या ३ प्लॉटसाठी');
    });

    it('a split the server holds is shown with who split it and when', async () => {
        await ledgerData();
        await seedDayLedger(WAGES, [[PLOT_A, 500], [PLOT_B, 300], [PLOT_C, 200]]);
        await financeService.refreshFromPhone();
        ledger();
        expect(await find(`split-chip-${WAGES}`)).toHaveTextContent('वाटणी झाली');
        fireEvent.click(screen.getByTestId('ledger-view-full'));
        const detail = screen.getByTestId(`split-detail-${WAGES}`);
        expect(detail).toHaveTextContent('थॉम्पसन ₹५००');
        expect(detail).toHaveTextContent('माणिक ₹२००');
        expect(detail).toHaveTextContent('वाटणी केली: रमेश · २८ ऑक्टोबर');
    });

    it('"बिल पाहा" opens the bill of that entry with its confirmed details and an honest upload state', async () => {
        await ledgerData();
        ledger();
        fireEvent.click(await find(`bill-view-${BILLED}`));
        const sheet = screen.getByTestId('bill-sheet');
        expect(sheet).toHaveTextContent('पंप');
        expect(sheet).toHaveTextContent('₹४५०');
        expect(screen.getByTestId(`bill-state-${PHOTO_1}`)).toHaveTextContent('सर्व्हरवर जतन');
        expect(screen.queryByTestId(`bill-view-${UREA}`)).toBeNull();
        // The original photo opens full over the sheet, with its own close (the sheet's own way back is now its मागे strip).
        const closers = screen.queryAllByLabelText('बंद करा').length;
        fireEvent.click(screen.getByTestId(`bill-open-${PHOTO_1}`));
        expect(screen.getAllByLabelText('बंद करा').length).toBeGreaterThan(closers);
    });

    it('a bill attached later goes on that very expense: no new expense, same amount', async () => {
        await ledgerData();
        ledger();
        await find(`bill-view-${BILLED}`);
        fireEvent.click(screen.getByTestId('ledger-view-full'));
        expect(screen.queryByTestId(`bill-add-${WAGES}`)).toBeNull();
        fireEvent.click(screen.getByTestId(`bill-add-${UREA}`));
        expect(screen.getByTestId('bill-sheet')).toHaveTextContent('नवा खर्च तयार होणार नाही');
        const file = new File([new Uint8Array([1])], 'pavti.jpg', { type: 'image/jpeg' });
        fireEvent.change(screen.getByTestId('bill-file'), { target: { files: [file] } });
        await waitFor(async () => expect(await queueRows(SyncMutationName.CreateAttachment)).toHaveLength(1), SECOND);
        expect((await queueRows(SyncMutationName.CreateAttachment))[0].payload).toMatchObject({ linkedEntityType: 'CostEntry', linkedEntityId: UREA });
        expect(await queueRows(SyncMutationName.AddCostEntry)).toEqual([]);
        expect(await getDatabase().costEntries.count()).toBe(3);
        expect(await find(`bill-view-${UREA}`)).toBeInTheDocument();
    });
});

describe('the money home and a plot\'s money', () => {
    it('lists what is waiting; the plot\'s money says its part is not in the total', async () => {
        await spokenForPlots(THREE, 1000);
        render(<MoneyQuestionsCard />);
        expect(await find('money-questions')).toHaveTextContent('वाटणी बाकी: १ खर्च');
        cleanup();
        render(<PlotSplitNotice plotIds={[PLOT_B]} />);
        const notice = await find('plot-split-notice');
        expect(notice).toHaveTextContent('या प्लॉटच्या खर्चाची वाटणी बाकी आहे.');
        fireEvent.click(screen.getByTestId(`plot-split-open-${WAGES}`));
        expect(screen.getByTestId('split-context')).toHaveTextContent('थॉम्पसन, सोनाका आणि माणिक');
    });

    it('the drawer of a plot shows its part of a confirmed split, with no correction on the part', async () => {
        await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount: 1000 }] });
        await seedServerMoney({ id: WAGES, amount: 1000 });
        await seedDayLedger(WAGES, [[PLOT_A, 500], [PLOT_B, 300], [PLOT_C, 200]]);
        await financeService.refreshFromPhone();
        render(<MoneyLensDrawer isOpen onClose={vi.fn()} filters={{ plotId: PLOT_B }} />);
        const part = screen.getByTestId(`lens-part-${WAGES}`);
        expect(part).toHaveTextContent('पूर्ण खर्च ₹१,०००');
        expect(screen.queryByText('दुरुस्त करा')).toBeNull();
    });
});

describe('a seat that may not see the farm\'s money sees none of this', () => {
    beforeEach(async () => {
        h.seat = 'worker';
        await spokenForPlots(THREE, 1000);
        await billAndSpokenUrea();
    });

    it('is never asked', async () => {
        render(<MoneyQuestionsHost busy={false} />);
        await settle();
        expect(screen.queryByTestId('split-sheet')).toBeNull();
        expect(screen.queryByTestId('repeat-sheet')).toBeNull();
        expect(document.body.textContent).toBe('');
    });

    it('has no card, no plot notice', async () => {
        render(<><MoneyQuestionsCard /><PlotSplitNotice plotIds={THREE} /></>);
        await settle();
        expect(document.body.textContent).toBe('');
    });

    it('gets no split, repeat or bill control in the वही', async () => {
        await seedServerMoney({ id: WAGES, amount: 1000 });
        await seedServerMoney({ id: BILLED, amount: 900, category: 'fertilizer', description: `${BILL_1}:total`, attachments: [PHOTO_1] });
        await financeService.refreshFromPhone();
        render(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
        fireEvent.click(screen.getByTestId('ledger-view-full'));
        // Not `settle()`: the वही re-reads the phone again and again while it is open (as before this lane: it makes a
        // refreshing read on every cache announcement), so `act` would never come to rest.
        await new Promise<void>(resolve => setTimeout(resolve, 400));
        expect(screen.getByTestId('fin-ledger')).toBeInTheDocument();
        // Named, not compared as elements: printing a mismatch of live elements takes longer than the test.
        expect(screen.queryAllByTestId(/^(split|repeat|bill)-/).map(e => e.getAttribute('data-testid'))).toEqual([]);
    });
});
