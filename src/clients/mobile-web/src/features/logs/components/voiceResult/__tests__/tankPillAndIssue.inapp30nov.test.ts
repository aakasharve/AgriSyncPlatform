/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * In-app test 30 Nov, items 6 and 7, on the parses the real app got.
 *   6. Case 4 ("…दोन टाक्या मारल्या, एक टाकी चारशे लिटरची"): the row says "२ टाक्या · ४०० लि प्रत्येकी"; the count is 2; "800" is never shown.
 *   7. Case 15 ("पानांवर भुरीचे डाग दिसले"): an issue note is an observation, not a stoppage, unless the log holds a disturbance or water
 *      that was not given.
 */
import { describe, expect, it } from 'vitest';
import type { DailyLog } from '../../../../../types';
import { isCompletedIrrigationEvent } from '../../../services/irrigationCompletion';
import { dayCategoryStates } from '../../shramsathi/understandingRing/dayCategoryCoverage';
import { tankCountOf, tankPhrasesIn } from '../../voiceFlowV2/tankFacts';
import { tapRows } from '../../correction/tapEdit';
import { amountText, productBoxesOf, statedTankCountOf, tankWaterText } from '../productModel';
import { releaseWaterOf } from '../../voiceFlowV2/SavedProducts';
import { digitsFor } from '../../../../../shared/utils/marathiDigits';
import { entryText } from '../partNames';
import { blockersOf, partEntriesOf, ringNodesV2, toldParts } from '../resultModel';

const DAY = '2026-11-30';
const log = (over: Record<string, unknown>): DailyLog => ({
    id: 'L1', date: DAY, irrigation: [], labour: [], cropActivities: [], machinery: [], inputs: [], activityExpenses: [], observations: [], plannedTasks: [],
    ...over,
}) as unknown as DailyLog;

const SAID_4 = 'आज ट्रॅक्टरने द्राक्षात मॅन्कोझेब फवारलं, दोन टाक्या मारल्या, एक टाकी चारशे लिटरची';
/** The input row of case 4 exactly as the sorter returned it (`parse-04.json`), with an id as the factory gives one. */
const ROW_4 = {
    id: 'ev-4', productName: 'Mancozeb', rawProductName: 'मॅन्कोझेब', type: 'fungicide', method: 'Spray', carrierMedium: 'water',
    tankVolume: 400, tankUnit: 'L', tankCount: 2, sourceText: 'द्राक्षात मॅन्कोझेब फवारलं, दोन टाक्या मारल्या, एक टाकी चारशे लिटरची', provenanceVerified: true,
};
const case4 = (row: Record<string, unknown> = ROW_4) => log({ fullTranscript: SAID_4, inputs: [row] });

