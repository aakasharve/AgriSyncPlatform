// @vitest-environment jsdom
/**
 * register G60, review fix round 3 (F1, F2) - a bill's line after an approval that did not go: the words say what really
 * happened (never "could not send, try again" for one kept back for an earlier change), one out of its tries is not
 * "waiting to be sent", only the LATEST approval of a bill speaks, and one that ends in the background corrects an open
 * line.
 *
 * The REAL line and outbox read over fake-indexeddb.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { getOrCreateDeviceId } from '../../../infrastructure/storage/DeviceIdStore';
import type { QueueRowWithFacts } from '../../../infrastructure/sync/queueRowFacts';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { BILL_VERSION_CONFLICT_CODE, readBillApprovalOutbox } from '../billApproval';
import { BillApprovalLine, useBillApprovalOutbox } from '../components/BillApprovalLine';
import type { EffectiveMoneyEvent } from '../finance.types';

const FARM = '11111111-1111-4111-8111-111111111111';
const BILL = 'b1110000-0000-4000-8000-000000000001';
const AT = '2026-11-07T05:00:00.000Z';
const LOOK_AGAIN = 'या खर्चातला आधीचा बदल सर्व्हरने घेतला नाही, म्हणून त्यानंतरची तुमची मंजुरी पाठवली नाही. बिल पाहून पुन्हा मंजूर करा.';

const bill = (over: Partial<EffectiveMoneyEvent> = {}): EffectiveMoneyEvent => ({
    id: BILL, farmId: FARM, dateTime: '2026-11-06T00:00:00Z', type: 'Expense', category: 'Input', amount: 700,
    sourceType: 'Manual', sourceId: BILL, createdByUserId: 'u-1', trustStatus: 'Unverified', reviewStatus: 'NeedsReview',
    priceSource: 'Unknown', createdAt: '2026-11-06T00:00:00Z', effectiveAmount: 700, adjustments: [], billVersion: 2,
    ...over,
});

let n = 0;
async function queued(mutationType: string, status: string, payload: Record<string, unknown>, more: Partial<QueueRowWithFacts> = {}) {
    n += 1;
    const clientRequestId = more.clientRequestId ?? `f2-${n}`;
    return getDatabase().mutationQueue.add({
        deviceId: getOrCreateDeviceId(), clientRequestId, clientCommandId: clientRequestId, mutationType, payload, status,
        farmId: FARM, createdAt: AT, updatedAt: AT, retryCount: 0, ...more,
    } as never) as Promise<number>;
}
const approval = (status: string, more: Partial<QueueRowWithFacts> = {}, costEntryId = BILL) =>
    queued(SyncMutationName.ApproveCostEntry, status, { approvalId: `a-${n}`, costEntryId, farmId: FARM, billVersion: 1 }, more);

const Line: React.FC<{ of?: EffectiveMoneyEvent }> = ({ of = bill() }) => {
    const [outbox, refresh] = useBillApprovalOutbox();
    return <BillApprovalLine bill={of} mayApprove outbox={outbox} language="mr" onQueued={refresh} />;
};

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});
afterEach(cleanup);

describe('F2 - the bill line after an approval that did not go', () => {
    it('only the latest approval of a bill speaks; one out of its tries is not waiting to be sent', async () => {
        await approval('REJECTED_USER_REVIEW', { errorCode: 'ShramSafal.Forbidden' }, 'bill-redone');
        await approval('APPLIED', {}, 'bill-redone');
        await approval('FAILED', { retryCount: 5 }, 'bill-stuck');
        await approval('REJECTED_USER_REVIEW', { errorCode: BILL_VERSION_CONFLICT_CODE }, 'bill-both');
        await approval('REJECTED_USER_REVIEW', { errorCode: 'DEPENDENCY_CHANGE_NOT_TAKEN' }, 'bill-both');

        const outbox = await readBillApprovalOutbox(null);

        expect([...outbox.pending]).toEqual([]);
        expect(outbox.refused.has('bill-redone')).toBe(false);
        expect(outbox.refused.has('bill-stuck')).toBe(true);
        // The earlier "this bill changed" notice stays beside what happened to the later one.
        expect(outbox.changed.has('bill-both')).toBe(true);
        expect(outbox.refused.get('bill-both')).toBe('DEPENDENCY_CHANGE_NOT_TAKEN');
    });

    it('kept back for an earlier change: it says so, beside the earlier "bill changed" notice', async () => {
        await queued(SyncMutationName.CorrectCostEntry, 'REJECTED_USER_REVIEW', { costEntryId: BILL, correctionId: 'k-1' }, { clientRequestId: 'correction-1' });
        await approval('REJECTED_USER_REVIEW', { errorCode: BILL_VERSION_CONFLICT_CODE });
        await approval('REJECTED_USER_REVIEW', { errorCode: 'DEPENDENCY_CHANGE_NOT_TAKEN', restsOn: ['correction-1'] });

        render(<Line />);

        await waitFor(() => expect(screen.getByTestId(`bill-refused-${BILL}`)).toHaveTextContent(LOOK_AGAIN));
        expect(screen.getByTestId(`bill-changed-${BILL}`)).toBeInTheDocument();
        expect(screen.getByTestId(`bill-approve-${BILL}`)).toBeEnabled();
    });

    it('ends in the background: the open line stops saying "waiting to be sent" and says what happened', async () => {
        await queued(SyncMutationName.CorrectCostEntry, 'PENDING', { costEntryId: BILL, correctionId: 'k-1' }, { clientRequestId: 'correction-1' });
        const id = await approval('PENDING', { restsOn: ['correction-1'] });
        render(<Line />);
        await waitFor(() => expect(screen.getByTestId(`bill-pending-${BILL}`)).toBeInTheDocument());

        await act(async () => {
            const [correction] = await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.CorrectCostEntry).toArray();
            await getDatabase().mutationQueue.update(correction.id as number, { status: 'REJECTED_USER_REVIEW' });
            await getDatabase().mutationQueue.update(id, { status: 'REJECTED_USER_REVIEW', errorCode: 'DEPENDENCY_CHANGE_NOT_TAKEN' });
        });

        await waitFor(() => expect(screen.getByTestId(`bill-refused-${BILL}`)).toHaveTextContent(LOOK_AGAIN));
        expect(screen.queryByTestId(`bill-pending-${BILL}`)).toBeNull();
    });
});
