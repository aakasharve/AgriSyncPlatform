// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 3-phone test T8 / N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the owner
 * allowed it"). The clip glance (everything understood from one recording) reads the one see-money rule itself (`useMoneySeat`:
 * `mayShowFarmMoney` + `seeMoneyDoor`), so wherever it is opened a seat without it sees no wage, no rent, no cost, his own recording
 * included; the owner's seat sees them. His own words stay as he said them.
 */
import React from 'react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const seat = vi.hoisted(() => ({ role: 'Worker' as string, authorities: [] as Array<{ name: string }> }));
vi.mock('../../../../../core/session/FarmContext', () => ({
    useOptionalFarmContext: () => ({
        currentFarmId: 'farm-1', currentFarm: { farmId: 'farm-1', role: seat.role, authorities: seat.authorities },
        meContext: { me: { userId: 'ganesh', displayName: 'गणेश' } },
    }),
}));
vi.mock('../../../../../core/session/storedFarmScope', async (orig) => ({
    ...(await orig<typeof import('../../../../../core/session/storedFarmScope')>()),
    useStoredAccessScopes: () => null,
}));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});

import { LogVerificationStatus, type DailyLog } from '../../../../../types';
import type { FeedEntry } from '../../TodayActivityFeed';
import { ClipGlanceSheet } from '../ClipGlance';

const HIS: DailyLog = {
    id: 'LOG-1', date: '2026-12-31', dayOutcome: 'WORK_RECORDED',
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['p1'], selectedPlotNames: ['सोनाका'] }] },
    fullTranscript: 'दोन मजूर आले, ट्रॅक्टर दोन तास',
    cropActivities: [], irrigation: [], inputs: [],
    labour: [{ id: 'lab', type: 'HIRED', count: 2, wagePerPerson: 400, sourceText: 'दोन मजूर आले' }],
    machinery: [{ id: 'm1', type: 'tractor', ownership: 'rented', hoursUsed: 2, rentalCost: 1000 }],
    activityExpenses: [{ id: 'exp', reason: 'डिझेल', category: 'Fuel', totalAmount: 700, items: [] }],
    verification: { status: LogVerificationStatus.DRAFT, required: true },
    meta: { createdByOperatorId: 'ganesh', createdAtISO: '2026-12-31T05:00:00.000Z', farmId: 'farm-1' },
} as unknown as DailyLog;

const ENTRY = {
    id: 'LOG-1', logId: 'LOG-1', workDone: 'मजूर', plotName: 'सोनाका', cropName: 'द्राक्ष', cropColor: 'bg-purple-500', loggedBy: 'गणेश',
    timeLabel: '10:30', statusLabel: '', statusTone: 'pending', log: HIS, byYou: true, onOpen: () => undefined,
} as FeedEntry;

const AMOUNTS = ['₹', '400', '४००', '1000', '1,000', '१०००', '१,०००', '700', '७००'];
const glance = () => render(
    <ClipGlanceSheet entry={ENTRY} recording={[HIS]} playing={false} progress={0} lengthSec={null}
        onToggle={vi.fn()} onEdit={vi.fn()} onClose={vi.fn()} />,
);

afterEach(() => { cleanup(); seat.role = 'Worker'; seat.authorities = []; });

describe('the clip glance, on a seat without see money', () => {
    it('what was understood from his own recording shows no amount; the parts themselves stay', () => {
        glance();
        const understood = screen.getByTestId('clip-glance-understood').textContent ?? '';
        for (const amount of AMOUNTS) expect(understood).not.toContain(amount);
        expect(understood).toContain('ट्रॅक्टर');
        expect(understood).toMatch(/(2|२) जण/);
    });
});

describe('the owner\'s seat', () => {
    it('sees the money that was said', () => {
        seat.role = 'PrimaryOwner';
        seat.authorities = [{ name: 'SeeMoney' }];
        glance();
        expect(screen.getByTestId('clip-glance-understood').textContent).toContain('₹');
    });
});
