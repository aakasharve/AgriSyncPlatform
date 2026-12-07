// @vitest-environment jsdom
/**
 * spec: plr-d10 (I28, lane L4b fix round 0) and plr-d10-schedule-mechanism-pilot-2026-11-22 - approvals and disputes on
 * लक्ष द्या. Founder D-1 kept approvals off this page ("Approvals stay in मंजुरी (no shortcut here)"); one place for
 * warnings (founder, 7 Dec 2026, choice 1) replaced that for a person who may confirm: one "मंजुरी बाकी" row that opens
 * the one review sheet. What stays true:
 *   - a person who may NOT confirm sees no approvals row and no approval words, whatever the farm's list carries;
 *   - the page lists no record to approve of its own (they are decided in the review sheet only);
 *   - a disputed record stays in मंजुरी: no card and no button for it here (D-1).
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const board = vi.hoisted(() => ({
    cards: [{
        cardId: 'dispute', farmId: 'farm-1', farmName: 'आर्वे शेत', plotId: 'p1', plotName: 'सोनाका', cropCycleId: 'cc1',
        stageName: 'फुलोरा', rank: 'Critical', computedAtUtc: '2026-10-26T03:30:00.000Z', titleEn: 'EN', titleMr: 'वाद',
        descriptionEn: 'EN', descriptionMr: 'वाद', suggestedAction: 'ResolveDispute', suggestedActionLabelEn: 'EN',
        suggestedActionLabelMr: 'वाद सोडवा', overdueTaskCount: null, latestHealthScore: null, unresolvedDisputeCount: 2,
    }] as unknown[],
}));
const seat = vi.hoisted(() => ({ role: 'Mukadam', authorities: [] as { name: string }[] }));

vi.mock('../../../../infrastructure/storage/DexieDatabase', () => ({
    getDatabase: () => ({
        attentionCards: { orderBy: () => ({ toArray: async () => board.cards }) },
        syncCursors: { get: async () => ({ tableName: 'shramsafal', lastSyncAt: '2026-10-26T03:30:00.000Z', version: 1 }) },
        appMeta: { get: async () => undefined },
    }),
}));
vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../../../../infrastructure/api/apiFetch', () => ({ apiFetch: vi.fn() }));
vi.mock('../../../labour/data/labourClient', async (importActual) => ({
    ...(await importActual<typeof import('../../../labour/data/labourClient')>()),
    fetchLabourData: async () => { throw new Error('offline'); },
}));
vi.mock('../../../sync', async (importActual) => ({
    ...(await importActual<typeof import('../../../sync')>()),
    useSyncQueueStatus: () => ({ hasLoaded: true, failedCount: 0, failedUploads: 0 }),
    useUnqueueableLogCount: () => 0,
}));
vi.mock('../../../approval/unsentRecords', async (importActual) => ({
    ...(await importActual<typeof import('../../../approval/unsentRecords')>()),
    useUnsentRecordCount: () => 0,
    useHeldApprovalCount: () => 0,
}));
vi.mock('../../../../core/session/FarmContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => ({ currentFarmId: 'farm-1', currentFarm: { farmId: 'farm-1', ...seat } }),
}));

import AttentionPage from '../AttentionPage';
import { publishApprovalQueue, resetApprovalQueueForTests } from '../../../approval/approvalQueue';
import { EMPTY_LABOUR_DATA } from '../../../labour/labourMock';

const threeRecordsWait = (canConfirm: boolean) => publishApprovalQueue('farm-1', {
    ...EMPTY_LABOUR_DATA,
    canConfirm,
    review: ['a', 'b', 'c'].map((id) => ({ id, who: 'w', initial: 'w', tone: 'or' as const, detail: '2026-10-30', status: 'Draft' as const, points: {} })),
});

afterEach(() => { cleanup(); resetApprovalQueueForTests(); Object.assign(seat, { authorities: [] }); });

describe('लक्ष द्या — approvals and disputes', () => {
    it('a person who may not confirm sees no approvals row and no approval words while records wait', async () => {
        threeRecordsWait(false);
        render(<AttentionPage onGo={vi.fn()} />);
        await waitFor(() => expect(screen.getByTestId('attention-all-clear')).toBeInTheDocument());
        expect(screen.queryByTestId('waiting-row-approvals')).toBeNull();
        expect(screen.queryByTestId(/approval/)).toBeNull();
        expect(document.body.textContent).not.toMatch(/मंजुरीसाठी|मंजूर करा|मंजुरी बाकी/);
        expect(screen.queryByText('वाद सोडवा')).toBeNull(); // disputes stay in मंजुरी too (D-1)
    });

    it('a person who may confirm gets the one row, no record listed here, and still no dispute card', async () => {
        Object.assign(seat, { authorities: [{ name: 'ConfirmRecords' }] });
        threeRecordsWait(true);
        render(<AttentionPage onGo={vi.fn()} />);
        await waitFor(() => expect(screen.getByTestId('waiting-row-approvals')).toHaveTextContent('३मंजुरी बाकी'));
        expect(screen.getByTestId('waiting-total')).toHaveTextContent('३'); // the dispute is not counted here
        expect(screen.queryByTestId(/^approval/)).toBeNull(); // no chip, list or record of its own
        expect(screen.queryByTestId('attention-card-dispute')).toBeNull();
        expect(screen.queryByText('वाद सोडवा')).toBeNull();
    });
});
