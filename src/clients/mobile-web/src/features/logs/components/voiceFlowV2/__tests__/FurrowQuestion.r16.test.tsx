// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-228; R15 sheet A3 r15-pic-sari)
 *
 * His 16 Dec note (job 1c22ea63): "5 जणांनी सऱ्या सोडल्या" AND "Motor खराब झाल्यामुळे पाणी देता आलं नाही". सरी सोडणे can mean the work on the
 * furrows or letting water into them; on a day the same note says the water did not run, Sathi cannot know which, so the saved screen
 * ASKS instead of guessing: सरीचं काम केलं / सरीत पाणी सोडलं / परत सांगा.
 *   - "सरीचं काम केलं": the record already says that (crop work "सऱ्या सोडणे"): nothing is written, the card goes.
 *   - "सरीत पाणी सोडलं": a new record version (P3) through the ONE edit path: the crop work row becomes a water row in his same words
 *     (no hours, no litres: none were said, P4), a labour PART of those words is named "पाणी देणे", and no headcount changes (P7).
 *   - "परत सांगा": the crop microphone.
 *
 * The REAL container over a real Dexie (fake-indexeddb), as the B9 card's test, plus the pure rules on the real parse.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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

import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { clearAuthSession, setAuthSession } from '../../../../../infrastructure/storage/AuthTokenStore';
import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import { LogFactory } from '../../../../../core/domain/LogFactory';
import type { Clock } from '../../../../../core/domain/services/Clock';
import { normalizeParsedLog } from '../../../../../infrastructure/ai/BackendAiClient.helpers';
import type { CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../../../types';
import { setRateConfirmSaver, type RateConfirmSaver } from '../../../../finance/estimates/rateConfirmSaver';
import { buildLogContent } from '../../../services/logContentPayload';
import { QUESTION_ANSWERED_REASON } from '../../correction/correctionCapabilities';
import { furrowQuestionsOf, furrowWaterUpdates } from '../../voiceResult/furrowQuestion';
import { VoiceResultContainer, type VoiceResultContainerProps } from '../../voiceResult/VoiceResultContainer';
import { forgetPlayedReveals } from '../../voiceResult/RingStage';
import { resetDetailBackForTests } from '../detailBack';
import { INACTIVITY_TIMEOUT_MS, MOVE_NOTE_MS } from '../../../../voice/voiceTimeouts';
import job from '../../voiceResult/__tests__/fixtures/job_1c22ea63.json';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const NOW = 'c3c3c3c3-0000-4000-8000-000000000003';
const DATE = '2026-10-26';
const AT = '2026-10-26T03:46:43.000Z';
const clock: Clock = { now: () => new Date(AT), nowISO: () => AT, nowEpoch: () => Date.parse(AT) };
const PROFILE = { name: 'सुनील', activeOperatorId: ME, operators: [], trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false } } as unknown as FarmerProfile;
const crops = [{
    id: 'crop-g', name: 'Grapes', iconName: 'grapes', color: 'purple', supportedTasks: [], workflow: [],
    plots: [{ id: 'plot-a', name: 'G1', baseline: { unit: 'Acre' } }],
}] as unknown as CropProfile[];
const scope: LogScope = { selectedPlotIds: ['plot-a'], selectedCropIds: ['crop-g'], mode: 'single', applyPolicy: 'broadcast' };

/** His 16 Dec note as the auto-save writes it (the real parse through the real factory), as this test's record. */
const recordOf = (over: Partial<DailyLog> = {}, result: Record<string, unknown> = job.result): DailyLog => {
    const [log] = LogFactory.createFromVoiceResult(normalizeParsedLog(result as never), scope, crops, PROFILE, undefined, undefined, clock);
    return { ...log, id: NOW, date: DATE, meta: { ...log.meta, createdAtISO: AT, createdByOperatorId: ME }, ...over } as DailyLog;
};
const FURROW_ROW = (log: DailyLog) => log.cropActivities!.find(a => a.title === 'सऱ्या सोडणे')!;

const props = (over: Partial<VoiceResultContainerProps> = {}): VoiceResultContainerProps => ({
    result: { logIds: [NOW], clipId: null, key: 'clip-now|T', unclear: [] },
    history: [recordOf()],
    farmerProfile: PROFILE,
    operatorNameById: new Map(),
    farmId: 'farm-1',
    farmRole: 'PrimaryOwner',
    placeLabel: 'द्राक्ष · G1',
    syncQueuedById: new Map([[NOW, true]]),
    onEdit: vi.fn(),
    onBack: vi.fn(),
    onAddAnother: vi.fn(),
    onTellMore: vi.fn(),
    onAutoClose: vi.fn(),
    ...over,
});
const mount = (p: VoiceResultContainerProps) => render(<VoiceResultContainer {...p} />);

