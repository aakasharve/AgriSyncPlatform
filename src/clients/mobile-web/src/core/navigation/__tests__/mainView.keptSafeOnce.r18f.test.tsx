// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.5; R18 phone test T11) - the log tab no longer draws the kept-safe screen itself: it is mounted
 * once for the whole app (`KeptSafeHost`, AppRouter), so it can never be drawn twice on the log tab. The older reassurance card
 * (voice continuity) is drawn under `HiddenUnderKeptSafe`, so it never shows beneath the calm screen. Unrendered element tree, as
 * `mainView.voiceFlowV2.test.tsx`.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AppRouterContext } from '../routeContext';

vi.mock('../../../app/featureFlags', async (importOriginal) => {
    const real = await importOriginal<typeof import('../../../app/featureFlags')>();
    return { ...real, FEATURE_FLAGS: { ...real.FEATURE_FLAGS, voiceContinuity: true } };
});

import { renderLogView } from '../mainView';
import { HiddenUnderKeptSafe, KeptSafeLayer } from '../../../features/voice/components/KeptSafeScreen';
import VoiceSavedReassurance from '../../../features/logs/components/shramsathi/VoiceSavedReassurance';

function flatten(node: React.ReactNode, acc: React.ReactElement[] = []): React.ReactElement[] {
    if (node === null || node === undefined || typeof node === 'boolean') return acc;
    if (Array.isArray(node)) { node.forEach((c) => flatten(c, acc)); return acc; }
    if (!React.isValidElement(node)) return acc;
    acc.push(node);
    flatten((node.props as { children?: React.ReactNode }).children, acc);
    return acc;
}

const ctx = {
    currentRoute: 'main', mainView: 'log', status: 'idle', mode: 'voice', recordingSegment: null, weatherData: undefined, weatherStatus: 'loading',
    boundaryUnset: false, refetchWeather: vi.fn(), setCurrentRoute: vi.fn(), ownerDisplayName: 'Owner', setMainView: vi.fn(), crops: [],
    logScope: { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' }, setLogScope: vi.fn(), setMode: vi.fn(),
    setStatus: vi.fn(), hasActiveLogContext: false, isContextReady: true, error: null, errorTranscript: undefined, handleAudioReady: vi.fn(),
    handleTextReady: vi.fn(), handleManualSubmit: vi.fn(), currentLogContext: null, ledgerDefaults: undefined, farmerProfile: { operators: [] },
    draftLog: null, setDraftLog: vi.fn(), provenance: null, voiceStreamingPhase: 'idle', liveCaption: '', getTodayCounts: vi.fn(),
    getContextColorIndicator: () => null, history: [], todayLogs: [], operatorNameById: new Map(), getLogContextSnapshot: vi.fn(),
    handleEditLog: vi.fn(), costSnapshot: { today: 0, cropSoFar: 0, unverifiedToday: 0, scopeLabel: '' }, yesterdayCost: 0,
    setRecordingSegment: vi.fn(), lastSavedLogSummary: [], lastSavedLogIds: [], mockHistory: [], handleReset: vi.fn(), logIntent: null,
    setLogIntent: vi.fn(), lastLabourLogIds: [], farmRole: 'PrimaryOwner',
    todayDayState: { closurePercent: 0, isClosed: false, hasStarted: false, completedCount: 0, plannedCount: 0, pendingCount: 0, unverifiedCount: 0 },
    plannedTasks: [],
    continuityLevel: 'audio-only', savedPendingCaptureId: 'cap-1',
} as unknown as AppRouterContext;

describe('the log tab and the calm kept-safe screen', () => {
    it('the log tab does not draw the kept-safe screen: the app draws it once, for every mic path', () => {
        const tree = flatten(renderLogView(ctx));
        expect(tree.some(el => el.type === KeptSafeLayer)).toBe(false);
        const router = readFileSync(resolve(process.cwd(), 'src/core/navigation/AppRouter.tsx'), 'utf-8');
        expect(router.match(/<KeptSafeHost\b/g)).toHaveLength(1);
    });

    it('the older reassurance card sits under HiddenUnderKeptSafe (never drawn beneath the calm screen)', () => {
        const tree = flatten(renderLogView(ctx));
        const card = tree.find(el => el.type === VoiceSavedReassurance);
        expect(card).toBeDefined();
        const holder = tree.find(el => el.type === HiddenUnderKeptSafe && flatten((el.props as { children?: React.ReactNode }).children).includes(card as React.ReactElement));
        expect(holder).toBeDefined();
    });
});
