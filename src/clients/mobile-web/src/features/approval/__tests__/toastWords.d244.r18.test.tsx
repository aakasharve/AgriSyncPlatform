// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (founder D-244, 31 Dec): "keep मंजूर where it's approved by someone else and keep the word पक्कं करा
 * when it's being cross verified by himself". Not only the button: the card's short mark while it goes and the toast after it say पक्कं
 * on HIS OWN record, and keep मंजूर on someone else's. Same maker rule (`useOwnEntries`), same act sent either way.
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
import { EMPTY_LABOUR_DATA, type ReviewItem } from '../../labour/labourMock';
import { clearAuthSession, setAuthSession } from '../../../infrastructure/storage/AuthTokenStore';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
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

const approveAndToast = async (id: string, maker: string) => {
    const onToast = vi.fn();
    render(<ReviewSheet open data={{ ...EMPTY_LABOUR_DATA, review: [card(id)], canConfirm: true }} onClose={vi.fn()} onToast={onToast}
        farmId={FARM} history={[log(id, maker)]} language="mr" />);
    openReviewNote(id);
    fireEvent.click(screen.getByTestId(`review-approve-${id}`));
    await waitFor(() => expect(onToast).toHaveBeenCalled(), { timeout: 6000 });
    return { onToast, mark: document.body.textContent ?? '' };
};

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: OWNER, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
    // no card animation: the undo window starts at once
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
});
afterEach(() => { cleanup(); clearAuthSession(); window.localStorage.clear(); vi.unstubAllGlobals(); });

describe('D-244 toast words: पक्कं on his own record, मंजूर on someone else\'s', () => {
    it("his own record: the toast says पक्कं, never मंजूर", async () => {
        const { onToast } = await approveAndToast('log-own', OWNER);
        const said = String(onToast.mock.calls[0]?.[0]);
        expect(said).toMatch(/^पक्कं/);
        expect(said).not.toContain('मंजूर');
    }, 10000);

    it("the mukadam's record: the toast keeps मंजूर", async () => {
        const { onToast } = await approveAndToast('log-m', MUKADAM);
        const said = String(onToast.mock.calls[0]?.[0]);
        expect(said).toContain('मंजूर');
        expect(said).not.toContain('पक्कं');
    }, 10000);

    it('the mark on the card while it goes follows the same rule', () => {
        render(<ReviewSheet open data={{ ...EMPTY_LABOUR_DATA, review: [card('log-own'), card('log-m')], canConfirm: true }} onClose={vi.fn()}
            onToast={vi.fn()} farmId={FARM} history={[log('log-own', OWNER), log('log-m', MUKADAM)]} language="mr" />);
        vi.unstubAllGlobals(); // the card's animation plays: its mark stays up
        openReviewNote('log-own');
        fireEvent.click(screen.getByTestId('review-approve-log-own'));
        expect(screen.getByTestId('review-card-log-own')).toHaveTextContent('पक्कं करत आहे…');
        expect(screen.getByTestId('review-card-log-own')).not.toHaveTextContent('मंजूर करत आहे…');
    });
});
