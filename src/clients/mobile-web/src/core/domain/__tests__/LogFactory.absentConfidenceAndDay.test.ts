// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D10; doctrine P4) — an answer with NO confidence and NO day outcome flows
 * through parse -> (auto-save check) -> save (LogFactory) -> receipt without a number or a day outcome being invented:
 *   - the saved log's `dayOutcome` is `null` ("he did not say"), never WORK_RECORDED, never a disturbance;
 *   - its provenance carries no confidence; the DFES reader reads that as "no opinion";
 *   - scoring: a log WITH work scores exactly as before; a log with NO work and no stated outcome is UNKNOWN (not scored as a
 *     worked day by an invented WORK_RECORDED);
 *   - the receipt shows exactly what it showed for the same log before (buckets, rows, totals);
 *   - an expense line keeps the quantity and unit the model gave and gets none it did not give.
 * A present confidence and a stated day outcome behave as before.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { LogFactory } from '../LogFactory';
import { projectLogForScoring } from '../helpers/log-factory-helpers';
import { normalizeParsedLog } from '../../../infrastructure/ai/BackendAiClient.helpers';
import { isAutoSavableVoiceDraft } from '../../../app/helpers/autoSavedVoiceLog';
import { buildClosureReceipt } from '../../../features/logs/services/closureReceiptProjection';
import { scoreVlog } from '../../../features/logs/services/scoreVlog';
import { readParseConfidence } from '../../../features/logs/services/dfesQuestionEngine';
import type { AgriLogResponse, CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../types';
import type { LogProvenance } from '../../../domain/ai/LogProvenance';

const PROFILE = {
    activeOperatorId: 'owner',
    trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false },
    operators: [],
} as unknown as FarmerProfile;
const CROPS = [{
    id: 'crop-grapes', name: 'Grapes', iconName: 'grapes', color: 'purple', supportedTasks: [], workflow: [],
    plots: [{ id: 'plot-a', name: 'Plot A', baseline: { unit: 'Acre' } }],
}] as unknown as CropProfile[];
const PLOT_A: LogScope = { selectedPlotIds: ['plot-a'], selectedCropIds: ['crop-grapes'], mode: 'single', applyPolicy: 'broadcast' };
const FARM: LogScope = { selectedPlotIds: [], selectedCropIds: ['FARM_GLOBAL'], mode: 'single', applyPolicy: 'broadcast' };

/** A raw server answer as it now arrives: no `dayOutcome`, no `confidence` (P4: the server no longer makes them up). */
const rawAnswer = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    summary: '',
    fullTranscript: 'आज फवारणी केली, 2 मजूर, खत 2 पोती आणलं',
    cropActivities: [{ title: 'फवारणी', status: 'completed' }],
    irrigation: [], labour: [], inputs: [], machinery: [], missingSegments: [],
    activityExpenses: [{
        reason: 'खत',
        totalAmount: 1200,
        items: [{ id: 'i1', name: 'खत', qty: 2, unit: 'पोती' }, { id: 'i2', name: 'वाहतूक', total: 200 }],
    }],
    ...extra,
});
/** What the parse result's provenance now is when the server stated no confidence. */
const NO_CONFIDENCE: LogProvenance = { source: 'ai', model: 'm', promptVersion: 'v', timestamp: '2026-12-06T05:00:00.000Z' };

const parse = (raw: Record<string, unknown>): AgriLogResponse => normalizeParsedLog(raw);
const save = (draft: AgriLogResponse, scope: LogScope = PLOT_A, provenance: LogProvenance = NO_CONFIDENCE): DailyLog[] =>
    LogFactory.createFromVoiceResult(draft, scope, CROPS, PROFILE, undefined, provenance);

