// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F6, शेड्यूल बघणे; coordinator follow-up 2 Jan 2027) - a seat the owner has not given शेड्यूल बघणे keeps the
 * शेड्यूल button in the bar, but the page is never a silent empty page: where the schedule would be it says so in one plain line. The server says
 * it in the pull's access scope (`seeSchedule: false`, written ONLY when false); an absent key (every older server, or the right held) shows the
 * schedule as before.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../usePlotClips', () => ({ usePlotClips: () => new Map() }));
vi.mock('../../../finance/components/MoneyLensDrawer', () => ({ MoneyLensDrawer: () => null }));
vi.mock('../../../finance/financeSelectors', () => ({ financeSelectors: { getTotalCost: () => 0 } }));

import SchedulerPage from '../../../../pages/SchedulerPage';
import { setScheduleTemplatesFromReferenceData } from '../../../../infrastructure/reference/TemplateCatalog';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { ACCESS_SCOPES_META_KEY } from '../../../../infrastructure/storage/accessScopeStore';
import { SERVER_TEMPLATE, SPRAY_TEMPLATE, crop } from './scheduleFixtures';

const FARM = 'farm-sched-1';
const scope = (extra: Record<string, unknown>) => ({
    farmId: FARM, status: 'Active', ownRecordsOnly: false, seeMoney: false, seeWages: false, seeAttendance: true, seeTests: true,
    seeCompliance: true, seeFarmOverview: true, ...extra,
});
const keepScopes = (scopes: unknown[]) =>
    getDatabase().appMeta.put({ key: ACCESS_SCOPES_META_KEY, value: { receivedAtUtc: '2026-10-26T05:00:00Z', scopes }, updatedAt: '2026-10-26T05:00:00Z' });
const page = () => render(<SchedulerPage crops={[crop()]} logs={[]} tasks={[]} onUpdateCrops={vi.fn()} onBack={vi.fn()} takeFarmId={FARM} />);

beforeAll(() => setScheduleTemplatesFromReferenceData([SERVER_TEMPLATE, SPRAY_TEMPLATE]));
beforeEach(async () => {
    h.language = 'mr';
    await resetDatabase();
    await getDatabase().appMeta.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-26T06:00:00Z'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('F6: a seat without शेड्यूल बघणे', () => {
    it('sees one plain line where the schedule would be, and no schedule', async () => {
        await keepScopes([scope({ seeSchedule: false })]);
        page();
        expect(await screen.findByTestId('sched-withheld')).toHaveTextContent('शेड्यूल बघण्याची परवानगी मालकाने दिलेली नाही.');
        expect(screen.getByTestId('schedule-page')).toBeInTheDocument();
        expect(screen.queryByTestId('plot-head')).toBeNull();
        expect(screen.queryByTestId('schedule-tiles')).toBeNull();
        expect(screen.queryByTestId('plot-lists')).toBeNull();
        expect(screen.queryByTestId('fold-tools')).toBeNull();
    });

    it('English mode says it in English only', async () => {
        h.language = 'en';
        await keepScopes([scope({ seeSchedule: false })]);
        page();
        const line = await screen.findByTestId('sched-withheld');
        expect(line).toHaveTextContent('The owner has not allowed you to see the schedule.');
        expect(line.textContent).not.toMatch(/[ऀ-ॿ]/);
    });

    it('an absent key (an older server, or the right held) and another farm\'s answer show the schedule as before', async () => {
        await keepScopes([scope({}), { ...scope({ seeSchedule: false }), farmId: 'another-farm' }]);
        page();
        expect(await screen.findByTestId('plot-head')).toBeInTheDocument();
        expect(screen.queryByTestId('sched-withheld')).toBeNull();
    });
});
