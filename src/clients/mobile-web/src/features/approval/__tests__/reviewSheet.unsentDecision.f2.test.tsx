// @vitest-environment jsdom
/**
 * register G60, review fix round 3 (F2, F5) - the review sheet never says approved for a मंजूर / शंका that did not go:
 * no success toast, the card carries the reason, an earlier "this record changed" notice stays; one that ends later in
 * the background brings its card back with the reason. A record that still shows a change he removed says so up front.
 *
 * The REAL sheet, the real one write (`reviewSend`) and outbox over fake-indexeddb; only the push is silent.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { triggerNow, fetchLabourData } = vi.hoisted(() => ({ triggerNow: vi.fn(async () => undefined), fetchLabourData: vi.fn() }));
vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow } }));
vi.mock('../../labour/data/labourClient', () => ({ fetchLabourData }));
vi.mock('../../logs/components/originalVoice/OriginalVoiceButton', () => ({ default: () => null }));

import ReviewSheet from '../../labour/components/ReviewSheet';
import { openReviewNote, startReviewBulk } from '../../labour/components/__tests__/openReviewNote';
import { EMPTY_LABOUR_DATA } from '../../labour/labourMock';
import type { LabourData, ReviewItem } from '../../labour/labourMock';
import { clearAuthSession, setAuthSession } from '../../../infrastructure/storage/AuthTokenStore';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { getOrCreateDeviceId } from '../../../infrastructure/storage/DeviceIdStore';
import type { QueueRowWithFacts } from '../../../infrastructure/sync/queueRowFacts';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import type { DailyLog } from '../../../types';
import { getApprovalQueue, refreshApprovalQueue, resetApprovalQueueForTests } from '../approvalQueue';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const FARM = 'f0f0f0f0-0000-4000-8000-000000000001';
const A = 'c3c3c3c3-0000-4000-8000-00000000000a';
const B = 'c3c3c3c3-0000-4000-8000-00000000000b';
const AT = '2026-10-30T10:00:00.000Z';
const SEND_OR_DISCARD = 'या नोंदीतला आधीचा बदल सर्व्हरवर गेलेला नाही आणि तो फोनवर अजून दिसतो, म्हणून तुमची मंजुरी / शंका पाठवली नाही. आधी "सिंक न झालेल्या नोंदी" मध्ये त्या बदलावर "पुन्हा प्रयत्न करा" किंवा "काढून टाका" दाबा, मग नोंद पाहून पुन्हा सांगा.';
const NOT_TAKEN = 'तुमची मंजुरी / शंका सर्व्हरवर गेली नाही. "सिंक न झालेल्या नोंदी" पाहा.';
const REMOVED = 'तुम्ही काढून टाकलेला बदल या नोंदीत अजून दिसतो. आधीची माहिती परत ठेवता आली नाही, म्हणून या नोंदीची मंजुरी / शंका पाठवली जात नाही.';
const LONG = { timeout: 12_000 };

const complete = (id: string, over: Partial<ReviewItem> = {}): ReviewItem => ({
    id, who: `who-${id}`, initial: 'र', tone: 'or', detail: '2026-10-30', status: 'Draft', version: 1,
    plot: 'प्लॉट A', plotScope: 'Plot', points: { count: 5, task: 'फवारणी' }, ...over,
});
const data = (review: ReviewItem[]): LabourData => ({ ...EMPTY_LABOUR_DATA, review, canConfirm: true });
type SheetProps = React.ComponentProps<typeof ReviewSheet>;
function mount(props: Partial<SheetProps> & { data: LabourData }) {
    const spies = { onToast: vi.fn(), onConflictSettled: vi.fn(), onApproved: vi.fn() };
    render(<ReviewSheet open onClose={vi.fn()} farmId={FARM} {...spies} {...props} />);
    return spies;
}

let n = 0;
async function queued(mutationType: string, status: string, payload: Record<string, unknown>, more: Partial<QueueRowWithFacts> = {}) {
    n += 1;
    return getDatabase().mutationQueue.add({
        deviceId: getOrCreateDeviceId(), clientRequestId: `f2-${n}`, clientCommandId: `f2-${n}`, mutationType, payload, status,
        farmId: FARM, createdAt: AT, updatedAt: AT, retryCount: 0, ...more,
    } as never) as Promise<number>;
}
const decisions = async () => getDatabase().mutationQueue.where('mutationType').anyOf([SyncMutationName.VerifyLog, SyncMutationName.VerifyLogV2]).toArray();
/** The push that follows his tap: the server takes every decision waiting to go (each queued row is applied). */
const serverTakesWhatWaits = () => triggerNow.mockImplementationOnce(async () => {
    for (const row of await decisions()) {
        if (row.status === 'PENDING') await getDatabase().mutationQueue.update(row.id as number, { status: 'APPLIED' });
    }
});

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    resetApprovalQueueForTests();
    fetchLabourData.mockReset();
    setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
});
afterEach(() => { cleanup(); clearAuthSession(); window.localStorage.clear(); });

