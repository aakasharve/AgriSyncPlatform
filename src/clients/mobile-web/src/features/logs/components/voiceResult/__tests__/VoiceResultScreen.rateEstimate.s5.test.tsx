// @vitest-environment jsdom
/**
 * S5 stage 1 (D-206) - the result screen MOUNTS the REAL rate-list estimate block (review B006: not a stub) under the parts this recording
 * added, with THIS recording's records and the farm: the farm's machine and its rate on this phone give "अंदाजे ₹ 2,700" for 3 hours x ₹900;
 * nothing else of the screen moves (the block's own rules: `rateEstimate.s5.test.tsx`).
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';

const { scroll, ring } = vi.hoisted(() => ({ scroll: vi.fn(), ring: { settle: null as null | (() => void) } }));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../../core/domain/services/DateKeyService', async (orig) => {
    const actual = await orig<typeof import('../../../../../core/domain/services/DateKeyService')>();
    return { ...actual, getDateKey: (t?: Date | string) => (t === undefined ? '2026-11-20' : actual.getDateKey(t)) };
});
vi.mock('../../../../../app/featureFlags', async (orig) => {
    const real = await orig<typeof import('../../../../../app/featureFlags')>();
    return { ...real, FEATURE_FLAGS: new Proxy(real.FEATURE_FLAGS, { get: (t, k) => (k === 'understandingMeter' ? true : t[k as keyof typeof t]) }) };
});
vi.mock('../../../hooks/useDayUnderstanding', () => ({ useDayUnderstanding: () => ({ score: 7, classification: null, refresh: vi.fn(), isLoading: false, error: null }) }));
vi.mock('../../../hooks/usePlotDayUnderstanding', () => ({ usePlotDayUnderstanding: () => ({ score: 7, refresh: vi.fn() }) }));
vi.mock('../scrollBelowHeader', () => ({ scrollBelowHeader: scroll }));
// The canvas ring is the founder's own module; here only the moment it reports "settled" matters.
vi.mock('../../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
vi.mock('../../../../finance/farmRates/farmRatesApi', async (importActual) => {
    const real = await importActual<typeof import('../../../../finance/farmRates/farmRatesApi')>();
    return { ...real, fetchFarmRates: vi.fn(async () => real.farmRatesFrom({ mayWrite: true, seeInputPrices: true, seeWorkRates: true, rates: [{
        // MACHINE_A / FARM_A of farmSetupFixtures, written out (a mock factory runs before the imports are ready).
        id: '00000000-0000-4000-8000-00000000c001', rateLineId: 'd9aa0000-0000-4000-8000-000000000021', farmId: '3d030000-0000-4000-8000-0000000000a1', version: 2, kind: 'Work', itemName: 'महिंद्रा 575', unit: null,
        basis: 'PerHour', workerCategory: null, amount: 900, currencyCode: 'INR', effectiveFrom: '2026-11-01', season: null, endsOn: null, retired: false,
        suggestionId: null, createdByUserId: 'owner', createdAtUtc: '2026-11-01T05:00:00.000Z',
    }] })), fetchRateSuggestions: vi.fn(async () => []) };
});
vi.mock('../RingStage', () => ({
    default: (p: { onSettled?: () => void }) => { ring.settle = p.onSettled ?? null; return <div data-testid="ring-stub" />; },
    forgetPlayedReveals: () => undefined,
}));

import type { DailyLog } from '../../../../../domain/types/log.types';
import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { DexieFarmSetupRepository } from '../../../../../infrastructure/storage/DexieFarmSetupRepository';
import { farmSetupFromDto } from '../../../../../infrastructure/storage/farmSetupRow';
import { FARM_A, fullFarmDto } from '../../../../../infrastructure/storage/__tests__/farmSetupFixtures';
import type { DayView } from '../resultModel';
import { buildDayView, ringNodesForDay } from '../resultModel';
import VoiceResultScreen, { type VoiceResultScreenProps } from '../VoiceResultScreen';

const DATE = '2026-11-20';
const mk = (id: string, at: string, over: Record<string, unknown>): DailyLog => ({
    id, date: DATE, dayOutcome: 'WORK_RECORDED',
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [],
    verification: { status: 'DRAFT', required: true },
    meta: { createdAtISO: at, createdByOperatorId: 'me', farmId: 'farm-1' },
    ...over,
}) as unknown as DailyLog;

const earlier = mk('log-earlier', `${DATE}T08:00:00.000Z`, {
    fullTranscript: 'सकाळी कराटे फवारलं',
    inputs: [{ id: 'ev-e', method: 'Spray', sourceText: 'कराटे फवारलं', mix: [{ id: 'me', productName: 'कराटे', dose: 250, unit: 'ml' }] }],
});
const current = mk('log-now', `${DATE}T10:00:00.000Z`, {
    fullTranscript: 'आज माती लावली, सहा मजूर होते, कॉन्फिडॉर फवारलं',
    cropActivities: [{ id: 'ca', title: 'माती लावणे', sourceText: 'माती लावली' }],
    labour: [{ id: 'lb', count: 6, sourceText: 'सहा मजूर' }],
    inputs: [{ id: 'ev-n', method: 'Spray', sourceText: 'कॉन्फिडॉर फवारलं', mix: [{ id: 'm1', productName: 'कॉन्फिडॉर', dose: 100, unit: 'ml' }] }],
    machinery: [{ id: 'mc', type: 'tractor', ownership: 'owned', hoursUsed: 3 }],
});

const deps = { youIds: new Set(['me']), nameOf: () => 'सुनील', ownName: 'सुनील' } as never;
const dayOf = (history: DailyLog[]): DayView => buildDayView([current], history, deps);

const screenProps = (over: Partial<VoiceResultScreenProps> = {}, history: DailyLog[] = [earlier, current]): VoiceResultScreenProps => ({
    day: dayOf(history), recordingKey: 'k1', placeLabel: 'द्राक्ष · प्लॉट १', farmId: null, nodes: ringNodesForDay([current], DATE), unclear: [],
    clips: new Map(), clipsReady: true, playingId: null, progress: 0, lengthOf: () => 8, heard: new Set(), onTogglePlay: vi.fn(),
    sync: 'onServer', syncQueuedOf: () => true, canConfirm: true, confirmed: false, confirmFailed: false, onConfirm: vi.fn(),
    onEdit: vi.fn(), onBack: vi.fn(), onAddAnother: vi.fn(), onTellMore: vi.fn(), ...over,
});
const show = (over: Partial<VoiceResultScreenProps> = {}, history?: DailyLog[]) => render(<VoiceResultScreen {...screenProps(over, history)} />);

/**
 * The block shows after its own chain of reads and writes on this phone's store (fake-indexeddb here): 5 to 7 event-loop turns, the same
 * on a quiet machine and a busy one. So wait by those turns, not by the wall clock. `findByTestId`'s 1000 ms measured the machine instead:
 * the same code took about 400 ms on a quiet run and over 1,600 ms with the event loop held, and failed at random under load (R14 B4 review).
 * Turns, not time: this fails only when the block truly needs more steps to come (a new round trip, a render loop).
 */
