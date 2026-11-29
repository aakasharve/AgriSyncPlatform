/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audit 29 Nov, lane L4a round 3 (review M4, M5) - ONE rule for a machine's own word (`saidMachineWord`), read by every screen that
 * names a machine: the result screen (`resultModel`), the बदला rows (`tapEdit`), the day summary (`dayWorkSummary`) and the
 * work-done list (`workDoneProjection`). So English "blower" cannot show in Marathi mode on one screen and not on another, and a
 * row with no word reads exactly as it did before (P11).
 */
import { describe, expect, it } from 'vitest';
import type { DailyLog, LedgerDefaults } from '../../../types';
import { generateDayWorkSummary } from '../../../features/analysis/dayWorkSummary';
import { itemText } from '../../../features/logs/components/correction/tapEdit';
import { partEntriesOf } from '../../../features/logs/components/voiceResult/resultModel';
import { buildWorkDoneProjection } from '../../../features/logs/services/workDoneProjection';
import { namesNoMachine, saidMachineWord } from '../machineWord';

describe('the one rule', () => {
    it('his word first, else the fuller kind', () => {
        expect(saidMachineWord({ implement: 'पंप', machineKind: 'sprayer' }, 'mr')).toBe('पंप');
        expect(saidMachineWord({ machineKind: 'ब्लोअर' }, 'mr')).toBe('ब्लोअर');
        expect(saidMachineWord({ implement: '  रोटाव्हेटर ' }, 'mr')).toBe('रोटाव्हेटर');
    });

    it('Marathi mode: a word with no Marathi in it is not shown; English mode: shown as said', () => {
        expect(saidMachineWord({ implement: 'blower' }, 'mr')).toBe('');
        expect(saidMachineWord({ machineKind: 'blower' }, 'mr')).toBe('');
        expect(saidMachineWord({ implement: 'blower' }, 'en')).toBe('blower');
        expect(saidMachineWord({ machineKind: 'blower' }, 'en')).toBe('blower');
        expect(saidMachineWord({ implement: 'पंप' }, 'en')).toBe('पंप');
        // An English implement does not hide a Marathi kind behind it.
        expect(saidMachineWord({ implement: 'blower', machineKind: 'ब्लोअर' }, 'mr')).toBe('ब्लोअर');
    });

    it('"other" / "unknown" are not a name, in either field, in either language; no row, no word', () => {
        for (const language of ['mr', 'en']) {
            expect(saidMachineWord({ machineKind: 'other' }, language)).toBe('');
            expect(saidMachineWord({ machineKind: 'Unknown' }, language)).toBe('');
            expect(saidMachineWord({ implement: 'unknown' }, language)).toBe('');
            expect(saidMachineWord({ implement: 'other', machineKind: 'unknown' }, language)).toBe('');
            expect(saidMachineWord({}, language)).toBe('');
            expect(saidMachineWord(null, language)).toBe('');
        }
    });

    it('which types name no machine', () => {
        expect([undefined, null, '', 'unknown', 'Unknown'].map(namesNoMachine)).toEqual([true, true, true, true, true]);
        expect(['tractor', 'blower'].map(namesNoMachine)).toEqual([false, false]);
    });
});

// One row of each kind, read by all four screens.
const PUMP = { id: 'm', type: 'unknown', implement: 'पंप', hoursUsed: 2 };
const BLOWER = { id: 'm', type: 'unknown', machineKind: 'blower', hoursUsed: 2 };
const NO_WORD = { id: 'm', type: 'unknown', hoursUsed: 2 };
const NO_TYPE_OTHER = { id: 'm', machineKind: 'other', hoursUsed: 2 };
const TRACTOR = { id: 'm', type: 'tractor', machineKind: 'blower', implement: 'ब्लोअर', hoursUsed: 2 };

const logWith = (machinery: unknown[]): DailyLog => ({
    id: 'log-1', date: '2026-11-29', context: { selection: [] }, dayOutcome: 'WORK_RECORDED',
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery, activityExpenses: [], observations: [], plannedTasks: [],
    meta: { createdAtISO: '2026-11-29T05:00:00.000Z' },
}) as unknown as DailyLog;

