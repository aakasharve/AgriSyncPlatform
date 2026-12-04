// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY - the endless re-read. A screen that re-renders on `agrisync:finance-cache-updated` and read
 * the money with a REFRESHING read (which announces when it finishes) never stopped: वही, the old ledger page, and every
 * screen holding the money drawer. These count the reads and redraws of one mount, and check that the screens still
 * follow the money when it really changes.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React, { Profiler } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
vi.mock('../../infrastructure/sync/AttachmentUploadWorker', () => ({ attachmentUploadWorker: { triggerNow: vi.fn() } }));
vi.mock('../../features/export', () => ({
    useExportReport: () => ({ exportReport: vi.fn(async () => true), isExporting: false, error: null }),
    ExportButton: () => null,
}));
vi.mock('../../core/session/FarmContext', async (importOriginal) => {
    const owner = {
        currentFarmId: 'f0000000-0000-4000-8000-000000000001',
        currentFarm: { farmId: 'f0000000-0000-4000-8000-000000000001', role: 'PrimaryOwner', authorities: [{ name: 'SeeMoney' }, { name: 'ReviewMoney' }], permissions: ['ReviewMoney'] },
        meContext: { me: { userId: 'd0000000-0000-4000-8000-000000000001', displayName: 'रमेश' }, farms: [] },
    };
    return {
        ...(await importOriginal<typeof import('../../core/session/FarmContext')>()),
        useOptionalFarmContext: () => owner,
        useFarmContext: () => owner,
    };
});

import { getDatabase } from '../../infrastructure/storage/DexieDatabase';
import { MoneyLensDrawer } from '../../features/finance/components/MoneyLensDrawer';
import { financeCommandService } from '../../features/finance/financeCommandService';
import { financeService } from '../../features/finance/financeService';
import { readHeldMoney } from '../../features/finance/heldMoney';
import OldLedgerPage from '../../features/finance/LedgerPage';
import { useMoneyLedger } from '../../features/reflect/overview/useMoneyLedger';
import { FARM, clearPhone, seedServerMoney } from '../../features/finance/questions/__tests__/seed';
import LedgerPage from '../LedgerPage';
import ProcurementPage from '../ProcurementPage';
import ReviewInboxPage from '../ReviewInboxPage';

const FIRST = '70000000-0000-4000-8000-000000000001';
const SECOND = '70000000-0000-4000-8000-000000000002';
const WAIT = { timeout: 4000 };
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Full reads of the phone's money tables (every full read of the cache reads the corrections once). */
let fullReads = 0;
/** Redraws of the screen under test. */
let redraws = 0;

const mount = (screenUnderTest: React.ReactElement) =>
    render(<Profiler id="screen" onRender={() => { redraws += 1; }}>{screenUnderTest}</Profiler>);

/** Let the screen settle, then watch it while nothing at all changes. */
async function watchWhileNothingChanges(): Promise<{ reads: number; redraws: number }> {
    await sleep(600);
    const before = { reads: fullReads, redraws };
    await sleep(600);
    return { reads: fullReads - before.reads, redraws: redraws - before.redraws };
}

/** What a pull does: it writes the phone's tables, then hands the changed rows to the money cache. */
async function pulled(id: string, amount: number): Promise<void> {
    await seedServerMoney({ id, amount });
    const row = await getDatabase().costEntries.get(id);
    window.dispatchEvent(new CustomEvent('agrisync:finance-sync-payload', { detail: { costEntries: [row!.payload] } }));
}

const rowText = (id: string) => screen.queryByTestId(`ledger-row-${id}`)?.textContent ?? '';

beforeEach(async () => {
    // Updates arrive from the phone's tables between assertions, as in the app.
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    vi.restoreAllMocks();
    await clearPhone();
    await financeService.refreshFromPhone();
    fullReads = 0;
    redraws = 0;
    const table = getDatabase().financeCorrections;
    const read = table.toArray.bind(table);
    vi.spyOn(table, 'toArray').mockImplementation(((...args: []) => { fullReads += 1; return read(...args); }) as typeof table.toArray);
});
afterEach(async () => {
    cleanup();
    await sleep(50);
});