describe('D10 — no confidence, no day outcome: nothing is invented from parse to receipt', () => {
    it('the parse keeps both absent, and it is still a parse the auto-save takes (absent never blocks a save)', () => {
        const draft = parse(rawAnswer());
        expect('dayOutcome' in draft).toBe(false);
        expect('confidence' in draft).toBe(false);
        expect(isAutoSavableVoiceDraft(draft)).toBe(true);
    });

    it.each([['one plot', PLOT_A], ['whole farm', FARM]] as const)('%s: the saved log says "not said" (null), never WORK_RECORDED or a disturbance', (_n, scope) => {
        const logs = save(parse(rawAnswer()), scope);
        expect(logs.length).toBeGreaterThan(0);
        for (const log of logs) {
            expect(log.dayOutcome).toBeNull();
            expect(log.meta?.provenance && 'confidenceScore' in log.meta.provenance).toBe(false);
            expect(readParseConfidence({ parseConfidence: log.meta?.provenance?.confidenceScore, parsedByModel: log.meta?.provenance?.source === 'ai' }))
                .toEqual({ kind: 'noOpinion' });
        }
    });

    it('scoring: with work the log scores exactly as the same log with a stated WORK_RECORDED', () => {
        const [log] = save(parse(rawAnswer()));
        const stated = { ...log, dayOutcome: 'WORK_RECORDED' as const };
        expect(projectLogForScoring(log).dayOutcome).toBeUndefined();
        expect(scoreVlog(projectLogForScoring(log))).toEqual(scoreVlog(projectLogForScoring(stated)));
        expect(log.understanding?.outcome).toBe('SCORED');
    });

    it('scoring: NO work and no stated outcome is UNKNOWN (null score), not a scored worked day', () => {
        const [log] = save(parse(rawAnswer({ cropActivities: [], activityExpenses: [], observations: [{ textRaw: 'पानांवर डाग' }] })));
        expect(log.dayOutcome).toBeNull();
        expect(log.understanding).toMatchObject({ outcome: 'UNKNOWN', score: null });
        expect(scoreVlog(projectLogForScoring(log))).toMatchObject({ outcome: 'UNKNOWN', score: null });
    });

    it('the receipt shows exactly what it showed for the same log before (no new words, nothing invented)', () => {
        const [log] = save(parse(rawAnswer()));
        const asBefore = buildClosureReceipt({ ...log, dayOutcome: 'WORK_RECORDED' });
        const now = buildClosureReceipt(log);
        expect(now.buckets).toEqual(asBefore.buckets);
        expect(now.workDone).toEqual(asBefore.workDone);
        expect(now.totals).toEqual(asBefore.totals);
    });

    it('an expense line keeps the model\'s quantity and unit, and gets none it did not give', () => {
        const [log] = save(parse(rawAnswer()));
        const items = log.activityExpenses?.[0]?.items ?? [];
        expect(items[0]).toMatchObject({ name: 'खत', qty: 2, unit: 'पोती' });
        expect(items[1]).toMatchObject({ name: 'वाहतूक', total: 200 });
        expect('qty' in items[1]).toBe(false);
        expect('unit' in items[1]).toBe(false);
    });
});

describe('D10 — a present confidence and a stated day outcome behave as before', () => {
    it('a stated confidence is on the provenance exactly, and read as stated', () => {
        const [log] = save(parse(rawAnswer({ dayOutcome: 'WORK_RECORDED' })), PLOT_A, { ...NO_CONFIDENCE, confidenceScore: 0.91 });
        expect(log.meta?.provenance?.confidenceScore).toBe(0.91);
        expect(readParseConfidence({ parseConfidence: 0.91, parsedByModel: true })).toEqual({ kind: 'stated', score: 0.91 });
    });

    it.each(['WORK_RECORDED', 'DISTURBANCE_RECORDED', 'NO_WORK_PLANNED'] as const)('a stated %s is saved as said', outcome => {
        const [log] = save(parse(rawAnswer({ dayOutcome: outcome })));
        expect(log.dayOutcome).toBe(outcome);
    });
});
