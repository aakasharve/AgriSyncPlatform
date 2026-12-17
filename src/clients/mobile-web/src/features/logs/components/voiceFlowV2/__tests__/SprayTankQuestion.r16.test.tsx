// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-227; R15 sheet A2 r15-pic-tanks)
 *
 * After a spray note with no tank count, the saved screen asks "किती टाक्या मारल्या?" with his machine's tank size from the setup hub
 * ("तुमचा ब्लोअर: ६०० लिटरची टाकी (सेट-अप केंद्र)"), or the litres of water when the farm has no tank size. The count box starts
 * EMPTY (never guessed, P4); "ठीक" waits until he gives one. His answer is a new record version (P3) through the ONE edit path, written
 * on the spray row in the keys the sorting writes (`tankCount` / `carrierVolume`), so the screen shows it as his. Nothing multiplied.
 *
 * The REAL container over a real Dexie (fake-indexeddb); the farm's setup (the server's set on this phone) is the hook's answer.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { flags, setup } = vi.hoisted(() => ({ flags: { voiceFlowV2: true as boolean | undefined }, setup: { machines: [] as unknown[] } }));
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
vi.mock('../../../../profile/farmSetup/useFarmSetup', () => ({
    useFarmSetup: (farmId: string | null | undefined) => (farmId ? {
        farmId, received: true, waterSources: [], machines: setup.machines.map(item => ({ item, state: 'saved', refusal: null })),
        powerTimes: null, plotWater: new Map(), waitingCount: 0, refused: [], farmPlotIds: new Set(),
    } : null),
}));

import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { clearAuthSession, setAuthSession } from '../../../../../infrastructure/storage/AuthTokenStore';
import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import { LogVerificationStatus, type DailyLog, type FarmerProfile } from '../../../../../types';
import type { FarmSetupMachine } from '../../../../../domain/types/farmSetup.types';
import { setRateConfirmSaver, type RateConfirmSaver } from '../../../../finance/estimates/rateConfirmSaver';
import { buildLogContent } from '../../../services/logContentPayload';
import { QUESTION_ANSWERED_REASON } from '../../correction/correctionCapabilities';
import { productBoxesOf } from '../../voiceResult/productModel';
import { sprayTankOf, sprayTankQuestionsOf, sprayTankUpdates } from '../../voiceResult/sprayTankQuestion';
import { VoiceResultContainer, type VoiceResultContainerProps } from '../../voiceResult/VoiceResultContainer';
import { forgetPlayedReveals } from '../../voiceResult/RingStage';
import { resetDetailBackForTests } from '../detailBack';
import { tankCountOf } from '../tankFacts';
import { INACTIVITY_TIMEOUT_MS, MOVE_NOTE_MS } from '../../../../voice/voiceTimeouts';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const NOW = 'c3c3c3c3-0000-4000-8000-000000000003';
const DATE = '2026-10-26';
const ROW_ID = 'in_1::plot-a';
const PROFILE = { name: 'सुनील', activeOperatorId: ME, operators: [] } as unknown as FarmerProfile;

const machine = (over: Partial<FarmSetupMachine> = {}): FarmSetupMachine => ({
    id: 'b0b0b0b0-0000-4000-8000-000000000001', farmId: 'farm-1', revision: 1, name: 'ब्लोअर', machineType: 'blower', ownership: 'owned',
    company: null, model: null, hp: null, nozzleCount: null, tankLitres: 600, detailLine: null, updatedAtUtc: '2026-10-01T00:00:00Z', ...over,
});

/** A spray note with no tank count and no water: "आज कॉन्फिडॉर फवारलं". */
const savedRecord = (over: Record<string, unknown> = {}, row: Record<string, unknown> = {}): DailyLog => ({
    id: NOW, date: DATE, dayOutcome: 'WORK_RECORDED',
    fullTranscript: 'आज द्राक्षावर कॉन्फिडॉर फवारलं.',
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['plot-a'], selectedPlotNames: ['G1'] }] },
    cropActivities: [], labour: [], irrigation: [], machinery: [], activityExpenses: [],
    inputs: [{ id: ROW_ID, method: 'Spray', type: 'pesticide', mix: [{ id: 'mx1', productName: 'Confidor' }], sourceText: 'कॉन्फिडॉर फवारलं', ...row }],
    verification: { status: LogVerificationStatus.DRAFT, required: true },
    meta: { createdAtISO: '2026-10-26T10:00:00.000Z', createdByOperatorId: ME },
    ...over,
}) as unknown as DailyLog;

const props = (over: Partial<VoiceResultContainerProps> = {}): VoiceResultContainerProps => ({
    result: { logIds: [NOW], clipId: null, key: 'clip-now|T', unclear: [] },
    history: [savedRecord()],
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
    updateLog: vi.fn<RateConfirmSaver['updateLog']>(async (_id, updates) => ({ success: true, log: { ...savedRecord(), ...updates } })),
    setHistory: vi.fn<RateConfirmSaver['setHistory']>(),
    profile: PROFILE,
});
const card = () => screen.getByTestId(/^vr2-ask-tanks:/);
const rowOf = (updates: unknown) => ((updates as Partial<DailyLog>).inputs ?? [])[0] as unknown as Record<string, unknown>;