describe('वही reads once and then rests', () => {
    it('one mount: it shows the money with a few reads and redraws, and none while nothing changes', async () => {
        // On the phone's tables but not yet in the cache: only the page's own read can show it.
        await seedServerMoney({ id: FIRST, amount: 700 });
        mount(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
        await waitFor(() => expect(rowText(FIRST)).toContain('700'), WAIT);

        expect(await watchWhileNothingChanges()).toEqual({ reads: 0, redraws: 0 });
        // The page's one read of the cache, and the money questions' one read of the phone.
        expect(fullReads).toBeLessThanOrEqual(3);
        expect(redraws).toBeLessThanOrEqual(15);
    });

    it('follows the money when it really changes: a pull, a correction on this phone, a record taken away', async () => {
        await seedServerMoney({ id: FIRST, amount: 700 });
        mount(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
        await waitFor(() => expect(rowText(FIRST)).toContain('700'), WAIT);

        await pulled(SECOND, 450);
        await waitFor(() => expect(rowText(SECOND)).toContain('450'), WAIT);

        financeCommandService.applyAdjustment({
            adjustsMoneyEventId: FIRST, deltaAmount: -100, correctedFields: { amount: 600 }, reason: 'Owner correction', correctedByUserId: 'owner',
        });
        await waitFor(() => expect(rowText(FIRST)).toContain('600'), WAIT);

        await getDatabase().costEntries.delete(SECOND);
        window.dispatchEvent(new CustomEvent('agrisync:finance-records-withdrawn'));
        await waitFor(() => expect(screen.queryByTestId(`ledger-row-${SECOND}`)).toBeNull(), WAIT);

        const quiet = await watchWhileNothingChanges();
        expect(quiet.reads).toBe(0);
        // The sync evidence on the rows is re-read every 3 s by its own timer; one such redraw may fall in the watch.
        expect(quiet.redraws).toBeLessThanOrEqual(1);
    });

    it('rests with the money drawer open too', async () => {
        await seedServerMoney({ id: FIRST, amount: 700 });
        mount(<LedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
        await waitFor(() => expect(rowText(FIRST)).toContain('700'), WAIT);
        fireEvent.click(screen.getByTestId(`ledger-row-${FIRST}`).querySelector('button')!);
        await waitFor(() => expect(screen.getByText('पैशांचा तपशील')).toBeInTheDocument(), WAIT);

        expect(await watchWhileNothingChanges()).toEqual({ reads: 0, redraws: 0 });
    });
});

describe('the other screens that re-read on the same announcement', () => {
    it('the old ledger page reads once and then rests', async () => {
        await seedServerMoney({ id: FIRST, amount: 700 });
        mount(<OldLedgerPage currentRoute="finance-ledger" onNavigate={vi.fn()} />);
        await waitFor(() => expect(document.body.textContent).toContain('700'), WAIT);

        expect(await watchWhileNothingChanges()).toEqual({ reads: 0, redraws: 0 });
        await pulled(SECOND, 450);
        await waitFor(() => expect(document.body.textContent).toContain('450'), WAIT);
    });

    it('आढावा as it is built (the money section\'s read beside a closed drawer) rests, and follows a pull', async () => {
        const Overview: React.FC = () => {
            const ledger = useMoneyLedger(FARM, 'same-records');
            return (
                <>
                    <p data-testid="sum">{ledger.entries.reduce((s, e) => s + e.amount, 0)}</p>
                    <MoneyLensDrawer isOpen={false} onClose={vi.fn()} filters={{}} />
                </>
            );
        };
        await seedServerMoney({ id: FIRST, amount: 700 });
        mount(<Overview />);
        await waitFor(() => expect(screen.getByTestId('sum')).toHaveTextContent('700'), WAIT);

        expect(await watchWhileNothingChanges()).toEqual({ reads: 0, redraws: 0 });
        await pulled(SECOND, 450);
        await waitFor(() => expect(screen.getByTestId('sum')).toHaveTextContent('1150'), WAIT);
    });

    it('खरेदी itself reads no money while its drawer is closed', async () => {
        await seedServerMoney({ id: FIRST, amount: 700 });
        mount(<ProcurementPage crops={[]} />);
        await waitFor(() => expect(screen.getByTestId('procurement-page')).toBeInTheDocument(), WAIT);

        const quiet = await watchWhileNothingChanges();
        expect(quiet.reads).toBe(0);
        expect(fullReads).toBe(0);
    });

    it('तपासायचे itself rests', async () => {
        await seedServerMoney({ id: FIRST, amount: 700 });
        mount(<ReviewInboxPage currentRoute="finance-review-inbox" onNavigate={vi.fn()} />);

        const quiet = await watchWhileNothingChanges();
        expect(quiet.reads).toBe(0);
    });

    it('an open drawer on a screen that never re-reads (आराखडा) reads once for its opening, shows the money and rests', async () => {
        await seedServerMoney({ id: FIRST, amount: 700 });
        mount(<MoneyLensDrawer isOpen onClose={vi.fn()} filters={{}} />);
        await waitFor(() => expect(document.body.textContent).toContain('700'), WAIT);

        expect(await watchWhileNothingChanges()).toEqual({ reads: 0, redraws: 0 });
        expect(fullReads).toBe(1);
        await pulled(SECOND, 450);
        await waitFor(() => expect(document.body.textContent).toContain('450'), WAIT);
    });
});

describe('money written on this phone is announced once it is written', () => {
    it('money that could only be kept on this phone is there when the screens are told', async () => {
        let seenWhenTold = false;
        const told = () => { void readHeldMoney().then(held => { if (held.length > 0) seenWhenTold = true; }); };
        window.addEventListener('agrisync:finance-cache-updated', told);
        // The read that creating money starts is let finish first, so only a later announcement can find the kept entry.
        const real = getDatabase().appMeta.put.bind(getDatabase().appMeta);
        vi.spyOn(getDatabase().appMeta, 'put').mockImplementation((async (...args: Parameters<typeof real>) => {
            await sleep(150);
            return real(...args);
        }) as unknown as typeof real);

        financeCommandService.createMoneyEventFromSource({
            type: 'Manual', sourceId: 'kept:one', dateTime: '2026-10-27T00:00:00Z', eventType: 'Expense', category: 'Input', amount: 250, farmId: null,
        } as unknown as Parameters<typeof financeCommandService.createMoneyEventFromSource>[0]);

        await waitFor(() => expect(seenWhenTold).toBe(true), WAIT);
        window.removeEventListener('agrisync:finance-cache-updated', told);
    });
});
