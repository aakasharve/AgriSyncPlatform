// @vitest-environment jsdom
/**
 * register G60, review fix round 3 (F2) - the result screen never says confirmed for a confirm that did not go: it reads
 * what happened to the queued row. Kept back at once or refused later in the background: "पक्कं नाही", the reason, the
 * button kept; and the saved screen does not close itself over it.
 *
 * The REAL container over a real Dexie (fake-indexeddb), the real `verifyLog` and outbox; only the push is silent.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { flags } = vi.hoisted(() => ({ flags: { voiceFlowV2: false as boolean } }));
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
import { clearAuthSession, setAuthSession } from '../../../../../infrastructure/storage/AuthTokenStore';
import { getOrCreateDeviceId } from '../../../../../infrastructure/storage/DeviceIdStore';
import type { QueueRowWithFacts } from '../../../../../infrastructure/sync/queueRowFacts';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import { LogVerificationStatus, type DailyLog, type FarmerProfile } from '../../../../../types';
import { VoiceResultContainer, type VoiceResultContainerProps } from '../VoiceResultContainer';
import { forgetPlayedReveals } from '../RingStage';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const NOW = 'c3c3c3c3-0000-4000-8000-000000000003';
const AT = '2026-10-26T10:00:00.000Z';
const SEND_OR_DISCARD = 'या नोंदीतला आधीचा बदल सर्व्हरवर गेलेला नाही आणि तो फोनवर अजून दिसतो, म्हणून तुमची मंजुरी / शंका पाठवली नाही. आधी "सिंक न झालेल्या नोंदी" मध्ये त्या बदलावर "पुन्हा प्रयत्न करा" किंवा "काढून टाका" दाबा, मग नोंद पाहून पुन्हा सांगा.';
const NOT_TAKEN = 'तुमची मंजुरी / शंका सर्व्हरवर गेली नाही. "सिंक न झालेल्या नोंदी" पाहा.';

const HISTORY: DailyLog[] = [{
    id: NOW, date: '2026-10-26', dayOutcome: 'WORK_RECORDED', fullTranscript: 'दोन तास पाणी दिलं',
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [], labour: [], inputs: [], machinery: [],
    irrigation: [{ id: 'irr', durationHours: 2, sourceText: 'दोन तास पाणी' }],
    verification: { status: LogVerificationStatus.DRAFT, required: true },
    meta: { createdAtISO: AT, createdByOperatorId: ME },
} as unknown as DailyLog];

const props = (): VoiceResultContainerProps => ({
    result: { logIds: [NOW], clipId: null as unknown as string, key: 'f2|T', unclear: [] },
    history: HISTORY,
    farmerProfile: { name: 'सुनील', activeOperatorId: ME, operators: [] } as unknown as FarmerProfile,
    operatorNameById: new Map(),
    farmId: 'farm-1',
    farmRole: 'PrimaryOwner',
    placeLabel: 'द्राक्ष · प्लॉट १',
    syncQueuedById: new Map([[NOW, true]]),
    onEdit: vi.fn(), onBack: vi.fn(), onAddAnother: vi.fn(), onAutoClose: vi.fn(),
});

let n = 0;
async function queued(mutationType: string, status: string, payload: Record<string, unknown>, more: Partial<QueueRowWithFacts> = {}) {
    n += 1;
    return getDatabase().mutationQueue.add({
        deviceId: getOrCreateDeviceId(), clientRequestId: `f2-${n}`, clientCommandId: `f2-${n}`, mutationType, payload, status,
        createdAt: AT, updatedAt: AT, retryCount: 0, ...more,
    } as never) as Promise<number>;
}
const verifyRows = async () => getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.VerifyLogV2).toArray();

beforeEach(async () => {
    flags.voiceFlowV2 = false;
    forgetPlayedReveals();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
});
afterEach(() => { cleanup(); clearAuthSession(); });

describe('F2 - the result screen after a confirm that did not go', () => {
    it('kept back at once (a refused edit still shows): no "पक्कं केलं", the reason, and the button stays', async () => {
        await queued(SyncMutationName.ReviseLogContent, 'REJECTED_USER_REVIEW', { dailyLogId: NOW });
        render(<VoiceResultContainer {...props()} />);
        await act(async () => { fireEvent.click(screen.getByTestId('vr-confirm')); });

        await waitFor(() => expect(screen.getByTestId('vr-confirm-not-sent').textContent).toBe(SEND_OR_DISCARD));
        expect((await verifyRows()).map(r => r.status)).toEqual(['REJECTED_USER_REVIEW']);
        expect(screen.queryByTestId('vr-confirm-done')).toBeNull();
        expect(screen.queryByTestId('vr-confirmed-badge')).toBeNull();
        expect(screen.getByTestId('vr-wait')).toBeTruthy(); // R18 F5: the amber band
        expect(screen.getByTestId('vr-confirm')).toBeTruthy();

        // The button is a real one: a second tap is a second try.
        await act(async () => { fireEvent.click(screen.getByTestId('vr-confirm')); });
        await waitFor(async () => expect(await verifyRows()).toHaveLength(2));
    });

    it('refused later, in the background: the open screen takes its "पक्कं केलं" back and says why', async () => {
        render(<VoiceResultContainer {...props()} />);
        await act(async () => { fireEvent.click(screen.getByTestId('vr-confirm')); });
        await waitFor(() => expect(screen.getByTestId('vr-confirm-done')).toBeTruthy());

        const [row] = await verifyRows();
        await act(async () => { await getDatabase().mutationQueue.update(row.id as number, { status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.Forbidden' }); });

        await waitFor(() => expect(screen.getByTestId('vr-confirm-not-sent').textContent).toBe(NOT_TAKEN));
        expect(screen.queryByTestId('vr-confirm-done')).toBeNull();
        expect(screen.getByTestId('vr-wait')).toBeTruthy(); // R18 F5: the amber band

        await act(async () => { fireEvent.click(screen.getByTestId('vr-confirm')); });
        await waitFor(() => expect(screen.getByTestId('vr-confirm-done')).toBeTruthy());
        expect(screen.queryByTestId('vr-confirm-not-sent')).toBeNull();
    });

    it('out of its tries is not "on its way": the screen says it did not go; a stale version says the record changed', async () => {
        await queued(SyncMutationName.VerifyLogV2, 'FAILED', { logId: NOW, decision: 'verify' }, { retryCount: 5 });
        render(<VoiceResultContainer {...props()} />);
        await waitFor(() => expect(screen.getByTestId('vr-confirm-not-sent').textContent).toBe(NOT_TAKEN));
        cleanup();

        await queued(SyncMutationName.VerifyLogV2, 'REJECTED_USER_REVIEW', { logId: NOW, decision: 'verify' }, { errorCode: 'ShramSafal.LogVersion.Conflict' });
        render(<VoiceResultContainer {...props()} />);
        await waitFor(() => expect(screen.getByTestId('vr-confirm-not-sent').textContent).toBe(`ही नोंद बदलली आहे${NOT_TAKEN}`));
    });

    it('the saved screen (voice flow v2) says "पक्कं नाही" with the reason, and does not close itself over it', async () => {
        flags.voiceFlowV2 = true;
        await queued(SyncMutationName.VerifyLogV2, 'REJECTED_USER_REVIEW', { logId: NOW, decision: 'verify' }, { errorCode: 'ShramSafal.Forbidden' });
        render(<VoiceResultContainer {...props()} />);
        await waitFor(() => expect(screen.getByTestId('vr2-confirm-not-sent').textContent).toBe(NOT_TAKEN));
        expect(screen.getByTestId('vr2-wait')).toBeTruthy(); // R18 F5: the amber band
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).toBe('off');
    });
});
