// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: voice-flow-v2-2026-11-23 (Task 12; amendments H2, H3, M5) — the REAL container over a real Dexie (fake-indexeddb), with
 * the voice flow v2 flag ON:
 *   - the saved screen comes first, drawn as the final design (Part 03 B1): one way out ("झालं"), no detail button; a talk opened
 *     from "आजची बोलणी" is an overlay the phone's back closes;
 *   - after his reading time untouched the screen shows the note "आजच्या शेतीचा आढावा बघा" and moves once (plr-d10 B6: no toast after it);
 *   - the end button "झालं — पूर्ण शेतीचा आढावा बघा" finishes it;
 *   - it never closes itself while a log is not known to be on its way to the server, or while the sync needs a hand;
 *   - with the flag OFF the container renders exactly today's screen (the existing suites pin the rest).
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { flags } = vi.hoisted(() => ({ flags: { voiceFlowV2: true as boolean | undefined } }));
vi.mock('../../../../../app/featureFlags', async (orig) => {
    const real = await orig<typeof import('../../../../../app/featureFlags')>();
    return { ...real, FEATURE_FLAGS: new Proxy(real.FEATURE_FLAGS, { get: (t, k) => (k in flags ? flags[k as keyof typeof flags] : t[k as keyof typeof t]) }) };
});
vi.mock('../../../../../infrastructure/sync/BackgroundSyncWorker', () => ({
    backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined), start: vi.fn(), stop: vi.fn() },
}));
vi.mock('../../../../../app/providers/DataSourceProvider', () => ({
    useDataSource: () => ({ dataSource: { logs: {} }, auditPort: { append: vi.fn(async () => undefined) } }),
}));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../../core/domain/services/DateKeyService', async (orig) => {
    const actual = await orig<typeof import('../../../../../core/domain/services/DateKeyService')>();
    return { ...actual, getDateKey: (t?: Date | string) => (t === undefined ? '2026-10-26' : actual.getDateKey(t)) };
});
vi.mock('../../../../../infrastructure/voice/VoiceClipRetention', async (orig) => ({
    ...(await orig<typeof import('../../../../../infrastructure/voice/VoiceClipRetention')>()),
    readVoiceClipPlaintext: vi.fn(async () => new Uint8Array([1, 2, 3]).buffer),
}));

import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import type { VoiceClipCacheRecord } from '../../../../../infrastructure/storage/DexieDatabase';
import { clearAuthSession, setAuthSession } from '../../../../../infrastructure/storage/AuthTokenStore';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import { __resetBackStackForTests, dismissTopOverlay, openOverlayCount } from '../../../../../core/navigation/backStack';
import { LogVerificationStatus, type DailyLog, type FarmerProfile } from '../../../../../types';
import { leaveDetailIfOpen, resetDetailBackForTests } from '../../voiceFlowV2/detailBack';
import { VoiceResultContainer, type VoiceResultContainerProps } from '../VoiceResultContainer';
import { forgetPlayedReveals } from '../RingStage';
import { INACTIVITY_TIMEOUT_MS, MOVE_NOTE_MS } from '../../../../voice/voiceTimeouts';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const NOW = 'c3c3c3c3-0000-4000-8000-000000000003';
const DATE = '2026-10-26';

const HISTORY: DailyLog[] = [{
    id: NOW, date: DATE, dayOutcome: 'WORK_RECORDED', fullTranscript: 'दोन तास पाणी दिलं',
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [], labour: [], inputs: [], machinery: [],
    irrigation: [{ id: 'irr', durationHours: 2, sourceText: 'दोन तास पाणी' }],
    verification: { status: LogVerificationStatus.DRAFT, required: true },
    meta: { createdAtISO: '2026-10-26T10:00:00.000Z', createdByOperatorId: ME },
} as unknown as DailyLog];

const clipRow: VoiceClipCacheRecord = {
    id: 'clip-now', dailyLogId: NOW, farmId: 'farm-1', plotId: 'plot-1', recordedAtUtc: '2026-10-26T10:00:00.000Z', durationMs: 4000,
    mimeType: 'audio/webm', sizeBytes: 3, ciphertext: new Uint8Array([1]).buffer, iv: new Uint8Array([1]), wrappedDekId: 'dek',
    status: 'parsed', retentionPolicy: 'processing_30d', expiresAtUtc: '2026-11-25T00:00:00.000Z', createdAt: 'T', updatedAt: 'T',
} as unknown as VoiceClipCacheRecord;

const createAudio = () => ({ play: vi.fn(async () => undefined), pause: vi.fn(), duration: 4, currentTime: 0, onended: null, ontimeupdate: null, onloadedmetadata: null }) as unknown as HTMLAudioElement;

