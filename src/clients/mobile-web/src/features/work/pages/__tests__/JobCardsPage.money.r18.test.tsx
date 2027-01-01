// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 3-phone test T8 / N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the owner
 * allowed it"). The job cards list keeps the seat's see-money answer (`mayShowFarmMoney` + `seeMoneyDoor`): on a seat without it a card's
 * amount reads the rule's words (as an amount the server held back does), and "आता सेटल करा" is not offered (settling states and sends
 * an amount he may not see). The owner's seat sees the amount and can settle, as before.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { JobCard } from '../../../../domain/work/JobCard';

const seat = vi.hoisted(() => ({ role: 'Worker' as string, authorities: [] as Array<{ name: string }> }));
vi.mock('../../../../core/session/FarmContext', () => ({
    useFarmContext: () => ({ currentFarmId: 'farm-1', currentFarm: { farmId: 'farm-1', role: seat.role, authorities: seat.authorities } }),
    useOptionalFarmContext: () => ({ currentFarmId: 'farm-1', currentFarm: { farmId: 'farm-1', role: seat.role, authorities: seat.authorities } }),
}));
vi.mock('../../../../core/session/storedFarmScope', async (orig) => ({
    ...(await orig<typeof import('../../../../core/session/storedFarmScope')>()),
    useStoredAccessScopes: () => null,
}));
vi.mock('../../../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => ({ language: 'mr' }) }));

const card = (id: string, status: JobCard['status']): JobCard => ({
    id, farmId: 'farm-1', plotId: 'p1', createdByUserId: 'u1', plannedDate: '2026-12-30', status,
    lineItems: [], estimatedTotalAmount: 1250, estimatedTotalCurrency: 'INR', linkedDailyLogId: 'log-1',
    assignedWorkerUserId: 'worker-1', assignedWorkerDisplayName: 'गणेश',
    createdAtUtc: '2026-12-30T05:00:00Z', modifiedAtUtc: '2026-12-30T05:00:00Z',
} as JobCard);
vi.mock('../../hooks/useJobCards', () => ({
    useJobCards: () => ({
        jobCards: [card('card-0001', 'Assigned'), card('card-0002', 'VerifiedForPayout')], isLoading: false, loadFailed: false,
        assignJobCard: vi.fn(), startJobCard: vi.fn(), verifyJobCardForPayout: vi.fn(), settleJobCard: vi.fn(), refresh: vi.fn(),
    }),
}));

import JobCardsPage from '../JobCardsPage';
import { ruleWithheldCopy } from '../../../../i18n/ruleWithheldTranslations';

afterEach(() => { cleanup(); seat.role = 'Worker'; seat.authorities = []; });

describe('the job cards list, on a seat without see money', () => {
    it('no card shows its amount (the rule\'s words instead), and no "आता सेटल करा"', () => {
        const { container } = render(<JobCardsPage />);
        const text = container.textContent ?? '';
        for (const amount of ['1,250', '1250', '१,२५०', '१२५०', '₹']) expect(text).not.toContain(amount);
        expect(screen.getAllByText(ruleWithheldCopy('mr').amount)).toHaveLength(2);
        expect(screen.queryByText('आता सेटल करा')).toBeNull();
        expect(text).toContain('गणेश');
    });
});

describe('the owner\'s seat', () => {
    it('sees each card\'s amount and can settle', () => {
        seat.role = 'PrimaryOwner';
        seat.authorities = [{ name: 'SeeMoney' }];
        render(<JobCardsPage />);
        expect(screen.getAllByText('INR 1,250')).toHaveLength(2);
        expect(screen.getByText('आता सेटल करा')).toBeInTheDocument();
    });
});