const fakeSaver = () => ({
    updateLog: vi.fn<RateConfirmSaver['updateLog']>(async (_id, updates) => ({ success: true, log: { ...recordOf(), ...updates } })),
    setHistory: vi.fn<RateConfirmSaver['setHistory']>(),
    profile: PROFILE,
});

const card = () => screen.getByTestId(/^vr2-ask-furrow:/);

beforeEach(async () => {
    flags.voiceFlowV2 = true;
    __resetBackStackForTests();
    resetDetailBackForTests();
    forgetPlayedReveals();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
});
afterEach(() => { cleanup(); clearAuthSession(); setRateConfirmSaver(null); vi.useRealTimers(); });

describe('R16 D-228 - the rules (pure, his real 16 Dec note)', () => {
    it('asks once: his words, the furrow phrase and the stoppage he said', () => {
        const log = recordOf();
        const qs = furrowQuestionsOf([log], 'mr');
        expect(qs).toHaveLength(1);
        expect(qs[0].phrase).toBe('सऱ्या सोडल्या');
        expect(qs[0].heard).toBe('5 जणांनी सऱ्या सोडल्या');
        expect(qs[0].stop).toBe('Motor खराब झाल्यामुळे पाणी देता आलं नाही');
        expect(qs[0].targets).toEqual([{ logId: NOW, rowIds: [FURROW_ROW(log).id] }]);
    });

    it('never asks when the water ran, when nothing stopped it, or when the words say the work plainly', () => {
        const ran = recordOf({ irrigation: [{ id: 'w1', durationHours: 2, sourceText: '2 तास पाणी दिलं' }] as DailyLog['irrigation'] });
        expect(furrowQuestionsOf([ran], 'mr')).toEqual([]);
        expect(furrowQuestionsOf([recordOf({ disturbance: undefined })], 'mr')).toEqual([]);
        const dug = recordOf({ cropActivities: [{ id: 'c1', title: 'सरी काढणे', sourceText: '10 जणांनी सरी काढल्या' }] as DailyLog['cropActivities'] });
        expect(furrowQuestionsOf([dug], 'mr')).toEqual([]);
        // "सरीत पाणी सोडलं" already says water: nothing to ask.
        const water = recordOf({ cropActivities: [{ id: 'c1', title: 'पाणी', sourceText: 'सरीत पाणी सोडलं' }] as DailyLog['cropActivities'] });
        expect(furrowQuestionsOf([water], 'mr')).toEqual([]);
    });

    it('सरीत पाणी सोडलं: the work row becomes water in his same words; nothing is made up, no headcount changes', () => {
        const log = recordOf();
        const row = FURROW_ROW(log);
        const updates = furrowWaterUpdates(log, [row.id]);
        expect(updates.cropActivities?.map(a => a.title)).toEqual(['माती लावणे']);
        expect(updates.irrigation).toEqual([{ id: `${row.id}:water`, sourceText: 'सऱ्या सोडल्या', provenanceVerified: true }]);
        // The labour ROWS ride their own route (only counts and hours travel): never touched here, so the count is his.
        expect(updates.labour).toBeUndefined();
        // It reaches the server: the edit's document carries the water row.
        const content = buildLogContent({ ...log, ...updates }, { evenIfEmpty: true });
        expect(content?.irrigation).toContainEqual({ id: `${row.id}:water`, sourceText: 'सऱ्या सोडल्या', provenanceVerified: true });
        expect(content?.cropActivities?.some(a => (a as { title?: string }).title === 'सऱ्या सोडणे')).toBe(false);
    });

    it('a labour PART of those words is named "पाणी देणे"; the total and the part count stay', () => {
        const log = recordOf({
            labour: [{
                id: 'lab_1', labourAssignmentId: 'la-1', type: 'HIRED', count: 15, sourceText: '15 जण होते',
                parts: [{ id: 'p1', count: 5, activity: 'सऱ्या सोडणे', sourceText: '5 जणांनी सऱ्या सोडल्या' }, { id: 'p2', count: 10, activity: 'माती लावणे', sourceText: '10 जणांनी माती लावली' }],
            }] as DailyLog['labour'],
        });
        const updates = furrowWaterUpdates(log, [FURROW_ROW(log).id]);
        expect(updates.labour?.[0].count).toBe(15);
        expect(updates.labour?.[0].parts).toEqual([
            { id: 'p1', count: 5, activity: 'पाणी देणे', sourceText: '5 जणांनी सऱ्या सोडल्या' },
            { id: 'p2', count: 10, activity: 'माती लावणे', sourceText: '10 जणांनी माती लावली' },
        ]);
    });

    it('a second answer on a record already changed changes nothing', () => {
        const log = recordOf();
        const once = { ...log, ...furrowWaterUpdates(log, [FURROW_ROW(log).id]) };
        expect(furrowWaterUpdates(once, [FURROW_ROW(log).id])).toEqual({});
    });
});

