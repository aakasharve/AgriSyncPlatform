// @vitest-environment jsdom
/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (15 Dec founder check on the PC).
 *
 * The REAL server answer for "Motor खराब असल्यामुळे पाणी देता आलं नाही": the server kept it as the stoppage
 * (disturbance, blockedSegments: irrigation), and the saved screen still showed पाणी in red as "सांगितलं नाही" (not said).
 * He did say it: the water could not be given. A part his stoppage names is "stopped", never "missing".
 */
import { describe, expect, it } from 'vitest';
import { LogFactory } from '../../../../../core/domain/LogFactory';
import type { Clock } from '../../../../../core/domain/services/Clock';
import type { AgriLogResponse, CropProfile, FarmerProfile, LogScope } from '../../../../../types';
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

const day = () => {
    const logs = LogFactory.createFromVoiceResult(job.result as unknown as AgriLogResponse, scope, crops, profile, undefined, undefined, clock);
    return buildDayView(logs, logs, deps);
};

describe('job_45120a50: "Motor खराब असल्यामुळे पाणी देता आलं नाही"', () => {
    it('water is a stopped part, not a part he did not mention', () => {
        const d = day();
        expect(d.stopped).toEqual(['irrigation']);
        expect(d.missing).not.toContain('irrigation');
    });

    it('a part no stoppage names is still asked for', () => {
        const d = day();
        expect(d.missing).toContain('observation');
        expect(d.missing).toContain('planned');
        expect(d.stopped).not.toContain('observation');
    });
});
