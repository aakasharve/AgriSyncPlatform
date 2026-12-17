/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R15 (founder PC test 16 Dec 2026, job 1c22ea63: "the same entry counted twice"). His one sentence "Motor खराब झाल्यामुळे पाणी
 * देता आलं नाही" was stored as the day's stoppage AND as an "issue" note beside it. Every screen that lists a record's stoppages
 * (आजचा आढावा, the plot's day card, the check-and-save screen) showed the same words twice. A stoppage is listed once per
 * wording; a different wording is still its own line, and the water that could not be given keeps its own "पाणी · …" line.
 */
import { describe, expect, it } from 'vitest';
import type { DailyLog } from '../../../../../domain/types/log.types';
import { blockersOf } from '../resultModel';

const MOTOR = 'Motor खराब झाल्यामुळे पाणी देता आलं नाही';
const logWith = (extra: Partial<DailyLog>): DailyLog => ({
    id: 'log-b', date: '2026-12-16', fullTranscript: `आज माती लावून घेतली. ${MOTOR}.`,
    cropActivities: [], irrigation: [], labour: [], inputs: [], activityExpenses: [], machinery: [], ...extra,
}) as unknown as DailyLog;

describe('a stoppage is listed once per wording', () => {
    it('the day stoppage and an "issue" note in the same words: one line', () => {
        const log = logWith({
            disturbance: { scope: 'FULL_DAY', group: 'MACHINERY', reason: MOTOR, sourceText: MOTOR } as unknown as DailyLog['disturbance'],
            observations: [{ id: 'o1', noteType: 'issue', textRaw: MOTOR, sourceText: MOTOR }] as unknown as DailyLog['observations'],
        });
        expect(blockersOf(log).map(b => b.value)).toEqual([MOTOR]);
    });

    it('a different wording is still its own line', () => {
        const log = logWith({
            disturbance: { scope: 'FULL_DAY', group: 'MACHINERY', reason: MOTOR, sourceText: MOTOR } as unknown as DailyLog['disturbance'],
            observations: [{ id: 'o1', noteType: 'issue', textRaw: 'लाईट नव्हती' }] as unknown as DailyLog['observations'],
        });
        expect(blockersOf(log).map(b => b.value)).toEqual([MOTOR, 'लाईट नव्हती']);
    });
});
