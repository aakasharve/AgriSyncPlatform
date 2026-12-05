// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — D-205: one record is on each plot he picked. Sathi's question on the
 * saved screens (the voice result and the saved card) works by ONE plot (its schedule, its open tasks, its stage). It is
 * given a plot only when everything he recorded is on that one plot, and a crop only when it is all one crop — never the
 * first plot of several as if it were all of them.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AppRouterContext } from '../routeContext';
import type { DailyLog, SelectedCropContext } from '../../../types';

const asked: Array<{ plotId: string | null; crop: string }> = [];

async function load() {
    vi.resetModules();
    asked.length = 0;
    vi.doMock('../../../features/logs/components/LedgerRecognitionPanel', () => ({
        LedgerRecognitionPanel: (p: { plotId: string | null; crop: string }) => { asked.push({ plotId: p.plotId, crop: p.crop }); return React.createElement('div', { 'data-testid': 'panel' }); },
    }));
    vi.doMock('../../../features/logs/components/productPurpose/ProductPurposeSlot', () => ({
        ProductPurposeSlot: (p: { children: (hold: boolean) => React.ReactNode }) => React.createElement(React.Fragment, null, p.children(false)),
    }));
    vi.doMock('../../../features/logs/components/voiceResult/VoiceResultContainer', () => ({
        VoiceResultContainer: (p: { questionPanel?: React.ReactNode }) => React.createElement('div', null, p.questionPanel),
    }));
    vi.doMock('../../../i18n/LanguageContext', () => {
        const ctx = () => ({ language: 'mr', setLanguage: () => {}, t: (k: string) => k });
        return { useLanguage: ctx, useOptionalLanguage: ctx };
    });
    vi.doMock('../../../app/featureFlags', () => ({
        FEATURE_FLAGS: { dailyLoop: false, voiceContinuity: false, taskCloseConfirm: false, understandingMeter: false, stageQuestions: true },
        IS_E2E_HARNESS_ENABLED: false,
        isE2EHarnessEnabled: () => false,
        isFarmGeographyV2Enabled: () => false,
        isWeatherBackendFetchEnabled: () => false,
        isVoiceDoomLoopDetectorEnabled: () => true,
    }));
    const voice = (await import('../voiceResultView')).renderVoiceResultView;
    const saved = (await import('../savedView')).renderSavedView;
    return { voice, saved };
}

const sel = (cropId: string, cropName: string, ...plots: string[]): SelectedCropContext =>
    ({ farmId: 'farm-1', cropId, cropName, selectedPlotIds: plots, selectedPlotNames: plots.map(p => p.toUpperCase()) }) as SelectedCropContext;
const record = (id: string, ...selection: SelectedCropContext[]): DailyLog =>
    ({ id, date: '2026-12-05', fullTranscript: 'पाणी दिलं', context: { selection }, cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [] }) as unknown as DailyLog;

const day = { closurePercent: 0, isClosed: false, hasStarted: true, completedCount: 0, plannedCount: 0, pendingCount: 0, unverifiedCount: 0 };
const ctx = (logs: DailyLog[]): AppRouterContext => ({
    history: logs, mockHistory: [], plannedTasks: [], activeFarmId: 'farm-1', farmRole: 'PrimaryOwner', crops: [], weatherData: null,
    todayDayState: day, yesterdayDayState: day, lastSavedLogSummary: [], lastSavedLogIds: logs.map(l => l.id),
    handleReset: vi.fn(), handleEditLog: vi.fn(), moveSavedDay: vi.fn(), handleUpdateTask: vi.fn(), setMainView: vi.fn(),
    farmerProfile: { operators: [], activeOperatorId: 'op-1' }, operatorNameById: new Map(), canOpenAttendanceFromHome: false,
} as unknown as AppRouterContext);

const CASES: ReadonlyArray<readonly [string, DailyLog[], { plotId: string | null; crop: string }]> = [
    ['one plot', [record('L1', sel('c1', 'Grapes', 'p1'))], { plotId: 'p1', crop: 'Grapes' }],
    ['two plots of one crop on one record', [record('L1', sel('c1', 'Grapes', 'p1', 'p2'))], { plotId: null, crop: 'Grapes' }],
    ['plots of two crops on one record', [record('L1', sel('c1', 'Grapes', 'p1'), sel('c2', 'Onion', 'p9'))], { plotId: null, crop: '' }],
    ['one record per plot (each part named its own plot)', [record('L1', sel('c1', 'Grapes', 'p1')), record('L2', sel('c1', 'Grapes', 'p2'))], { plotId: null, crop: 'Grapes' }],
    ['two records on the same one plot', [record('L1', sel('c1', 'Grapes', 'p1')), record('L2', sel('c1', 'Grapes', 'p1'))], { plotId: 'p1', crop: 'Grapes' }],
    ['the whole farm', [record('L1', sel('FARM_GLOBAL', 'Whole farm'))], { plotId: null, crop: 'Whole farm' }],
];

afterEach(() => { cleanup(); vi.resetModules(); });

describe('the plot Sathi\'s question is about', { timeout: 60_000 }, () => {
    it.each(CASES)('voice result — %s', async (_name, logs, expected) => {
        const { voice } = await load();
        render(<>{voice(ctx(logs), { logIds: logs.map(l => l.id), clipId: null, key: 'k', unclear: [] } as never)}</>);
        await screen.findByTestId('panel');
        expect(asked.at(-1)).toEqual(expected);
    });

    it.each(CASES)('saved card — %s', async (_name, logs, expected) => {
        const { saved } = await load();
        render(<>{saved(ctx(logs))}</>);
        await screen.findByTestId('panel');
        expect(asked.at(-1)).toEqual(expected);
    });
});
