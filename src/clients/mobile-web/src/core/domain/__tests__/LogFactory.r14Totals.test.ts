/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (A34p) - GUARD for A3 (a spoken amount is one money line) on the phone.
 *
 * The founder's 10:08 note said "tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले." The server's sorting answer (C0, after A3's
 * MachineCostOnceGuard) carries the tractor as a machinery row WITHOUT a cost and the 1000 once, on its expense line. The phone
 * must turn that into a day of exactly ₹1500: 1000 + 500, never 2500 (the tractor's 1000 counted on both the machine and the
 * expense), and never with a labour cost nobody said. This already holds; it is kept so a later change to LogFactory's sums
 * cannot bring the double count back.
 */
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { LogFactory } from '../LogFactory';
import { normalizeParsedLog } from '../../../infrastructure/ai/BackendAiClient.helpers';
import type { AgriLogResponse, CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../types';
import type { LogProvenance } from '../../../domain/ai/LogProvenance';

const PROFILE = {
    activeOperatorId: 'owner',
    trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false },
    operators: [],
} as unknown as FarmerProfile;
const CROPS = [{
    id: 'crop-cane', name: 'Sugarcane', iconName: 'sugarcane', color: 'green', supportedTasks: [], workflow: [],
    plots: [{ id: 'plot-cane', name: 'ऊस प्लॉट', baseline: { unit: 'Acre' } }],
}] as unknown as CropProfile[];
const PLOT: LogScope = { selectedPlotIds: ['plot-cane'], selectedCropIds: ['crop-cane'], mode: 'single', applyPolicy: 'broadcast' };
const FARM: LogScope = { selectedPlotIds: [], selectedCropIds: ['FARM_GLOBAL'], mode: 'single', applyPolicy: 'broadcast' };
const PROVENANCE: LogProvenance = { source: 'ai', model: 'm', promptVersion: 'legacy-2026-12-14', timestamp: '2026-12-14T04:38:00.000Z' };

/** The money parts of the 10:08 answer as the server sends them after A1a/A3 (R14C0Answer.cs, the stored C0 answer). */
const ANSWER_1008 = (): Record<string, unknown> => ({
    summary: '',
    fullTranscript: '15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं. '
        + 'त्याच्यानंतर नेहमीप्रमाणे पाणी दिलं. आणि tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले. आणि प्रत्येक ओळीला 10 पाट्यात खत गेलं.',
    cropActivities: [{ title: 'सरी काढणे', sourceText: '10 जणांनी सरी काढून घेतल्या' }],
    irrigation: [{ sourceText: 'नेहमीप्रमाणे पाणी दिलं' }],
    labour: [{
        type: 'HIRED', count: 15, sourceText: '15 जण होती',
        parts: [{ id: 'part_1', count: 5, sourceText: '5 जणांनी नाती लावून घेतली' }, { id: 'part_2', count: 10, activity: 'सरी काढणे', sourceText: '10 जणांनी सरी काढून घेतल्या' }],
    }],
    inputs: [{ productName: 'Urea', rawProductName: 'urea', type: 'fertilizer', sourceText: 'urea-चं खत सोडलं' }],
    machinery: [{ type: 'tractor', machineKind: 'tractor', sourceText: 'tractor-चे ₹1000 झाले' }],
    activityExpenses: [
        { reason: 'tractor', totalAmount: 1000, sourceText: 'tractor-चे ₹1000 झाले' },
        { reason: 'चहा पाणी', totalAmount: 500, sourceText: 'चहा पाण्याला ₹500 गेले' },
    ],
    plannedTasks: [],
    missingSegments: [],
});

const save = (scope: LogScope): DailyLog[] =>
    LogFactory.createFromVoiceResult(normalizeParsedLog(ANSWER_1008()) as AgriLogResponse, scope, CROPS, PROFILE, undefined, PROVENANCE);

describe('R14 A34p - the 10:08 note is a day of ₹1500, the tractor counted once', () => {
    it.each([['one plot', PLOT], ['whole farm', FARM]] as const)('%s: the 10:08 answer gives a day total of 1500', (_n, scope) => {
        const logs = save(scope);
        expect(logs).toHaveLength(1);
        const summary = logs[0].financialSummary;
        expect(summary?.grandTotal).toBe(1500);
        expect(summary?.totalActivityExpenses).toBe(1500);
    });

    it('the tractor money is on its expense line only: no machine cost and no labour cost was said', () => {
        const [log] = save(PLOT);
        expect(log.financialSummary?.totalMachineryCost).toBe(0);
        expect(log.financialSummary?.totalLabourCost).toBe(0);
        expect((log.activityExpenses ?? []).map(e => e.totalAmount)).toEqual([1000, 500]);
    });
});