describe('item 6 - the tanks he said stand on the WATER line of the release (review round 2, H1)', () => {
    const digits = (t: string) => digitsFor(t, 'mr');

    it('case 4: the water line says "२ टाक्या · ४०० लि प्रत्येकी"; "2 tanks · 400 L each" in English', () => {
        const box = productBoxesOf(case4())[0];
        expect(box.water).toEqual([{ tanks: 2, litresEach: 400 }]);
        expect(tankWaterText(box.water[0], 'mr', digits)).toBe('२ टाक्या · ४०० लि प्रत्येकी');
        expect(tankWaterText(box.water[0], 'mr')).toBe('2 टाक्या · 400 लि प्रत्येकी');
        expect(tankWaterText(box.water[0], 'en')).toBe('2 tanks · 400 L each');
        expect(tankWaterText({ tanks: 1, litresEach: 400 }, 'mr', digits)).toBe('१ टाकी · ४०० लि');
        expect(tankWaterText({ litres: 600 }, 'mr', digits)).toBe('');
        // The saved screens read the same line (`SavedProducts.releaseWaterOf`).
        expect(releaseWaterOf(box, 'mr')).toBe('२ टाक्या · ४०० लि प्रत्येकी');
        expect(releaseWaterOf(box, 'en')).toBe('2 tanks · 400 L each');
    });

    it('H1: the product has NO amount - a dose he did not say is still missing for every reader of `amount`', () => {
        const l = case4();
        const [item] = productBoxesOf(l)[0].items;
        expect(item.amount).toBeUndefined();
        expect(amountText(item.amount, 'mr', true)).toBe(''); // ProductCard's dose fact, the row's amount pill
        // `SavedPartsGrid.missingAmount`: a verified input with a product that has no amount asks "किती मात्रा वापरली ते सांगा".
        const inputs = partEntriesOf(l, 'mr').filter(e => e.part === 'inputs');
        expect(inputs.some(e => e.verified && (e.products?.items ?? []).some(i => !i.amount))).toBe(true);
        // The part's own line names the product only: the tanks are not written beside it as if they were its dose.
        expect(inputs.map(e => entryText(e, 'mr', true))).toEqual(['मॅन्कोझेब']);
    });

    it('"800" appears nowhere: not on the water line, not in the parts', () => {
        const l = case4();
        const box = productBoxesOf(l)[0];
        const shown = [
            releaseWaterOf(box, 'mr'), releaseWaterOf(box, 'en'),
            ...box.items.map(i => amountText(i.amount, 'mr', true)),
            ...partEntriesOf(l, 'mr').map(e => `${entryText(e, 'mr', true)} ${e.value ?? ''}`), ...partEntriesOf(l, 'en').map(e => `${entryText(e, 'en')} ${e.value ?? ''}`),
        ].join(' | ');
        expect(shown).toContain('टाक्या');
        expect(shown).not.toMatch(/800|८००/);
    });

    it('a dose he said is the amount, beside the tanks on the water line; no litre unit, no count, or no spray = no tanks', () => {
        const dosed = productBoxesOf(case4({ ...ROW_4, quantity: 500, unit: 'g' }))[0];
        expect(amountText(dosed.items[0].amount, 'mr', true)).toBe('५०० ग्रॅम');
        expect(dosed.water).toEqual([{ tanks: 2, litresEach: 400 }]);
        expect(productBoxesOf(case4({ ...ROW_4, tankUnit: undefined }))[0].water).toEqual([]);
        expect(productBoxesOf(case4({ ...ROW_4, tankCount: undefined }))[0].water).toEqual([]);
        expect(productBoxesOf(case4({ ...ROW_4, tankCount: 0 }))[0].water).toEqual([]);
        expect(productBoxesOf(case4({ ...ROW_4, method: 'Soil' }))[0].water).toEqual([]);
        // In a mix the tanks are the release's, once; no product of the mix gets an amount from them.
        const mix = productBoxesOf(case4({ ...ROW_4, mix: [{ id: 'm1', productName: 'मॅन्कोझेब' }, { id: 'm2', productName: 'सल्फर' }] }))[0];
        expect(mix.water).toEqual([{ tanks: 2, litresEach: 400 }]);
        expect(mix.items.map(i => i.amount)).toEqual([undefined, undefined]);
    });

    it('review round 3 (N1): the water line shows tanks only when HE stated them - the same rule as the header count, one helper', () => {
        const waterOf = (row: Record<string, unknown>) => productBoxesOf(case4(row))[0].water;
        const line = (row: Record<string, unknown>) => releaseWaterOf(productBoxesOf(case4(row))[0], 'mr');
        // Stated (no provenance mark, or spoken / confirmed): shown, and the header has the same count.
        expect(line(ROW_4)).toBe('२ टाक्या · ४०० लि प्रत्येकी');
        expect(line({ ...ROW_4, provenance: 'spoken' })).toBe('२ टाक्या · ४०० लि प्रत्येकी');
        expect(line({ ...ROW_4, provenance: 'confirmed' })).toBe('२ टाक्या · ४०० लि प्रत्येकी');
        expect(statedTankCountOf(ROW_4 as never)).toBe(2);
        // Worked out or assumed by the system: NO tank on the water line, and no count in the header (his words say none here).
        for (const provenance of ['derived', 'assumed']) {
            const row = { ...ROW_4, provenance };
            expect(waterOf(row)).toEqual([]);
            expect(line(row)).toBe('');
            expect(statedTankCountOf(row as never)).toBeNull();
            expect(tankCountOf(case4(row), 'ev-4', '')).toBeNull();
        }
        // A number he said he does not know (count or size): NO tank on the water line.
        const unknownCount = { ...ROW_4, numbers: { tankCount: { certainty: 'unknown' } } };
        expect(waterOf(unknownCount)).toEqual([]);
        expect(line(unknownCount)).toBe('');
        expect(tankCountOf(case4(unknownCount), 'ev-4', '')).toBeNull();
        const unknownSize = { ...ROW_4, numbers: { tankVolume: { certainty: 'unknown' } } };
        expect(waterOf(unknownSize)).toEqual([]);
        expect(line(unknownSize)).toBe('');
        // The older shape of the count obeys the same rule.
        const older = { ...ROW_4, tankCount: undefined, carrierType: 'Tank', carrierCount: 3 };
        expect(line(older)).toBe('३ टाक्या · ४०० लि प्रत्येकी');
        expect(waterOf({ ...older, numbers: { carrierCount: { certainty: 'unknown' } } })).toEqual([]);
        expect(waterOf({ ...older, provenance: 'derived' })).toEqual([]);
    });

    it('the tank count is 2: from `tankCount` of the parse, and from his words when the parse has none', () => {
        expect(tankCountOf(case4(), 'ev-4', SAID_4)).toEqual({ count: 2, from: 'parse', words: 'दोन टाक्या मारल्या' });
        const noCount = case4({ ...ROW_4, tankCount: undefined, tankVolume: undefined, tankUnit: undefined });
        expect(tankCountOf(noCount, 'ev-4', 'दोन टाक्या मारल्या, एक टाकी चारशे लिटरची')).toEqual({ count: 2, from: 'words', words: 'दोन टाक्या मारल्या' });
        expect(tankCountOf(case4({ ...ROW_4, provenance: 'derived' }), 'ev-4', '')).toBeNull();
    });

    it('"एक टाकी" followed by a number and a litre unit is a size, never a count; a plain "एक टाकी" still counts', () => {
        expect(tankPhrasesIn('दोन टाक्या मारल्या, एक टाकी चारशे लिटरची')?.map(p => p.count)).toEqual([2]);
        expect(tankPhrasesIn('एक टाकी 400 लिटर')?.map(p => p.count)).toEqual([]);
        expect(tankPhrasesIn('एक टाकी ४०० लीटरची होती')?.map(p => p.count)).toEqual([]);
        expect(tankPhrasesIn('आज एक टाकी मारली')?.map(p => p.count)).toEqual([1]);
        expect(tankPhrasesIn('दोन टाक्या चारशे लिटरच्या')?.map(p => p.count)).toEqual([2]);
        expect(tankPhrasesIn('एक टाकी मारली, दोनशे लिटर पाणी')?.map(p => p.count)).toEqual([1]);
        // Review round 2: a word that is not a number between the tank and the litres - the litres are not the tank's size.
        expect(tankPhrasesIn('एक टाकी फवारली दोनशे लिटर')?.map(p => p.count)).toEqual([1]);
        expect(tankPhrasesIn('एक टाकी औषध चारशे लिटर पाण्यात')?.map(p => p.count)).toEqual([1]);
        expect(tankPhrasesIn('एक टाकी साडेचारशे लिटरची')?.map(p => p.count)).toEqual([]);
        expect(tankPhrasesIn('एक टाकी एक हजार लिटरची')?.map(p => p.count)).toEqual([]);
        expect(tankPhrasesIn('एक टाकी पाचशे लिटर')?.map(p => p.count)).toEqual([]);
    });
});

