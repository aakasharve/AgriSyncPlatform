// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — a recording kept offline and then answered "nothing
 * could be heard" on आवाज नोंदी: the top line and its row say that nothing was heard (never "understood"); opening it says
 * the same, with his own recording to listen to and THE mic to speak again — no empty quote, no "जतन करा", no score.
 * Irrelevant talk that carries his words opens as before. Both languages.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../i18n/translations');
    const ctx = () => ({ language: lang.value, setLanguage: () => undefined, t: (k: string) => t(k, lang.value) });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../infrastructure/api/AgriSyncClient', () => ({ agriSyncClient: { getConsent: async () => ({ fullHistoryJournal: true }) } }));

import { getDatabase, resetDatabase, type PendingAiJobRecord } from '../../../../infrastructure/storage/DexieDatabase';
import { listWaitingVoiceNotes, waitingCounts } from '../../../../infrastructure/sync/waitingVoiceNotes';
import { landSpeak, resetSpeakStoreForTests, speakState } from '../../../../core/speak/speakStore';
import { resetPlaybackSwitchForTests } from '../../../logs/components/voiceResult/playbackSwitch';
import { nothingHeardWords } from '../../../voice/components/recorder/recorderWords';
import { checkSaveWords } from '../../../logs/components/checkSave/checkSaveWords';
import CheckSaveScreen from '../../../logs/components/checkSave/CheckSaveScreen';
import { WaitingVoiceNotes, type VoiceNoteCheckDeps } from '../WaitingVoiceNotes';
import { resetWaitingVoiceNotesForTests } from '../useWaitingVoiceNotes';
import { voiceNotesWords } from '../voiceNotesWords';
import type { CropProfile, DailyLog, FarmerProfile } from '../../../../types';

