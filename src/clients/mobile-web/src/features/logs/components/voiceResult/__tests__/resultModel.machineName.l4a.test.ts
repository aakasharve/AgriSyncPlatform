/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audit 29 Nov, lane L4a (finding D14) - a machine row whose `type` is missing, or is not one of the kinds this screen has a name for,
 * used to show NO machine name. The server now keeps `type` to the phone's own kinds and puts the fuller word in `implement` (his word)
 * and `machineKind`. The same line now carries that word; a row with a named `type` reads exactly as before.
 */
import { describe, expect, it } from 'vitest';
import type { DailyLog } from '../../../../../domain/types/log.types';
import { partEntriesOf } from '../resultModel';

const logWith = (machinery: unknown[]): DailyLog => ({
    id: 'log-m', date: '2026-11-29', cropActivities: [], irrigation: [], labour: [], inputs: [], activityExpenses: [], machinery,
}) as unknown as DailyLog;
const values = (machinery: unknown[], language: 'mr' | 'en' = 'mr') => partEntriesOf(logWith(machinery), language).map(e => [e.part, e.value]);

describe('a machine row with a type this screen names is unchanged', () => {
    it('the app name, hours and money, as before - `implement` / `machineKind` beside it change nothing', () => {
        const plain = { id: 'm', type: 'tractor', hoursUsed: 2, rentalCost: 1200, fuelCost: 300 };
        const expected = [['expense', 'ट्रॅक्टर · भाडे खर्च ₹1200 · इंधन खर्च ₹300'], ['machinery', 'ट्रॅक्टर · 2 तास']]; // खर्च sorts first
        expect(values([plain])).toEqual(expected);
        expect(values([{ ...plain, machineKind: 'blower', implement: 'ब्लोअर' }])).toEqual(expected);
        expect(values([{ id: 's', type: 'sprayer', implement: 'हातपंप' }])).toEqual([['machinery', 'फवारणी यंत्र']]);
    });
});

describe('a machine row with no name for its type shows his own word', () => {
    it('no `type`, `implement` पंप: the line reads पंप', () => {
        expect(values([{ id: 'p', implement: 'पंप', hoursUsed: 2, rentalCost: 300 }])).toEqual([
            ['expense', 'पंप · भाडे खर्च ₹300'], ['machinery', 'पंप · 2 तास'],
        ]);
    });

    it('`type` unknown: `implement` first, else `machineKind`', () => {
        expect(values([{ id: 'u1', type: 'unknown', implement: 'रोटाव्हेटर', machineKind: 'rotavator' }])).toEqual([['machinery', 'रोटाव्हेटर']]);
        expect(values([{ id: 'u2', type: 'unknown', machineKind: 'ब्लोअर' }])).toEqual([['machinery', 'ब्लोअर']]);
    });

    it('a `type` outside the six kinds ("blower") is read the same way', () => {
        expect(values([{ id: 'b', type: 'blower', implement: 'ब्लोअर', hoursUsed: 1 }])).toEqual([['machinery', 'ब्लोअर · 1 तास']]);
    });

    it('the language rule holds: an English-only word is not shown in Marathi mode, and is shown in English mode', () => {
        expect(values([{ id: 'k', type: 'unknown', machineKind: 'blower', hoursUsed: 2 }])).toEqual([['machinery', '2 तास']]);
        const english = values([{ id: 'k', type: 'unknown', machineKind: 'blower', hoursUsed: 2 }], 'en');
        expect(english).toHaveLength(1);
        expect(String(english[0][1]).startsWith('blower · 2 ')).toBe(true);
    });

    it('the stand-in kinds "other" / "unknown" are not a name; with no word at all the line is as before', () => {
        expect(values([{ id: 'o', type: 'unknown', machineKind: 'other', hoursUsed: 2 }])).toEqual([['machinery', '2 तास']]);
        expect(String(values([{ id: 'o', type: 'unknown', machineKind: 'other', hoursUsed: 2 }], 'en')[0][1]).startsWith('2 ')).toBe(true);
        expect(values([{ id: 'n', type: 'unknown', hoursUsed: 2 }])).toEqual([['machinery', '2 तास']]);
        expect(values([{ id: 'z', type: 'unknown' }])).toEqual([['machinery', null]]);
    });
});
