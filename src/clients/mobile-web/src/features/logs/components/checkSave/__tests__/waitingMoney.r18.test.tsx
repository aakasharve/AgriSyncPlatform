// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 3-phone test T8 / N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the owner
 * allowed it"; coordinator decision 1 Jan: the waiting screens change only in WHICH amounts show). "तपासा आणि जतन करा" (`understoodOf`)
 * and the voice journey's parts chips (`journeyFactsOf`) take the seat's see-money answer (`useMoneySeat`: `mayShowFarmMoney` +
 * `seeMoneyDoor`): on a seat without it no wage, rent or cost shows, his own recording included; the owner's seat sees them as before.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

const seat = vi.hoisted(() => ({ role: 'Worker' as string, authorities: [] as Array<{ name: string }> }));
vi.mock('../../../../../core/session/FarmContext', async (orig) => ({
    ...(await orig<typeof import('../../../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => ({
        currentFarmId: 'farm-1', currentFarm: { farmId: 'farm-1', role: seat.role, authorities: seat.authorities },
        meContext: { me: { userId: 'me', displayName: 'गणेश' } }, farms: [],
    }),
}));
vi.mock('../../../../../core/session/storedFarmScope', async (orig) => ({
    ...(await orig<typeof import('../../../../../core/session/storedFarmScope')>()),
    useStoredAccessScopes: () => null,
}));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../../shared/utils/haptics', async orig => ({
    ...(await orig<typeof import('../../../../../shared/utils/haptics')>()),
    hapticFeedback: { success: vi.fn(), light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), selection: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

import type { AgriLogResponse, DailyLog, FarmerProfile, LogScope } from '../../../../../types';
import type { AppRouterContext } from '../../../../../core/navigation/routeContext';
import { CheckSaveHost } from '../../../../../core/navigation/checkSaveView';
import { bindDraftDecline } from '../../../../voice/draftFacts';
import { previewLogs, understoodOf } from '../checkSaveModel';
import { journeyFactsOf } from '../../voiceFlowV2/journeyModel';
import { VoiceJourney } from '../../voiceFlowV2/VoiceJourney';
import { noteVoiceJourney, resetVoiceJourneyForTests } from '../../../../../infrastructure/voice/voiceJourneySignal';
import { releaseHoldForTests } from '../../voiceFlowV2/holdOnScreen';
import { resetSpeakStoreForTests } from '../../../../../core/speak/speakStore';

const CROPS = [{
    id: 'grape', name: 'Grapes', iconName: 'Grapes', color: 'x', supportedTasks: [], workflow: [],
    plots: [{ id: 'g1', name: 'वरचा', baseline: {}, schedule: {} }],
}] as unknown as AppRouterContext['crops'];
const PROFILE = { activeOperatorId: 'me', operators: [{ id: 'me', name: 'गणेश', role: 'WORKER' }], trust: {} } as unknown as FarmerProfile;
const G1: LogScope = { selectedCropIds: ['grape'], selectedPlotIds: ['g1'], mode: 'single', applyPolicy: 'broadcast' };

/** His recording: two hired workers at ₹400 each, a rented tractor for ₹1000, diesel for ₹700. */
const MONEY = {
    summary: '', dayOutcome: 'WORK_RECORDED', fullTranscript: 'दोन मजूर आले, ट्रॅक्टर दोन तास',
    cropActivities: [{ id: 'a', title: 'खुरपणी' }], irrigation: [], inputs: [], missingSegments: [],
    labour: [{ id: 'lab', type: 'HIRED', count: 2, wagePerPerson: 400, sourceText: 'दोन मजूर आले' }],
    machinery: [{ id: 'm1', type: 'tractor', ownership: 'rented', hoursUsed: 2, rentalCost: 1000 }],
    activityExpenses: [{ id: 'exp', reason: 'डिझेल', category: 'Fuel', totalAmount: 700, items: [] }],
} as unknown as AgriLogResponse;
const AMOUNTS = ['₹', '400', '४००', '1000', '1,000', '१०००', '१,०००', '700', '७००'];
const noAmountIn = (text: string) => { for (const amount of AMOUNTS) expect(text).not.toContain(amount); };

const owner = () => { seat.role = 'PrimaryOwner'; seat.authorities = [{ name: 'SeeMoney' }]; };
beforeEach(() => { resetVoiceJourneyForTests(); releaseHoldForTests(); resetSpeakStoreForTests(); });
afterEach(() => { cleanup(); resetVoiceJourneyForTests(); releaseHoldForTests(); resetSpeakStoreForTests(); seat.role = 'Worker'; seat.authorities = []; });

describe('the two models take the see-money answer (only which amounts show changes)', () => {
    const logs = () => previewLogs(MONEY, G1, CROPS, PROFILE);
    const texts = (hide?: boolean) => understoodOf(logs(), 'mr', hide).entries.map(e => e.value ?? '').join(' | ');
    const chips = (hide?: boolean) => journeyFactsOf(MONEY, G1, CROPS, PROFILE, 'mr', hide).parts.map(p => p.text).join(' | ');

    it('"तपासा आणि जतन करा": hidden = no amount, the parts stay; not hidden = as before', () => {
        noAmountIn(texts(true));
        expect(texts(true)).toContain('ट्रॅक्टर');
        expect(texts()).toContain('₹');
    });

    it('the journey chips: hidden = no amount, the parts stay; not hidden = as before', () => {
        noAmountIn(chips(true));
        expect(chips(true)).toContain('ट्रॅक्टर');
        expect(chips()).toContain('₹');
    });
});

const checkSave = () => {
    const ctx = {
        draftLog: bindDraftDecline(MONEY, 'notWritten'), logScope: G1, crops: CROPS, farmerProfile: PROFILE, history: [] as DailyLog[],
        setDraftLog: vi.fn(), setMode: vi.fn(), setLogScope: vi.fn(), saveCheckedDraft: vi.fn(async () => [{ id: 'saved-1' } as DailyLog]),
    } as unknown as AppRouterContext;
    return render(<CheckSaveHost ctx={ctx} />);
};
const journey = () => {
    render(<VoiceJourney crops={CROPS} farmerProfile={PROFILE} logScope={G1} />);
    act(() => {
        noteVoiceJourney({ kind: 'kept', input: 'audio', durationMs: 12_000 });
        noteVoiceJourney({ kind: 'understood', draft: MONEY });
    });
    return screen.getAllByTestId('vj-chip').map(c => c.textContent ?? '').join(' | ');
};

describe('on a seat without see money (his own recording)', () => {
    it('"तपासा आणि जतन करा" shows no amount', () => {
        const { container } = checkSave();
        expect(screen.getByTestId('check-save')).toBeInTheDocument();
        noAmountIn(container.textContent ?? '');
        expect(container.textContent).toContain('ट्रॅक्टर');
    });

    it('the voice journey\'s parts chips carry no amount', () => {
        const text = journey();
        noAmountIn(text);
        expect(text).toContain('ट्रॅक्टर');
    });
});

describe('the owner\'s seat', () => {
    it('"तपासा आणि जतन करा" shows the amounts', () => {
        owner();
        const { container } = checkSave();
        expect(container.textContent).toContain('₹');
    });

    it('the voice journey\'s chips show the amounts', () => {
        owner();
        expect(journey()).toContain('₹');
    });
});
