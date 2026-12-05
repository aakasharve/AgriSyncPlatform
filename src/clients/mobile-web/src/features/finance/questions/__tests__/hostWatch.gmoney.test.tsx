// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY, second independent review - the host that asks on its own watches the outbox from over
 * every screen. A request queued twice (a second tap) must not stop it noticing money entered afterwards: Dexie (4.3.0)
 * breaks its live copy of a table when an add is refused while a plain `liveQuery` read of that table is cached.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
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

import { __resetBackStackForTests } from '../../../../core/navigation/backStack';
import { resetSpeakStoreForTests } from '../../../../core/speak/speakStore';
import { mutationQueue } from '../../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { financeService } from '../../financeService';
import { MoneyQuestionsHost } from '../MoneyQuestionsHost';
import { LOG_1, PLOT_A, PLOT_B, clearPhone, recordMoneyId, seedQueuedMoney, seedRecord } from './seed';

const CORRECTION = '90000000-0000-4000-8000-000000000001';
const correct = () => mutationQueue.enqueue(SyncMutationName.CorrectCostEntry, {
    costEntryId: '60000000-0000-4000-8000-0000000000a1', financeCorrectionId: CORRECTION, correctedAmount: 600,
    currencyCode: 'INR', reason: 'Owner correction',
}, { clientRequestId: `${SyncMutationName.CorrectCostEntry}:${CORRECTION}` });

/** Real time passes, with React working as it does on the phone. */
async function pause(ms: number): Promise<void> {
    const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const was = flags.IS_REACT_ACT_ENVIRONMENT;
    flags.IS_REACT_ACT_ENVIRONMENT = false;
    await new Promise<void>(resolve => setTimeout(resolve, ms));
    flags.IS_REACT_ACT_ENVIRONMENT = was;
}

describe('the host that asks on its own, after a request was queued twice', () => {
    beforeEach(async () => {
        __resetBackStackForTests();
        resetSpeakStoreForTests();
        await clearPhone();
        await financeService.refreshFromPhone();
    });
    afterEach(() => cleanup());

    it('still notices money entered afterwards', async () => {
        render(<MoneyQuestionsHost busy={false} />);
        await pause(300);

        await correct();
        await correct();
        await seedRecord(LOG_1, [PLOT_A, PLOT_B], { labour: [{ id: 'l1', amount: 700 }] });
        await seedQueuedMoney({ id: recordMoneyId(LOG_1, 'labour', 'l1'), amount: 700 });

        expect(await screen.findByTestId('split-sheet', undefined, { timeout: 8000 })).toBeInTheDocument();
    });
});