describe('the result screen (resultModel)', () => {
    const line = (row: unknown, language: 'mr' | 'en') => partEntriesOf(logWith([row]), language).find(e => e.part === 'machinery')!.value;

    it('Marathi mode', () => {
        expect(line(PUMP, 'mr')).toBe('पंप · 2 तास');
        expect(line(BLOWER, 'mr')).toBe('2 तास');
        expect(line(NO_WORD, 'mr')).toBe('2 तास');
        expect(line(NO_TYPE_OTHER, 'mr')).toBe('2 तास');
        expect(line(TRACTOR, 'mr')).toBe('ट्रॅक्टर · 2 तास');
    });

    it('English mode', () => {
        const hours = String(line(NO_WORD, 'en'));
        expect(hours.startsWith('2 ')).toBe(true);
        expect(line(BLOWER, 'en')).toBe(`blower · ${hours}`);
        expect(line(PUMP, 'en')).toBe(`पंप · ${hours}`);
        expect(line(NO_TYPE_OTHER, 'en')).toBe(hours);
    });
});

describe('the बदला rows (tapEdit.itemText)', () => {
    const text = (row: unknown, language: 'mr' | 'en') => itemText('machinery', row, language);
    const hoursMr = text(NO_WORD, 'mr');
    const hoursEn = text(NO_WORD, 'en');

    it('a row with no word reads its hours alone - never "unknown"; with nothing at all, the dash', () => {
        expect(hoursMr.startsWith('2 ')).toBe(true);
        expect(hoursEn.startsWith('2 ')).toBe(true);
        expect(hoursMr).not.toMatch(/unknown/i);
        expect(text({ id: 'm', type: 'unknown' }, 'mr')).toBe('—');
        expect(text({ id: 'm' }, 'mr')).toBe('—');
    });

    it('the same rule as the result screen: पंप in both modes; "blower" in English mode only; "other" never', () => {
        expect(text(PUMP, 'mr')).toBe(`पंप · ${hoursMr}`);
        expect(text(PUMP, 'en')).toBe(`पंप · ${hoursEn}`);
        expect(text(BLOWER, 'mr')).toBe(hoursMr);
        expect(text(BLOWER, 'en')).toBe(`blower · ${hoursEn}`);
        expect(text(NO_TYPE_OTHER, 'mr')).toBe(hoursMr);
        expect(text(NO_TYPE_OTHER, 'en')).toBe(hoursEn);
    });

    it('a row whose type names a machine reads as before', () => {
        expect(text(TRACTOR, 'mr')).toBe(`tractor · ${hoursMr}`);
    });
});

describe('the day summary (dayWorkSummary, an English screen)', () => {
    const defaults = {
        labour: { defaultHours: 8, shifts: [] },
        irrigation: { method: 'Drip', source: 'Well', defaultDuration: 2 },
        machinery: { defaultRentalCost: 0, defaultFuelCost: 0 },
    } as unknown as LedgerDefaults;
    const typeOf = (...rows: unknown[]) => generateDayWorkSummary(logWith(rows), defaults).machinery!.machineType;

    it('P11 - rows with no word read exactly as before', () => {
        expect(typeOf(NO_WORD, { ...NO_WORD, id: 'm2' })).toBe('2 machines');
        expect(typeOf(NO_WORD)).toBe('unknown');
        expect(typeOf({ id: 'm', hoursUsed: 2 })).toBe('Unknown');
        expect(typeOf(TRACTOR)).toBe('tractor');
        expect(typeOf(TRACTOR, { ...TRACTOR, id: 'm2', type: 'tiller' })).toBe('2 machines');
        expect(typeOf({ ...NO_WORD, machineKind: 'other' })).toBe('unknown');
    });

    it('a row with a word reads that word (the shared rule, English reading)', () => {
        expect(typeOf(PUMP)).toBe('पंप');
        expect(typeOf(BLOWER)).toBe('blower');
        expect(typeOf({ id: 'm', implement: 'पंप' })).toBe('पंप');
        expect(typeOf(PUMP, { ...BLOWER, id: 'm2' })).toBe('2 machines');
    });
});

describe('the work-done list (workDoneProjection, English labels)', () => {
    const title = (row: unknown) => buildWorkDoneProjection(logWith([row])).find(i => i.sourceBucket === 'machinery')!.title;

    it('a row with no word keeps the label\'s own "Machine" - never "unknown used"', () => {
        expect(title(NO_WORD)).toBe('Machine used');
        expect(title({ id: 'm', hoursUsed: 2 })).toBe('Machine used');
        expect(title(NO_TYPE_OTHER)).toBe('Machine used');
    });

    it('a row with a word reads that word; a named type reads as before', () => {
        expect(title(PUMP)).toBe('पंप used');
        expect(title(BLOWER)).toBe('blower used');
        expect(title(TRACTOR)).toBe('tractor used');
    });
});