const props = (over: Partial<VoiceResultContainerProps> = {}): VoiceResultContainerProps => ({
    result: { logIds: [NOW], clipId: 'clip-now', key: 'clip-now|T', unclear: [] },
    history: HISTORY,
    farmerProfile: { name: 'सुनील', activeOperatorId: ME, operators: [] } as unknown as FarmerProfile,
    operatorNameById: new Map(),
    farmId: 'farm-1',
    farmRole: 'PrimaryOwner',
    placeLabel: 'द्राक्ष · प्लॉट १',
    syncQueuedById: new Map([[NOW, true]]),
    onEdit: vi.fn(),
    onBack: vi.fn(),
    onAddAnother: vi.fn(),
    onAutoClose: vi.fn(),
    createAudio,
    ...over,
});
const mount = (p: VoiceResultContainerProps) => render(<VoiceResultContainer {...p} />);

const toasts: Array<{ message: string; type: string }> = [];
const onToast = (e: Event) => { toasts.push((e as CustomEvent<{ message: string; type: string }>).detail); };

beforeEach(async () => {
    flags.voiceFlowV2 = true;
    toasts.length = 0;
    window.addEventListener('agrisync:toast', onToast);
    __resetBackStackForTests();
    resetDetailBackForTests();
    forgetPlayedReveals();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    await getDatabase().voiceClips.bulkPut([clipRow]);
    setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:clip'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); clearAuthSession(); vi.useRealTimers(); window.removeEventListener('agrisync:toast', onToast); });

const applied = async () => getDatabase().mutationQueue.add({
    deviceId: 'd', clientRequestId: 'r1', mutationType: SyncMutationName.CreateDailyLog, payload: { dailyLogId: NOW },
    createdAt: 'T', status: 'APPLIED', retryCount: 0, updatedAt: 'T',
} as never);

describe('voice flow v2 — the saved screen first', () => {
    it('shows the saved screen (the final design: no saved-title card), not today\'s result screen', () => {
        mount(props());
        expect(screen.getByTestId('vr2-talk')).toBeTruthy();
        expect(screen.queryByTestId('voice-result')).toBeNull();
        expect(screen.queryByTestId('vr2-saved-title')).toBeNull();
        expect(screen.getByTestId('vr2-claim-phone').textContent).toBe('लक्षात ठेवलं ✓');
    });

    it('Part 03 B1 — one way out: no detail button; "झालं" finishes through the route\'s close, without the self-close\'s toast', () => {
        const p = props();
        mount(p);
        expect(screen.queryByTestId('vr2-open-detail')).toBeNull();
        fireEvent.click(screen.getByTestId('vr2-finish'));
        expect(p.onAutoClose).toHaveBeenCalledTimes(1);
        expect(p.onBack).not.toHaveBeenCalled();
        expect(toasts).toHaveLength(0);
    });

    it('Part 03 B3 — a talk opened from "आजची बोलणी" is an overlay: the phone\'s back closes it, the sticky back has no step to take', () => {
        const p = props();
        mount(p);
        expect(openOverlayCount()).toBe(0);
        fireEvent.click(screen.getByTestId(`vr2-talk-row-${NOW}`));
        expect(screen.getByTestId('vr2-talk-view')).toBeTruthy();
        expect(openOverlayCount()).toBe(1);
        act(() => { expect(dismissTopOverlay()).toBe(true); });
        expect(screen.queryByTestId('vr2-talk-view')).toBeNull();
        expect(openOverlayCount()).toBe(0);
        expect(leaveDetailIfOpen()).toBe(false);
        expect(p.onBack).not.toHaveBeenCalled();
    });

    it('B6 (repair 05, 4 Dec): after 120 s of inactivity the note shows, then it moves once; no toast after the note', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props();
        mount(p);
        act(() => { vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS - 100); });
        expect(screen.queryByTestId('vr2-move-note')).toBeNull();
        act(() => { vi.advanceTimersByTime(200); });
        expect(screen.getByTestId('vr2-move-note').textContent).toBe('आजच्या शेतीचा आढावा बघा');
        expect(p.onAutoClose).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(MOVE_NOTE_MS + 100); });
        expect(p.onAutoClose).toHaveBeenCalledTimes(1);
        expect(p.onBack).not.toHaveBeenCalled();
        expect(toasts).toHaveLength(0);
        act(() => { vi.advanceTimersByTime(60_000); });
        expect(p.onAutoClose).toHaveBeenCalledTimes(1);
    });

    it('server-acknowledged: the badge names the server, and the screen still moves by itself once', async () => {
        await applied();
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props();
        mount(p);
        // the server's acknowledgement is read from the queue (Dexie); the DOM change is what is waited for
        await waitFor(() => expect(screen.getByTestId('vr2-claim-server').textContent).toBe('श्रम सफलमध्ये साठवून ठेवलं'));
        fireEvent.pointerDown(screen.getByTestId('vr2-talk'));
        act(() => { vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS + MOVE_NOTE_MS + 600); });
        expect(p.onAutoClose).toHaveBeenCalledTimes(1);
        expect(toasts).toHaveLength(0);
    });

    it('B6: the end button "झालं — पूर्ण शेतीचा आढावा बघा" finishes once (the caller opens पूर्ण शेतीचा आढावा)', () => {
        const onFinish = vi.fn();
        const p = props({ onFinish });
        mount(p);
        fireEvent.click(screen.getByTestId('vr2-finish'));
        expect(onFinish).toHaveBeenCalledTimes(1);
        expect(p.onAutoClose).not.toHaveBeenCalled();
        expect(p.onBack).not.toHaveBeenCalled();
    });

    it('no onFinish given: the end button is still drawn (one way out) and closes as the self-move does', () => {
        const p = props({ onFinish: undefined });
        mount(p);
        fireEvent.click(screen.getByTestId('vr2-finish'));
        expect(p.onAutoClose).toHaveBeenCalledTimes(1);
    });

    it('no onAutoClose given: the close is the screen\'s own "मागे"', () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props({ onAutoClose: undefined });
        mount(p);
        act(() => { vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS + MOVE_NOTE_MS + 600); });
        expect(p.onBack).toHaveBeenCalledTimes(1);
    });

    it('never closes itself while a log is not known to be on its way to the server', () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props({ syncQueuedById: new Map([[NOW, null]]) });
        mount(p);
        act(() => { vi.advanceTimersByTime(120_000); });
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).toBe('off');
        expect(p.onAutoClose).not.toHaveBeenCalled();
        expect(toasts).toHaveLength(0);
    });

    it('never closes itself while the sync needs a hand', async () => {
        await getDatabase().mutationQueue.add({
            deviceId: 'd', clientRequestId: 'r1', mutationType: SyncMutationName.CreateDailyLog, payload: { dailyLogId: NOW },
            createdAt: 'T', status: 'REJECTED_USER_REVIEW', retryCount: 0, updatedAt: 'T',
        } as never);
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props();
        mount(p);
        // The sync state is read from the phone's database (fake IndexedDB): under a full parallel run it can take more than
        // waitFor's default 1 s, so this waits longer. What is checked is unchanged.
        await waitFor(() => expect(screen.getByTestId('vr2-needs-fix')).toBeTruthy(), { timeout: 8000 });
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).toBe('off');
        // The cause of the old flake: the badge is committed before React runs the passive effect that stops the idle clock's
        // interval (the clock is faked here), so the advance below fired the old interval. Let the effects run first, as a phone does.
        await act(async () => { await Promise.resolve(); });
        act(() => { vi.advanceTimersByTime(120_000); });
        expect(p.onAutoClose).not.toHaveBeenCalled();
    });

    it('a new recording starts on the saved screen again (no talk left open)', () => {
        const p = props();
        const view = mount(p);
        fireEvent.click(screen.getByTestId(`vr2-talk-row-${NOW}`));
        expect(screen.getByTestId('vr2-talk-view')).toBeTruthy();
        view.rerender(<VoiceResultContainer {...p} result={{ ...p.result, key: 'clip-next|T' }} />);
        expect(screen.queryByTestId('vr2-talk-view')).toBeNull();
        expect(screen.getByTestId('vr2-talk')).toBeTruthy();
    });
});

