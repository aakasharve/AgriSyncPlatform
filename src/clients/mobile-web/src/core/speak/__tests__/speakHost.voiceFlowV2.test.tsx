// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: voice-flow-v2-2026-11-23 (Task 6, review M7) — `renderProcessingScreen` is shared with SpeakHost, so every speak entry point
 * shows the same waiting screen as the log tab (the REAL one here; only the recorder and the canvas scene are stand-ins). Voice
 * repair round 2 (4 Dec 2026): that is the brain screen, and it says when the recording just handed on was cut or ended by the limit.
 */
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

const flags = vi.hoisted(() => ({ voiceFlowV2: true, dailyLoop: true }));
vi.mock('../../../app/featureFlags', async orig => {
    const real = await orig<typeof import('../../../app/featureFlags')>();
    return { ...real, FEATURE_FLAGS: new Proxy(real.FEATURE_FLAGS, { get: (t, k) => (k in flags ? flags[k as keyof typeof flags] : t[k as keyof typeof t]) }) };
});
vi.mock('../../navigation/logRecorder', async orig => ({
    ...(await orig<typeof import('../../navigation/logRecorder')>()),
    renderLogRecorder: () => <div data-testid="the-recorder" />,
}));
vi.mock('../../../features/logs/components/shramsathi/ShramSathiUnderstanding', () => ({
    ShramSathiUnderstanding: () => <div data-testid="shram-sathi-understanding" />,
}));
vi.mock('../../../features/logs/services/pendingQuestionAnswer', () => ({ abandonPendingQuestionAnswer: vi.fn(async () => true) }));
vi.mock('../../../infrastructure/storage/AuthTokenStore', () => ({ getSessionUserId: () => 'me' }));

/** The canvas scene itself cannot draw in jsdom. */
vi.mock('../../../features/logs/components/shramsathi/understandingRing/cinematicEngine', () => ({
    mountCinematicRing: () => ({ ready: Promise.resolve(), duration: 0, play: () => undefined, seek: () => undefined, setSound: () => undefined, destroy: () => undefined }),
}));

import type { AppStatus, LogScope } from '../../../types';
import type { AppRouterContext } from '../../navigation/routeContext';
import { SpeakHost } from '../SpeakHost';
import { requestSpeak, resetSpeakStoreForTests } from '../speakStore';
import { resetVoiceJourneyForTests } from '../../../infrastructure/voice/voiceJourneySignal';
import { forgetRecordingEnding, noteRecordingCut, noteRecordingLimitEnded } from '../../../features/voice/components/recorder/recordingEndings';

const SCOPE: LogScope = { selectedCropIds: ['grape'], selectedPlotIds: ['g1'], mode: 'single', applyPolicy: 'broadcast' };
const CROPS = [{ id: 'grape', name: 'Grapes', iconName: 'Grapes', color: 'x', plots: [{ id: 'g1', name: 'सोनाका' }] }];
let setStatus: (s: AppStatus, ids?: string[]) => void = () => undefined;

const Harness: React.FC = () => {
    const [s, setS] = useState<{ status: AppStatus; lastSavedLogIds: string[]; logScope: LogScope }>({ status: 'idle', lastSavedLogIds: [], logScope: SCOPE });
    setStatus = (status, ids) => setS(prev => ({ ...prev, status, lastSavedLogIds: ids ?? prev.lastSavedLogIds }));
    const ctx = {
        ...s, draftLog: null, mode: 'voice', currentRoute: 'main', mainView: 'reflect', liveCaption: '', voiceStreamingPhase: 'idle',
        crops: CROPS, history: [], farmerProfile: { operators: [], activeOperatorId: 'me' }, farmRole: 'PrimaryOwner', isContextReady: true,
        handleReset: () => setS(prev => ({ ...prev, status: 'idle' })), setMode: () => undefined, setStatus: (st: AppStatus) => setStatus(st),
        setLogScope: (sc: LogScope) => setS(prev => ({ ...prev, logScope: sc })), setCurrentRoute: () => undefined, setMainView: () => undefined,
    } as unknown as AppRouterContext;
    return <SpeakHost ctx={ctx} />;
};

beforeEach(() => { resetSpeakStoreForTests(); resetVoiceJourneyForTests(); forgetRecordingEnding(); });
afterEach(() => { cleanup(); resetSpeakStoreForTests(); resetVoiceJourneyForTests(); forgetRecordingEnding(); flags.voiceFlowV2 = true; });

const open = () => {
    render(<Harness />);
    act(() => { requestSpeak({ purpose: 'addToDay', context: { place: { cropId: 'grape', plotId: 'g1' } }, returnTo: { route: 'main', mainView: 'reflect' } }); });
    expect(screen.getByTestId('the-recorder')).toBeInTheDocument();
};

describe('SpeakHost with voice flow v2 on', () => {
    it('a speak entry point shows the brain screen while it works, and leaves it only when the app does', () => {
        open();
        act(() => setStatus('processing'));
        expect(screen.getByTestId('speak-screen')).toHaveAttribute('data-processing', 'yes');
        expect(screen.getByTestId('ring-wait')).toBeInTheDocument();
        expect(screen.getByTestId('brain-waiting')).toBeInTheDocument();
        expect(screen.queryByTestId('shram-sathi-understanding')).toBeNull();
        expect(screen.queryByTestId('after-stop-notice')).toBeNull();
        act(() => setStatus('idle'));
        expect(screen.queryByTestId('ring-wait')).toBeNull();
        expect(screen.getByTestId('the-recorder')).toBeInTheDocument();
    });

    it.each([true, false])('round 2: a cut, limit-ended recording is said on this door\'s waiting screen too (flag %s)', v2 => {
        flags.voiceFlowV2 = v2;
        open();
        noteRecordingLimitEnded();
        noteRecordingCut('certain');
        act(() => setStatus('processing'));
        expect(screen.getByTestId('ring-wait-limit')).toBeInTheDocument();
        expect(screen.getByTestId('after-stop-cut')).toHaveAttribute('data-cut', 'certain');
    });

    it('flag off: the same entry point shows today\'s श्रम साथी screen', () => {
        flags.voiceFlowV2 = false;
        open();
        act(() => setStatus('processing'));
        expect(screen.getByTestId('shram-sathi-understanding')).toBeInTheDocument();
        expect(screen.queryByTestId('ring-wait')).toBeNull();
        expect(screen.getByTestId('speak-body').className).toMatch(/\bpb-24\b/);
    });

    // register S8 — the approved screen 4 on this door too: its panel edge to edge, with a top row of its own for "जतन झालं ✓"
    it('the waiting screen runs edge to edge here and keeps its own top right for the saved mark', () => {
        open();
        expect(screen.getByTestId('speak-body').className).toMatch(/\bpx-3\b/);   // the mic keeps its padding
        act(() => setStatus('processing'));
        expect(screen.getByTestId('speak-body').className).not.toMatch(/\bpx-3\b|\bpb-24\b/);
        expect(screen.getByTestId('ring-wait-top')).toBeInTheDocument();
        expect(screen.queryByTestId('ring-wait-saved')).toBeNull();
    });
});
