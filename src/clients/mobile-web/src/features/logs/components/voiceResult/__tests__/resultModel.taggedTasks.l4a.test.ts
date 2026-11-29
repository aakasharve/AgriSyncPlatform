/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audit 29 Nov, lane L4a (round 2: a bug fix; round 3: CTO ruling, no exception) - a planned item the server tagged
 * `taskWordsMissing` (he never said it) or `saidAsDone` (he said the work was DONE) is hidden everywhere and counted nowhere: no
 * row of ANY kind on the result screen, nothing on the ring, no बदला row, no receipt bucket. The phone never draws a "done" row
 * from a planned item, whether or not a done row exists beside it (the server writes the done-work row for work he said was done).
 * An untagged plan shows and counts exactly as before.
 */
import { describe, expect, it } from 'vitest';
import type { AgriLogResponse, DailyLog } from '../../../../../domain/types/log.types';
import { plannedTaskTagsOf } from '../../../../../core/domain/helpers/plannedTaskTags';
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
const rows = (l: DailyLog) => partEntriesOf(l, 'mr', false).map(e => [e.part, e.id, e.value, e.quote ?? null]);
const ring = (logs: DailyLog[]) => { const s = dayCategoryStates(logs, DAY); return { work: s.work, water: s.water, reminders: s.reminders }; };
const tapIds = (l: DailyLog) => tapRows(l, l, new Set(), 'mr').map(r => r.id);

const INVENTED = task('t-inv', 'सुतळी खरेदी करणे', { taskWordsMissing: true });
const DONE_WATER = task('t-done', 'पाणी देणे', { saidAsDone: true });
const REAL = task('t-real', 'खत टाकणे', { dueHint: 'उद्या' });
const WATER_ROW = { id: 'w1', method: 'Drip', durationHours: 2, sourceText: 'नेहमीप्रमाणे पाणी दिलं', provenanceVerified: true };

describe('an invented task (taskWordsMissing)', () => {
    const l = log({ fullTranscript: 'सुतळीला सव्वाशे रुपये लागले', activityExpenses: [{ id: 'e1', reason: 'सुतळी', totalAmount: 125 }], plannedTasks: [INVENTED] });

    it('shows no row: the expense row is the only row', () => {
        expect(rows(l)).toEqual([['expense', 'e1', 'सुतळी · ₹125', null]]);
        expect(plannedOnce(l).tasks).toEqual([]);
    });

    it('is not counted: no reminder on the ring, no tasks bucket on the receipt, no बदला row', () => {
        expect(ring([l]).reminders).not.toBe('told');
        expect(toldParts([l], DAY).has('planned')).toBe(false);
        expect(buildClosureReceipt(l).buckets).toEqual(['workDone', 'expenses']); // the expense row's own, as before; no 'tasks'
        expect(tapIds(l)).toEqual(['e1']);
    });

    it('alone in a log it shows nothing at all and counts for nothing', () => {
        const only = log({ plannedTasks: [INVENTED] });
        expect(rows(only)).toEqual([]);
        expect(ring([only])).toEqual({ work: 'neutral', water: 'neutral', reminders: 'neutral' });
        expect(buildClosureReceipt(only).buckets).toEqual([]);
        expect(tapIds(only)).toEqual([]);
    });
});

describe('a done task (saidAsDone) is hidden whether or not a done row exists', () => {
    it('beside its water row: the water row alone, counted once as water', () => {
        const l = log({ fullTranscript: 'नेहमीप्रमाणे पाणी दिलं', irrigation: [WATER_ROW], plannedTasks: [DONE_WATER] });
        expect(rows(l)).toEqual([['irrigation', 'w1', '2 तास', 'नेहमीप्रमाणे पाणी दिलं']]);
        expect(ring([l])).toEqual({ work: 'neutral', water: 'told', reminders: 'missed' });
        expect(buildClosureReceipt(l).buckets).toEqual(['workDone', 'irrigation']);
        expect(tapIds(l)).toEqual(['w1']);
    });

    it('with NO done row beside it: still no row of any kind (never a "done" row drawn from a planned item), and nothing counted', () => {
        const l = log({ fullTranscript: 'नेहमीप्रमाणे पाणी दिलं', plannedTasks: [{ ...DONE_WATER, sourceText: 'पाणी दिलं', provenanceVerified: true }] });
        expect(rows(l)).toEqual([]);
        expect(plannedOnce(l).tasks).toEqual([]);
        expect(ring([l])).toEqual({ work: 'neutral', water: 'neutral', reminders: 'neutral' });
        expect(toldParts([l], DAY).size).toBe(0);
        expect(buildClosureReceipt(l).buckets).toEqual([]);
        expect(tapIds(l)).toEqual([]);
    });

    it('beside other work he did (a spray): the spray row alone', () => {
        const l = log({
            fullTranscript: 'आज फवारणी केली आणि पाणी दिलं',
            cropActivities: [{ id: 'c1', title: 'फवारणी', sourceText: 'फवारणी केली', provenanceVerified: true }],
            plannedTasks: [DONE_WATER],
        });
        expect(rows(l)).toEqual([['crop', 'c1', 'फवारणी', 'फवारणी केली']]);
        expect(ring([l])).toEqual({ work: 'told', water: 'neutral', reminders: 'missed' });
    });

    it('only the two tags are carried from the answer onto the saved item - never its quote', () => {
        expect(plannedTaskTagsOf({ title: 'पाणी देणे', saidAsDone: true, sourceText: 'पाणी दिलं', provenanceVerified: true })).toEqual({ saidAsDone: true });
        expect(plannedTaskTagsOf({ title: 'x', taskWordsMissing: true, sourceText: 's' })).toEqual({ taskWordsMissing: true });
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
        expect(tapIds(all)).toEqual(['w1', 't-real']);
    });
});

describe('the parse-shaped bucket rule (an answer before it is a log)', () => {
    const answer = (plannedTasks: unknown[]) => ({
        summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [],
        plannedTasks,
    }) as unknown as AgriLogResponse;

    it('a tagged task alone (invented or done): no bucket; a real plan: as before', () => {
        expect(deriveVisibleBucketsFromParseResult(answer([INVENTED]))).toEqual([]);
        expect(deriveVisibleBucketsFromParseResult(answer([DONE_WATER]))).toEqual([]);
        expect(deriveVisibleBucketsFromParseResult(answer([REAL]))).toEqual(['workDone', 'tasks']);
    });
});