describe('voice flow v2 OFF', () => {
    it('renders exactly today\'s result screen: no saved screen, no auto-close', () => {
        flags.voiceFlowV2 = undefined;
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props();
        mount(p);
        expect(screen.getByTestId('voice-result')).toBeTruthy();
        expect(screen.queryByTestId('vr2-saved')).toBeNull();
        act(() => { vi.advanceTimersByTime(120_000); });
        expect(p.onAutoClose).not.toHaveBeenCalled();
        // r18 W10.1: no back of its own here (the page's one back strip is SavedScreenBack); still no overlay left open.
        expect(screen.queryByTestId('vr-back')).toBeNull();
        expect(openOverlayCount()).toBe(0);
    });
});

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 B5) — the REAL container hands the signed-in user to the saved screen, so the
// server's `editableUntilUtc` shows the 24-hour line to the talk's own speaker, and once it passed his day move is not offered at all.
describe('Part 03 B5 — the 24-hour window through the real container', () => {
    const withWindow = (editableUntilUtc: string) => [{ ...HISTORY[0], editableUntilUtc } as DailyLog];

    it('inside the window: the line for him, and the day can still be moved', () => {
        mount(props({ history: withWindow('2099-01-01T00:00:00Z'), onMoveDay: vi.fn(async () => undefined) }));
        expect(screen.getByTestId('vr2-edit-window').textContent).toBe('बदल करता येतो · २४ तास');
        expect(screen.getByTestId('vr2-day').tagName).toBe('BUTTON');
        expect(screen.getByTestId('vr2-edit')).toBeTruthy();
    });

    it('after it: the calm line, no "बदला", no day move (the server would refuse them)', () => {
        mount(props({ history: withWindow('2000-01-01T00:00:00Z'), onMoveDay: vi.fn(async () => undefined) }));
        expect(screen.getByTestId('vr2-edit-closed').textContent).toBe('या बोलण्याचे २४ तास संपले, त्यामुळे आता हे बदलता येत नाही.');
        expect(screen.queryByTestId('vr2-edit')).toBeNull();
        expect(screen.queryByTestId('vr2-day')).toBeNull();
    });
});