describe('F2 - the review sheet after a decision that did not go', () => {
    it('kept back at once: no success toast, the card carries the reason, the earlier "record changed" notice stays', async () => {
        await queued(SyncMutationName.ReviseLogContent, 'REJECTED_USER_REVIEW', { dailyLogId: A });
        const spies = mount({ data: data([complete(A, { version: 2 })]), conflicts: [{ rowId: 7, logId: A, seenVersion: 1, farmId: FARM }] });
        fireEvent.click(screen.getByTestId(`review-approve-${A}`));

        await waitFor(() => expect(screen.getByTestId(`review-not-sent-${A}`)).toHaveTextContent(SEND_OR_DISCARD), LONG);
        await waitFor(() => expect(spies.onApproved).toHaveBeenCalled(), LONG);
        expect((await decisions()).map(r => r.status)).toEqual(['REJECTED_USER_REVIEW']);
        expect(spies.onToast).not.toHaveBeenCalled();
        expect(spies.onConflictSettled).not.toHaveBeenCalled();
        expect(screen.getByTestId(`review-changed-${A}`)).toBeInTheDocument();
        expect(screen.getByTestId(`review-approve-${A}`)).toBeEnabled();
    }, 20_000);

    it('several at once, one kept back: it says how many did not go, and claims only the rest (G71 A4)', async () => {
        await queued(SyncMutationName.ReviseLogContent, 'REJECTED_USER_REVIEW', { dailyLogId: A });
        serverTakesWhatWaits();
        const spies = mount({ data: data([complete(A), complete(B)]) });
        startReviewBulk(); // R18 W6.2: the ticking sits behind "अनेक एकदम मंजूर करा"
        fireEvent.click(screen.getByTestId(`review-select-${A}`));
        fireEvent.click(screen.getByTestId(`review-select-${B}`));
        fireEvent.click(screen.getByTestId('review-approve-selected'));
        fireEvent.click(screen.getByTestId('review-bulk-yes'));

        await waitFor(() => expect(spies.onApproved).toHaveBeenCalled(), LONG);
        await waitFor(() => expect(screen.getByTestId(`review-not-sent-${A}`)).toHaveTextContent(SEND_OR_DISCARD), LONG);
        await waitFor(() => expect(spies.onToast).toHaveBeenCalledTimes(1), LONG);
        expect(spies.onToast.mock.calls[0][0]).toBe('१ नोंदीची मंजुरी पाठवली नाही — कारण त्या नोंदीवर लिहिलं आहे · बाकी १ मंजूर — लक्षात ठेवलं ✓');
        expect(screen.queryByTestId(`review-card-${B}`)).toBeNull(); // his मंजूर of this one is on its way
    }, 20_000);

    it('several at once, one kept back, the rest only waiting on the phone: the rest are NOT called approved (fix round 1)', async () => {
        await queued(SyncMutationName.ReviseLogContent, 'REJECTED_USER_REVIEW', { dailyLogId: A });
        const spies = mount({ data: data([complete(A), complete(B)]) });
        startReviewBulk(); // R18 W6.2: the ticking sits behind "अनेक एकदम मंजूर करा"
        fireEvent.click(screen.getByTestId(`review-select-${A}`));
        fireEvent.click(screen.getByTestId(`review-select-${B}`));
        fireEvent.click(screen.getByTestId('review-approve-selected'));
        fireEvent.click(screen.getByTestId('review-bulk-yes'));

        await waitFor(() => expect(spies.onToast).toHaveBeenCalledTimes(1), LONG);
        expect(spies.onToast.mock.calls[0][0]).toBe('१ नोंदीची मंजुरी पाठवली नाही — कारण त्या नोंदीवर लिहिलं आहे · १ नोंदीची मंजुरी फोनवर ठेवली — अजून पाठवलेली नाही');
    }, 20_000);

    it('one decision: approved only when the server took it; only waiting on the phone, it says so, in both languages', async () => {
        serverTakesWhatWaits();
        const took = mount({ data: data([complete(A)]) });
        fireEvent.click(screen.getByTestId(`review-approve-${A}`));
        await waitFor(() => expect(took.onToast).toHaveBeenCalledTimes(1), LONG);
        expect(took.onToast.mock.calls[0][0]).toBe('मंजूर केलं — लक्षात ठेवलं ✓');
        cleanup();

        const waiting = mount({ data: data([complete(B)]) });
        fireEvent.click(screen.getByTestId(`review-approve-${B}`));
        await waitFor(() => expect(waiting.onToast).toHaveBeenCalledTimes(1), LONG);
        expect(waiting.onToast.mock.calls[0][0]).toBe('मंजुरी फोनवर ठेवली — अजून पाठवलेली नाही');
        cleanup();

        const english = mount({ data: data([complete('c3c3c3c3-0000-4000-8000-00000000000c')]), language: 'en' });
        fireEvent.click(screen.getByTestId('review-approve-c3c3c3c3-0000-4000-8000-00000000000c'));
        await waitFor(() => expect(english.onToast).toHaveBeenCalledTimes(1), LONG);
        expect(english.onToast.mock.calls[0][0]).toBe('Approval kept on this phone — not sent yet');
    }, 30_000);

    it('several at once, all taken by the server: the old words; waiting on the phone, none of them says approved', async () => {
        serverTakesWhatWaits();
        const took = mount({ data: data([complete(A), complete(B)]) });
        startReviewBulk(); // R18 W6.2: the ticking sits behind "अनेक एकदम मंजूर करा"
        fireEvent.click(screen.getByTestId(`review-select-${A}`));
        fireEvent.click(screen.getByTestId(`review-select-${B}`));
        fireEvent.click(screen.getByTestId('review-approve-selected'));
        fireEvent.click(screen.getByTestId('review-bulk-yes'));
        await waitFor(() => expect(took.onToast).toHaveBeenCalledTimes(1), LONG);
        expect(took.onToast.mock.calls[0][0]).toBe('निवडलेल्या नोंदी मंजूर केल्या — लक्षात ठेवलं ✓');
    }, 20_000);

    it('several at once, all kept back: nothing is claimed as approved, in English too', async () => {
        await queued(SyncMutationName.ReviseLogContent, 'REJECTED_USER_REVIEW', { dailyLogId: A });
        await queued(SyncMutationName.ReviseLogContent, 'REJECTED_USER_REVIEW', { dailyLogId: B });
        const spies = mount({ data: data([complete(A), complete(B)]), language: 'en' });
        startReviewBulk(); // R18 W6.2: the ticking sits behind "अनेक एकदम मंजूर करा"
        fireEvent.click(screen.getByTestId(`review-select-${A}`));
        fireEvent.click(screen.getByTestId(`review-select-${B}`));
        fireEvent.click(screen.getByTestId('review-approve-selected'));
        fireEvent.click(screen.getByTestId('review-bulk-yes'));

        await waitFor(() => expect(spies.onToast).toHaveBeenCalledTimes(1), LONG);
        expect(spies.onToast.mock.calls[0][0]).toBe('2 approvals were not sent — the reason is on those records');
    }, 20_000);

    it('refused later, in the background: the card he saw leave comes back with the reason', async () => {
        const spies = mount({ data: data([complete(A)]) });
        fireEvent.click(screen.getByTestId(`review-approve-${A}`));
        await waitFor(() => expect(spies.onToast).toHaveBeenCalled(), LONG);
        expect(screen.queryByTestId(`review-card-${A}`)).toBeNull();

        const [row] = await decisions();
        await act(async () => { await getDatabase().mutationQueue.update(row.id as number, { status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.Forbidden' }); });

        await waitFor(() => expect(screen.getByTestId(`review-not-sent-${A}`)).toHaveTextContent(NOT_TAKEN), LONG);
        expect(screen.getByTestId(`review-approve-${A}`)).toBeEnabled();
    }, 20_000);

    it('out of its tries is not "on its way": the list does not count it as pending, and the card says it did not go', async () => {
        await queued(SyncMutationName.VerifyLogV2, 'FAILED', { logId: A, decision: 'verify' }, { retryCount: 5 });
        await queued(SyncMutationName.VerifyLogV2, 'FAILED', { logId: B, decision: 'verify' }, { retryCount: 1 });
        fetchLabourData.mockResolvedValue(data([complete(A), complete(B)]));
        await refreshApprovalQueue(FARM);
        expect(getApprovalQueue(FARM).pendingDecisionIds).toEqual([B]);

        mount({ data: data([complete(A), complete(B)]), pendingDecisionIds: [A, B] });
        await waitFor(() => expect(screen.getByTestId(`review-not-sent-${A}`)).toHaveTextContent(NOT_TAKEN), LONG);
        expect(screen.queryByTestId(`review-card-${B}`)).toBeNull();
    }, 20_000);

    it('a record that still shows a change he removed says so before he taps', () => {
        mount({ data: data([complete(A), complete(B)]), history: [{ id: A, discardedEditStillShown: true, context: { selection: [] } } as unknown as DailyLog] });
        openReviewNote(A);
        expect(screen.getByTestId(`review-removed-edit-${A}`)).toHaveTextContent(REMOVED);
        openReviewNote(B);
        expect(screen.queryByTestId(`review-removed-edit-${B}`)).toBeNull();
    });
});
