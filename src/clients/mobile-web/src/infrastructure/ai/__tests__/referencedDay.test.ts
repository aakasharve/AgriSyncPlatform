/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D11) - "काल फवारलं": the day his words are about is read from the parse only when
 * it is a real past day. Nothing else is ever offered, and nothing here changes a day.
 */
import { describe, expect, it } from 'vitest';
import { readReferencedDay } from '../referencedDay';

const TODAY = '2026-12-06';

describe('D11 - the day to offer', () => {
    it('offers yesterday, with the confidence the model stated', () => {
        expect(readReferencedDay({ referenced_date: '2026-12-05', referenced_date_confidence: 0.9 }, TODAY))
            .toEqual({ day: '2026-12-05', confidence: 0.9 });
    });

    it('offers the day alone when no confidence was stated (none is made up)', () => {
        const read = readReferencedDay({ referenced_date: '2026-12-05' }, TODAY);
        expect(read).toEqual({ day: '2026-12-05' });
        expect(read && 'confidence' in read).toBe(false);
    });

    it('keeps a stated zero, drops one that is not a 0..1 number', () => {
        expect(readReferencedDay({ referenced_date: '2026-12-05', referenced_date_confidence: 0 }, TODAY)).toEqual({ day: '2026-12-05', confidence: 0 });
        for (const bad of [1.4, -0.1, Number.NaN, '0.9', null]) {
            expect(readReferencedDay({ referenced_date: '2026-12-05', referenced_date_confidence: bad }, TODAY)).toEqual({ day: '2026-12-05' });
        }
    });

    it('reads a day further back and a padded one', () => {
        expect(readReferencedDay({ referenced_date: '2026-11-30' }, TODAY)?.day).toBe('2026-11-30');
        expect(readReferencedDay({ referenced_date: ' 2026-12-05 ' }, TODAY)?.day).toBe('2026-12-05');
    });

    it('uses the farm clock when no today is given', () => {
        expect(readReferencedDay({ referenced_date: '2000-01-01' })?.day).toBe('2000-01-01');
        expect(readReferencedDay({ referenced_date: '2999-01-01' })).toBeUndefined();
    });
});

describe('D11 - nothing to offer (do nothing)', () => {
    it.each([
        ['absent', {}],
        ['null', { referenced_date: null }],
        ['a number', { referenced_date: 20261205 }],
        ['empty', { referenced_date: '' }],
        ['his word, not a date', { referenced_date: 'काल' }],
        ['a day-first date', { referenced_date: '05-12-2026' }],
        ['a one-digit day', { referenced_date: '2026-12-5' }],
        ['a month that does not exist', { referenced_date: '2026-13-01' }],
        ['a day that does not exist', { referenced_date: '2026-02-31' }],
        ['today (no change to offer)', { referenced_date: TODAY }],
        ['tomorrow (no future work)', { referenced_date: '2026-12-07' }],
        ['a far future day', { referenced_date: '2027-06-01' }],
    ])('%s', (_label, parse) => {
        expect(readReferencedDay(parse, TODAY)).toBeUndefined();
    });

    it('a parse that is not an object', () => {
        for (const bad of [undefined, null, 'referenced_date', 7, true]) {
            expect(readReferencedDay(bad, TODAY)).toBeUndefined();
        }
    });

    it('a leap day is real only in a leap year', () => {
        expect(readReferencedDay({ referenced_date: '2024-02-29' }, TODAY)?.day).toBe('2024-02-29');
        expect(readReferencedDay({ referenced_date: '2025-02-29' }, TODAY)).toBeUndefined();
    });
});
