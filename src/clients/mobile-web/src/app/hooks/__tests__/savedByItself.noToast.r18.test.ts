// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (run 3 leftover, W3.2 D-240 B): a waiting voice note the phone saves BY ITSELF once the net is back is
 * told by its own notice (`useWaitingNoteAutoSave` → `onOutcome`). The old short "saved" toast of a save from आवाज नोंदी must not flash
 * over it as well. His own tap on "जतन करा" there still gets that toast.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const { createFromVoice, confirmAndSave, enqueueLogsForSync, findSaved } = vi.hoisted(() => ({
    createFromVoice: vi.fn(),
    confirmAndSave: vi.fn(),
    enqueueLogsForSync: vi.fn(),
    findSaved: vi.fn(),
}));
vi.mock('../../providers/DataSourceProvider', () => ({ useDataSource: () => ({ dataSource: { logs: {} } }) }));
vi.mock('../../../features/logs/services/logSyncMutationService', () => ({ enqueueLogsForSync }));
vi.mock('../../../i18n/LanguageContext', () => ({ useLanguage: () => ({ language: 'mr', setLanguage: () => { }, t: (k: string) => k }) }));
vi.mock('../../../application/services/LogCommandService', () => ({
    LogCommandServiceImpl: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
        this.createFromVoice = createFromVoice;
        this.confirmAndSave = confirmAndSave;
        this.findSaved = findSaved;
    }),
}));

import { useLogCommands } from '../useLogCommands';
import type { AgriLogResponse, DailyLog, FarmerProfile, LogScope } from '../../../types';

const P1: LogScope = { selectedCropIds: ['c1'], selectedPlotIds: ['p1'], mode: 'single', applyPolicy: 'broadcast' };
const makeLog = (id: string): DailyLog => ({
    id, date: '2026-10-31',
    context: { selection: [{ cropId: 'c1', selectedPlotIds: ['p1'] }] },
    cropActivities: [{ id: 'a', title: 'खुरपणी' }], irrigation: [], inputs: [], machinery: [], plannedTasks: [], labour: [],
    meta: { createdAtISO: '2026-10-31T06:00:00.000Z' },
} as unknown as DailyLog);
const parse = () => ({ summary: 'x', fullTranscript: 'खुरपणी केली', cropActivities: [{ id: 'a', title: 'खुरपणी' }] } as unknown as AgriLogResponse);

const props = (setToast: (toast: { message: string; type: 'error' | 'success' | 'partial' } | null) => void) => ({
    hasActiveLogContext: true, logScope: P1, setLogScope: vi.fn(), crops: [],
    farmerProfile: { operators: [], activeOperatorId: 'op1' } as unknown as FarmerProfile,
    history: [], plannedTasks: [], isDemoMode: false, setHistory: vi.fn(), setPlannedTasks: vi.fn(), setToast,
    setError: vi.fn(), setDraftLog: vi.fn(), setRecordingSegment: vi.fn(), setMode: vi.fn(), setMainView: vi.fn(), setStatus: vi.fn(),
    setLastSavedLogSummary: vi.fn(), setLastSavedLogIds: vi.fn(), logIntent: null as null, setCurrentRoute: vi.fn(), setLastLabourLogIds: vi.fn(),
});

beforeEach(() => {
    vi.clearAllMocks();
    createFromVoice.mockImplementation(async () => [makeLog('V1')]);
    confirmAndSave.mockResolvedValue(undefined);
    enqueueLogsForSync.mockResolvedValue({ queuedLogIds: ['V1'], skippedLogIds: [] });
    findSaved.mockResolvedValue([]);
});

describe('a waiting note saved by itself: no "saved" toast over its notice', () => {
    it('saved by itself (nobody tapped): written, but no short toast', async () => {
        const setToast = vi.fn();
        const { result } = renderHook(() => useLogCommands(props(setToast)));
        let saved: DailyLog[] | null = null;
        await act(async () => {
            saved = await result.current.handleAutoSave(parse(), undefined, {
                scope: P1, stayOnScreen: true, onceKey: 'job:1', savedByItself: { spokenAtUtc: '2026-10-31T05:00:00.000Z' },
            });
        });
        expect(saved).toHaveLength(1);
        expect(confirmAndSave).toHaveBeenCalledTimes(1);
        expect(setToast).not.toHaveBeenCalled();
    });

    it('his own tap on "जतन करा" in आवाज नोंदी still gets the short toast', async () => {
        const setToast = vi.fn();
        const { result } = renderHook(() => useLogCommands(props(setToast)));
        await act(async () => { await result.current.handleAutoSave(parse(), undefined, { scope: P1, stayOnScreen: true, onceKey: 'job:2' }); });
        expect(setToast).toHaveBeenCalledTimes(1);
        expect(setToast.mock.calls[0]?.[0]).toMatchObject({ type: 'success' });
    });
});
