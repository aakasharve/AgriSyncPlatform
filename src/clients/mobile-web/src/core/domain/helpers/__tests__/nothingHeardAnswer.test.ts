/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — which answer means "nothing could be heard": the
 * irrelevant-input outcome with no words AND nothing in any part of the record. Anything less is not that answer, so real
 * work, talk that was heard and a day with a disturbance keep the roads they had.
 */
import { describe, expect, it } from 'vitest';
import { isNothingHeardAnswer } from '../nothingHeardAnswer';

const PARTS = ['cropActivities', 'irrigation', 'labour', 'inputs', 'machinery', 'activityExpenses', 'observations', 'plannedTasks'] as const;
const empty = Object.fromEntries(PARTS.map(p => [p, []]));
const SILENT = { summary: 'काही ऐकू आलं नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: '', ...empty };

describe('isNothingHeardAnswer', () => {
    it('the outcome, no words and nothing in any part: nothing was heard', () => {
        expect(isNothingHeardAnswer(SILENT)).toBe(true);
        expect(isNothingHeardAnswer({ ...SILENT, fullTranscript: '   ' })).toBe(true);
        expect(isNothingHeardAnswer({ dayOutcome: 'IRRELEVANT_INPUT' })).toBe(true); // parts left out are empty parts
    });

    it('words that were heard (or typed by him) are not "nothing heard"', () => {
        expect(isNothingHeardAnswer({ ...SILENT, fullTranscript: 'आज क्रिकेट छान झालं' })).toBe(false);
        expect(isNothingHeardAnswer(SILENT, 'क्रिकेट')).toBe(false);
    });

    it.each(PARTS)('anything in "%s" is something', part => {
        expect(isNothingHeardAnswer({ ...SILENT, [part]: [{ id: 'x' }] })).toBe(false);
    });

    it('a disturbance is something', () => {
        expect(isNothingHeardAnswer({ ...SILENT, disturbance: { reason: 'पाऊस' } })).toBe(false);
    });

    it('any other outcome, and no answer at all, are not this answer', () => {
        expect(isNothingHeardAnswer({ ...SILENT, dayOutcome: 'NO_WORK_PLANNED' })).toBe(false);
        expect(isNothingHeardAnswer({ ...SILENT, dayOutcome: undefined })).toBe(false);
        expect(isNothingHeardAnswer(null)).toBe(false);
        expect(isNothingHeardAnswer(undefined)).toBe(false);
        expect(isNothingHeardAnswer('IRRELEVANT_INPUT')).toBe(false);
    });
});
