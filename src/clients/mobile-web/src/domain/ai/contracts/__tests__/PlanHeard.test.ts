/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (approved schedule drawing v7) — a spoken plan carries the place, the
 * person and how many only as he SAID them: nothing guessed, nothing counted, and a bad value never costs the parse.
 */
import { describe, expect, it } from 'vitest';
import { AgriLogResponseSchema, PlannedTaskDraftSchema } from '../AgriLogResponseSchema';
import { normalizePlanHeard, readPlanHeard } from '../PlanHeard';

const TASK = { title: 'फवारणी', category: 'general', sourceText: 'उद्या फवारणी', systemInterpretation: 'planned' } as const;
const LOG = { summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [] };

describe('heard place, person and headcount on a planned task', () => {
    it('keeps what was said (words trimmed)', () => {
        const parsed = PlannedTaskDraftSchema.parse({ ...TASK, placeWords: ' खालच्या बागेत ', assigneeWords: 'रमेश', headcount: 4 });
        expect(parsed).toMatchObject({ placeWords: 'खालच्या बागेत', assigneeWords: 'रमेश', headcount: 4 });
    });

    it('a server that sends none of them: nothing is added', () => {
        expect(readPlanHeard(PlannedTaskDraftSchema.parse(TASK))).toEqual({});
        expect(normalizePlanHeard({ plannedTasks: [TASK] }).plannedTasks[0]).toBe(TASK);
    });

    it('names are never counted into a headcount', () => {
        expect(readPlanHeard({ ...TASK, assigneeWords: 'रमेश, सुरेश आणि महेश' })).toEqual({ assigneeWords: 'रमेश, सुरेश आणि महेश' });
    });

    it.each([
        ['null', null], ['empty', ''], ['spaces', '   '], ['a number', 7], ['a list', ['रमेश']],
    ])('words that are %s are "not heard", and the task still reads', (_n, bad) => {
        const parsed = PlannedTaskDraftSchema.safeParse({ ...TASK, placeWords: bad, assigneeWords: bad });
        expect(parsed.success).toBe(true);
        expect(readPlanHeard(parsed.data)).toEqual({});
        expect(parsed.data?.placeWords).toBeUndefined();
    });

    it.each([
        ['zero', 0], ['negative', -2], ['a fraction', 2.5], ['words', 'चार'], ['digits as text', '4'], ['null', null],
    ])('a headcount that is %s is "not heard", never repaired', (_n, bad) => {
        const parsed = PlannedTaskDraftSchema.safeParse({ ...TASK, headcount: bad });
        expect(parsed.success).toBe(true);
        expect(parsed.data?.headcount).toBeUndefined();
        expect(readPlanHeard({ ...TASK, headcount: bad })).toEqual({});
    });

    it('a bad value never fails the whole strict parse', () => {
        expect(AgriLogResponseSchema.safeParse({ ...LOG, plannedTasks: [{ ...TASK, headcount: 'चार', placeWords: 3 }] }).success).toBe(true);
    });

    it('the whole-parse reading takes an unusable value off its row and touches nothing else', () => {
        const log = { ...LOG, plannedTasks: [{ ...TASK, extra: 'kept', headcount: '4', placeWords: ' अ ' }, null] };
        expect(normalizePlanHeard(log)).toEqual({ ...LOG, plannedTasks: [{ ...TASK, extra: 'kept', placeWords: 'अ' }, null] });
        expect('headcount' in (normalizePlanHeard(log).plannedTasks[0] as object)).toBe(false);
    });
});
