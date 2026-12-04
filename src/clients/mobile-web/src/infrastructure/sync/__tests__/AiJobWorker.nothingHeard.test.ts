// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — the server answers a recording in which nothing could
 * be heard as a SUCCESSFUL parse (`dayOutcome` IRRELEVANT_INPUT, every part empty, no words). A queued or retried note
 * that gets that answer is never "understood": it is not a draft, its clip is not "parsed", and its sound stays.
 * Irrelevant talk that DOES carry his words keeps the behaviour it had.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { parseVoiceMock, archiveMock } = vi.hoisted(() => ({ parseVoiceMock: vi.fn(), archiveMock: vi.fn() }));

vi.mock('../../voice/VoiceClipRetention', () => ({ archiveToRetainedTierIfConsented: archiveMock }));
vi.mock('../../api/AgriSyncClient', async () => {
    const actual = await vi.importActual<typeof import('../../api/AgriSyncClient')>('../../api/AgriSyncClient');
    return { ...actual, agriSyncClient: { parseVoiceLog: parseVoiceMock, parseTextLog: vi.fn() } };
});
vi.mock('../../storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ userId: 'u', accessToken: 't', expiresAtUtc: '2099-01-01T00:00:00Z' }),
}));
Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });

import { resetDatabase, getDatabase, type VoiceClipCacheRecord } from '../../storage/DexieDatabase';
import { AiJobWorker } from '../AiJobWorker';
import { buildAiDraftForReview, listUnreviewedAiResults } from '../PendingAiResultsReader';
import * as waiting from '../waitingVoiceNotes';
import type { CropProfile } from '../../../types';

const KEY = 'c1111111-1111-4111-8111-111111111111';
const FARM = 'f2222222-2222-4222-8222-222222222222';
const EMPTY_PARTS = { cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [], missingSegments: [] };
/** The server's answer for a recording in which nothing could be heard. */
const SILENT = { success: true, parsedLog: { summary: 'काही ऐकू आलं नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: '', ...EMPTY_PARTS } };
/** Talk that has nothing to do with the farm, but was heard. */
const TALK = { success: true, parsedLog: { summary: 'शेतीचं काम नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: 'आज क्रिकेट छान झालं', ...EMPTY_PARTS } };
const AUDIO = new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'audio/webm' });
const CROPS = [{ id: 'grape', name: 'Grapes', iconName: 'Grapes', plots: [{ id: 'g1', name: 'वरचा' }] }] as unknown as CropProfile[];

async function freshDb() {
    const db = getDatabase();
    try { await db.delete(); } catch { /* first run */ }
    await resetDatabase();
}

const putClip = (status: VoiceClipCacheRecord['status']) => getDatabase().voiceClips.put({
    id: KEY, farmId: FARM, recordedAtUtc: '2026-12-04T08:00:00.000Z', durationMs: 20_000, mimeType: 'audio/webm',
    sizeBytes: AUDIO.size, localBlob: AUDIO, status, retentionPolicy: 'processing_30d', expiresAtUtc: '2027-01-03T08:00:00.000Z',
    createdAt: '2026-12-04T08:00:01.000Z', updatedAt: '2026-12-04T08:00:01.000Z',
} as never);

const baseJob = {
    operationType: 'voice_parse', inputBlob: AUDIO, inputMimeType: 'audio/webm',
    context: { farmId: FARM, userId: 'u', operation: 'voice', plotId: 'g1', scopeCropIds: ['grape'], scopePlotIds: ['g1'], idempotencyKey: KEY, requestPayloadHash: 'h', parseContext: {}, recordedAtUtc: '2026-12-04T08:00:00.000Z' },
    createdAt: '2026-12-04T08:00:01.000Z', updatedAt: '2026-12-04T08:00:01.000Z', retryCount: 0,
};

/** A note recorded offline: a pending job and its queued clip (the rows `enqueueOfflineVoiceJob` writes). */
async function queuedOffline(): Promise<number> {
    const id = await getDatabase().pendingAiJobs.add({ ...baseJob, status: 'pending' } as never);
    await putClip('queued');
    return id as number;
}

const jobRow = async (id: number) => (await getDatabase().pendingAiJobs.get(id))!;
const clipRow = () => getDatabase().voiceClips.get(KEY);

beforeEach(async () => {
    await freshDb();
    parseVoiceMock.mockReset();
    archiveMock.mockReset().mockResolvedValue({ status: 'skipped', clipId: KEY, reason: 'consent_not_granted' });
});

describe('a queued note answered "nothing could be heard"', () => {
    it('is never "understood": its own state, counted apart, no draft to save', async () => {
        const id = await queuedOffline();
        parseVoiceMock.mockResolvedValue(SILENT);

        await AiJobWorker.run();

        expect((await jobRow(id)).status).toBe('completed'); // the answer is final: never asked (and paid for) again
        const notes = await waiting.listWaitingVoiceNotes();
        expect(notes.map(n => n.state)).toEqual(['nothingHeard']);
        expect(waiting.waitingCounts(notes)).toMatchObject({ understood: 0, nothingHeard: 1, total: 1 });
        const [result] = await listUnreviewedAiResults();
        expect(buildAiDraftForReview(result, CROPS)).toBeNull();
        expect(await getDatabase().logs.count()).toBe(0);
        expect(await getDatabase().mutationQueue.count()).toBe(0);
    });

    it('its clip is not "parsed", and the sound stays on the phone', async () => {
        await queuedOffline();
        parseVoiceMock.mockResolvedValue(SILENT);

        await AiJobWorker.run();

        const clip = await clipRow();
        expect(clip?.status).toBe('recorded');
        expect(clip?.localBlob).toBeDefined();
    });

    it('a note the queue had given up on, tried again, lands the same way', async () => {
        const id = await getDatabase().pendingAiJobs.add({ ...baseJob, status: 'failed_permanent', retryCount: 5, lastError: 'network' } as never) as number;
        await putClip('failed');
        parseVoiceMock.mockResolvedValue(SILENT);

        await waiting.retryWaitingVoiceNote(id);
        await AiJobWorker.run();

        expect((await waiting.listWaitingVoiceNotes()).map(n => n.state)).toEqual(['nothingHeard']);
        expect((await clipRow())?.status).toBe('recorded');
    });

    it('answered before this rule (the clip already says "parsed"): read as nothing heard, and the clip is put right', async () => {
        const id = await getDatabase().pendingAiJobs.add({
            ...baseJob, status: 'completed', result: { operationType: 'voice_parse', receivedAtUtc: '2026-12-04T09:00:00.000Z', payload: SILENT },
        } as never) as number;
        await putClip('parsed');

        expect((await waiting.listWaitingVoiceNotes()).map(n => n.state)).toEqual(['nothingHeard']);
        await waiting.settleNothingHeardClips();

        expect((await clipRow())?.status).toBe('recorded');
        expect((await clipRow())?.localBlob).toBeDefined();
        expect((await jobRow(id)).result?.reviewedAtUtc).toBeUndefined(); // still waiting for him: nothing was decided for him
    });
});

describe('irrelevant talk that WAS heard keeps its behaviour', () => {
    it('stays "understood" (opens the not-understood screen with his words) and its clip "parsed"', async () => {
        await queuedOffline();
        parseVoiceMock.mockResolvedValue(TALK);

        await AiJobWorker.run();
        await waiting.settleNothingHeardClips?.();

        expect((await waiting.listWaitingVoiceNotes()).map(n => n.state)).toEqual(['understood']);
        expect((await clipRow())?.status).toBe('parsed');
    });
});
