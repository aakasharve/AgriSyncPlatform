// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (review follow-up) — a SPOKEN note sent again as words (his answer to
 * a question joined to it) waits in आवाज नोंदी as a text job that carries its recording's length. It is not something he
 * typed: it is not shown as written, not saved as typed, and not asked about as a written note. A note with no recording
 * length is one he typed, as before. Real Dexie (fake-indexeddb) and the real page.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ farm: null as null | { currentFarmId: string | null; farms: unknown[] } }));
vi.mock('../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../core/session/FarmContext', async (orig) => ({
    ...(await orig<typeof import('../../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => h.farm,
}));

import { getDatabase, resetDatabase, type PendingAiJobRecord } from '../../../../infrastructure/storage/DexieDatabase';
import { resetSpeakStoreForTests } from '../../../../core/speak/speakStore';
import { WaitingVoiceNotes, type VoiceNoteCheckDeps } from '../WaitingVoiceNotes';
import { resetWaitingVoiceNotesForTests } from '../useWaitingVoiceNotes';
import { voiceNotesWords } from '../voiceNotesWords';
import { voiceNoteDraft } from '../voiceNoteDraft';
import type { UnreviewedAiResult } from '../../../../infrastructure/sync/PendingAiResultsReader';
import type { CropProfile, DailyLog, FarmerProfile } from '../../../../types';

const FARM = 'farm-1';
const WORDS = 'ठिबकने पाणी दिलं 2 तास';
const KEPT_AT = '2026-10-30T14:10:01.000Z';
const PARSED = {
    summary: '', dayOutcome: 'WORK_RECORDED', fullTranscript: WORDS,
    cropActivities: [], irrigation: [{ id: 'w', method: 'Drip', durationHours: 2 }], labour: [], inputs: [], machinery: [],
    activityExpenses: [], questionsForUser: [], missingSegments: [],
};
/** The row the queue holds for words sent as text; `lengthMs` = the length of the recording they were spoken in. */
const job = (lengthMs: number | undefined, over: Partial<PendingAiJobRecord> = {}): Omit<PendingAiJobRecord, 'id'> => ({
    operationType: 'voice_parse',
    context: {
        farmId: FARM, userId: 'u', operation: 'text', plotId: 'g1', scopeCropIds: ['grape'], scopePlotIds: ['g1'],
        textTranscript: WORDS, idempotencyKey: 'text-op-key', ...(lengthMs !== undefined && { inputRawDurationMs: lengthMs }),
    },
    status: 'completed', result: { operationType: 'voice_parse', receivedAtUtc: '2026-10-31T09:00:00.000Z', payload: { parsedLog: PARSED } },
    createdAt: KEPT_AT, updatedAt: KEPT_AT, retryCount: 0,
    ...over,
});
const CROPS = [{ id: 'grape', name: 'Grapes', iconName: 'Grapes', plots: [{ id: 'g1', name: 'द्राक्ष G1' }] }] as unknown as CropProfile[];
const deps = (save: VoiceNoteCheckDeps['save']): VoiceNoteCheckDeps => ({
    crops: CROPS, profile: { operators: [], activeOperatorId: 'me' } as unknown as FarmerProfile, history: [] as DailyLog[],
    save, returnTo: { route: 'voiceDiary', mainView: 'log' }, toast: vi.fn(), farmId: FARM,
} as VoiceNoteCheckDeps);
const saved = [{ id: 'L1', date: '2026-10-30', context: { selection: [{ cropId: 'grape', cropName: 'Grapes', selectedPlotIds: ['g1'], selectedPlotNames: ['द्राक्ष G1'] }] } }] as unknown as DailyLog[];

beforeEach(async () => {
    h.farm = { currentFarmId: FARM, farms: [{ farmId: FARM }] };
    resetWaitingVoiceNotesForTests();
    resetSpeakStoreForTests();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); resetSpeakStoreForTests(); });

/** Opens the understood note and saves it; gives back what the save was told about the recording. */
async function openAndSave(id: number) {
    const save = vi.fn(async () => saved);
    render(<WaitingVoiceNotes deps={deps(save)} language="mr" />);
    fireEvent.click(await screen.findByTestId(`voice-note-${id}`));
    const shownAsTyped = screen.queryByTestId('check-said-typed') !== null;
    await act(async () => { fireEvent.click(screen.getByTestId('check-save-button')); });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const how = (save.mock.calls[0] as unknown as [unknown, unknown, { recording: unknown }])[2];
    return { shownAsTyped, recording: how.recording };
}

describe('a spoken note sent again as words, waiting in आवाज नोंदी', () => {
    it('is not shown as written, and is saved as spoken: no "typed", and no recording named under a words request\'s key', async () => {
        const id = await getDatabase().pendingAiJobs.add(job(20_000));

        const { shownAsTyped, recording } = await openAndSave(id as number);

        expect(shownAsTyped).toBe(false);
        expect(recording).toEqual({ recordedAtUtc: KEPT_AT });
    });

    it('its draft says it was not typed', () => {
        expect(voiceNoteDraft({ ...job(20_000), id: 1 } as UnreviewedAiResult, CROPS)).toMatchObject({ typed: false, recording: { recordedAtUtc: KEPT_AT } });
    });

    it('removing it asks about a voice note, not about a note he wrote', async () => {
        const id = await getDatabase().pendingAiJobs.add(job(20_000, { status: 'pending', result: undefined }));
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        render(<WaitingVoiceNotes deps={deps(vi.fn())} language="mr" />);

        fireEvent.click(await screen.findByTestId(`voice-note-remove-${id}`));

        expect(confirm).toHaveBeenCalledWith(voiceNotesWords('mr').removeConfirm);
        await waitFor(async () => expect(await getDatabase().pendingAiJobs.get(id as number)).toBeUndefined());
    });
});

describe('a note he typed (no recording length) is as before', () => {
    it('is shown as written and saved as typed', async () => {
        const id = await getDatabase().pendingAiJobs.add(job(undefined));

        const { shownAsTyped, recording } = await openAndSave(id as number);

        expect(shownAsTyped).toBe(true);
        expect(recording).toEqual({ recordedAtUtc: KEPT_AT, typed: true });
    });

    it('removing it asks about the note he wrote', async () => {
        const id = await getDatabase().pendingAiJobs.add(job(undefined, { status: 'pending', result: undefined }));
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        render(<WaitingVoiceNotes deps={deps(vi.fn())} language="mr" />);

        fireEvent.click(await screen.findByTestId(`voice-note-remove-${id}`));

        expect(confirm).toHaveBeenCalledWith(voiceNotesWords('mr').removeConfirmTyped);
    });
});
