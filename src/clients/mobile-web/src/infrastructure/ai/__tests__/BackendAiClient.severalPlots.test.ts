// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit A9; founder D-205: one record shown on each plot) — one talk
 * with several plots picked: every picked plot travels with it, and the first one is never named as "the" plot.
 * The server's `plotId` takes one plot only; its parse context takes all of them. Real Dexie (fake-indexeddb).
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
import { getDatabase, resetDatabase } from '../../storage/DexieDatabase';
import type { CropProfile, FarmerProfile, LogScope } from '../../../types';

const CROPS = [
    { id: 'grape', name: 'द्राक्ष', plots: [{ id: 'g1', name: 'अ' }, { id: 'g2', name: 'ब' }, { id: 'g3', name: 'क' }] },
    { id: 'cane', name: 'ऊस', plots: [{ id: 'c1', name: 'ड' }] },
] as unknown as CropProfile[];
const PROFILE = { activeOperatorId: 'user-1', operators: [], motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile;
const SEVERAL: LogScope = { selectedCropIds: ['grape', 'cane'], selectedPlotIds: ['g1', 'g2', 'c1'], mode: 'multi', applyPolicy: 'broadcast' };
const ONE: LogScope = { selectedCropIds: ['grape'], selectedPlotIds: ['g2'], mode: 'single', applyPolicy: 'broadcast' };
const AUDIO = { type: 'audio', data: 'AQID', mimeType: 'audio/webm', inputRawDurationMs: 5_000, idempotencyKey: 'clip-1' } as const;
const TEXT = { type: 'text', content: 'पाणी दिलं' } as const;
const ANSWER = { parsedLog: { summary: '', dayOutcome: 'WORK_RECORDED', inputs: [], cropActivities: [], irrigation: [], labour: [], machinery: [], activityExpenses: [], missingSegments: [] }, confidence: 0.9 };
const EVERY_PICKED_PLOT = [
    expect.objectContaining({ cropId: 'grape', selectedPlotIds: ['g1', 'g2'], selectedPlotNames: ['अ', 'ब'] }),
    expect.objectContaining({ cropId: 'cane', selectedPlotIds: ['c1'], selectedPlotNames: ['ड'] }),
];

const run = (input: Parameters<BackendAiClient['parseInput']>[0], scope: LogScope) =>
    new BackendAiClient().parseInput(input, scope, CROPS, PROFILE);

describe('several plots in one talk', () => {
    let online: ReturnType<typeof vi.spyOn>;
    beforeEach(async () => {
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
        online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        h.parseTextLog.mockReset().mockResolvedValue(ANSWER);
        h.parseVoiceLog.mockReset().mockResolvedValue(ANSWER);
    });
    afterEach(() => { online.mockRestore(); vi.restoreAllMocks(); });

    it('a recording: every picked plot is in the context and no single plot is named', async () => {
        await run(AUDIO, SEVERAL);
        const [, , context, , options] = h.parseVoiceLog.mock.calls[0];
        expect(context.farmContext.selection).toEqual(EVERY_PICKED_PLOT);
        expect(options.plotId).toBeUndefined();
    });

    it('typed words: the same', async () => {
        await run(TEXT, SEVERAL);
        const [, context, , options] = h.parseTextLog.mock.calls[0];
        expect(context.farmContext.selection).toEqual(EVERY_PICKED_PLOT);
        expect(options.plotId).toBeUndefined();
    });

    it('one picked plot is still named, as before', async () => {
        await run(AUDIO, ONE);
        await run(TEXT, ONE);
        expect(h.parseVoiceLog.mock.calls[0][4].plotId).toBe('g2');
        expect(h.parseTextLog.mock.calls[0][3].plotId).toBe('g2');
    });

    it.each([['recording', AUDIO], ['typed words', TEXT]] as const)('%s kept offline: the waiting job names every plot and not the first alone', async (_n, input) => {
        online.mockReturnValue(false);
        await run(input, SEVERAL);
        const [job] = await getDatabase().pendingAiJobs.toArray();
        expect(job.context.plotId).toBeUndefined();
        expect(job.context.scopePlotIds).toEqual(['g1', 'g2', 'c1']);
        expect((job.context.parseContext as { farmContext: { selection: unknown[] } }).farmContext.selection).toEqual(EVERY_PICKED_PLOT);
    });

    it('one plot kept offline: the waiting job names it', async () => {
        online.mockReturnValue(false);
        await run(TEXT, ONE);
        expect((await getDatabase().pendingAiJobs.toArray())[0].context.plotId).toBe('g2');
    });

    it('the recording on the phone names every picked plot; with one plot there is no list', async () => {
        await run(AUDIO, SEVERAL);
        const several = await getDatabase().voiceClips.get('clip-1') as { plotId?: string; plotIds?: string[] };
        expect(several.plotIds).toEqual(['g1', 'g2', 'c1']);
        expect(several.plotId).toBe('g1'); // the one indexed value the plot page reads until it reads the list
        await run(AUDIO, ONE); // the same recording sent again for one plot: no stale list stays
        const one = await getDatabase().voiceClips.get('clip-1') as { plotId?: string; plotIds?: string[] };
        expect(one.plotId).toBe('g2');
        expect(one.plotIds).toBeUndefined();
    });
});
