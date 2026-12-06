// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (D10 + D13; doctrine P4) — the parse result carries a confidence only when the server stated one (no
 * `|| 0`), and the server's suggestion word as sent (`serverSuggestedAction`), so the save gate can read all four words.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import live from './fixtures/liveAnswers.trimmed.json';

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

const SCOPE: LogScope = { selectedCropIds: ['grape'], selectedPlotIds: ['p1'], mode: 'single', applyPolicy: 'broadcast' };
const PROFILE = { activeOperatorId: 'user-1', operators: [] } as unknown as FarmerProfile;
const answer = () => structuredClone(live.find(a => a.name === 'R15_founder_T1')!.parsedLog) as unknown as Record<string, unknown>;

describe('plr-d10-ai-s6 — stated only', () => {
    let online: ReturnType<typeof vi.spyOn>;
    let context: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        context = vi.spyOn(BackendAiClient.prototype as unknown as { buildContext: () => unknown }, 'buildContext').mockReturnValue({});
        h.parseTextLog.mockReset();
    });
    afterEach(() => { online.mockRestore(); context.mockRestore(); });

    const parse = (extra: object) => {
        h.parseTextLog.mockResolvedValue({ success: true, modelUsed: 'm', promptVersion: 'v', parsedLog: answer(), fieldConfidences: {}, ...extra });
        return new BackendAiClient().parseInput({ type: 'text', content: 'फवारणी केली' }, SCOPE, [] as CropProfile[], PROFILE);
    };

    it('no confidence from the server: none on the provenance, none on the assessment (never 0)', async () => {
        const result = await parse({});
        expect(result.success).toBe(true);
        expect(result.provenance && 'confidenceScore' in result.provenance).toBe(false);
        expect(result.confidenceAssessment && 'averageScore' in result.confidenceAssessment).toBe(false);
    });

    it('a stated confidence is carried exactly, 0 included', async () => {
        expect((await parse({ confidence: 0.95 })).provenance?.confidenceScore).toBe(0.95);
        expect((await parse({ confidence: 0 })).confidenceAssessment?.averageScore).toBe(0);
    });

    it('a confidence that is not a number is not carried', async () => {
        const result = await parse({ confidence: 'high' });
        expect(result.provenance && 'confidenceScore' in result.provenance).toBe(false);
    });

    it('the suggestion word is carried as sent, and absent when none was sent', async () => {
        for (const word of ['auto_confirm', 'review_flagged', 'manual_review', 'save_as_draft']) {
            expect((await parse({ suggestedAction: word })).serverSuggestedAction).toBe(word);
        }
        expect('serverSuggestedAction' in (await parse({}))).toBe(false);
    });
});
