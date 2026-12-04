// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (4 Dec) — 'kept' ("जतन झालं ✓") means his own words or recording
 * are ALREADY written on this phone. Offline it is said once the rows are written; for typed words only when they are
 * kept to wait; never when nothing was written. Real Dexie (fake-indexeddb).
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ parseTextLog: vi.fn(), parseVoiceLog: vi.fn() }));

vi.mock('../BackendAiClient.helpers', async importOriginal => ({
    ...(await importOriginal<typeof import('../BackendAiClient.helpers')>()),
    resolveFarmIdFromCache: async () => 'farm-1',
    resolveUserIdFromSession: () => 'user-1',
}));
vi.mock('../../api/AgriSyncClient', () => ({
    agriSyncClient: { parseTextLog: h.parseTextLog, parseVoiceLog: h.parseVoiceLog },
}));

import { BackendAiClient } from '../BackendAiClient';
import { OFFLINE_DAY_REFUSED_MESSAGE, OFFLINE_NOT_KEPT_MESSAGE, OFFLINE_SAVED_MESSAGE, setOfflineVoiceDayProvider, setOfflineVoiceQueueGate } from '../offlineVoiceQueue';
import { ONLINE_KEPT_MESSAGE } from '../../voice/keptForLater';
import { readVoiceJourney, resetVoiceJourneyForTests, subscribeVoiceJourney } from '../../voice/voiceJourneySignal';
import { finishVoiceTiming, markVoice, resetVoiceTimingForTests } from '../../voice/voiceTiming';
import { getDatabase, resetDatabase } from '../../storage/DexieDatabase';
import type { CropProfile, FarmerProfile, LogScope } from '../../../types';

const SCOPE: LogScope = { selectedCropIds: ['grape'], selectedPlotIds: ['p1'], mode: 'single', applyPolicy: 'broadcast' };
const PROFILE = { activeOperatorId: 'user-1', operators: [] } as unknown as FarmerProfile;
const AUDIO = { type: 'audio', data: 'AQID', mimeType: 'audio/webm', inputRawDurationMs: 5_000, idempotencyKey: 'clip-1' } as const;
const TEXT = { type: 'text', content: 'पाणी दिलं' } as const;
const proto = BackendAiClient.prototype as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
const unavailable = (): Error => Object.assign(new Error('unavailable'), { isAxiosError: true, response: { status: 503 } });

const run = (input: Parameters<BackendAiClient['parseInput']>[0]) =>
    new BackendAiClient().parseInput(input, SCOPE, [] as CropProfile[], PROFILE);

/** Records, in order, each finished write and each 'kept' the screen is told. */
function watch(): string[] {
    const order: string[] = [];
    const jobs = getDatabase().pendingAiJobs;
    const addJob = jobs.add.bind(jobs);
    vi.spyOn(jobs, 'add').mockImplementation((async (...a: Parameters<typeof addJob>) => {
        const id = await addJob(...a);
        order.push('job written');
        return id;
    }) as unknown as typeof jobs.add);
    const putClip = proto.persistProcessingVoiceClip;
    vi.spyOn(proto, 'persistProcessingVoiceClip').mockImplementation(async function (this: unknown, ...a: unknown[]) {
        await putClip.apply(this, a);
        order.push(`clip written (${String(a[3])})`);
    });
    subscribeVoiceJourney(() => order.push('kept'));
    return order;
}

describe('"kept" is said only once his own input is written on this phone', () => {
    let online: ReturnType<typeof vi.spyOn>;
    beforeEach(async () => {
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
        resetVoiceJourneyForTests();
        resetVoiceTimingForTests();
        vi.spyOn(proto, 'buildContext' as never).mockReturnValue({} as never);
        online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        h.parseTextLog.mockReset();
        h.parseVoiceLog.mockReset();
    });
    afterEach(() => {
        online.mockRestore(); vi.restoreAllMocks(); resetVoiceJourneyForTests(); resetVoiceTimingForTests();
        setOfflineVoiceQueueGate(() => true); setOfflineVoiceDayProvider(() => undefined);
    });

    it('offline recording: the job and the clip are written first, then "kept" (audio, its length)', async () => {
        const order = watch();
        expect(await run(AUDIO)).toEqual({ success: false, error: OFFLINE_SAVED_MESSAGE });
        expect(order).toEqual(['job written', 'clip written (queued)', 'kept']);
        expect(readVoiceJourney()).toMatchObject({ input: 'audio', durationMs: 5_000, keptAt: expect.any(Number) });
    });

    it('offline typed words: the job carrying his words is written first, then "kept" (text, no length)', async () => {
        const order = watch();
        expect(await run(TEXT)).toEqual({ success: false, error: OFFLINE_SAVED_MESSAGE });
        expect(order).toEqual(['job written', 'kept']);
        expect(readVoiceJourney()).toMatchObject({ input: 'text', keptAt: expect.any(Number) });
        expect(readVoiceJourney()?.durationMs).toBeUndefined();
        expect((await getDatabase().pendingAiJobs.toArray())[0].context.textTranscript).toBe('पाणी दिलं');
    });

    it.each([['recording', AUDIO], ['typed words', TEXT]] as const)('offline %s that could not be written: nothing says "kept"', async (_n, input) => {
        vi.spyOn(getDatabase().pendingAiJobs, 'add').mockRejectedValue(new Error('disk full'));
        expect(await run(input)).toEqual({ success: false, error: 'disk full' });
        expect(readVoiceJourney()).toBeNull();
    });

    it('offline with nothing kept (a correction; a day after today): nothing says "kept"', async () => {
        setOfflineVoiceQueueGate(() => false);
        expect(await run(AUDIO)).toEqual({ success: false, error: OFFLINE_NOT_KEPT_MESSAGE });
        setOfflineVoiceQueueGate(() => true);
        setOfflineVoiceDayProvider(() => '2099-01-01');
        expect(await run(TEXT)).toEqual({ success: false, error: OFFLINE_DAY_REFUSED_MESSAGE });
        expect(readVoiceJourney()).toBeNull();
    });

    it('typed words + a server failure: "kept" only after they are written to wait', async () => {
        online.mockReturnValue(true);
        h.parseTextLog.mockRejectedValue(unavailable());
        const order = watch();
        expect(await run(TEXT)).toEqual({ success: false, error: ONLINE_KEPT_MESSAGE });
        expect(order).toEqual(['job written', 'kept']);
        expect(readVoiceJourney()).toMatchObject({ input: 'text' });
    });

    it('typed words + a server failure that cannot be kept either: nothing says "kept"', async () => {
        online.mockReturnValue(true);
        h.parseTextLog.mockRejectedValue(unavailable());
        vi.spyOn(getDatabase().pendingAiJobs, 'add').mockRejectedValue(new Error('disk full'));
        expect(await run(TEXT)).toEqual({ success: false, error: 'unavailable' });
        expect(readVoiceJourney()).toBeNull();
    });

    it('a recording + a server failure: "kept" once (when its clip was written), not a second time', async () => {
        online.mockReturnValue(true);
        h.parseVoiceLog.mockRejectedValue(unavailable());
        const order = watch();
        expect(await run(AUDIO)).toEqual({ success: false, error: ONLINE_KEPT_MESSAGE });
        expect(order).toEqual(['clip written (parsing)', 'kept', 'job written', 'clip written (queued)']);
    });

    it('a recording kept offline is not timed later, when the waiting job is sent', async () => {
        markVoice('stop');
        await run(AUDIO);
        markVoice('upload-start'); // the queue sends it hours later
        expect(finishVoiceTiming({})).toBeNull();
    });
});