const SAID_15 = 'आज पानांवर भुरीचे डाग दिसले';
const ISSUE = { id: 'o-15', noteType: 'issue', textRaw: 'पानांवर भुरीचे डाग दिसले', textCleaned: 'पानांवर भुरीचे डाग दिसले', severity: 'important', sourceText: 'पानांवर भुरीचे डाग दिसले', provenanceVerified: true };
const case15 = (over: Record<string, unknown> = {}) => log({ dayOutcome: 'DISTURBANCE_RECORDED', fullTranscript: SAID_15, observations: [ISSUE], ...over });
const COVERAGE = { isCompletedIrrigation: isCompletedIrrigationEvent };
const obsOf = (l: DailyLog) => partEntriesOf(l, 'mr').filter(e => e.part === 'observation').map(e => e.value);
const noteRows = (l: DailyLog) => tapRows(l, l, new Set(), 'mr').filter(r => r.bucket === 'observations').map(r => r.id);
const RAIN = { scope: 'FULL_DAY', group: 'WEATHER', reason: 'पाऊस आला', blockedSegments: [] };

describe('item 7 - an issue he SAW is not a stoppage', () => {
    it('case 15: no blocker; the note is among the observations; the "अडथळा" orb of the ring is not lit', () => {
        const l = case15();
        expect(blockersOf(l, 'mr')).toEqual([]);
        expect(obsOf(l)).toEqual(['पानांवर भुरीचे डाग दिसले']);
        const states = dayCategoryStates([l], DAY, COVERAGE);
        expect(states.blockers).toBeUndefined();
        expect(states.observations).toBe('told');
        expect(ringNodesV2(states).find(n => n.id === 'blockers')).toMatchObject({ label: 'अडथळा', state: 'neutral' });
        expect(toldParts([l], DAY).has('observation')).toBe(true);
        // On the "बदला" screen it is a row like any other note.
        expect(noteRows(l)).toEqual(['o-15']);
    });

    it('a log WITH a disturbance: the same note is a stoppage ("अडथळा"), not an observation', () => {
        const l = case15({ disturbance: RAIN });
        expect(blockersOf(l, 'mr').map(b => b.value)).toEqual(['पाऊस आला', 'पानांवर भुरीचे डाग दिसले']);
        expect(obsOf(l)).toEqual([]);
        const states = dayCategoryStates([l], DAY, COVERAGE);
        expect(states.blockers).toBe('told');
        expect(states.observations).not.toBe('told');
        expect(ringNodesV2(states).find(n => n.id === 'blockers')).toMatchObject({ label: 'अडथळा', state: 'told' });
        expect(noteRows(l)).toEqual([]);
    });

    it('a log with water he could not give: the note is a stoppage beside it', () => {
        const l = case15({ irrigation: [{ id: 'w', method: 'drip', issue: { reason: 'लाईट नव्हती' } }] });
        expect(blockersOf(l, 'mr')).toHaveLength(2);
        expect(blockersOf(l, 'mr')[1].value).toBe('पानांवर भुरीचे डाग दिसले');
        expect(obsOf(l)).toEqual([]);
        expect(dayCategoryStates([l], DAY, COVERAGE).blockers).toBe('told');
    });

    it('review round 2 (M4): water that did not go out counts as a stoppage even when its phrase was NOT verified - on the ring and on the result screen alike', () => {
        const l = case15({ irrigation: [{ id: 'w', method: 'drip', issue: { reason: 'लाईट नव्हती' }, provenanceVerified: false }] });
        const blockers = blockersOf(l, 'mr');
        expect(blockers.map(b => b.verified)).toEqual([false, true]);
        expect(blockers[1].value).toBe('पानांवर भुरीचे डाग दिसले');
        expect(obsOf(l)).toEqual([]);
        const states = dayCategoryStates([l], DAY, COVERAGE);
        expect(states.blockers).toBe('told');
        expect(states.observations).not.toBe('told');
        expect(ringNodesV2(states).find(n => n.id === 'blockers')).toMatchObject({ state: 'told' });
        expect(noteRows(l)).toEqual([]);
        // The unverified water alone (no note) is a blocker on both too, and is never counted as water given.
        const alone = log({ irrigation: [{ id: 'w', method: 'drip', issue: { reason: 'लाईट नव्हती' }, provenanceVerified: false }] });
        expect(blockersOf(alone, 'mr')).toHaveLength(1);
        expect(dayCategoryStates([alone], DAY, COVERAGE).blockers).toBe('told');
        expect(dayCategoryStates([alone], DAY, COVERAGE).water).not.toBe('told');
    });

    it('a disturbance in ANOTHER log of the day does not turn the note of this log into a stoppage', () => {
        const other = log({ id: 'L2', disturbance: RAIN });
        const mine = case15();
        expect(blockersOf(mine, 'mr')).toEqual([]);
        const states = dayCategoryStates([mine, other], DAY, COVERAGE);
        expect(states.blockers).toBe('told');
        expect(states.observations).toBe('told');
    });
});
