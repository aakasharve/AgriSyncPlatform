// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) - the server answers a recording in which nothing could
 * be heard as a SUCCESSFUL parse. The online parse writes that clip "recorded", never "parsed": if the app is killed
 * before the screen corrects it, a silent recording is not left marked processed. Real Dexie (fake-indexeddb).
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ parseVoiceLog: vi.fn() }));

vi.mock('../BackendAiClient.helpers', async importOriginal => ({
    ...(await importOriginal<typeof import('../BackendAiClient.helpers')>()),
    resolveFarmIdFromCache: async () => 'farm-1',
    resolveUserIdFromSession: () => 'user-1',
}));
vi.mock('../../api/AgriSyncClient', () => ({
    agriSyncClient: { parseTextLog: vi.fn(), parseVoiceLog: h.parseVoiceLog },
}));

import { BackendAiClient } from '../BackendAiClient';
import { getDatabase, resetDatabase } from '../../storage/DexieDatabase';
import type { CropProfile, FarmerProfile, LogScope } from '../../../types';

const SCOPE: LogScope = { selectedCropIds: ['grape'], selectedPlotIds: ['p1'], mode: 'single', applyPolicy: 'broadcast' };
const PROFILE = { activeOperatorId: 'user-1', operators: [] } as unknown as FarmerProfile;
const AUDIO = { type: 'audio', data: 'AQID', mimeType: 'audio/webm', inputRawDurationMs: 5_000, idempotencyKey: 'clip-1' } as const;

/** The server's parsed log for a recording in which nothing could be heard (`NothingHeardAnswer.cs`). */
const SILENT = {
    summary: 'काही ऐकू आलं नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: '',
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [],
};

const answer = (parsedLog: object) => ({ success: true, parsedLog, confidence: 0.9 });
const client = () => new BackendAiClient();
const run = () => client().parseInput(AUDIO, SCOPE, [] as CropProfile[], PROFILE);
const clipRow = () => getDatabase().voiceClips.get('clip-1');

describe('S7 - an online answer "nothing could be heard" never marks the clip processed', () => {
    /** Every status written on the clip row, in order. */
    let writes: string[];

    beforeEach(async () => {
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        const proto = BackendAiClient.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
        vi.spyOn(proto, 'buildContext').mockReturnValue({});
        writes = [];
        const persist = proto.persistProcessingVoiceClip;
        vi.spyOn(proto, 'persistProcessingVoiceClip').mockImplementation(function (this: unknown, ...a: unknown[]) {
            writes.push(String(a[3]));
            return persist.apply(this, a);
        });
        h.parseVoiceLog.mockReset();
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('writes "recorded", never "parsed", and keeps the sound', async () => {
        h.parseVoiceLog.mockResolvedValue(answer(SILENT));
        expect((await run()).success).toBe(true); // the answer itself still reaches the screen
        expect(writes).toEqual(['parsing', 'recorded']);
        const clip = await clipRow();
        expect(clip?.status).toBe('recorded');
        expect(clip?.localBlob).toBeTruthy();
        expect(clip?.lastError).toBeUndefined();
    });

    it('the same through the streaming entry (audio goes to the batch parse)', async () => {
        h.parseVoiceLog.mockResolvedValue(answer(SILENT));
        const events: string[] = [];
        for await (const event of client().parseInputStream(AUDIO, SCOPE, [] as CropProfile[], PROFILE)) events.push(event.type);
        expect(events).toEqual(['complete']);
        expect(writes).toEqual(['parsing', 'recorded']);
        expect((await clipRow())?.status).toBe('recorded');
    });

    it.each([
        ['irrelevant talk that carries his words', { ...SILENT, fullTranscript: 'आज क्रिकेट छान झालं' }],
        ['an answer with work in it', { ...SILENT, dayOutcome: 'WORK_RECORDED', irrigation: [{ id: 'i1', durationHours: 2 }] }],
    ])('%s is still "parsed"', async (_name, parsedLog) => {
        h.parseVoiceLog.mockResolvedValue(answer(parsedLog));
        expect((await run()).success).toBe(true);
        expect(writes).toEqual(['parsing', 'parsed']);
        expect((await clipRow())?.status).toBe('parsed');
    });
});
