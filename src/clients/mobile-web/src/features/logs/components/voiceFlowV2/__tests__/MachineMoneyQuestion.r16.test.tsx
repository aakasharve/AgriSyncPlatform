// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-226; R15 sheet A1 r15-pic-machine; rule D-206)
 *
 * Machine money on the saved screen. "ट्रॅक्टरचे ₹1000 गेले" is the tractor's money (built on x1: shown with the machine). When he did
 * not say what it was for, the saved screen asks:
 *   - the farm's rate list has the tractor: "दरपत्रकात ट्रॅक्टर · ₹९०० / तास" is SHOWN and he is asked "हे ₹१००० ट्रॅक्टरच्या कामाचे
 *     का?" (हो, कामाचे / नाही, दुसरं कशाचे / नंतर सांगतो);
 *   - no rate: "हे ₹१००० कशासाठी गेले?" (डिझेल / भाडं / चालकाची मजुरी / दुसरं / नंतर सांगतो).
 * His ₹1000 always stays as he said it: the answer is the line's category only, as a new record version (P3) through the ONE edit path.
 * Tractor work with no money said asks the driver's wage and the diesel: each box starts EMPTY; only what he types becomes a line (P4).
 *
 * His real 16 Dec note (job 1c22ea63) says "Tractor-चे भाडं ₹1000": भाडं IS what it was for, so nothing is asked about it.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { flags, farm } = vi.hoisted(() => ({
    flags: { voiceFlowV2: true as boolean | undefined },
    farm: { machines: [] as unknown[], rows: [] as unknown[] },
}));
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
        farmId, received: true, waterSources: [], machines: farm.machines.map(item => ({ item, state: 'saved', refusal: null })),
        powerTimes: null, plotWater: new Map(), waitingCount: 0, refused: [], farmPlotIds: new Set(),
    } : null),
}));
vi.mock('../../../../finance/machineRates/useMachineRates', () => ({
    useMachineRates: (farmId: string | null) => ({
        mayWrite: false, readsRates: true, known: true, loading: false, rows: farmId ? farm.rows : [], lineOf: () => undefined, queuedOf: () => undefined, save: async () => false,
    }),
}));

import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { clearAuthSession, setAuthSession } from '../../../../../infrastructure/storage/AuthTokenStore';
import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import { LogFactory } from '../../../../../core/domain/LogFactory';
import type { Clock } from '../../../../../core/domain/services/Clock';
import { normalizeParsedLog } from '../../../../../infrastructure/ai/BackendAiClient.helpers';
import type { CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../../../types';
import type { FarmSetupMachine } from '../../../../../domain/types/farmSetup.types';
import { setRateConfirmSaver, type RateConfirmSaver } from '../../../../finance/estimates/rateConfirmSaver';
import { recordEstimates } from '../../../../finance/estimates/recordEstimate';
import type { FarmRateRow } from '../../../../finance/farmRates/farmRateSchema';
import { buildLogContent } from '../../../services/logContentPayload';
import { QUESTION_ANSWERED_REASON } from '../../correction/correctionCapabilities';
import { machineMoneyLines } from '../../voiceResult/machineMoney';
import { machineMoneyQuestionsOf, moneyPurposeUpdates, noMoneyQuestionsOf, noMoneyUpdates } from '../../voiceResult/machineMoneyQuestion';
import { buildDayView, type WhoDeps } from '../../voiceResult/resultModel';
import { VoiceResultContainer, type VoiceResultContainerProps } from '../../voiceResult/VoiceResultContainer';
import { forgetPlayedReveals } from '../../voiceResult/RingStage';
import { resetDetailBackForTests } from '../detailBack';
import SavedPartsGrid from '../SavedPartsGrid';
import { INACTIVITY_TIMEOUT_MS, MOVE_NOTE_MS } from '../../../../voice/voiceTimeouts';
import job from '../../voiceResult/__tests__/fixtures/job_1c22ea63.json';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const NOW = 'c3c3c3c3-0000-4000-8000-000000000003';
const TRACTOR_ID = 'd4d4d4d4-0000-4000-8000-000000000004';
const DATE = '2026-10-26';
const AT = '2026-10-26T03:46:43.000Z';
const clock: Clock = { now: () => new Date(AT), nowISO: () => AT, nowEpoch: () => Date.parse(AT) };
const PROFILE = { name: 'सुनील', activeOperatorId: ME, operators: [], trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false } } as unknown as FarmerProfile;
const crops = [{
    id: 'crop-g', name: 'Grapes', iconName: 'grapes', color: 'purple', supportedTasks: [], workflow: [],
    plots: [{ id: 'plot-a', name: 'G1', baseline: { unit: 'Acre' } }],
}] as unknown as CropProfile[];
const scope: LogScope = { selectedPlotIds: ['plot-a'], selectedCropIds: ['crop-g'], mode: 'single', applyPolicy: 'broadcast' };
const deps: WhoDeps = { youIds: new Set([ME]), nameOf: () => undefined, ownName: 'सुनील', unknownLabel: 'अज्ञात', language: 'mr', nativeDigits: true };