const shownWithin = async (testId: string, turns = 50): Promise<HTMLElement> => {
    for (let i = 0; i < turns; i += 1) {
        const el = screen.queryByTestId(testId);
        if (el) return el;
        await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
    }
    throw new Error(`${testId} was not shown within ${turns} event-loop turns`);
};

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.mutationQueue.clear(), db.farmMachines.clear(), db.appMeta.clear(), db.crops.clear(), db.plots.clear(), db.costEntries.clear()]);
    await new DexieFarmSetupRepository(db).replaceFarms([farmSetupFromDto(fullFarmDto(), 'now')!.set]);
});
afterEach(() => { cleanup(); scroll.mockReset(); ring.settle = null; });

describe('the rate-list estimate block on the result screen', () => {
    it('the REAL block is mounted inside the card of this recording, after its parts, with its records only and the farm', async () => {
        show({ farmId: FARM_A });
        const block = await shownWithin('vr-rate-estimate');
        // This recording's machine line only (the earlier recording of the day has none): 3 hours x ₹900, rate version 2.
        await shownWithin('vr-rate-estimate-log-now:mc-amount');
        expect(within(block).getByTestId('vr-rate-estimate-log-now:mc-amount')).toHaveTextContent('अंदाजे ₹ 2,700');
        expect(within(block).getByTestId('vr-rate-estimate-log-now:mc-source')).toHaveTextContent('दरपत्रकातून · दर आवृत्ती 2');
        expect(within(block).queryByTestId(/log-earlier/)).toBeNull();
        expect(within(screen.getByTestId('vr-latest')).getByTestId('vr-rate-estimate')).toBe(block);
        const lines = screen.getByTestId('vr-day-lines');
        expect(lines.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // No save path set (outside the app) and rights not known: no button, and no false "who confirms" sentence (review B004).
        expect(within(block).queryByTestId('vr-rate-estimate-log-now:mc-confirm')).toBeNull();
        expect(within(block).queryByTestId('vr-rate-estimate-log-now:mc-no-right')).toBeNull();
    });
});
