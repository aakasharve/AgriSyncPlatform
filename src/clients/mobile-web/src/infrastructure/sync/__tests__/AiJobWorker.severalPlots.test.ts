// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — D-205: one record is on EACH plot he picked. A queued note that
 * covers several plots is never sent to the parse as if it were about one of them: the single `plotId` goes only when the
 * job's picked plots are at most one.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { voiceMock, textMock, archiveMock } = vi.hoisted(() => ({ voiceMock: vi.fn(), textMock: vi.fn(), archiveMock: vi.fn() }));

vi.mock('../../voice/VoiceClipRetention', () => ({ archiveToRetainedTierIfConsented: archiveMock }));
vi.mock('../../api/AgriSyncClient', async () => {
    const actual = await vi.importActual<typeof import('../../api/AgriSyncClient')>('../../api/AgriSyncClient');
    return { ...actual, agriSyncClient: { parseVoiceLog: voiceMock, parseTextLog: textMock } };
});
vi.mock('../../storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ userId: 'u', accessToken: 't', expiresAtUtc: '2099-01-01T00:00:00Z' }),
}));
Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });

import { getDatabase, resetDatabase } from '../../storage/DexieDatabase';
import { AiJobWorker } from '../AiJobWorker';

const FARM = 'f2222222-2222-4222-8222-222222222222';
const ANSWER = { success: true, parsedLog: { summary: 'x', dayOutcome: 'WORK_RECORDED', fullTranscript: 'पाणी दिलं', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [] } };

/** A queued note as an older build could have written it: the first plot as `plotId`, and every picked plot beside it. */
const job = (operation: 'voice' | 'text', scopePlotIds: string[] | undefined, key: string) => ({
    operationType: 'voice_parse',
    ...(operation === 'voice' ? { inputBlob: new Blob([new Uint8Array([1])], { type: 'audio/webm' }), inputMimeType: 'audio/webm' } : {}),
    context: {
        farmId: FARM, userId: 'u', operation, plotId: 'g1', ...(scopePlotIds && { scopePlotIds }), idempotencyKey: key, requestPayloadHash: 'h', parseContext: {},
        ...(operation === 'text' && { textTranscript: 'पाणी दिलं' }),
    },
    status: 'pending', createdAt: '2026-12-05T08:00:01.000Z', updatedAt: '2026-12-05T08:00:01.000Z', retryCount: 0,
});

const sentPlot = (mock: typeof voiceMock, optionsAt: number) => mock.mock.calls.map(c => (c[optionsAt] as { plotId?: string }).plotId);

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    voiceMock.mockReset().mockResolvedValue(ANSWER);
    textMock.mockReset().mockResolvedValue(ANSWER);
    archiveMock.mockReset().mockResolvedValue({ status: 'skipped', clipId: 'k', reason: 'consent_not_granted' });
});

describe.each([['voice', () => voiceMock, 4], ['text', () => textMock, 3]] as const)('a queued %s note', (operation, mockOf, optionsAt) => {
    it.each([
        ['several picked plots', ['g1', 'g2'], undefined],
        ['one picked plot', ['g1'], 'g1'],
        ['a job that does not say which were picked (older build)', undefined, 'g1'],
    ] as const)('%s: plotId is %j', async (_name, scopePlotIds, expected) => {
        await getDatabase().pendingAiJobs.add(job(operation, scopePlotIds ? [...scopePlotIds] : undefined, `k-${operation}`) as never);

        await AiJobWorker.run();

        expect(mockOf()).toHaveBeenCalledTimes(1);
        expect(sentPlot(mockOf(), optionsAt)).toEqual([expected]);
    });
});
