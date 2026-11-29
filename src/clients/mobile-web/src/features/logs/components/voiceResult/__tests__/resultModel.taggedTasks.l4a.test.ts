/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audit 29 Nov, lane L4a round 2 (CTO ruling: a bug fix) - a planned item the server tagged `taskWordsMissing` (he never said it) or
 * `saidAsDone` (he said the work was DONE) is never a planned row, on the result screen, the ring, the बदला rows or the receipt's
 * buckets. One exception: work he said was done that NO other row stands for is shown as work DONE (its title, his quote), in the
 * existing row shape - otherwise the sentence would show nothing. An untagged plan shows and counts exactly as before.
 */
import { describe, expect, it } from 'vitest';
import type { AgriLogResponse, DailyLog } from '../../../../../domain/types/log.types';
import { doneOnlyAsTask } from '../../../../../core/domain/helpers/plannedTaskTags';
import { dayCategoryStates } from '../../shramsathi/understandingRing/dayCategoryCoverage';
import { deriveVisibleBucketsFromParseResult } from '../../../services/bucketDerivation';
import { buildClosureReceipt } from '../../../services/closureReceiptProjection';
import { tapRows } from '../../correction/tapEdit';
import { partEntriesOf, plannedOnce, toldParts } from '../resultModel';

const DAY = '2026-11-29';
const task = (id: string, title: string, extra: Record<string, unknown> = {}) =>
    ({ id, title, status: 'pending', priority: 'normal', sourceType: 'ai_extracted', plotId: 'p', createdAt: 'x', ...extra });
const log = (over: Record<string, unknown>): DailyLog => ({
    id: 'L1', date: DAY, cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [],
    ...over,
}) as unknown as DailyLog;
const rows = (l: DailyLog, recording?: DailyLog[]) => partEntriesOf(l, 'mr', false, recording).map(e => [e.part, e.id, e.value, e.quote ?? null]);
const ring = (logs: DailyLog[]) => { const s = dayCategoryStates(logs, DAY); return { work: s.work, water: s.water, reminders: s.reminders }; };

const INVENTED = task('t-inv', 'सुतळी खरेदी करणे', { taskWordsMissing: true });
const DONE_WATER = task('t-done', 'पाणी देणे', { saidAsDone: true, sourceText: 'पाणी दिलं', provenanceVerified: true });
const REAL = task('t-real', 'खत टाकणे', { dueHint: 'उद्या' });
const WATER_ROW = { id: 'w1', method: 'Drip', durationHours: 2, sourceText: 'नेहमीप्रमाणे पाणी दिलं', provenanceVerified: true };

describe('an invented task (taskWordsMissing)', () => {
    const l = log({ fullTranscript: 'सुतळीला सव्वाशे रुपये लागले', activityExpenses: [{ id: 'e1', reason: 'सुतळी', totalAmount: 125 }], plannedTasks: [INVENTED] });

    it('shows no row: the expense row is the only row', () => {
        expect(rows(l)).toEqual([['expense', 'e1', 'सुतळी · ₹125', null]]);
        expect(plannedOnce(l).tasks).toEqual([]);
    });

    it('is not counted: the ring has no reminder told, the receipt no tasks bucket, the बदला screen no row for it', () => {
        expect(ring([l]).reminders).not.toBe('told');
        expect(toldParts([l], DAY).has('planned')).toBe(false);
        expect(buildClosureReceipt(l).buckets).toEqual(['workDone', 'expenses']); // the expense row's own, as before; no 'tasks'
        expect(tapRows(l, l, new Set(), 'mr').map(r => r.id)).toEqual(['e1']);
    });

    it('alone in a log it shows nothing at all, and is never work done', () => {
        const only = log({ plannedTasks: [INVENTED] });
        expect(rows(only)).toEqual([]);
        expect(ring([only])).toEqual({ work: 'neutral', water: 'neutral', reminders: 'neutral' });
        expect(doneOnlyAsTask(only)).toEqual([]);
    });
});

describe('a done task (saidAsDone) beside the row that stands for it', () => {
    const l = log({ fullTranscript: 'नेहमीप्रमाणे पाणी दिलं', irrigation: [WATER_ROW], plannedTasks: [DONE_WATER] });

    it('is not duplicated: the water row alone', () => {
        expect(rows(l)).toEqual([['irrigation', 'w1', '2 तास', 'नेहमीप्रमाणे पाणी दिलं']]);
        expect(doneOnlyAsTask(l)).toEqual([]);
    });

    it('counts once: water told, no work and no reminder from the task', () => {
        expect(ring([l])).toEqual({ work: 'neutral', water: 'told', reminders: 'missed' });
        expect(buildClosureReceipt(l).buckets).toEqual(['workDone', 'irrigation']);
    });

    it('with no quote on the task, any done row stands for it (hidden, never doubled)', () => {
        const bare = log({ irrigation: [WATER_ROW], plannedTasks: [task('t-done', 'पाणी देणे', { saidAsDone: true })] });
        expect(rows(bare)).toEqual([['irrigation', 'w1', '2 तास', null]]);
    });

    it('the row may sit on ANOTHER log of the same recording (he named two plots): still not doubled', () => {
        const primary = log({ id: 'A', fullTranscript: 'नेहमीप्रमाणे पाणी दिलं', plannedTasks: [DONE_WATER] });
        const sibling = log({ id: 'B', irrigation: [WATER_ROW] });
        expect(rows(primary, [primary, sibling])).toEqual([]);
        expect(ring([primary, sibling])).toEqual({ work: 'neutral', water: 'told', reminders: 'missed' });
    });
});

