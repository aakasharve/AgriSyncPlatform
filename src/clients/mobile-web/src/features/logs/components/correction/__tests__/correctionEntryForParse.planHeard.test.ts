/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half; doctrine P8) - "बदला" sends a planned item's place words, person
 * words and headcount back with the entry, so a change about something else does not drop them; what the answer then carries is what
 * the entry keeps. The phone puts no old value back by itself: whether one still stands is the server's judgement
 * (`CorrectionKeptAmounts`), because the old value may be exactly what he is taking back.
 */
import { describe, expect, it } from 'vitest';
import { correctionEntryForParse } from '../correctionEntryForParse';
import { mergeCorrection, spokenAsLog } from '../correctionModel';
import type { AgriLogResponse, CropProfile, DailyLog, FarmerProfile } from '../../../../../types';

const HEARD = { placeWords: 'G2 मध्ये', assigneeWords: 'मुकादमाला', headcount: 2 };
const saved = {
    id: 'task-1', title: 'ठिबकची लाइन दुरुस्ती', dueHint: 'उद्या', dueDate: '2026-12-06', plotId: 'p1', cropId: 'grapes', priority: 'normal',
    status: 'pending', sourceType: 'ai_extracted', sourceText: 'उद्या G2 मध्ये ठिबकची लाइन', systemInterpretation: 'x', assigneeId: 'person-7',
    createdAt: '2026-12-05T06:00:00.000Z',
};
const entry = (task: Record<string, unknown>): DailyLog => ({
    id: 'log-1', date: '2026-12-05',
    context: { selection: [{ cropId: 'grapes', cropName: 'Grapes', selectedPlotIds: ['p1'], selectedPlotNames: ['G1'] }] },
    dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], observations: [],
    plannedTasks: [task],
} as unknown as DailyLog);

describe('the entry sent with a "बदला" carries what was heard of a plan', () => {
    it('the place words, the person words and the headcount go with the title and the "when" - and still no ids or links', () => {
        expect(correctionEntryForParse(entry({ ...saved, ...HEARD }))).toEqual({
            plannedTasks: [{ title: 'ठिबकची लाइन दुरुस्ती', dueHint: 'उद्या', ...HEARD }],
        });
    });

    it('an item that holds none sends none', () => {
        expect(correctionEntryForParse(entry(saved))).toEqual({ plannedTasks: [{ title: 'ठिबकची लाइन दुरुस्ती', dueHint: 'उद्या' }] });
    });
});

const crops = [{
    id: 'grapes', name: 'Grapes', iconName: 'grapes', color: 'purple',
    plots: [{ id: 'p1', name: 'G1', baseline: { unit: 'Acre' } }], supportedTasks: [], workflow: [],
}] as unknown as CropProfile[];
const profile = { activeOperatorId: 'owner', trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false }, operators: [] } as unknown as FarmerProfile;
const answer = (task: Record<string, unknown>): AgriLogResponse => ({
    summary: '', dayOutcome: 'NO_WORK_PLANNED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [],
    plannedTasks: [{ title: 'ठिबकची लाइन दुरुस्ती', dueHint: 'परवा', category: 'maintenance', sourceText: 's', systemInterpretation: 'i', ...task }], missingSegments: [],
} as unknown as AgriLogResponse);
const changed = (task: Record<string, unknown>) => {
    const log = entry({ ...saved, ...HEARD });
    const draft = answer(task);
    const fresh = spokenAsLog(draft, log, { crops, profile })!;
    return mergeCorrection(log, draft, fresh, undefined, { today: '2026-12-05' }).after.plannedTasks!;
};

describe('the changed entry keeps what the answer carries', () => {
    it('a change of day keeps the three values, on the same item', () => {
        const [task] = changed(HEARD);
        expect(task).toMatchObject({ id: 'task-1', dueHint: 'परवा', ...HEARD });
    });

    it('a new headcount replaces the old one; a value the answer no longer carries is not put back by the phone', () => {
        const [task] = changed({ headcount: 6 });
        expect(task.headcount).toBe(6);
        expect(Object.keys(task)).not.toContain('placeWords');
        expect(Object.keys(task)).not.toContain('assigneeWords');
    });
});