const EMPTY_PARTS = { cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [], missingSegments: [], questionsForUser: [] };
const SILENT = { summary: 'काही ऐकू आलं नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: '', ...EMPTY_PARTS };
const TALK = { summary: 'शेतीचं काम नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: 'आज क्रिकेट छान झालं', ...EMPTY_PARTS };
const WORK = { summary: '', dayOutcome: 'WORK_RECORDED', fullTranscript: 'ठिबकने 2 तास पाणी दिलं', ...EMPTY_PARTS, irrigation: [{ id: 'w', method: 'Drip', durationHours: 2 }] };

const SOUND = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' });
const answered = (parsedLog: unknown, clip = 'clip-silent', at = '2026-12-04T08:00:00.000Z'): Omit<PendingAiJobRecord, 'id'> => ({
    operationType: 'voice_parse', inputBlob: SOUND, inputMimeType: 'audio/webm',
    context: { farmId: 'farm-1', userId: 'u', operation: 'voice', plotId: 'g1', scopeCropIds: ['grape'], scopePlotIds: ['g1'], recordedAtUtc: at, idempotencyKey: clip },
    status: 'completed', createdAt: at, updatedAt: at, retryCount: 0,
    result: { operationType: 'voice_parse', receivedAtUtc: '2026-12-04T09:00:00.000Z', payload: { parsedLog } },
});
const putClip = (id: string) => getDatabase().voiceClips.put({
    id, farmId: 'farm-1', recordedAtUtc: '2026-12-04T08:00:00.000Z', durationMs: 20_000, mimeType: 'audio/webm', sizeBytes: 3, localBlob: SOUND,
    status: 'recorded', retentionPolicy: 'processing_30d', expiresAtUtc: '2027-01-03T08:00:00.000Z', createdAt: '2026-12-04T08:00:00.000Z', updatedAt: '2026-12-04T08:00:00.000Z',
} as never);

const CROPS = [{ id: 'grape', name: 'Grapes', iconName: 'Grapes', plots: [{ id: 'g1', name: 'वरचा' }] }] as unknown as CropProfile[];
const deps = (save: VoiceNoteCheckDeps['save'] = vi.fn(async () => null)): VoiceNoteCheckDeps => ({
    crops: CROPS, profile: { operators: [], activeOperatorId: 'me' } as unknown as FarmerProfile, history: [] as DailyLog[],
    save, returnTo: { route: 'voiceDiary', mainView: 'log' }, toast: vi.fn(),
});

beforeEach(async () => {
    resetWaitingVoiceNotesForTests();
    resetSpeakStoreForTests();
    resetPlaybackSwitchForTests();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});
afterEach(() => { cleanup(); lang.value = 'mr'; vi.restoreAllMocks(); });

describe.each(['mr', 'en'] as const)('आवाज नोंदी — a recording in which nothing could be heard (%s)', language => {
    beforeEach(() => { lang.value = language; });
    const vw = voiceNotesWords(language);
    const heard = nothingHeardWords(language);
    const w = checkSaveWords(language);

    it('the top line and the row say nothing was heard; nothing calls it understood', async () => {
        const id = await getDatabase().pendingAiJobs.add(answered(SILENT));
        await putClip('clip-silent');

        render(<WaitingVoiceNotes deps={deps()} language={language} />);

        const chip = await screen.findByTestId(`voice-note-state-${id}`);
        expect(chip).toHaveTextContent(heard.title);
        expect(chip).not.toHaveTextContent(vw.chipUnderstood);
        const top = screen.getByTestId('voice-notes-top');
        expect(top).toHaveTextContent(vw.topNothingHeard(1));
        expect(top).not.toHaveTextContent(vw.topUnderstoodBody);
        const counts = waitingCounts(await listWaitingVoiceNotes());
        expect(counts.understood).toBe(0);
        expect(vw.rowLine(counts, 'usual')).toBe(vw.topNothingHeard(1));
    });

    it('opening it says nothing was heard, with his recording and the mic: no quote, no save button, no score', async () => {
        const id = await getDatabase().pendingAiJobs.add(answered(SILENT));
        await putClip('clip-silent');
        const save = vi.fn(async () => null);

        render(<WaitingVoiceNotes deps={deps(save)} language={language} />);
        fireEvent.click(await screen.findByTestId(`voice-note-${id}`));

        const opened = screen.getByTestId('voice-note-nothing-heard');
        expect(opened).toHaveTextContent(heard.title);
        await waitFor(() => expect(opened).toHaveTextContent(heard.kept));
        expect(await screen.findByTestId('nothing-heard-play')).toBeInTheDocument();
        expect(screen.getByTestId('nothing-heard-answer-again')).toHaveTextContent(heard.again);
        expect(screen.queryByTestId('check-save')).toBeNull();
        expect(screen.queryByTestId('check-save-button')).toBeNull();
        expect(screen.queryByTestId('check-said')).toBeNull();
        expect(screen.queryByTestId('nu-meter')).toBeNull();
        expect(opened.textContent).not.toMatch(/“\s*”/);
        expect(opened).not.toHaveTextContent(heard.notSent); // it WAS sent: that line would be untrue here
        expect(screen.queryByTestId('nothing-heard-send')).toBeNull();
        expect(save).not.toHaveBeenCalled();
    });

    it('"speak again" opens THE mic on its place; once the new words are saved this one is put down, its sound stays', async () => {
        const id = await getDatabase().pendingAiJobs.add(answered(SILENT));
        await putClip('clip-silent');

        render(<WaitingVoiceNotes deps={deps()} language={language} />);
        fireEvent.click(await screen.findByTestId(`voice-note-${id}`));
        fireEvent.click(screen.getByTestId('nothing-heard-answer-again'));

        expect(speakState().request).toMatchObject({ purpose: 'addToDay', context: { place: { cropId: 'grape', plotId: 'g1' } } });
        await act(async () => { landSpeak({ kind: 'saved', logIds: ['L2'] }); });
        await waitFor(() => expect(screen.queryByTestId(`voice-note-${id}`)).toBeNull());
        expect((await getDatabase().voiceClips.get('clip-silent'))?.localBlob).toBeDefined();
        expect((await getDatabase().voiceClips.get('clip-silent'))?.status).toBe('recorded');
    });

    it('beside an understood one: only the understood one is counted as understood, and the silent one is said', async () => {
        await getDatabase().pendingAiJobs.add(answered(SILENT));
        await getDatabase().pendingAiJobs.add(answered(WORK, 'clip-work', '2026-12-04T08:10:00.000Z'));

        render(<WaitingVoiceNotes deps={deps()} language={language} />);

        const top = await screen.findByTestId('voice-notes-top');
        expect(top).toHaveTextContent(vw.topUnderstood(1));
        expect(top).toHaveTextContent(vw.topNothingHeard(1));
        expect(screen.getAllByText(vw.chipUnderstood)).toHaveLength(1);
    });

    it('irrelevant talk that was heard opens as before: the not-understood screen with his own words', async () => {
        const id = await getDatabase().pendingAiJobs.add(answered(TALK));

        render(<WaitingVoiceNotes deps={deps()} language={language} />);
        const row = await screen.findByTestId(`voice-note-${id}`);
        expect(row).toHaveTextContent(vw.chipUnderstood);
        fireEvent.click(row);

        expect(screen.getByTestId('check-title')).toHaveTextContent(w.titleUnclear);
        expect(screen.getByTestId('check-said')).toHaveTextContent('आज क्रिकेट छान झालं');
        expect(screen.queryByTestId('voice-note-nothing-heard')).toBeNull();
    });
});

describe('the check screen never draws an empty quote', () => {
    it('with no words there is no "you said" box', () => {
        render(<CheckSaveScreen kind="unclear" transcript="" typed={false} understood={{ entries: [], blockers: [] }} placeLabel="" dayLabel="" saving={false} saveFailed={false} kept
            onSayAgain={() => undefined} onType={() => undefined} onPickPlace={() => undefined} onPickDay={() => undefined} onSave={() => undefined} />);
        expect(screen.queryByTestId('check-said')).toBeNull();
    });
});
