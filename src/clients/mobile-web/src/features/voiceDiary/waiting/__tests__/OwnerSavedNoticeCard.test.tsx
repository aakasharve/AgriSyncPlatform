// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.4; Review Focus 4) — the owner's "saved by itself" notice comes once per record and never for
 * his own note. Real Dexie (the seen marks and this phone's outbox); the approval list is stood in (he may confirm here). The rest
 * of the card is layout and is checked by the final gates (pre-flight test policy).
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CropProfile, DailyLog, FarmOperator } from '../../../../types';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';

const openApprovalReview = vi.fn();
vi.mock('../../../approval/openApprovalReview', () => ({ openApprovalReview: (id?: string | null) => openApprovalReview(id) }));
vi.mock('../../../approval/useApprovalQueue', () => ({ useApprovalQueue: () => ({ mayConfirm: true }) }));

import { OwnerSavedNotices } from '../OwnerSavedNoticeCard';

const FARM = 'farm-1';
const OWNER = 'owner-1';
const crops = [{ id: 'crop-grapes', name: 'द्राक्ष', plots: [{ id: 'plot-a', name: 'प्लॉट १' }] }] as unknown as CropProfile[];
const people = [{ id: 'worker-1', name: 'शंकर' }, { id: OWNER, name: 'आकाश' }] as unknown as FarmOperator[];

const savedLog = (id: string, maker: string): DailyLog => ({
    id, date: '2026-12-31',
    context: { selection: [{ cropId: 'crop-grapes', cropName: 'द्राक्ष', selectedPlotIds: ['plot-a'], selectedPlotNames: ['प्लॉट १'] }] },
    meta: { createdAtISO: '2026-12-31T05:00:00.000Z', createdByOperatorId: maker, farmId: FARM },
    savedByItself: { spokenAtUtc: '2026-12-31T04:45:00.000Z' },
} as unknown as DailyLog);

const draw = (history: DailyLog[]) =>
    render(<OwnerSavedNotices history={history} meUserId={OWNER} farmId={FARM} people={people} crops={crops} />);

const shownLogs = () => screen.queryAllByTestId('owner-saved-notice').map(el => el.getAttribute('data-log'));

beforeEach(async () => {
    openApprovalReview.mockReset();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});
afterEach(cleanup);

describe('the owner is told once per record, never for his own', () => {
    it('seen once stays seen after reload', async () => {
        const first = draw([savedLog('log-1', 'worker-1')]);
        await waitFor(() => expect(shownLogs()).toEqual(['log-1']));
        expect(screen.getByTestId('owner-saved-notice-title').textContent).toBe('शंकरची नोंद जतन झाली');
        fireEvent.click(screen.getByTestId('owner-saved-notice-look'));
        expect(openApprovalReview).toHaveBeenCalledWith('log-1');
        await waitFor(() => expect(shownLogs()).toEqual([]));
        first.unmount();

        // Reopened, after a pull that brought the same record back as a new object and a newer one beside it.
        draw([savedLog('log-1', 'worker-1'), savedLog('log-2', 'worker-1')]);
        await waitFor(() => expect(shownLogs()).toEqual(['log-2']));
    });

    it('own record: no owner notice (his stamp, or a create this phone holds)', async () => {
        // Made on this phone while its stamp still names someone else (a non-owner seat stamps the primary owner until its pull).
        await getDatabase().mutationQueue.add({
            deviceId: 'device-1', clientRequestId: 'c-1', clientCommandId: 'c-1', mutationType: SyncMutationName.CreateDailyLog,
            payload: { dailyLogId: 'log-here' }, status: 'PENDING', farmId: FARM,
            createdAt: '2026-12-31T05:00:00.000Z', updatedAt: '2026-12-31T05:00:00.000Z', retryCount: 0,
        } as never);
        draw([savedLog('log-mine', OWNER), savedLog('log-here', 'primary-owner'), savedLog('log-other', 'worker-1')]);
        await waitFor(() => expect(shownLogs()).toEqual(['log-other']));
    });
});