describe('a done task (saidAsDone) that no row stands for', () => {
    const l = log({ fullTranscript: 'नेहमीप्रमाणे पाणी दिलं', plannedTasks: [DONE_WATER] });

    it('is shown as work DONE with its title and his quote - never as planned work', () => {
        expect(rows(l)).toEqual([['crop', 't-done', 'पाणी देणे', 'पाणी दिलं']]);
        expect(plannedOnce(l).tasks).toEqual([]);
    });

    it('counts as work told, not as a reminder', () => {
        expect(ring([l])).toEqual({ work: 'told', water: 'neutral', reminders: 'missed' });
        expect(toldParts([l], DAY).has('crop')).toBe(true);
        expect(toldParts([l], DAY).has('planned')).toBe(false);
        expect(buildClosureReceipt(l).buckets).toEqual(['workDone']);
    });

    it('beside OTHER work he did (a spray), it is still shown: the spray does not stand for the water', () => {
        const mixed = log({
            fullTranscript: 'आज फवारणी केली आणि पाणी दिलं',
            cropActivities: [{ id: 'c1', title: 'फवारणी', sourceText: 'फवारणी केली', provenanceVerified: true }],
            plannedTasks: [DONE_WATER],
        });
        expect(rows(mixed)).toEqual([['crop', 'c1', 'फवारणी', 'फवारणी केली'], ['crop', 't-done', 'पाणी देणे', 'पाणी दिलं']]);
    });

    it('a cancelled one is not work', () => {
        expect(rows(log({ plannedTasks: [{ ...DONE_WATER, status: 'cancelled' }] }))).toEqual([]);
    });
});

describe('an untagged plan shows and counts exactly as before', () => {
    const l = log({ fullTranscript: 'उद्या खत टाकायचं आहे', plannedTasks: [REAL] });

    it('one planned row, the reminder told, the tasks bucket, the बदला row', () => {
        expect(rows(l)).toEqual([['planned', 't-real', 'खत टाकणे', null]]);
        expect(plannedOnce(l).tasks.map(t => t.id)).toEqual(['t-real']);
        expect(ring([l])).toEqual({ work: 'neutral', water: 'neutral', reminders: 'told' });
        expect(buildClosureReceipt(l).buckets).toEqual(['workDone', 'tasks']);
        expect(tapRows(l, l, new Set(), 'mr').map(r => [r.bucket, r.id])).toEqual([['plannedTasks', 't-real']]);
    });

    it('a tag that is false is no tag', () => {
        const same = log({ plannedTasks: [{ ...REAL, saidAsDone: false, taskWordsMissing: false }] });
        expect(rows(same)).toEqual([['planned', 't-real', 'खत टाकणे', null]]);
        expect(ring([same]).reminders).toBe('told');
    });

    it('beside tagged ones: only the real plan is planned work', () => {
        const all = log({ fullTranscript: 'नेहमीप्रमाणे पाणी दिलं उद्या खत टाकायचं आहे', irrigation: [WATER_ROW], plannedTasks: [DONE_WATER, INVENTED, REAL] });
        expect(rows(all)).toEqual([['irrigation', 'w1', '2 तास', 'नेहमीप्रमाणे पाणी दिलं'], ['planned', 't-real', 'खत टाकणे', null]]);
        expect(ring([all])).toEqual({ work: 'neutral', water: 'told', reminders: 'told' });
    });
});

describe('the parse-shaped bucket rule (an answer before it is a log)', () => {
    const answer = (plannedTasks: unknown[], extra: Record<string, unknown> = {}) => ({
        summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [],
        plannedTasks, ...extra,
    }) as unknown as AgriLogResponse;

    it('an invented task alone: no bucket; a real plan: as before', () => {
        expect(deriveVisibleBucketsFromParseResult(answer([INVENTED]))).toEqual([]);
        expect(deriveVisibleBucketsFromParseResult(answer([REAL]))).toEqual(['workDone', 'tasks']);
    });

    it('a done task alone is work done, never a task', () => {
        expect(deriveVisibleBucketsFromParseResult(answer([DONE_WATER]))).toEqual(['workDone']);
    });
});