beforeEach(async () => {
    flags.voiceFlowV2 = true;
    setup.machines = [machine()];
    __resetBackStackForTests();
    resetDetailBackForTests();
    forgetPlayedReveals();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
});
afterEach(() => { cleanup(); clearAuthSession(); setRateConfirmSaver(null); vi.useRealTimers(); });

describe('R16 D-227 - the rules (pure)', () => {
    it('asks after a spray with no tank count and no water', () => {
        expect(sprayTankQuestionsOf([savedRecord()])).toEqual([{ key: 'tanks:in_1', targets: [{ logId: NOW, rowIds: [ROW_ID] }] }]);
    });

    it('never asks when he said the tanks or the water, said he does not know, or it was not a spray', () => {
        expect(sprayTankQuestionsOf([savedRecord({ fullTranscript: 'आज कॉन्फिडॉर फवारलं, 3 टाक्या मारल्या.' })])).toEqual([]);
        expect(sprayTankQuestionsOf([savedRecord({}, { tankCount: 2 })])).toEqual([]);
        expect(sprayTankQuestionsOf([savedRecord({}, { carrierVolume: 500, carrierUnit: 'L' })])).toEqual([]);
        expect(sprayTankQuestionsOf([savedRecord({}, { numbers: { tankCount: { certainty: 'unknown' } } })])).toEqual([]);
        expect(sprayTankQuestionsOf([savedRecord({}, { method: 'Drip' })])).toEqual([]);
        expect(sprayTankQuestionsOf([savedRecord({}, { method: 'Soil' })])).toEqual([]);
    });

    it('the tank comes from his setup: the one spray machine with a tank size, or the one the note names; never a pick', () => {
        const log = savedRecord();
        expect(sprayTankOf([log], [machine()])).toEqual({ machineName: 'ब्लोअर', litres: 600 });
        expect(sprayTankOf([log], [machine({ tankLitres: null })])).toBeNull();
        expect(sprayTankOf([log], [machine({ machineType: 'tractor' })])).toBeNull();
        const two = [machine(), machine({ id: 'b0b0b0b0-0000-4000-8000-000000000002', name: 'पंप', machineType: 'sprayer', tankLitres: 200 })];
        expect(sprayTankOf([log], two)).toBeNull();
        const named = savedRecord({ machinery: [{ id: 'm1', type: 'sprayer', machineKind: 'blower', ownership: 'unknown', sourceText: 'ब्लोअरने' }] });
        expect(sprayTankOf([named], two)).toEqual({ machineName: 'ब्लोअर', litres: 600 });
    });

    it('a tank count is written as his count, with the setup size beside it; the screen then reads his count', () => {
        const log = savedRecord();
        const updates = sprayTankUpdates(log, [ROW_ID], { kind: 'tanks', count: 3, litres: 600 });
        expect(rowOf(updates)).toMatchObject({ id: ROW_ID, tankCount: 3, carrierCapacity: 600 });
        const after = { ...log, ...updates };
        const box = productBoxesOf(after)[0];
        expect(tankCountOf(after, box.id, after.fullTranscript ?? '')).toMatchObject({ count: 3, from: 'parse' });
        // Nothing worked out from it: no water volume appears.
        expect(rowOf(updates).computedWaterVolume).toBeUndefined();
        expect(rowOf(updates).carrierVolume).toBeUndefined();
        expect(buildLogContent(after, { evenIfEmpty: true })?.inputs?.[0]).toMatchObject({ tankCount: 3, carrierCapacity: 600 });
        expect(sprayTankUpdates(after, [ROW_ID], { kind: 'tanks', count: 3, litres: 600 })).toEqual({});
    });

    it('litres of water are written as the spray row\'s own water', () => {
        const log = savedRecord();
        const updates = sprayTankUpdates(log, [ROW_ID], { kind: 'litres', litres: 400 });
        expect(rowOf(updates)).toMatchObject({ carrierVolume: 400, carrierUnit: 'L' });
        expect(productBoxesOf({ ...log, ...updates })[0].water).toEqual([{ litres: 400 }]);
        expect(sprayTankQuestionsOf([{ ...log, ...updates }])).toEqual([]);
    });
});

