// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 3-phone test T8 / N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the owner
 * allowed it"; coordinator decision 1 Jan). A waiting voice note's "तपासा आणि जतन करा" takes the seat's see-money answer (`useMoneySeat`):
 * on a seat without it no wage, rent or cost shows, his own recording included; the owner's seat sees them. Real Dexie (fake-indexeddb).
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ role: 'Worker' as string, authorities: [] as Array<{ name: string }> }));
vi.mock('../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../core/session/FarmContext', async (orig) => ({
    ...(await orig<typeof import('../../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => ({
        currentFarmId: 'farm-1', currentFarm: { farmId: 'farm-1', role: h.role, authorities: h.authorities }, farms: [{ farmId: 'farm-1' }],
    }),
}));
vi.mock('../../../../core/session/storedFarmScope', async (orig) => ({
    ...(await orig<typeof import('../../../../core/session/storedFarmScope')>()),
    useStoredAccessScopes: () => null,
}));

import { getDatabase, resetDatabase, type PendingAiJobRecord } from '../../../../infrastructure/storage/DexieDatabase';
import { WaitingVoiceNotes, type VoiceNoteCheckDeps } from '../WaitingVoiceNotes';
import { resetWaitingVoiceNotesForTests } from '../useWaitingVoiceNotes';
import type { CropProfile, DailyLog, FarmerProfile } from '../../../../types';

const FARM = 'farm-1';
const PARSED = {
    summary: '', dayOutcome: 'WORK_RECORDED', fullTranscript: 'दोन मजूर आले, ट्रॅक्टर दोन तास',
    cropActivities: [{ id: 'a', title: 'खुरपणी' }], irrigation: [], inputs: [], questionsForUser: [], missingSegments: [],
    labour: [{ id: 'lab', type: 'HIRED', count: 2, wagePerPerson: 400, sourceText: 'दोन मजूर आले' }],
    machinery: [{ id: 'm1', type: 'tractor', ownership: 'rented', hoursUsed: 2, rentalCost: 1000 }],
    activityExpenses: [{ id: 'exp', reason: 'डिझेल', category: 'Fuel', totalAmount: 700, items: [] }],
};
const understood = (): Omit<PendingAiJobRecord, 'id'> => ({
    operationType: 'voice_parse',
    context: { farmId: FARM, userId: 'u', operation: 'voice', plotId: 'g1', scopeCropIds: ['grape'], scopePlotIds: ['g1'], recordedAtUtc: '2026-12-31T05:10:00.000Z', idempotencyKey: 'clip-key' },
    inputBlob: new Blob([new Uint8Array([1, 2, 3])]),
    status: 'completed', createdAt: '2026-12-31T05:10:01.000Z', updatedAt: '2026-12-31T05:10:01.000Z', retryCount: 0,
    result: { operationType: 'voice_parse', receivedAtUtc: '2026-12-31T05:11:00.000Z', payload: { parsedLog: PARSED } },
} as Omit<PendingAiJobRecord, 'id'>);
const CROPS = [{ id: 'grape', name: 'Grapes', iconName: 'Grapes', plots: [{ id: 'g1', name: 'द्राक्ष G1' }] }] as unknown as CropProfile[];
const deps: VoiceNoteCheckDeps = {
    crops: CROPS, profile: { operators: [], activeOperatorId: 'me' } as unknown as FarmerProfile, history: [] as DailyLog[],
    save: vi.fn(async () => null), returnTo: { route: 'voiceDiary', mainView: 'log' }, toast: vi.fn(), farmId: FARM,
} as VoiceNoteCheckDeps;
const AMOUNTS = ['₹', '400', '४००', '1000', '1,000', '१०००', '१,०००', '700', '७००'];

const openNote = async () => {
    const id = await getDatabase().pendingAiJobs.add(understood());
    render(<WaitingVoiceNotes deps={deps} language="mr" />);
    fireEvent.click(await screen.findByTestId(`voice-note-${id}`));
    return screen.getByTestId('check-save').textContent ?? '';
};

beforeEach(async () => {
    h.role = 'Worker'; h.authorities = [];
    resetWaitingVoiceNotesForTests();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});
afterEach(() => cleanup());

describe('a waiting voice note, checked on a seat without see money', () => {
    it('what was understood shows no amount; the parts stay', async () => {
        const text = await openNote();
        for (const amount of AMOUNTS) expect(text).not.toContain(amount);
        expect(text).toContain('ट्रॅक्टर');
    });
});

describe('the owner\'s seat', () => {
    it('sees the amounts', async () => {
        h.role = 'PrimaryOwner'; h.authorities = [{ name: 'SeeMoney' }];
        expect(await openNote()).toContain('₹');
    });
});
