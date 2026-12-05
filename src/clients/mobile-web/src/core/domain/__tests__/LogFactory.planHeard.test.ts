/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half; doctrine P4, P7, P8) - the place words, the person words and the
 * headcount of a spoken plan (`domain/ai/contracts/PlanHeard`) are kept on the record the phone saves, and so travel in the document
 * the phone sends. Copied only as he said them: nothing is added to an item that has none, and a value of the wrong shape is "not heard".
 */
import { describe, expect, it } from 'vitest';
import { LogFactory } from '../LogFactory';
import type { Clock } from '../services/Clock';
import { buildLogContent } from '../../../features/logs/services/logContentPayload';
import type { AgriLogResponse, CropProfile, FarmerProfile, LogScope, PlannedTask } from '../../../types';

const FIXED_ISO = '2026-12-05T06:00:00.000Z';
const clock: Clock = { now: () => new Date(FIXED_ISO), nowISO: () => FIXED_ISO, nowEpoch: () => new Date(FIXED_ISO).getTime() };
const profile = { activeOperatorId: 'owner', trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false }, operators: [] } as unknown as FarmerProfile;
const crops = [{
    id: 'crop-grapes', name: 'Grapes', iconName: 'grapes', color: 'purple',
    plots: [{ id: 'plot-a', name: 'G2', baseline: { unit: 'Acre' } }, { id: 'plot-b', name: 'G3', baseline: { unit: 'Acre' } }], supportedTasks: [], workflow: [],
}] as unknown as CropProfile[];
const onePlot: LogScope = { selectedPlotIds: ['plot-a'], selectedCropIds: ['crop-grapes'], mode: 'single', applyPolicy: 'broadcast' };
const twoPlots: LogScope = { selectedPlotIds: ['plot-a', 'plot-b'], selectedCropIds: ['crop-grapes'], mode: 'multi', applyPolicy: 'broadcast' };
const wholeFarm: LogScope = { selectedPlotIds: [], selectedCropIds: ['FARM_GLOBAL'], mode: 'single', applyPolicy: 'broadcast' };

const TITLE = 'ठिबकची लाइन दुरुस्ती';
const HEARD = { placeWords: 'G2 मध्ये', assigneeWords: 'मुकादमाला', headcount: 2 };
const voice = (extra: Record<string, unknown>): AgriLogResponse => ({
    summary: '', dayOutcome: 'NO_WORK_PLANNED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [],
    plannedTasks: [{ title: TITLE, dueHint: 'उद्या', category: 'maintenance', sourceText: 's', systemInterpretation: 'i', ...extra }], missingSegments: [],
} as unknown as AgriLogResponse);

const spoken = (scope: LogScope, extra: Record<string, unknown>) => LogFactory.createFromVoiceResult(voice(extra), scope, crops, profile, undefined, undefined, clock, undefined, true);
const planned = (logs: ReturnType<typeof spoken>): PlannedTask[] => logs.flatMap(l => l.plannedTasks ?? []).filter(t => t.title === TITLE);

describe('a spoken plan keeps what was heard on the saved record', () => {
    it.each([['one plot', onePlot], ['two plots', twoPlots], ['the whole farm', wholeFarm]])('%s: the place words, the person words and the headcount, exactly', (_name, scope) => {
        const tasks = planned(spoken(scope, HEARD));
        expect(tasks).toHaveLength(1);
        expect(tasks[0]).toMatchObject(HEARD);
    });

    it('and they are in the document the phone sends', () => {
        const [log] = spoken(onePlot, HEARD);
        expect(buildLogContent(log)?.plannedTasks?.[0]).toMatchObject({ title: TITLE, ...HEARD });
    });

    it('no plot is picked and no labour is made from the words (P7): the record stays on the plot he chose', () => {
        const [log] = spoken(onePlot, { placeWords: 'G3 मध्ये', headcount: 5 });
        expect(log.plannedTasks?.find(t => t.title === TITLE)?.plotId).toBe('plot-a');
        expect(log.labour).toEqual([]);
    });

    it.each([['one plot', onePlot], ['the whole farm', wholeFarm]])('%s: nothing heard adds no key, and a value of the wrong shape is not heard', (_name, scope) => {
        for (const extra of [{}, { placeWords: '   ', assigneeWords: 7, headcount: '2' }, { headcount: 0 }, { headcount: 2.5 }]) {
            const [task] = planned(spoken(scope, extra));
            for (const key of ['placeWords', 'assigneeWords', 'headcount']) expect(Object.keys(task)).not.toContain(key);
        }
    });

    it('the confirm screen (the manual branch) keeps them too', () => {
        const task = { id: 't-1', title: TITLE, plotId: 'plot-a', priority: 'normal', status: 'pending', sourceType: 'ai_extracted', createdAt: FIXED_ISO, ...HEARD } as unknown as PlannedTask;
        for (const scope of [onePlot, wholeFarm]) {
            const logs = LogFactory.createFromManualEntry({ date: '2026-12-05', plannedTasks: [task] }, scope, crops, profile, clock);
            expect(planned(logs)[0]).toMatchObject(HEARD);
        }
    });
});