/** His words with no purpose in them: "ट्रॅक्टरचे ₹1000 गेले" (the R15 drawing's sentence), on the machine line and the money line. */
const SAID = 'ट्रॅक्टरचे ₹1000 गेले';
const r = job.result;
const PLAIN = {
    ...r,
    fullTranscript: 'आज माती लावून घेतली. ट्रॅक्टरचे ₹1000 गेले आणि चहापाण्याला ₹500 गेले.',
    disturbance: undefined, cropActivities: [r.cropActivities[0]], labour: [], inputs: [], observations: [],
    machinery: [{ ...r.machinery[0], ownership: 'unknown', sourceText: SAID, systemInterpretation: 'ट्रॅक्टर वापरला.' }],
    activityExpenses: [{ ...r.activityExpenses[0], sourceText: SAID, systemInterpretation: 'ट्रॅक्टरसाठी ₹१००० खर्च झाले.' }, r.activityExpenses[1]],
};
/** Tractor work with no money said: "ट्रॅक्टरने रोटर मारला". */
const NO_MONEY = {
    ...PLAIN,
    fullTranscript: 'आज ट्रॅक्टरने रोटर मारला.',
    machinery: [{ type: 'tractor', ownership: 'owned', machineKind: 'tractor', sourceText: 'ट्रॅक्टरने रोटर मारला', provenanceVerified: true }],
    activityExpenses: [],
};

const recordOf = (result: Record<string, unknown> = PLAIN, over: Partial<DailyLog> = {}): DailyLog => {
    const [log] = LogFactory.createFromVoiceResult(normalizeParsedLog(result as never), scope, crops, PROFILE, undefined, undefined, clock);
    return { ...log, id: NOW, date: DATE, meta: { ...log.meta, createdAtISO: AT, createdByOperatorId: ME }, ...over } as DailyLog;
};
const tractorMoney = (log: DailyLog) => log.activityExpenses!.find(e => e.totalAmount === 1000)!;

const tractor = (over: Partial<FarmSetupMachine> = {}): FarmSetupMachine => ({
    id: TRACTOR_ID, farmId: 'farm-1', revision: 1, name: 'ट्रॅक्टर', machineType: 'tractor', ownership: 'owned',
    company: null, model: null, hp: null, nozzleCount: null, tankLitres: null, detailLine: null, updatedAtUtc: '2026-10-01T00:00:00Z', ...over,
});
const RATE_900 = {
    id: 'r1', rateLineId: TRACTOR_ID, farmId: 'farm-1', version: 1, kind: 'Work', itemName: 'ट्रॅक्टर', basis: 'PerHour', amount: 900,
    currencyCode: 'INR', effectiveFrom: '2026-01-01', retired: false, createdByUserId: ME, createdAtUtc: '2026-01-01T00:00:00Z',
};

