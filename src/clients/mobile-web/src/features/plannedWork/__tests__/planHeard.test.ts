/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-approved-spec-2026-11-23 ("A spoken plan becomes a job card that separates what was heard from what is
 * missing") - the day of a spoken plan is called heard only when his own words really held it. Pure.
 */
import { describe, expect, it } from 'vitest';
import { daySaid, planRowMark } from '../planHeard';

const ON = (plannedDate: string) => ({ plannedDate });
const WEEK = { looseWhen: 'Week' as const };
const MONTH = { looseWhen: 'Month' as const };

describe('daySaid: a dated day', () => {
    it('is heard when the cue is in his words, in either script of digits, with the usual Marathi endings', () => {
        expect(daySaid('उद्या ऊसाला युरिया टाकायचा', 'उद्या', ON('2026-11-09'))).toBe(true);
        expect(daySaid('८ दिवसांनी फवारणी', '8 दिवसांनी', ON('2026-11-16'))).toBe(true);
        expect(daySaid('सोमवारी फवारणी करू.', 'सोमवार', ON('2026-11-09'))).toBe(true);
        expect(daySaid('उद्याच पाणी सोडा', 'उद्या', ON('2026-11-09'))).toBe(true);
        expect(daySaid('Spray it Tomorrow, early', 'tomorrow', ON('2026-11-09'))).toBe(true);
    });

    it('is not heard when his words do not hold the cue', () => {
        expect(daySaid('ऊसाला युरिया टाकायचा', 'उद्या', ON('2026-11-09'))).toBe(false);
        expect(daySaid('', 'उद्या', ON('2026-11-09'))).toBe(false);
        expect(daySaid('3 दिवसांनी फवारणी', '4 दिवसांनी', ON('2026-11-12'))).toBe(false);
    });

    it('is not heard inside another word (आजारी is not आज)', () => {
        expect(daySaid('आजारी झाडांवर फवारणी', 'आज', ON('2026-11-08'))).toBe(false);
    });

    it('a past day or a repeat is not the day that was filled', () => {
        expect(daySaid('3 दिवसांपूर्वी फवारणी झाली', '3 दिवसांपूर्वी', ON('2026-11-11'))).toBe(false);
        expect(daySaid('दर 3 दिवसांनी पाणी', '3 दिवसांनी', ON('2026-11-11'))).toBe(false);
    });
});

describe('daySaid: this week / this month', () => {
    it('is heard only when he said THIS week or THIS month', () => {
        expect(daySaid('या आठवड्यात छाटणी करायची', 'या आठवड्यात', WEEK)).toBe(true);
        expect(daySaid('ह्या महिन्यात खत', 'महिन्यात', MONTH)).toBe(true);
        expect(daySaid('prune this week', 'this week', WEEK)).toBe(true);
    });

    it('next week, two weeks or a bare "week" is not heard as this week', () => {
        expect(daySaid('पुढच्या आठवड्यात छाटणी', 'पुढच्या आठवड्यात', WEEK)).toBe(false);
        expect(daySaid('दोन आठवड्यात छाटणी', 'आठवड्यात', WEEK)).toBe(false);
        expect(daySaid('prune next week', 'next week', WEEK)).toBe(false);
        expect(daySaid('पुढच्या महिन्यात खत', 'पुढच्या महिन्यात', MONTH)).toBe(false);
    });
});

describe('planRowMark', () => {
    it('heard wins; a missing value asks to be said; a value filled by hand can be changed', () => {
        expect(planRowMark(true, true)).toBe('heard');
        expect(planRowMark(false, false)).toBe('say');
        expect(planRowMark(true, false)).toBe('change');
    });
});
