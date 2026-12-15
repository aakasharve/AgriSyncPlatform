// @vitest-environment jsdom
/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (15 Dec founder check on the PC: "1000 रुपये ट्रॅक्टरला गेले is use of
 * machinery").
 *
 * The server now adds the machine he spent money on (MachineFromExpenseGuard): a row with ONLY `type` and his words — no id,
 * no ownership, no hours, no amount. This proves the phone reads that row the way the saved screen reads every row: through
 * the one wire reading (`normalizeParsedLog`), into the log, into the day. यंत्र is then told, and no money is added to it.
 */
import { describe, expect, it } from 'vitest';
import { LogFactory } from '../../../../../core/domain/LogFactory';
import type { Clock } from '../../../../../core/domain/services/Clock';
import { normalizeParsedLog } from '../../../../../infrastructure/ai/BackendAiClient.helpers';
import type { CropProfile, FarmerProfile, LogScope } from '../../../../../types';
import { buildDayView, type WhoDeps } from '../resultModel';
import job from './fixtures/job_45120a50.json';

const AT = '2026-12-15T04:10:48.000Z';
const clock: Clock = { now: () => new Date(AT), nowISO: () => AT, nowEpoch: () => Date.parse(AT) };
const profile = { activeOperatorId: 'owner', trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false }, operators: [] } as unknown as FarmerProfile;
const crops = [{
    id: 'crop-g', name: 'Grapes', iconName: 'grapes', color: 'purple', supportedTasks: [], workflow: [],
    plots: [{ id: 'plot-a', name: 'G1', baseline: { unit: 'Acre' } }],
}] as unknown as CropProfile[];
const scope: LogScope = { selectedPlotIds: ['plot-a'], selectedCropIds: ['crop-g'], mode: 'single', applyPolicy: 'broadcast' };
const deps: WhoDeps = { youIds: new Set(['owner']), nameOf: () => undefined, ownName: 'पुरुषोत्तम', unknownLabel: 'अज्ञात' };

// The real answer, with the one row the server's new rule adds, exactly as the rule writes it.
const withTractor = {
    ...(job.result as Record<string, unknown>),
    machinery: [{ type: 'tractor', sourceText: 'ट्रॅक्टरचे ₹1000 गेले', provenanceVerified: true }],
};

describe('job_45120a50 with the tractor row the server now adds', () => {
    it('the phone reads the row: यंत्र is told, with the tractor and no amount on it', () => {
        const parsed = normalizeParsedLog(withTractor);
        const logs = LogFactory.createFromVoiceResult(parsed, scope, crops, profile, undefined, undefined, clock);
        const d = buildDayView(logs, logs, deps);

        expect(d.byPart.machinery).toHaveLength(1);
        expect(d.missing).not.toContain('machinery');
        const machine = logs.flatMap(l => l.machinery ?? [])[0];
        expect(machine.type).toBe('tractor');
        expect(machine.rentalCost ?? 0).toBe(0);
        expect(machine.fuelCost ?? 0).toBe(0);
    });

    it('without the row (the answer as it was on 15 Dec) यंत्र was asked for as not told', () => {
        const parsed = normalizeParsedLog(job.result);
        const logs = LogFactory.createFromVoiceResult(parsed, scope, crops, profile, undefined, undefined, clock);

        expect(buildDayView(logs, logs, deps).missing).toContain('machinery');
    });
});
