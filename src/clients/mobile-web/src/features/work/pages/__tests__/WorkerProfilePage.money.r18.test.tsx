// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 3-phone test T8 / N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the owner
 * allowed it", a worker's OWN pay included). The server sends a worker his own job cards WITH their amounts (he is their subject), so the
 * phone keeps the seat's see-money answer (`mayShowFarmMoney`): on a seat without it, his earnings and each job card's amount read the
 * rule's words ("नियमानुसार दिसत नाही"), never a number; the owner's seat sees them as before.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render } from '@testing-library/react';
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

const card: JobCard = {
    id: 'card-0001', farmId: 'farm-1', plotId: 'p1', createdByUserId: 'u1', plannedDate: '2026-10-30', status: 'Completed',
    lineItems: [], estimatedTotalAmount: 1250, estimatedTotalCurrency: 'INR', linkedDailyLogId: 'log-1',
    assignedWorkerUserId: 'worker-1', assignedWorkerDisplayName: 'गणेश',
    createdAtUtc: '2026-10-30T05:00:00Z', modifiedAtUtc: '2026-10-30T05:00:00Z',
} as JobCard;
vi.mock('../../hooks/useWorkerProfile', () => ({
    useWorkerProfile: () => ({
        profile: { workerUserId: 'worker-1', displayName: 'गणेश', jobCardsLast30d: 3, jobCardsPaidOutLast30d: 1, earnedLast30d: 4800, earnedCurrencyCode: 'INR', reliability: {} },
        recentCards: [card], isLoading: false, loadFailed: false, refresh: vi.fn(),
    }),
}));

import WorkerProfilePage from '../WorkerProfilePage';
import { ruleWithheldCopy } from '../../../../i18n/ruleWithheldTranslations';

afterEach(() => { cleanup(); seat.role = 'Worker'; seat.authorities = []; });

describe('a worker\'s own profile page, on a seat without see money', () => {
    it('his earnings and his job card\'s amount read the rule\'s words, never a number', () => {
        const { container } = render(<WorkerProfilePage userId="worker-1" onBack={() => undefined} />);
        const text = container.textContent ?? '';
        for (const amount of ['1,250', '1250', '4800', '5k', '₹']) expect(text).not.toContain(amount);
        expect(text).toContain(ruleWithheldCopy('mr').amount);
        expect(text).toContain('गणेश');
    });
});

describe('the owner\'s seat', () => {
    it('sees the earnings and the card\'s amount', () => {
        seat.role = 'PrimaryOwner';
        seat.authorities = [{ name: 'SeeMoney' }];
        const { container } = render(<WorkerProfilePage userId="worker-1" onBack={() => undefined} />);
        expect(container.textContent).toContain('INR 1,250');
        expect(container.textContent).toContain('5k');
    });
});
