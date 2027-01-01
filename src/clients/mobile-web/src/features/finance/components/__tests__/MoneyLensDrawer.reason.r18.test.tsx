// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 3-phone test; founder 31 Dec: "I manually added the reason but while saving it still shows that reason
 * is not mentioned"). The money drawer's "कारण / टीप" IS the correction's reason: the typed words (trimmed) are what the queued
 * `correct_cost_entry` carries and what the entry's changes list then says ("कारण: …", never "कारण लिहिलेलं नाही"). A correction with no
 * reason is refused the way the correction sheet refuses it ("कारण लिहायला हवं", the save stays shut) and nothing is queued. Real Dexie
 * (fake-indexeddb), the real command service and queue; only the sync worker and the farm context are stand-ins.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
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

import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { MoneyLensDrawer } from '../MoneyLensDrawer';
import { MoneyHistoryLines } from '../MoneyHistoryLines';
import { financeService } from '../../financeService';
import { readMoneyHistories } from '../../moneyHistory';
import { CORRECTION_REASON_NEEDED } from '../../correctionWords';
import { OWNER, clearPhone, queueRows, seedCorrection, seedServerMoney } from '../../questions/__tests__/seed';

const A = '60000000-0000-4000-8000-0000000000a1';
const LONG = { timeout: 8000 };
const SAID = 'बिलात चुकीची रक्कम होती';
const corrections = () => queueRows(SyncMutationName.CorrectCostEntry);

const openFixOf = async () => {
    await seedServerMoney({ id: A, amount: 900 });
    await financeService.refreshFromPhone();
    render(<MoneyLensDrawer isOpen onClose={vi.fn()} />);
    fireEvent.click(await screen.findByText('दुरुस्त करा', undefined, LONG));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '600' } });
};

beforeEach(async () => {
    await clearPhone();
    await financeService.refreshFromPhone();
});
afterEach(() => cleanup());

describe('the money drawer: the typed reason is the reason', () => {
    it('what he typed (trimmed) is what the queued correction sends, and what the changes list then says', async () => {
        await openFixOf();
        fireEvent.change(screen.getByPlaceholderText('कारण / टीप'), { target: { value: `  ${SAID} ` } });
        fireEvent.click(screen.getByText('दुरुस्ती जतन करा'));
        await waitFor(async () => expect(await corrections()).toHaveLength(1), LONG);
        const [row] = await corrections();
        expect(row.payload).toMatchObject({ costEntryId: A, correctedAmount: 600, reason: SAID });

        // The server sends the correction back with the reason it was given: the changes list says it.
        await seedCorrection(A, 600, (row.payload as { reason: string }).reason);
        const history = (await readMoneyHistories([A], getDatabase())).get(A.toLowerCase());
        cleanup();
        render(<MoneyHistoryLines history={history} language="mr" nameOf={id => (id === OWNER ? 'रमेश' : undefined)} maySeeMoney seesWages testId="h" />);
        expect(screen.getByTestId('h').textContent).toContain(`कारण: ${SAID}`);
        expect(screen.getByTestId('h').textContent).not.toContain('कारण लिहिलेलं नाही');
    });

    it('no reason (empty, or only spaces): the save stays shut, says the correction sheet\'s words, and nothing is queued', async () => {
        await openFixOf();
        expect(screen.getByPlaceholderText('कारण / टीप')).toHaveValue('');
        expect(screen.getByText('दुरुस्ती जतन करा')).toBeDisabled();
        expect(screen.getByTestId('lens-reason-problem')).toHaveTextContent(CORRECTION_REASON_NEEDED);
        fireEvent.change(screen.getByPlaceholderText('कारण / टीप'), { target: { value: '   ' } });
        expect(screen.getByText('दुरुस्ती जतन करा')).toBeDisabled();
        fireEvent.click(screen.getByText('दुरुस्ती जतन करा'));
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(await corrections()).toEqual([]);
        fireEvent.change(screen.getByPlaceholderText('कारण / टीप'), { target: { value: SAID } });
        expect(screen.getByText('दुरुस्ती जतन करा')).toBeEnabled();
        expect(screen.queryByTestId('lens-reason-problem')).toBeNull();
    });
});
