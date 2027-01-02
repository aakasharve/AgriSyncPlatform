// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.5; R18 phone test T11: "it still shows the mic and old UI, only one line at the top") - after he
 * speaks with no internet he sees the ONE calm kept-safe screen, with only "मुख्य पानावर जा". The tester's phone said it was online
 * (Wi-Fi with no internet) and the send failed: the note was kept with the ONLINE code, which the screen did not accept, so the old mic
 * with one kept line showed. And a recording from the one mic (SpeakHost) never had the screen at all: it was drawn only on the log tab.
 *   - the calm screen shows for either kept code, for a spoken note really written on this phone; never for a typed one;
 *   - it is mounted once for the whole app (`KeptSafeHost`), so every mic path shows it, and it is never drawn twice;
 *   - over the one mic's screen too; "मुख्य पानावर जा" ends that mic and opens the work home;
 *   - the older reassurance card is not drawn under it.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../logRecorder', () => ({
    renderLogRecorder: () => <div data-testid="the-recorder" />,
    renderProcessingScreen: () => <div data-testid="the-waiting-screen" />,
}));
vi.mock('../../../features/logs/services/pendingQuestionAnswer', () => ({ abandonPendingQuestionAnswer: vi.fn(async () => true) }));
vi.mock('../../../infrastructure/storage/AuthTokenStore', () => ({ getSessionUserId: () => 'me' }));

import type { AppStatus, LogScope } from '../../../types';
import type { AppRouterContext } from '../routeContext';
import { KeptSafeHost } from '../keptSafeHost';
import { SpeakHost } from '../../speak/SpeakHost';
import { requestSpeak, resetSpeakStoreForTests, speakState } from '../../speak/speakStore';
import { HiddenUnderKeptSafe, keptSafeDue, newestWaitingNote } from '../../../features/voice/components/KeptSafeScreen';
import { retireKeptInput, watchKeptInput } from '../../../features/voice/keptInput';
import { noteVoiceJourney, resetVoiceJourneyForTests } from '../../../infrastructure/voice/voiceJourneySignal';
import { OFFLINE_NOT_KEPT_MESSAGE, OFFLINE_SAVED_MESSAGE } from '../../../infrastructure/ai/offlineVoiceQueue';
import { ONLINE_KEPT_MESSAGE } from '../../../infrastructure/voice/keptForLater';
import { __resetBackStackForTests } from '../backStack';
import type { WaitingVoiceNote } from '../../../infrastructure/sync/waitingVoiceNotes';

const EMPTY: LogScope = { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };
const CROPS = [{ id: 'grape', name: 'Grapes', iconName: 'Grapes', color: 'x', plots: [{ id: 'g1', name: 'सोनाका' }] }];

interface AppState { status: AppStatus; currentRoute: string; mainView: string; logScope: LogScope }
const spies = { requestLogHome: vi.fn(), setCurrentRoute: vi.fn(), setMainView: vi.fn() };
let drive: (next: Partial<AppState>) => void = () => undefined;

const Harness: React.FC<{ start?: Partial<AppState>; hosts?: number; speak?: boolean }> = ({ start, hosts = 1, speak = false }) => {
    const [s, setS] = useState<AppState>({ status: 'idle', currentRoute: 'schedule', mainView: 'reflect', logScope: EMPTY, ...start });
    drive = next => setS(prev => ({ ...prev, ...next }));
    const ctx = {
        ...s, crops: CROPS, history: [], farmerProfile: { operators: [], activeOperatorId: 'me' }, farmRole: 'PrimaryOwner',
        draftLog: null, lastSavedLogIds: [], mode: 'voice', isContextReady: s.logScope.selectedCropIds.length > 0,
        handleReset: vi.fn(), setMode: vi.fn(), setStatus: (st: AppStatus) => setS(prev => ({ ...prev, status: st })),
        setLogScope: (sc: LogScope) => setS(prev => ({ ...prev, logScope: sc })),
        requestLogHome: spies.requestLogHome,
        setCurrentRoute: (r: string) => { spies.setCurrentRoute(r); setS(prev => ({ ...prev, currentRoute: r })); },
        setMainView: (v: string) => { spies.setMainView(v); setS(prev => ({ ...prev, mainView: v })); },
    } as unknown as AppRouterContext;
    return (
        <>
            {speak && <SpeakHost ctx={ctx} />}
            {Array.from({ length: hosts }, (_, i) => <KeptSafeHost key={i} ctx={ctx} />)}
            <output data-testid="where">{`${s.currentRoute}/${s.mainView}`}</output>
        </>
    );
};

/** What the voice hook does after a send: the note of THIS input, kept (or not) on the phone with the parse's code. */
const keep = (message: string, input: { type: 'audio' | 'text'; spoken?: boolean } = { type: 'audio' }, written = true) => {
    const done = watchKeptInput(input);
    if (written) noteVoiceJourney({ kind: 'kept', input: input.type }, Date.now() + 5);
    act(() => done(message));
};
const calm = () => screen.queryAllByTestId('kept-safe-screen');

