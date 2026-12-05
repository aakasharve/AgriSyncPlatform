/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half) - what a recording does to the place on the plan form, ITEM BY
 * ITEM: only the one thing an earlier recording put there is ever taken back; whatever he chose by hand stays.
 */
import { describe, expect, it } from 'vitest';
import { NO_PLACE, WHOLE_FARM, placeAfterSpeech, type PlanPlace } from '../planPlace';

const chosen = (plots: Record<string, string[]>): PlanPlace => ({ crops: Object.keys(plots), plots, step: 'plot' });
const FARM: PlanPlace = { crops: [WHOLE_FARM], plots: {}, step: 'plot' };
const g = (plotId: string) => ({ cropId: 'grape', plotId });

describe('a recording and the place already on the form', () => {
    it('names a plot: it becomes the place, and it is speech\'s', () => {
        expect(placeAfterSpeech(NO_PLACE, null, g('g2'))).toEqual({ place: chosen({ grape: ['g2'] }), bySpeech: 'g2' });
        expect(placeAfterSpeech(chosen({ grape: ['g2'] }), 'g2', g('g3'))).toEqual({ place: chosen({ grape: ['g3'] }), bySpeech: 'g3' });
    });

    it('names none: only speech\'s plot goes; his stay, in the same crop or another', () => {
        expect(placeAfterSpeech(chosen({ grape: ['g2', 'g1'] }), 'g2', null)).toEqual({ place: chosen({ grape: ['g1'] }), bySpeech: null });
        expect(placeAfterSpeech(chosen({ grape: ['g2'], cane: ['c1'] }), 'g2', null)).toEqual({ place: chosen({ cane: ['c1'] }), bySpeech: null });
        expect(placeAfterSpeech(chosen({ grape: ['g2'] }), 'g2', null)).toEqual({ place: NO_PLACE, bySpeech: null });
    });

    it('names none and nothing is speech\'s: untouched', () => {
        const his = chosen({ grape: ['g1'] });
        expect(placeAfterSpeech(his, null, null)).toEqual({ place: his, bySpeech: null });
    });

    it('names a plot he chose himself: it stays his, and only speech\'s other plot goes', () => {
        expect(placeAfterSpeech(chosen({ grape: ['g2', 'g1'] }), 'g2', g('g1'))).toEqual({ place: chosen({ grape: ['g1'] }), bySpeech: null });
        const his = chosen({ grape: ['g1', 'g3'] });
        expect(placeAfterSpeech(his, null, g('g1'))).toEqual({ place: his, bySpeech: null });
    });

    it('names speech\'s own plot again: nothing moves', () => {
        const both = chosen({ grape: ['g2', 'g1'] });
        expect(placeAfterSpeech(both, 'g2', g('g2'))).toEqual({ place: both, bySpeech: 'g2' });
    });

    it('the whole farm works the same way', () => {
        expect(placeAfterSpeech(chosen({ grape: ['g1'] }), null, 'farm')).toEqual({ place: FARM, bySpeech: WHOLE_FARM });
        expect(placeAfterSpeech(FARM, WHOLE_FARM, null)).toEqual({ place: NO_PLACE, bySpeech: null });
        expect(placeAfterSpeech(FARM, null, 'farm')).toEqual({ place: FARM, bySpeech: null });
        expect(placeAfterSpeech(FARM, WHOLE_FARM, g('g2'))).toEqual({ place: chosen({ grape: ['g2'] }), bySpeech: 'g2' });
    });
});
