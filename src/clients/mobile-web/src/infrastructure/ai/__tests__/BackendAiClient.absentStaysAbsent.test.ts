// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D10; doctrine P4) - the phone's one reading of a parse never makes up what the
 * answer left out. The server now omits `dayOutcome`, `confidence` and `referenced_date` when the model gave none; none of
 * them is filled in on the way to the screens. The strict schema fails on EVERY live answer (they all carry `_meta`,
 * `fieldConfidences` and a scalar `confidence`), so the raw "drift" reading is the live one: it adds ids and nothing else.
 *
 * `fixtures/liveAnswers.trimmed.json` holds eight REAL live answers (audit 29 Nov, `cand4-live-final.json`), each kept whole.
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
import { normalizeParsedLog } from '../BackendAiClient.helpers';
import { AgriLogResponseSchema } from '../../../domain/ai/contracts/AgriLogResponseSchema';
import { readReferencedDay } from '../referencedDay';
import type { CropProfile, FarmerProfile, LogScope } from '../../../types';

const SCOPE: LogScope = { selectedCropIds: ['grape'], selectedPlotIds: ['p1'], mode: 'single', applyPolicy: 'broadcast' };
const PROFILE = { activeOperatorId: 'user-1', operators: [] } as unknown as FarmerProfile;
const BUCKETS = ['cropActivities', 'irrigation', 'labour', 'inputs', 'machinery', 'activityExpenses', 'observations', 'plannedTasks'] as const;

type Raw = Record<string, unknown>;
const raw = (name: string): Raw => {
    const found = live.find(a => a.name === name);
    if (!found) throw new Error(`no live answer ${name}`);
    return structuredClone(found.parsedLog) as unknown as Raw;
};
const without = (o: Raw, ...keys: string[]): Raw => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const read = (o: Raw): Raw => normalizeParsedLog(o) as unknown as Raw;
const rowsOf = (o: Raw, bucket: string): Array<Record<string, unknown>> => (Array.isArray(o[bucket]) ? (o[bucket] as Array<Record<string, unknown>>) : []);

describe('D10 - the live answers are read by the raw path, and nothing is dropped or made up', () => {
    it('the strict schema fails on every kept live answer (so the raw reading is the live one)', () => {
        for (const answer of live) {
            expect(AgriLogResponseSchema.safeParse(answer.parsedLog).success, answer.name).toBe(false);
        }
    });

    it.each(live.map(a => a.name))('%s: every row is kept, each with an id, and his stated day outcome is unchanged', name => {
        const before = raw(name);
        const after = read(before);
        for (const bucket of BUCKETS) {
            expect(rowsOf(after, bucket), `${name} ${bucket}`).toHaveLength(rowsOf(before, bucket).length);
            for (const row of rowsOf(after, bucket)) expect(typeof row.id === 'string' && row.id.length > 0, `${name} ${bucket} id`).toBe(true);
        }
        expect(after.dayOutcome).toBe(before.dayOutcome);
        expect(after.fullTranscript).toBe(before.fullTranscript);
    });
});

describe('D10 - absent stays absent through the one reading', () => {
    it('an answer with no dayOutcome has none after it (nothing is defaulted to WORK_RECORDED)', () => {
        const after = read(without(raw('R01_hours_rent_fractions'), 'dayOutcome'));
        expect('dayOutcome' in after).toBe(false);
        expect(rowsOf(after, 'machinery')).toHaveLength(1);
    });

    it('an answer with no referenced_date has none after it, and none is read from it', () => {
        const after = read(raw('R01_hours_rent_fractions'));
        expect('referenced_date' in after).toBe(false);
        expect(readReferencedDay(after, '2026-12-06')).toBeUndefined();
    });

    it('a stated referenced_date survives the reading unchanged, and is the day the screen can offer', () => {
        const said = { ...raw('R03_diesel_litres'), referenced_date: '2026-12-05', referenced_date_confidence: 0.9 };
        const after = read(said);
        expect(after.referenced_date).toBe('2026-12-05');
        expect(readReferencedDay(after, '2026-12-06')).toEqual({ day: '2026-12-05', confidence: 0.9 });
    });

    it('a stated "nothing planned" / "nothing relevant" outcome is carried as said', () => {
        expect(read(raw('O12_check_tomorrow')).dayOutcome).toBe('NO_WORK_PLANNED');
        expect(read(raw('O14_only_went')).dayOutcome).toBe('IRRELEVANT_INPUT');
    });
});

describe('D10 - through BackendAiClient.parseInput', () => {
    let online: ReturnType<typeof vi.spyOn>;
    let context: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        context = vi.spyOn(BackendAiClient.prototype as unknown as { buildContext: () => unknown }, 'buildContext').mockReturnValue({});
        h.parseTextLog.mockReset();
    });
    afterEach(() => { online.mockRestore(); context.mockRestore(); });

    const parse = (answer: object) => {
        h.parseTextLog.mockResolvedValue({ success: true, modelUsed: 'm', promptVersion: 'v', ...answer });
        return new BackendAiClient().parseInput({ type: 'text', content: 'काल फवारणी केली' }, SCOPE, [] as CropProfile[], PROFILE);
    };

    it('an answer that omits dayOutcome reaches the screens without one', async () => {
        const result = await parse({ parsedLog: without(raw('R20_simplest_labour'), 'dayOutcome', 'confidence'), fieldConfidences: {}, suggestedAction: 'review_flagged' });
        expect(result.success).toBe(true);
        expect(result.data && 'dayOutcome' in result.data).toBe(false);
        expect(result.data?.labour).toHaveLength(1);
    });

    it('an answer with no confidence reaches the screens with none (no confidenceScore, no averageScore, never 0)', async () => {
        const answer = without(raw('R01_hours_rent_fractions'), 'confidence');
        expect('confidence' in read(answer)).toBe(false);
        const result = await parse({ parsedLog: answer, fieldConfidences: {} });
        expect(result.success).toBe(true);
        expect(result.provenance && 'confidenceScore' in result.provenance).toBe(false);
        expect(result.confidenceAssessment && 'averageScore' in result.confidenceAssessment).toBe(false);
    });

    it('a stated confidence is passed on as stated', async () => {
        const result = await parse({ parsedLog: raw('R15_founder_T1'), confidence: 0.95, fieldConfidences: {}, suggestedAction: 'auto_confirm' });
        expect(result.provenance?.confidenceScore).toBe(0.95);
        expect(result.confidenceAssessment?.suggestedAction).toBe('auto_confirm');
    });

    it('the suggestion can only be one of the two words the port still carries, never ask_clarification', async () => {
        for (const [sent, carried] of [['auto_confirm', 'auto_confirm'], ['review_flagged', 'manual_review'], ['manual_review', 'manual_review'], ['save_as_draft', 'manual_review'], ['ask_clarification', 'manual_review']] as const) {
            const result = await parse({ parsedLog: raw('R15_founder_T1'), confidence: 0.9, fieldConfidences: {}, suggestedAction: sent });
            expect(result.confidenceAssessment?.suggestedAction, sent).toBe(carried);
        }
    });
});
