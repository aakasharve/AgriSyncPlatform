/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I22, founder D-4) — the आढावा folds and order, as rules.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_ORDER, firstOpen, foldsOf, isOpen, moved, orderFromLegacy, orderOf, toggled, type SectionId } from '../overview/sectionLayout';

const ALL: SectionId[] = ['status', 'day', 'notes', 'calendar', 'cost'];

describe('sectionLayout (D-4)', () => {
    it('first use: V1 all open; V2 the picker, the day and the calendar open (R16 P4: the to-dos are a card, not a section); V3 all but calendar and money', () => {
        expect(ALL.filter(id => firstOpen('v1', id))).toEqual(ALL);
        expect(ALL.filter(id => firstOpen('v2', id))).toEqual(['status', 'day', 'calendar']);
        expect(ALL.filter(id => firstOpen('v3', id))).toEqual(['status', 'day', 'notes']);
    });

    it('his choice wins; on V2 his LIVE choice comes next; then the first-use state', () => {
        expect(isOpen('v2', 'notes', {}, {})).toBe(false);
        expect(isOpen('v2', 'notes', {}, { notes: true })).toBe(true);
        expect(isOpen('v2', 'notes', { notes: false }, { notes: true })).toBe(false);
        expect(isOpen('v3', 'notes', {}, { notes: false })).toBe(true); // LIVE keys feed the real version only
    });

    it('V3 opens calendar and money one at a time; V2 does not', () => {
        const opened = toggled('v3', 'calendar', {}, {});
        expect(toggled('v3', 'cost', opened, {})).toEqual({ calendar: false, cost: true });
        expect(toggled('v2', 'cost', { calendar: true }, {})).toEqual({ calendar: true, cost: true });
    });

    it('order: a stored order is made whole, LIVE\'s "notes before the day" is kept, a move stops at the edge', () => {
        expect(orderOf(['cost', 'nope', 'cost'])).toEqual(['cost', 'calendar', 'day', 'notes']);
        expect(orderOf('x')).toBeNull();
        expect(orderFromLegacy(['farm-status', 'notes', 'daily-logs'])).toEqual(['calendar', 'notes', 'day', 'cost']);
        expect(orderFromLegacy(['farm-status', 'daily-logs', 'notes'])).toBeNull();
        expect(moved(DEFAULT_ORDER, 'calendar', -1)).toEqual([...DEFAULT_ORDER]);
        expect(moved(DEFAULT_ORDER, 'cost', -1)).toEqual(['calendar', 'day', 'cost', 'notes']);
    });

    it('R16 P4: an order or a fold remembered from before, naming the old "todo" section, is read without it and never breaks', () => {
        expect(orderOf(['todo', 'cost', 'calendar'])).toEqual(['cost', 'calendar', 'day', 'notes']);
        expect(orderOf(['todo'])).toBeNull(); // nothing usable left: the first-use order
        expect(foldsOf({ todo: false, notes: true })).toEqual({ notes: true });
    });

    it('only known sections and real booleans are read back', () => {
        expect(foldsOf({ notes: true, bogus: true, day: 'yes' })).toEqual({ notes: true });
        expect(foldsOf(null)).toEqual({});
    });
});