describe('R16 D-228 - the card on the saved screen (real container)', () => {
    it('shows the drawn card inside the talk: his words, पाणी: आज झालं नाही, the question, two answers and परत सांगा', () => {
        mount(props());
        const c = within(card());
        expect(c.getByTestId('vr2-ask-furrow-label').textContent).toBe('तुम्ही म्हणालात');
        expect(c.getByTestId('vr2-ask-furrow-heard').textContent).toBe('“5 जणांनी सऱ्या सोडल्या”');
        expect(c.getByTestId('vr2-ask-furrow-stop').textContent).toBe('पाणी: आज झालं नाही (Motor खराब झाल्यामुळे पाणी देता आलं नाही)');
        expect(c.getByTestId('vr2-ask-furrow-q').textContent).toBe('सऱ्या सोडल्या म्हणजे काय?');
        expect(c.getByTestId('vr2-ask-furrow-work').textContent).toBe('सरीचं काम केलं');
        expect(c.getByTestId('vr2-ask-furrow-water').textContent).toBe('सरीत पाणी सोडलं');
        expect(c.getByTestId('vr2-ask-furrow-again').textContent).toBe('परत सांगा');
        expect(screen.getByTestId('vr2-talk').contains(card())).toBe(true);
    });

    it('सरीत पाणी सोडलं saves one new record version through the one edit path, then the card goes', async () => {
        const saver = fakeSaver();
        setRateConfirmSaver(saver);
        const record = recordOf();
        mount(props({ history: [record] }));
        fireEvent.click(within(card()).getByTestId('vr2-ask-furrow-water'));
        await waitFor(() => expect(saver.updateLog).toHaveBeenCalledTimes(1));
        const [logId, updates, profile, reason] = saver.updateLog.mock.calls[0];
        expect(logId).toBe(NOW);
        expect(profile).toBe(PROFILE);
        expect(reason).toBe(QUESTION_ANSWERED_REASON);
        const row = FURROW_ROW(record);
        expect((updates as Partial<DailyLog>).irrigation).toEqual([{ id: `${row.id}:water`, sourceText: 'सऱ्या सोडल्या', provenanceVerified: true }]);
        await waitFor(() => expect(screen.queryByTestId(/^vr2-ask-furrow:/)).toBeNull());
        expect(saver.setHistory).toHaveBeenCalled();
    });

    it('सरीचं काम केलं writes nothing (the record already says it) and the card goes', () => {
        const saver = fakeSaver();
        setRateConfirmSaver(saver);
        mount(props());
        fireEvent.click(within(card()).getByTestId('vr2-ask-furrow-work'));
        expect(saver.updateLog).not.toHaveBeenCalled();
        expect(screen.queryByTestId(/^vr2-ask-furrow:/)).toBeNull();
    });

    it('परत सांगा opens the crop microphone', () => {
        const p = props();
        mount(p);
        fireEvent.click(within(card()).getByTestId('vr2-ask-furrow-again'));
        expect(p.onTellMore).toHaveBeenCalledWith('crop');
    });

    it('an answer that could not be saved keeps the card and says so', async () => {
        const saver = fakeSaver();
        saver.updateLog.mockResolvedValueOnce({ success: false, error: 'disk' });
        setRateConfirmSaver(saver);
        mount(props());
        fireEvent.click(within(card()).getByTestId('vr2-ask-furrow-water'));
        await waitFor(() => expect(within(card()).getByTestId('vr2-ask-furrow-failed').textContent).toBe('आत्ता ठेवता आलं नाही — पुन्हा दाबा'));
        expect(within(card()).getByTestId('vr2-ask-furrow-water')).toBeTruthy();
    });

    it('the screen does not close itself while the question is open', () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props();
        mount(p);
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).toBe('off');
        act(() => { vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS + MOVE_NOTE_MS + 600); });
        expect(p.onAutoClose).not.toHaveBeenCalled();
        fireEvent.click(within(card()).getByTestId('vr2-ask-furrow-work'));
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).not.toBe('off');
    });

    it('a record he can no longer change asks nothing', () => {
        mount(props({ history: [recordOf({ editableUntilUtc: '2000-01-01T00:00:00Z' } as Partial<DailyLog>)] }));
        expect(screen.getByTestId('vr2-edit-closed')).toBeTruthy();
        expect(screen.queryByTestId(/^vr2-ask-furrow:/)).toBeNull();
    });
});
