// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder D-205; review B005) — the answer to an open-place line can
 * move a result to another plot (or onto two). A question already chosen for plot A then no longer belongs to it: it
 * must not stay, take an answer that queues nothing, and say "kept". It is dropped, and chosen again for where the record
 * is now. The real panel, question host, question hook, engine, card and mutation queue run; the server calls and the
 * reading of each plot's tasks are stand-ins.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CropProfile, DailyLog } from '../../../../types';

/** Real ids: the phone's queue checks each request against the sync contract before it takes it. */
const ids = vi.hoisted(() => ({
    plotA: 'a1a1a1a1-0000-4000-8000-0000000000a1', plotB: 'b2b2b2b2-0000-4000-8000-0000000000b2',
    cycleA: 'c1c1c1c1-0000-4000-8000-0000000000c1', cycleB: 'c2c2c2c2-0000-4000-8000-0000000000c2',
}));
const server = vi.hoisted(() => ({
    record: vi.fn(async (..._a: unknown[]) => undefined),
    recent: vi.fn(async (..._a: unknown[]) => [] as unknown[]),
}));
vi.mock('../../services/dfesQuestionApi', async importOriginal => ({
    ...(await importOriginal<typeof import('../../services/dfesQuestionApi')>()),
    fetchRecentQuestionEvents: server.recent,
    recordQuestionEvent: server.record,
}));
/** What each plot's tasks say for today: one work of its own that waits for a sign. */
vi.mock('../../services/taskStageSource', () => ({
    loadTaskStageState: async ({ plotId }: { plotId: string }) => {
        const name = plotId === ids.plotA ? 'a' : 'b';
        return {
            shownDay: 1, cropCycleId: name === 'a' ? ids.cycleA : ids.cycleB,
            source: {
                hasTaskFormat: true,
                lines: [{ lineId: `task:work-${name}:look`, taskKey: `work-${name}`, part: 'look', askMr: `प्लॉट ${name} वर फुलोरा दिसला का?`, sourceLabelMr: 'स्रोत: तुमचा अनुभव', kind: 'own-by-hand', takesSignEvent: true }],
            },
        };
    },
}));
vi.mock('../../hooks/useFarmerEngagement', () => ({
    useFarmerEngagement: () => ({ engagement: { currentStreak: 3, longestStreak: 5, totalShramPoints: 40, lastAccountedDate: '2026-12-05', totalRichDays: 12, unlockStatus: 'unlocked' }, isLoading: false, error: null, refresh: () => undefined }),
}));
vi.mock('../../hooks/useDayUnderstanding', () => ({ useDayUnderstanding: () => ({ score: null, isLoading: false, error: null, refresh: () => undefined }) }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
}));
vi.mock('../../../../app/featureFlags', () => ({
    // dfesStageLookTestApproved: the one hidden entry (a look line read from a task) is read as approved, as the test stacks do
    FEATURE_FLAGS: { understandingMeter: true, stageQuestions: true, dfesStageLookTestApproved: true, DwcChip: false, disciplineSystem: false, voiceContinuity: false, spokenUnlockReward: false, unlockCounterPaused: true, simulateUnlock: false },
    isFarmGeographyV2Enabled: () => false, isWeatherBackendFetchEnabled: () => false, isVoiceDoomLoopDetectorEnabled: () => true,
    IS_E2E_HARNESS_ENABLED: false, isE2EHarnessEnabled: () => false, isEnabled: () => true,
}));

import { LedgerRecognitionPanel } from '../LedgerRecognitionPanel';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';

const FARM = 'f0f0f0f0-0000-4000-8000-0000000000f1';
const CROPS = [{ id: 'grapes', name: 'द्राक्ष', plots: [{ id: ids.plotA, name: 'अ' }, { id: ids.plotB, name: 'ब' }] }] as unknown as CropProfile[];
const ASK_A = 'प्लॉट a वर फुलोरा दिसला का?';
const ASK_B = 'प्लॉट b वर फुलोरा दिसला का?';
const LOG = {
    id: 'log-1', date: '2026-12-05', context: { selection: [] }, dayOutcome: 'WORK_RECORDED',
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [],
    financialSummary: { totalLabourCost: 0, totalInputCost: 0, totalMachineryCost: 0, grandTotal: 0 },
    understanding: { score: 78, outcome: 'SCORED', dimensions: [] },
} as unknown as DailyLog;

const panel = (plotId: string | null, crop = 'द्राक्ष') => (
    <LedgerRecognitionPanel farmId={FARM} plotId={plotId} crop={crop} todayLocalDate="2026-12-05" crops={CROPS} savedLog={LOG} allLogs={[]} />
);
const queued = async () => (await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.ScheduleTaskEvent).toArray())
    .map(r => r.payload as { taskKey: string; cropCycleId: string });
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
const yes = () => screen.getAllByTestId('shramsathi-answer-option')[0];

beforeEach(async () => {
    await resetDatabase();
    await getDatabase().mutationQueue.clear();
    server.record.mockClear();
    server.recent.mockClear();
});
afterEach(() => cleanup());

describe('a result moved to another place while a question stands', () => {
    it('onto two plots: plot A\'s question goes; nothing can be answered into nothing', async () => {
        const view = render(panel(ids.plotA));
        expect(await screen.findByText(ASK_A)).toBeInTheDocument();

        view.rerender(panel(null, ''));
        await settle();

        expect(screen.queryByText(ASK_A)).toBeNull();
        for (const option of screen.queryAllByTestId('shramsathi-answer-option')) expect(option.textContent).not.toBe('हो, दिसलं');
        expect(server.record).not.toHaveBeenCalled();
        expect(await queued()).toEqual([]);
    });

    it('to another plot: the question is chosen again for that plot, and its answer is queued for that plot\'s work', async () => {
        const view = render(panel(ids.plotA));
        expect(await screen.findByText(ASK_A)).toBeInTheDocument();

        view.rerender(panel(ids.plotB));

        expect(await screen.findByText(ASK_B)).toBeInTheDocument();
        expect(screen.queryByText(ASK_A)).toBeNull();
        await act(async () => { fireEvent.click(yes()); });
        await waitFor(async () => expect(await queued()).toEqual([expect.objectContaining({ taskKey: 'work-b', cropCycleId: ids.cycleB })]));
        await waitFor(() => expect(server.record).toHaveBeenCalledTimes(1));
        expect(server.record.mock.calls[0][1]).toBe(ids.plotB);
    });

    it('a question already answered stays answered: nothing is asked or written a second time', async () => {
        const view = render(panel(ids.plotA));
        expect(await screen.findByText(ASK_A)).toBeInTheDocument();
        await act(async () => { fireEvent.click(yes()); });
        await waitFor(() => expect(server.record).toHaveBeenCalledTimes(1));

        view.rerender(panel(null, ''));
        await settle();

        expect(screen.getByText(ASK_A)).toBeInTheDocument();
        expect(server.record).toHaveBeenCalledTimes(1);
        expect(await queued()).toHaveLength(1);
    });
});
