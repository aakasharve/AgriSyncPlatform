// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY, second independent review (finding 1) - the money cache watches his corrections in the
 * outbox. Queueing the same correction twice (a second tap) while it watches must leave the watch, and every later
 * change of the outbox, working: Dexie (4.3.0) breaks its live copy of a table when an add is refused while a plain
 * `liveQuery` read of that table is cached, so the watch reads in the one way Dexie does not cache.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mutationQueue } from '../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { financeSelectors } from '../financeSelectors';
import { financeService } from '../financeService';
import { clearPhone, queueRows, seedServerMoney } from '../questions/__tests__/seed';

const ENTRY = '60000000-0000-4000-8000-0000000000a1';
const CORRECTION = '90000000-0000-4000-8000-000000000001';
const correct = () => mutationQueue.enqueue(SyncMutationName.CorrectCostEntry, {
    costEntryId: ENTRY, financeCorrectionId: CORRECTION, correctedAmount: 600, currencyCode: 'INR', reason: 'Owner correction',
}, { clientRequestId: `${SyncMutationName.CorrectCostEntry}:${CORRECTION}` });
const total = () => financeSelectors.peekEffectiveMoneyEvents().reduce((s, e) => s + e.effectiveAmount, 0);
const LONG = { timeout: 3000 };

describe('the outbox while the money cache watches it', () => {
    beforeEach(async () => { await clearPhone(); await financeService.refreshFromPhone(); });

    it('a second tap keeps one row, and every later change is still told', async () => {
        await seedServerMoney({ id: ENTRY, amount: 900 });
        await financeService.refreshFromPhone();
        await new Promise(resolve => setTimeout(resolve, 100));

        await correct();
        await correct();
        await vi.waitFor(() => expect(total()).toBe(600), LONG);
        const rows = await queueRows(SyncMutationName.CorrectCostEntry);
        expect(rows).toHaveLength(1);

        await mutationQueue.markRejectedUserReview(rows[0].id as number, 'refused', 'ShramSafal.InvalidCommand');

        await vi.waitFor(() => expect(total()).toBe(900), LONG);
        expect(financeService.peekCorrectionMarks().get(ENTRY)).toBe('refused');
    });
});
