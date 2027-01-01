/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L1, the founder's farm switch "E", 17 Dec 2026). The pure parts of E:
 * the quiet line under the board splits "मालक · सर्व प्लॉट" into the role word and the plots; the farms screen groups the farms by
 * his role there ("मालक म्हणून", "मुकादम म्हणून", "कामगार म्हणून"), only groups that have a farm; each farm's round mark carries its
 * first letter.
 */
import { describe, expect, it } from 'vitest';
import { farmInitial, groupRowsByRole, splitHereLine } from '../farmSwitchModel';
import type { SwitcherRow } from '../../../relationships/relationshipModel';

const row = (farmId: string, name: string, word: string, current = false): SwitcherRow => ({
    farmId, name, word, plots: '', until: null, current,
});

describe('splitHereLine: the role word and the plots of the line under the board', () => {
    it('"मालक · सर्व प्लॉट" is the role "मालक" and the plots "सर्व प्लॉट"', () => {
        expect(splitHereLine('मालक · सर्व प्लॉट')).toEqual({ role: 'मालक', scope: 'सर्व प्लॉट' });
        expect(splitHereLine('मुकादम · 2 प्लॉट')).toEqual({ role: 'मुकादम', scope: '2 प्लॉट' });
        expect(splitHereLine('Owner · All plots')).toEqual({ role: 'Owner', scope: 'All plots' });
    });

    it('the role word alone (before /me/context answers) has no plots; nothing gives nothing', () => {
        expect(splitHereLine('कामगार')).toEqual({ role: 'कामगार', scope: null });
        expect(splitHereLine(null)).toBeNull();
        expect(splitHereLine('   ')).toBeNull();
    });
});

describe('farmInitial: the letter in the farm\'s round mark', () => {
    it('the first letter as it is read, with its vowel sign and joined letters', () => {
        expect(farmInitial('पुरुषोत्तमशेत, खार्डी')).toBe('पु');
        expect(farmInitial('क्षितिज मळा')).toBe('क्षि');
        expect(farmInitial('Arve Farms Khardi')).toBe('A');
        expect(farmInitial('tanali farm')).toBe('T');
        expect(farmInitial('  पाटील फार्म')).toBe('पा');
    });

    it('no name, no letter (never a made-up one)', () => {
        expect(farmInitial('')).toBe('');
        expect(farmInitial('   ')).toBe('');
    });
});

describe('groupRowsByRole: the farms grouped by his role there', () => {
    it('groups in the order मालक, सहमालक, कुटुंब, मुकादम, कामगार; only groups that have farms; "‹role› म्हणून"', () => {
        const groups = groupRowsByRole([
            row('w', 'Patil Test Farm', 'कामगार'),
            row('m', 'Arve Farms Khardi', 'मुकादम'),
            row('o1', 'पुरुषोत्तमशेत', 'मालक', true),
            row('o2', 'Tanali Farm', 'मालक'),
        ], 'mr');
        expect(groups.map(g => g.heading)).toEqual(['मालक म्हणून', 'मुकादम म्हणून', 'कामगार म्हणून']);
        // the farms keep their order inside a group
        expect(groups[0]!.rows.map(r => r.farmId)).toEqual(['o1', 'o2']);
        expect(groups[1]!.rows.map(r => r.farmId)).toEqual(['m']);
        expect(groups[2]!.rows.map(r => r.farmId)).toEqual(['w']);
    });

    it('सहमालक and कुटुंब come between मालक and मुकादम; a role word the list does not know comes last, in its own group', () => {
        const groups = groupRowsByRole([
            row('x', 'X', 'कृषितज्ज्ञ'),
            row('m', 'M', 'मुकादम'),
            row('f', 'F', 'कुटुंबातील सदस्य'),
            row('c', 'C', 'सहमालक'),
        ], 'mr');
        expect(groups.map(g => g.heading)).toEqual(['सहमालक म्हणून', 'कुटुंबातील सदस्य म्हणून', 'मुकादम म्हणून', 'कृषितज्ज्ञ म्हणून']);
    });

    it('English twin: "As Owner", "As Mukadam"', () => {
        const groups = groupRowsByRole([row('m', 'M', 'Mukadam'), row('o', 'O', 'Owner')], 'en');
        expect(groups.map(g => g.heading)).toEqual(['As Owner', 'As Mukadam']);
    });

    it('no farms, no groups', () => {
        expect(groupRowsByRole([], 'mr')).toEqual([]);
    });
});