describe('R16 D-227 - the card on the saved screen (real container)', () => {
    it('shows the drawn card: the spray and place, the question, his tank from the setup, an EMPTY count, ठीक, and the two links', async () => {
        mount(props());
        const c = within(await waitFor(card));
        expect(c.getByTestId('vr2-ask-tanks-head').textContent).toBe('फवारणी · द्राक्ष · G1');
        expect(c.getByTestId('vr2-ask-tanks-q').textContent).toBe('किती टाक्या मारल्या?');
        expect(c.getByTestId('vr2-ask-tanks-tank').textContent).toBe('तुमचा ब्लोअर: ६०० लिटरची टाकी (सेट-अप केंद्र)');
        expect((c.getByTestId('vr2-ask-tanks-count') as HTMLInputElement).value).toBe('');
        expect((c.getByTestId('vr2-ask-tanks-ok') as HTMLButtonElement).disabled).toBe(true);
        expect(c.getByTestId('vr2-ask-tanks-or-litres').textContent).toBe('किंवा पाणी लिटरमध्ये सांगा');
        expect(c.getByTestId('vr2-ask-tanks-dont').textContent).toBe('आठवत नाही');
        expect(screen.getByTestId('vr2-talk').contains(card())).toBe(true);
    });

    it('+ + then ठीक saves 2 tanks with the 600 litre tank through the one edit path; the card goes', async () => {
        const saver = fakeSaver();
        setRateConfirmSaver(saver);
        mount(props());
        const c = within(await waitFor(card));
        fireEvent.click(c.getByTestId('vr2-ask-tanks-plus'));
        fireEvent.click(c.getByTestId('vr2-ask-tanks-plus'));
        expect((c.getByTestId('vr2-ask-tanks-count') as HTMLInputElement).value).toBe('2');
        fireEvent.click(c.getByTestId('vr2-ask-tanks-ok'));
        await waitFor(() => expect(saver.updateLog).toHaveBeenCalledTimes(1));
        const [logId, updates, , reason] = saver.updateLog.mock.calls[0];
        expect(logId).toBe(NOW);
        expect(reason).toBe(QUESTION_ANSWERED_REASON);
        expect(rowOf(updates)).toMatchObject({ id: ROW_ID, tankCount: 2, carrierCapacity: 600 });
        await waitFor(() => expect(screen.queryByTestId(/^vr2-ask-tanks:/)).toBeNull());
    });

    it('− from one leaves the box empty again (never a 0)', async () => {
        mount(props());
        const c = within(await waitFor(card));
        fireEvent.click(c.getByTestId('vr2-ask-tanks-plus'));
        fireEvent.click(c.getByTestId('vr2-ask-tanks-minus'));
        expect((c.getByTestId('vr2-ask-tanks-count') as HTMLInputElement).value).toBe('');
        expect((c.getByTestId('vr2-ask-tanks-ok') as HTMLButtonElement).disabled).toBe(true);
    });

    it('"किंवा पाणी लिटरमध्ये सांगा" asks the litres; 400 is saved as the spray\'s water', async () => {
        const saver = fakeSaver();
        setRateConfirmSaver(saver);
        mount(props());
        fireEvent.click(within(await waitFor(card)).getByTestId('vr2-ask-tanks-or-litres'));
        const c = within(card());
        expect(c.getByTestId('vr2-ask-tanks-q').textContent).toBe('किती लिटर पाणी वापरलं?');
        expect((c.getByTestId('vr2-ask-tanks-litres') as HTMLInputElement).value).toBe('');
        fireEvent.change(c.getByTestId('vr2-ask-tanks-litres'), { target: { value: '400' } });
        fireEvent.click(c.getByTestId('vr2-ask-tanks-ok'));
        await waitFor(() => expect(saver.updateLog).toHaveBeenCalledTimes(1));
        expect(rowOf(saver.updateLog.mock.calls[0][1])).toMatchObject({ carrierVolume: 400, carrierUnit: 'L' });
    });

    it('no tank size in the setup: it asks the litres of water straight away', async () => {
        setup.machines = [machine({ tankLitres: null })];
        mount(props());
        const c = within(await waitFor(card));
        expect(c.getByTestId('vr2-ask-tanks-q').textContent).toBe('किती लिटर पाणी वापरलं?');
        expect(c.queryByTestId('vr2-ask-tanks-tank')).toBeNull();
        expect(c.queryByTestId('vr2-ask-tanks-or-litres')).toBeNull();
    });

    it('"आठवत नाही" writes nothing and the card goes', async () => {
        const saver = fakeSaver();
        setRateConfirmSaver(saver);
        mount(props());
        fireEvent.click(within(await waitFor(card)).getByTestId('vr2-ask-tanks-dont'));
        expect(saver.updateLog).not.toHaveBeenCalled();
        expect(screen.queryByTestId(/^vr2-ask-tanks:/)).toBeNull();
    });

    it('an answer that could not be saved keeps the card and says so', async () => {
        const saver = fakeSaver();
        saver.updateLog.mockResolvedValueOnce({ success: false, error: 'disk' });
        setRateConfirmSaver(saver);
        mount(props());
        const c = within(await waitFor(card));
        fireEvent.click(c.getByTestId('vr2-ask-tanks-plus'));
        fireEvent.click(c.getByTestId('vr2-ask-tanks-ok'));
        await waitFor(() => expect(within(card()).getByTestId('vr2-ask-tanks-failed').textContent).toBe('आत्ता ठेवता आलं नाही — पुन्हा दाबा'));
    });

    it('the screen does not close itself while the question is open', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props();
        mount(p);
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).toBe('off');
        act(() => { vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS + MOVE_NOTE_MS + 600); });
        expect(p.onAutoClose).not.toHaveBeenCalled();
    });
});
