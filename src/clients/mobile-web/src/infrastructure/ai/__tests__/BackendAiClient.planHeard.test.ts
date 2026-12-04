// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (approved schedule drawing v7) — what was heard of a spoken plan
 * (place, person, how many) reaches `parseInput`'s answer, by the strict reading and by the raw fallback alike.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ parseTextLog: vi.fn() }));

vi.mock('../BackendAiClient.helpers', async importOriginal => ({
    ...(await importOriginal<typeof import('../BackendAiClient.helpers')>()),
    resolveFarmIdFromCache: async () => 'farm-1',
    resolveUserIdFromSession: () => 'user-1',
}));
vi.mock('../../api/AgriSyncClient', () => ({
    agriSyncClient: { parseTextLog: h.parseTextLog, parseVoiceLog: vi.fn() },
}));

import { BackendAiClient } from '../BackendAiClient';
import type { CropProfile, FarmerProfile, LogScope } from '../../../types';

const SCOPE: LogScope = { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };
const PROFILE = { activeOperatorId: 'user-1', operators: [], motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile;
const LOG = { summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [] };
const TASK = { title: 'फवारणी', category: 'general', sourceText: 'उद्या फवारणी', systemInterpretation: 'planned' };

async function heard(task: object) {
    h.parseTextLog.mockResolvedValue({ parsedLog: { ...LOG, plannedTasks: [task] }, confidence: 0.9 });
    const result = await new BackendAiClient().parseInput({ type: 'text', content: 'उद्या फवारणी' }, SCOPE, [] as CropProfile[], PROFILE);
    return result.data?.plannedTasks?.[0] as unknown as Record<string, unknown>;
}

describe('a spoken plan: what was heard reaches the answer', () => {
    let online: ReturnType<typeof vi.spyOn>;
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => { online.mockRestore(); warn.mockRestore(); });

    it('strict shape: the three arrive; an unusable one is taken off without pushing the parse to the fallback', async () => {
        const row = await heard({ ...TASK, placeWords: 'खालच्या बागेत', assigneeWords: 'रमेश', headcount: 'चार' });
        expect(row).toMatchObject({ placeWords: 'खालच्या बागेत', assigneeWords: 'रमेश' });
        expect('headcount' in row).toBe(false);
        expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('schema drift'), expect.anything());
    });

    it('drifted shape (raw fallback): read the same way', async () => {
        // `category` missing: the strict schema refuses, the raw fallback is used
        const row = await heard({ title: 'फवारणी', sourceText: 'x', placeWords: '  ', assigneeWords: ' रमेश ', headcount: 0 });
        expect(row.assigneeWords).toBe('रमेश');
        expect('placeWords' in row).toBe(false);
        expect('headcount' in row).toBe(false);
        expect(row.id).toEqual(expect.any(String));
    });
});