beforeEach(() => { resetSpeakStoreForTests(); resetVoiceJourneyForTests(); __resetBackStackForTests(); Object.values(spies).forEach(s => s.mockClear()); });
afterEach(() => { act(() => retireKeptInput()); cleanup(); resetSpeakStoreForTests(); });

describe('the calm kept-safe screen: which notes', () => {
    it('offline: a spoken note written on this phone shows it, with only "मुख्य पानावर जा"', () => {
        render(<Harness />);
        keep(OFFLINE_SAVED_MESSAGE);
        expect(calm()).toHaveLength(1);
        expect(screen.getByTestId('kept-safe-home')).toHaveTextContent('मुख्य पानावर जा');
        expect(screen.queryByTestId('the-recorder')).toBeNull();
    });

    it('the phone says online but the send failed (Wi-Fi with no internet): the ONLINE kept code shows the same calm screen', () => {
        render(<Harness />);
        keep(ONLINE_KEPT_MESSAGE);
        expect(calm()).toHaveLength(1);
        expect(keptSafeDue({ message: ONLINE_KEPT_MESSAGE, typed: false, saved: true })).toBe(true);
        expect(keptSafeDue({ message: OFFLINE_SAVED_MESSAGE, typed: false, saved: true })).toBe(true);
    });

    it('a typed note, a note not really written, or nothing kept: no calm screen', () => {
        render(<Harness />);
        keep(OFFLINE_SAVED_MESSAGE, { type: 'text' });
        expect(calm()).toHaveLength(0);
        keep(ONLINE_KEPT_MESSAGE, { type: 'text' });
        expect(calm()).toHaveLength(0);
        keep(ONLINE_KEPT_MESSAGE, { type: 'audio' }, false);
        expect(calm()).toHaveLength(0);
        keep(OFFLINE_NOT_KEPT_MESSAGE);
        expect(calm()).toHaveLength(0);
        expect(keptSafeDue(null)).toBe(false);
    });

    it('never over the waiting screen (it always plays out)', () => {
        render(<Harness start={{ status: 'processing' }} />);
        keep(OFFLINE_SAVED_MESSAGE);
        expect(calm()).toHaveLength(0);
        act(() => drive({ status: 'idle' }));
        expect(calm()).toHaveLength(1);
    });

    it('mounted twice by mistake, it is still drawn once', () => {
        render(<Harness hosts={2} />);
        keep(ONLINE_KEPT_MESSAGE);
        expect(calm()).toHaveLength(1);
    });

    it('its details come from the newest note not yet understood: waiting, or already being sent (online it is picked up at once)', () => {
        const note = (jobId: number, state: WaitingVoiceNote['state'], at: string) => ({ jobId, state, spokenAtUtc: at, job: {} }) as unknown as WaitingVoiceNote;
        const notes = [note(1, 'pending', '2026-12-31T04:00:00Z'), note(2, 'working', '2026-12-31T05:00:00Z'), note(3, 'understood', '2026-12-31T06:00:00Z')];
        expect(newestWaitingNote(notes)?.jobId).toBe(2);
        expect(newestWaitingNote([notes[0]])?.jobId).toBe(1);
        expect(newestWaitingNote([notes[2]])).toBeUndefined();
    });
});

describe('the calm kept-safe screen: every mic path', () => {
    it('a recording from the one mic (SpeakHost) on another screen shows it over the mic; "मुख्य पानावर जा" ends the mic and opens the work home', () => {
        render(<Harness speak start={{ currentRoute: 'schedule', mainView: 'reflect' }} />);
        act(() => { requestSpeak({ purpose: 'addToDay', context: { place: { cropId: 'grape', plotId: 'g1' } }, returnTo: { route: 'schedule', mainView: 'reflect' } }); });
        expect(screen.getByTestId('the-recorder')).toBeInTheDocument();
        act(() => drive({ status: 'processing' }));
        act(() => drive({ status: 'idle' }));
        keep(OFFLINE_SAVED_MESSAGE);
        expect(calm()).toHaveLength(1);
        // over the mic's own full-screen frame (z-80), not under it
        expect(calm()[0].className).toMatch(/\bz-\[(8[1-9]|9\d)\]/);
        fireEvent.click(screen.getByTestId('kept-safe-home'));
        expect(speakState().request).toBeNull();
        expect(screen.queryByTestId('the-recorder')).toBeNull();
        expect(calm()).toHaveLength(0);
        expect(spies.requestLogHome).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('where')).toHaveTextContent('main/log');
    });
});

describe('the older reassurance card is never drawn under the calm screen', () => {
    it('HiddenUnderKeptSafe draws its card only while no calm screen is due', () => {
        render(<HiddenUnderKeptSafe><p data-testid="reassure" /></HiddenUnderKeptSafe>);
        expect(screen.getByTestId('reassure')).toBeInTheDocument();
        keep(ONLINE_KEPT_MESSAGE);
        expect(screen.queryByTestId('reassure')).toBeNull();
        act(() => retireKeptInput());
        expect(screen.getByTestId('reassure')).toBeInTheDocument();
    });
});
