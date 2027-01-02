// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W6.1, founder D-244, 31 Dec): "keep मंजूर where it's approved by someone else and keep the word पक्कं करा
 * when it's being cross verified by himself". The review card's button and the rate-list estimate's confirm follow the app's one maker rule
 * (the record's stamp, or this phone's outbox holding its create). Words only: the same act is sent either way.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../application/usecases/sync/VerifyLogCommand', () => ({ VerifyLogCommand: { enqueue: vi.fn() } }));
vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));

import ReviewSheet from '../../labour/components/ReviewSheet';
import { openReviewNote } from '../../labour/components/__tests__/openReviewNote';
import { EMPTY_LABOUR_DATA, type LabourData, type ReviewItem } from '../../labour/labourMock';
import { EstimateLine } from '../../finance/estimates/EstimateLine';
import type { RecordEstimate } from '../../finance/estimates/recordEstimate';
import { clearAuthSession, setAuthSession } from '../../../infrastructure/storage/AuthTokenStore';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import type { DailyLog } from '../../../types';

const OWNER = 'a1a1a1a1-0000-4000-8000-000000000001';
const MUKADAM = 'b2b2b2b2-0000-4000-8000-000000000002';
const FARM = 'f0f0f0f0-0000-4000-8000-0000000000f1';

const log = (id: string, maker: string): DailyLog => ({
    id, date: '2026-12-30', dayOutcome: 'WORK_RECORDED', context: { selection: [] },
    cropActivities: [], irrigation: [], labour: [], machinery: [], inputs: [],
    meta: { createdAtISO: '2026-12-30T10:00:00.000Z', createdByOperatorId: maker, farmId: FARM },
}) as unknown as DailyLog;
const card = (id: string): ReviewItem => ({
    id, who: 'गणेश', initial: 'ग', tone: 'or', detail: '2026-12-30', status: 'Draft', version: 1, plot: 'प्लॉट १', plotScope: 'Plot', points: { count: 5, task: 'छाटणी' },
});
const dataOf = (review: ReviewItem[]): LabourData => ({ ...EMPTY_LABOUR_DATA, review, canConfirm: true });
const sheet = (review: ReviewItem[], history: DailyLog[]) => (
    <ReviewSheet open data={dataOf(review)} onClose={vi.fn()} onToast={vi.fn()} farmId={FARM} history={history} language="mr" />
);

const estimate = { key: 'l1:m1', logId: 'l1', dateKey: '2026-12-30', forBucket: 'machinery', forLineId: 'm1', kind: 'estimate',
    machine: { id: 'mc1', name: 'महिंद्रा 575' }, rate: { amount: 900, version: 1, basis: 'PerHour' }, amount: 2700, basis: 'PerHour', quantity: 3, quantityFrom: 'saidHours',
} as unknown as RecordEstimate;
const line = (own: boolean) => (
    <ul><EstimateLine estimate={estimate} language="mr" offer="confirm" onConfirm={vi.fn()} testId="est" own={own} /></ul>
);

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: OWNER, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
});
afterEach(() => { cleanup(); clearAuthSession(); window.localStorage.clear(); });

describe('D-244: मंजूर for someone else, पक्कं करा for his own', () => {
    it("owner reviewing a mukadam's note sees मंजूर करा", () => {
        render(sheet([card('log-m')], [log('log-m', MUKADAM)]));
        expect(screen.getByTestId('review-approve-log-m')).toHaveTextContent('मंजूर करा');
        expect(screen.getByTestId('review-approve-log-m')).not.toHaveTextContent('पक्कं');
    });

    it('a card he recorded himself says पक्कं करा (his stamp, or this phone holds its create)', async () => {
        // The second record is stamped with someone else until its pull comes back, but its create is in this phone's outbox: his.
        await getDatabase().mutationQueue.add({
            deviceId: 'd', clientRequestId: 'r1', clientCommandId: 'c1', mutationType: SyncMutationName.CreateDailyLog, status: 'PENDING',
            payload: { dailyLogId: 'log-here' }, createdAt: '2026-12-30T10:00:00.000Z', updatedAt: 'x', retryCount: 0,
        } as never);
        render(sheet([card('log-own'), card('log-here')], [log('log-own', OWNER), log('log-here', MUKADAM)]));
        openReviewNote('log-own');
        expect(screen.getByTestId('review-approve-log-own')).toHaveTextContent('पक्कं करा');
        openReviewNote('log-here');
        await waitFor(() => expect(screen.getByTestId('review-approve-log-here')).toHaveTextContent('पक्कं करा'));
    });

    it("rate sheet for another's record says खर्च मंजूर करा", () => {
        render(line(false));
        fireEvent.click(screen.getByTestId('est-change'));
        const opened = screen.getByTestId('rate-confirm-sheet');
        expect(opened).toHaveTextContent('खर्च मंजूर करा');
        expect(opened).toHaveTextContent('मंजूर करा');
        expect(opened).not.toHaveTextContent('पक्का');
    });

    it('his own estimate says पक्का करा', () => {
        render(line(true));
        fireEvent.click(screen.getByTestId('est-change'));
        const opened = screen.getByTestId('rate-confirm-sheet');
        expect(opened).toHaveTextContent('खर्च पक्का करा');
        expect(opened).not.toHaveTextContent('मंजूर');
    });
});