const props = (history: DailyLog[], over: Partial<VoiceResultContainerProps> = {}): VoiceResultContainerProps => ({
    result: { logIds: [NOW], clipId: null, key: 'clip-now|T', unclear: [] },
    history,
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
const fakeSaver = (base: DailyLog) => ({
    updateLog: vi.fn<RateConfirmSaver['updateLog']>(async (_id, updates) => ({ success: true, log: { ...base, ...updates } })),
    setHistory: vi.fn<RateConfirmSaver['setHistory']>(),
    profile: PROFILE,
});
const moneyCard = () => screen.getByTestId(/^vr2-ask-money:/);
const machineValue = (log: DailyLog): string => {
    const { unmount } = render(<SavedPartsGrid day={buildDayView([log], [log], deps)} look="rows" />);
    const text = screen.getByTestId('vr2-part-value-machinery').textContent ?? '';
    unmount();
    return text;
};

beforeEach(async () => {
    flags.voiceFlowV2 = true;
    farm.machines = [tractor()];
    farm.rows = [];
    __resetBackStackForTests();
    resetDetailBackForTests();
    forgetPlayedReveals();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
});
afterEach(() => { cleanup(); clearAuthSession(); setRateConfirmSaver(null); vi.useRealTimers(); });

describe('R16 D-226 - the rules (pure)', () => {
    it('his real 16 Dec note said "भाडं": what it was for is said, nothing is asked', () => {
        expect(machineMoneyQuestionsOf([recordOf(job.result)], 'mr')).toEqual([]);
        expect(noMoneyQuestionsOf([recordOf(job.result)], 'mr')).toEqual([]);
    });

    it('"ट्रॅक्टरचे ₹1000 गेले" with no purpose: one question, his amount and his words', () => {
        const log = recordOf();
        const [q, ...rest] = machineMoneyQuestionsOf([log], 'mr');
        expect(rest).toEqual([]);
        expect(q).toMatchObject({ amount: 1000, heard: SAID, machineName: 'ट्रॅक्टर', dateKey: DATE, targets: [{ logId: NOW, expenseIds: [tractorMoney(log).id] }] });
    });

    it('the answer is the line\'s category only: the amount, the words and the id stay; no line is added', () => {
        const log = recordOf();
        const before = tractorMoney(log);
        const updates = moneyPurposeUpdates(log, [before.id], 'fuel');
        expect(updates.activityExpenses).toHaveLength(2);
        expect(updates.activityExpenses?.find(e => e.id === before.id)).toEqual({ ...before, category: 'Fuel' });
        expect(moneyPurposeUpdates(log, [before.id], 'rent').activityExpenses?.find(e => e.id === before.id)?.category).toBe('Machinery');
        expect(moneyPurposeUpdates(log, [before.id], 'driver').activityExpenses?.find(e => e.id === before.id)?.category).toBe('Labour');
        const after = { ...log, ...updates };
        expect(buildLogContent(after, { evenIfEmpty: true })?.activityExpenses).toContainEqual(expect.objectContaining({ id: before.id, category: 'Fuel', totalAmount: 1000 }));
        // Answered: not asked again; the screen names it with the machine.
        expect(machineMoneyQuestionsOf([after], 'mr')).toEqual([]);
        expect(machineValue(after)).toBe('ट्रॅक्टर · इंधन खर्च ₹१०००');
        expect(machineValue({ ...log, ...moneyPurposeUpdates(log, [before.id], 'driver') })).toBe('ट्रॅक्टर · चालकाची मजुरी ₹१०००');
        expect(moneyPurposeUpdates(after, [before.id], 'fuel')).toEqual({});
    });

    it('tractor work with no money said: asked once, for a talk of one record', () => {
        const log = recordOf(NO_MONEY);
        expect(noMoneyQuestionsOf([log], 'mr')).toEqual([
            { key: `nomoney:${log.machinery![0].id.split('::')[0]}`, machineName: 'ट्रॅक्टर', machineLine: log.machinery![0], dateKey: DATE, logId: NOW },
        ]);
        expect(noMoneyQuestionsOf([log, { ...log, id: 'other' }], 'mr')).toEqual([]);
        expect(noMoneyQuestionsOf([recordOf({ ...NO_MONEY, machinery: [{ ...NO_MONEY.machinery[0], rentalCost: 800 }] })], 'mr')).toEqual([]);
        const diesel = { ...NO_MONEY, activityExpenses: [{ reason: 'डिझेल', sourceText: 'डिझेल ₹500', totalAmount: 500 }] };
        expect(noMoneyQuestionsOf([recordOf(diesel)], 'mr')).toEqual([]);
        expect(noMoneyQuestionsOf([recordOf({ ...NO_MONEY, machinery: [{ type: 'sprayer', ownership: 'owned', sourceText: 'फवारणी पंप' }] })], 'mr')).toEqual([]);
    });

    it('only the amounts he typed become lines, tied to the machine and shown with it', () => {
        const log = recordOf(NO_MONEY);
        const m = log.machinery![0];
        expect(noMoneyUpdates(log, m.id, { driver: null, diesel: null }, () => 'x')).toEqual({});
        const updates = noMoneyUpdates(log, m.id, { driver: 500, diesel: null }, () => 'e-new');
        expect(updates.activityExpenses).toEqual([
            { id: 'e-new', category: 'Labour', reason: 'चालकाची मजुरी', totalAmount: 500, provenance: 'confirmed', items: [], machineLineId: m.id },
        ]);
        const after = { ...log, ...updates };
        expect([...machineMoneyLines(after)]).toEqual([[0, 0]]);
        expect(machineValue(after)).toBe('ट्रॅक्टर · चालकाची मजुरी ₹५००');
        expect(noMoneyQuestionsOf([after], 'mr')).toEqual([]);
        expect(buildLogContent(after, { evenIfEmpty: true })?.activityExpenses).toContainEqual(expect.objectContaining({ id: 'e-new', machineLineId: m.id, totalAmount: 500 }));
        // Pressing again adds nothing (a second save never doubles his money).
        expect(noMoneyUpdates(after, m.id, { driver: 500, diesel: null }, () => 'e-again')).toEqual({});
    });

    it('money he typed for the tractor stops the rate-list estimate for it: never counted twice (D-206, P4)', () => {
        const log = recordOf({ ...NO_MONEY, machinery: [{ ...NO_MONEY.machinery[0], hoursUsed: 2 }] });
        const input = (logs: DailyLog[]) => ({
            logs, machines: [{ id: TRACTOR_ID, name: 'ट्रॅक्टर', machineType: 'tractor' as const, ownership: 'owned' as const }],
            rates: [RATE_900 as FarmRateRow], plotAreas: new Map(), money: [], farmId: 'farm-1',
        });
        expect(recordEstimates(input([log]))).toEqual([expect.objectContaining({ kind: 'estimate', amount: 1800 })]);
        const after = { ...log, ...noMoneyUpdates(log, log.machinery![0].id, { driver: 500, diesel: null }, () => 'e-new') };
        expect(recordEstimates(input([after]))).toEqual([]);
    });
});

describe('R16 D-226 - the cards on the saved screen (real container)', () => {
    it('no rate: "हे ₹१००० कशासाठी गेले?" with the four answers; डिझेल saves the category only', async () => {
        const log = recordOf();
        const saver = fakeSaver(log);
        setRateConfirmSaver(saver);
        mount(props([log]));
        const c = within(await waitFor(moneyCard));
        expect(c.getByTestId('vr2-ask-money-label').textContent).toBe('तुम्ही सांगितलं');
        expect(c.getByTestId('vr2-ask-money-heard').textContent).toBe(`“${SAID}”`);
        expect(c.queryByTestId('vr2-ask-money-rate')).toBeNull();
        expect(c.getByTestId('vr2-ask-money-q').textContent).toBe('हे ₹१००० कशासाठी गेले?');
        expect([...c.getByTestId('vr2-ask-money-for').querySelectorAll('button')].map(b => b.textContent)).toEqual(['डिझेल', 'भाडं', 'चालकाची मजुरी', 'दुसरं']);
        expect(c.getByTestId('vr2-ask-money-later').textContent).toBe('नंतर सांगतो');
        fireEvent.click(c.getByTestId('vr2-ask-money-for-fuel'));
        await waitFor(() => expect(saver.updateLog).toHaveBeenCalledTimes(1));
        const [logId, updates, , reason] = saver.updateLog.mock.calls[0];
        expect(logId).toBe(NOW);
        expect(reason).toBe(QUESTION_ANSWERED_REASON);
        expect((updates as Partial<DailyLog>).activityExpenses?.find(e => e.id === tractorMoney(log).id)).toEqual({ ...tractorMoney(log), category: 'Fuel' });
        await waitFor(() => expect(screen.queryByTestId(/^vr2-ask-money:/)).toBeNull());
    });

    it('the rate list has the tractor: the rate is shown and "हो, कामाचे" saves it as the work\'s money', async () => {
        farm.rows = [RATE_900];
        const log = recordOf();
        const saver = fakeSaver(log);
        setRateConfirmSaver(saver);
        mount(props([log]));
        const c = within(await waitFor(moneyCard));
        expect(c.getByTestId('vr2-ask-money-rate').textContent).toBe('दरपत्रकातट्रॅक्टर · ₹९०० / तास');
        expect(c.getByTestId('vr2-ask-money-q').textContent).toBe('हे ₹१००० ट्रॅक्टरच्या कामाचे का?');
        expect(c.getByTestId('vr2-ask-money-yes').textContent).toBe('हो, कामाचे');
        expect(c.getByTestId('vr2-ask-money-no').textContent).toBe('नाही, दुसरं कशाचे');
        fireEvent.click(c.getByTestId('vr2-ask-money-yes'));
        await waitFor(() => expect(saver.updateLog).toHaveBeenCalledTimes(1));
        const updates = saver.updateLog.mock.calls[0][1] as Partial<DailyLog>;
        // The rate is never written: his ₹1000 stays, and no line is added.
        expect(updates.activityExpenses).toHaveLength(2);
        expect(updates.activityExpenses?.find(e => e.id === tractorMoney(log).id)).toEqual({ ...tractorMoney(log), category: 'Machinery' });
    });

    it('"नाही, दुसरं कशाचे" asks what it was for, without भाडं', async () => {
        farm.rows = [RATE_900];
        mount(props([recordOf()]));
        fireEvent.click(within(await waitFor(moneyCard)).getByTestId('vr2-ask-money-no'));
        const c = within(moneyCard());
        expect(c.getByTestId('vr2-ask-money-q').textContent).toBe('हे ₹१००० कशासाठी गेले?');
        expect(c.queryByTestId('vr2-ask-money-rate')).toBeNull();
        expect([...c.getByTestId('vr2-ask-money-for').querySelectorAll('button')].map(b => b.textContent)).toEqual(['डिझेल', 'चालकाची मजुरी', 'दुसरं']);
    });

    it('"दुसरं" opens the change screen; "नंतर सांगतो" writes nothing; either way the card goes', async () => {
        const log = recordOf();
        const saver = fakeSaver(log);
        setRateConfirmSaver(saver);
        const p = props([log]);
        const view = mount(p);
        fireEvent.click(within(await waitFor(moneyCard)).getByTestId('vr2-ask-money-for-other'));
        expect(p.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: NOW }));
        expect(screen.queryByTestId(/^vr2-ask-money:/)).toBeNull();
        view.unmount();
        mount(props([log], { result: { logIds: [NOW], clipId: null, key: 'clip-2|T', unclear: [] } }));
        fireEvent.click(within(await waitFor(moneyCard)).getByTestId('vr2-ask-money-later'));
        expect(screen.queryByTestId(/^vr2-ask-money:/)).toBeNull();
        expect(saver.updateLog).not.toHaveBeenCalled();
    });

    it('a seat that does not see the farm\'s money is not asked about money', async () => {
        mount(props([recordOf()], { farmRole: 'Worker' }));
        await act(async () => { await Promise.resolve(); });
        expect(screen.queryByTestId(/^vr2-ask-money:/)).toBeNull();
    });

    it('tractor work with no money: the driver\'s wage and the diesel, empty boxes; only what he typed is saved', async () => {
        const log = recordOf(NO_MONEY);
        const saver = fakeSaver(log);
        setRateConfirmSaver(saver);
        mount(props([log]));
        const c = within(await waitFor(() => screen.getByTestId(/^vr2-ask-nomoney:/)));
        expect(c.getByTestId('vr2-ask-nomoney-q').textContent).toBe('ट्रॅक्टरचं काम झालं. चालकाची मजुरी आणि डिझेल किती?');
        expect((c.getByTestId('vr2-ask-nomoney-driver') as HTMLInputElement).value).toBe('');
        expect((c.getByTestId('vr2-ask-nomoney-diesel') as HTMLInputElement).value).toBe('');
        expect((c.getByTestId('vr2-ask-nomoney-ok') as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(c.getByTestId('vr2-ask-nomoney-diesel'), { target: { value: '700' } });
        fireEvent.click(c.getByTestId('vr2-ask-nomoney-ok'));
        await waitFor(() => expect(saver.updateLog).toHaveBeenCalledTimes(1));
        const added = (saver.updateLog.mock.calls[0][1] as Partial<DailyLog>).activityExpenses ?? [];
        expect(added).toHaveLength(1);
        expect(added[0]).toMatchObject({ category: 'Fuel', reason: 'डिझेल', totalAmount: 700, provenance: 'confirmed', machineLineId: log.machinery![0].id });
        await waitFor(() => expect(screen.queryByTestId(/^vr2-ask-nomoney:/)).toBeNull());
    });

    it('"नंतर सांगतो" on the driver/diesel card writes nothing and the card goes', async () => {
        const log = recordOf(NO_MONEY);
        const saver = fakeSaver(log);
        setRateConfirmSaver(saver);
        mount(props([log]));
        fireEvent.click(within(await waitFor(() => screen.getByTestId(/^vr2-ask-nomoney:/))).getByTestId('vr2-ask-nomoney-later'));
        expect(screen.queryByTestId(/^vr2-ask-nomoney:/)).toBeNull();
        expect(saver.updateLog).not.toHaveBeenCalled();
    });

    it('the screen does not close itself while a money question is open', () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props([recordOf()]);
        mount(p);
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).toBe('off');
        act(() => { vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS + MOVE_NOTE_MS + 600); });
        expect(p.onAutoClose).not.toHaveBeenCalled();
    });
});
