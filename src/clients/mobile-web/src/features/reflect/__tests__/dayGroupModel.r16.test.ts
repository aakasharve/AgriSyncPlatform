/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, P5) - "आजचा आढावा" groups the day's notes by place, and the top picture
 * is drawn from the same groups: a plot is flagged only when a note of the day is about it; a recording over two plots is ONE note in ONE group.
 */
import { describe, expect, it } from 'vitest';
import type { DailyLog } from '../../../types';
import { anyLog, dayRecordings } from '../day/dayRecordings';
import { groupNotesByPlace, pictureRowsOf } from '../day/dayGroupModel';
import type { WhoDeps } from '../../logs/components/voiceResult/resultModel';
import { CROPS, TODAY_KEY, farmLog, log, plot, crop } from './reflectFixtures';

const deps: WhoDeps = { youIds: new Set(['me']), nameOf: () => undefined, ownName: 'प्रकाश', unknownLabel: 'अज्ञात', language: 'mr' };
const at = (hhmm: string) => ({ createdAtISO: `${TODAY_KEY}T${hhmm}:00.000Z`, createdByOperatorId: 'me' });
const said = (l: DailyLog): DailyLog => ({ ...l, fullTranscript: l.fullTranscript ?? `${l.id} सांगितलं` });
const recs = (logs: DailyLog[], crops = CROPS) => dayRecordings(logs, TODAY_KEY, anyLog, deps, crops);

describe('groupNotesByPlace', () => {
    it('one group per place in the order first told; the crop once, plots by their name; the whole farm has its own', () => {
        const notes = recs([
            said(log({ id: 'a', plotIds: ['g1'], irrigation: [{ id: 'w', durationHours: 1 }], meta: at('03:00') } as never)),
            said(farmLog({ id: 'f', labour: [{ id: 'l', type: 'HIRED', count: 3 }], meta: at('04:00') } as never)),
            said(log({ id: 'b', plotIds: ['g1'], irrigation: [{ id: 'w2', durationHours: 1 }], meta: at('05:00') } as never)),
            said(log({ id: 'c', cropId: 'cane', plotIds: ['c1'], irrigation: [{ id: 'w3', durationHours: 1 }], meta: at('06:00') } as never)),
        ]);
        const { groups, farmGroup, groupOfPlot } = groupNotesByPlace(notes, CROPS, 'mr', 'संपूर्ण शेत');
        expect(groups.map(g => [g.label, g.recs.map(r => r.voiceLog.id)])).toEqual([
            ['द्राक्ष · सोनाका', ['a', 'b']],
            ['संपूर्ण शेत', ['f']],
            ['ऊस · १', ['c']],
        ]);
        expect(groups[0].color).toBe('bg-purple-500'); // the crop's own colour
        expect(farmGroup).toBe(groups[1].key);
        expect([...groupOfPlot.keys()].sort()).toEqual(['c1', 'g1']); // g2 had no note: not flagged
    });

    it('a recording over two plots is one note in one group that names both; each plot is flagged', () => {
        const notes = recs([said(log({ id: 'two', plotIds: ['g1', 'g2'], irrigation: [{ id: 'w', durationHours: 2 }], meta: at('03:00') } as never))]);
        const { groups, groupOfPlot } = groupNotesByPlace(notes, [{ ...CROPS[0], plots: [plot('g1', 'द्राक्ष G1'), plot('g2', 'द्राक्ष G2')] }, CROPS[1]], 'mr', 'संपूर्ण शेत');
        expect(groups).toHaveLength(1);
        expect(groups[0].label).toBe('द्राक्ष · G1, G2'); // the crop word is not repeated on its plots
        expect(groups[0].recs).toHaveLength(1);
        expect(groupOfPlot.get('g1')).toBe(groups[0].key);
        expect(groupOfPlot.get('g2')).toBe(groups[0].key);
    });

    it('a note\'s place tag is its group\'s label and colour, so every line "by type" carries crop · plot', () => {
        const notes = recs([said(log({ id: 'a', plotIds: ['g1'], irrigation: [{ id: 'w', durationHours: 1 }], meta: at('03:00') } as never))]);
        const dayGroups = groupNotesByPlace(notes, CROPS, 'mr', 'संपूर्ण शेत');
        expect(dayGroups.tagOf(notes[0])).toEqual({ label: 'द्राक्ष · सोनाका', color: 'bg-purple-500' });
    });

    it('a crop that is no longer on the farm still names its notes (its stored name), in a quiet colour', () => {
        const notes = recs([said(log({ id: 's', cropId: 'gone', plotIds: ['x9'], irrigation: [{ id: 'w', durationHours: 1 }], meta: at('03:00') } as never))]);
        const { groups } = groupNotesByPlace(notes, CROPS, 'mr', 'संपूर्ण शेत');
        expect(groups[0].label).toBe('gone · x9');
        expect(groups[0].color).toBe('bg-stone-400');
    });
});

describe('pictureRowsOf', () => {
    it('one row per crop with plots, every plot in number order, flagged only where a note is about it', () => {
        const farm = [crop('grape', 'द्राक्ष', 'Grapes', 'bg-purple-500', [plot('g10', 'G10'), plot('g2', 'G2'), plot('g1', 'G1')]), crop('empty', 'फुलं', '', 'bg-pink-500', [])];
        const rows = pictureRowsOf(farm, new Map([['g2', 'k']]));
        expect(rows).toHaveLength(1); // a crop with no plot has no row
        expect(rows[0].plots.map(p => [p.short, p.flagged])).toEqual([['G1', false], ['G2', true], ['G10', false]]);
    });
});
