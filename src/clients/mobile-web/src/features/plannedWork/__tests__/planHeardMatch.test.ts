/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half; rule CTX-1, doctrine P4) - the words he said for WHERE and for WHO
 * are tied to a real plot or a team member only when exactly ONE fits and nothing else in the words says otherwise. In every other
 * case the answer is "none": the form shows his words and he chooses.
 */
import { describe, expect, it } from 'vitest';
import { matchAssigneeWords, matchPlaceWords, saysWholeFarm } from '../planHeardMatch';
import type { CropProfile } from '../../../types';
import type { PlannedWorkAssigneeDto } from '../../../infrastructure/api/plannedWorkDtos';

const crop = (id: string, name: string, plots: Array<[string, string]>) => ({ id, name, plots: plots.map(([pid, pname]) => ({ id: pid, name: pname })) }) as unknown as CropProfile;
const CROPS = [
    crop('grape', 'द्राक्ष', [['g1', 'G1'], ['g2', 'G2'], ['gp1', 'प्लॉट 1'], ['t', 'Thompson'], ['t2', 'Thompson 2'], ['son', 'सोनाका']]),
    crop('cane', 'ऊस', [['cp1', 'प्लॉट 1'], ['cp12', 'प्लॉट 12']]),
];
const plot = (words: string) => matchPlaceWords(words, CROPS)?.plotId ?? null;

describe('place words: one plot, or none', () => {
    it.each([
        ['G2', 'g2'], ['G2 मध्ये', 'g2'], ['G2ला', 'g2'], ['g२ वर', 'g2'], ['द्राक्ष G2 मध्ये', 'g2'], ['द्राक्षाच्या G1 प्लॉटवर', 'g1'],
        ['सोनाकात', 'son'], ['सोनाका प्लॉटमध्ये', 'son'], ['ऊस प्लॉट १', 'cp1'], ['द्राक्ष प्लॉट 1 ला', 'gp1'], ['प्लॉट १२', 'cp12'],
        ['Thompson 2', 't2'], ['in plot G2', 'g2'],
    ])('"%s" is the plot %s', (words, id) => {
        expect(plot(words)).toBe(id);
    });

    it('names the crop of the matched plot', () => {
        expect(matchPlaceWords('ऊस प्लॉट १', CROPS)).toEqual({ cropId: 'cane', plotId: 'cp1' });
    });

    it.each([
        'प्लॉट १', // two plots carry this name: never picked among
        'G1 आणि G2', // two plots said
        'ऊस G2', // another crop than the plot's
        'सोनाकाजवळ', 'सोनाका शेजारी', 'G2 च्या मागे', 'G2 नको', // near it, behind it, not it
        'विहिरीजवळ', 'वरच्या शेतात', 'संपूर्ण शेत', 'द्राक्षात', 'G', '', '   ',
    ])('"%s" picks nothing', words => {
        expect(plot(words)).toBeNull();
    });

    it('a farm with no plot, and a plot with no name, never match', () => {
        expect(matchPlaceWords('G2', [])).toBeNull();
        expect(matchPlaceWords('शेतात', [crop('x', 'ऊस', [['p', ' ']])])).toBeNull();
    });
});

describe('a plot named with one letter is also an ordinary word', () => {
    const LETTERS = [crop('l', 'द्राक्ष', [['a', 'A'], ['b', 'B'], ['aa', 'अ'], ['ya', 'या']])];
    const letter = (words: string) => matchPlaceWords(words, LETTERS)?.plotId ?? null;

    it.each([
        ['A', 'a'], ['a', 'a'], ['plot A', 'a'], ['प्लॉट A', 'a'], ['प्लॉट A मध्ये', 'a'], ['in plot a', 'a'], ['प्लॉट Aला', 'a'],
        ['अ', 'aa'], ['प्लॉट अ', 'aa'], ['द्राक्ष प्लॉट B', 'b'], ['ब्लॉक B', 'b'], ['प्लॉट या', 'ya'],
    ])('"%s" is the plot %s', (words, id) => {
        expect(letter(words)).toBe(id);
    });

    it.each([
        'a plot', 'in a field', 'a field', 'field a', 'in the field of a farmer', 'a block', 'A मध्ये', 'या शेतात', 'या प्लॉटवर',
        'near plot a', 'plot a plot b', 'A B',
    ])('"%s" picks nothing', words => {
        expect(letter(words)).toBeNull();
    });
});

describe('the whole farm, only when the words plainly say it', () => {
    it.each([
        'संपूर्ण शेत', 'संपूर्ण शेतात', 'पूर्ण शेताला', 'सगळ्या शेतात', 'सगळं शेत', 'सर्व शेतात', 'अख्ख्या शेतात', 'माझ्या संपूर्ण शेतात',
        'whole farm', 'in the whole farm', 'entire farm',
    ])('"%s" is the whole farm', words => {
        expect(saysWholeFarm(words)).toBe(true);
    });

    it.each([
        'शेतात', 'वरच्या शेतात', 'संपूर्ण बाग', 'सगळ्या द्राक्ष बागेत', 'अर्धं शेत', 'संपूर्ण शेत नको', 'सगळं शेत सोडून',
        'पूर्ण शेताच्या मागे', 'सगळे प्लॉट', 'संपूर्ण शेत G2', 'शेतात सगळं', 'not the whole farm', 'संपूर्ण', 'whole', 'farm', '',
    ])('"%s" is not', words => {
        expect(saysWholeFarm(words)).toBe(false);
    });
});

const person = (userId: string, displayName: string | null, role: string): PlannedWorkAssigneeDto => ({ userId, displayName, role, plotScope: 'AllPlots', plotIds: [] });
const TEAM = [person('sh', 'शंकर पाटील', 'Mukadam'), person('rj', 'रमेश जाधव', 'Worker'), person('rb', 'रमेश भोसले', 'Worker'), person('me', 'आकाश', 'PrimaryOwner'), person('anon', null, 'Worker')];
const who = (words: string, team: readonly PlannedWorkAssigneeDto[] = TEAM) => {
    const found = matchAssigneeWords(words, team, 'me');
    return found === null ? null : found.kind === 'self' ? 'self' : found.userId;
};

describe('person words: one team member, or none', () => {
    it.each([
        ['शंकर', 'sh'], ['शंकरकडे', 'sh'], ['शंकरला', 'sh'], ['शंकर पाटील', 'sh'], ['शंकर पाटीलला', 'sh'], ['शंकर पाटील यांना', 'sh'], ['मुकादम', 'sh'], ['मुकादमाला', 'sh'], ['मुकादम शंकर', 'sh'], ['मुकादम शंकरला', 'sh'],
        ['रमेश जाधवला', 'rj'], ['रमेश जाधवने', 'rj'], ['रमेश भोसलेंना', 'rb'], ['आकाश', 'self'], ['मी', 'self'], ['मीच', 'self'], ['स्वतः', 'self'], ['मला', 'self'],
    ])('"%s" is %s', (words, expected) => {
        expect(who(words)).toBe(expected);
    });

    it.each([
        'रमेश', 'रमेशकडे', 'रमेशला', 'रमेशने', // two of that name
        'कामगाराला', 'कामगार', // several workers
        'शंकरराव', 'शंकर आणि रमेश जाधव', 'शंकर नको', 'शंकरच्या मुलाला', 'रमेश पाटील', 'तू', 'तो', 'सुरेश', '',
    ])('"%s" picks nobody', words => {
        expect(who(words)).toBeNull();
    });

    // Each pair: a person of the team, and words that are (or can be) ANOTHER person's name.
    it.each([
        ['शिवा', 'शिवानी'], ['रवी', 'रवीना'], ['कल्प', 'कल्पना'], ['श्याम', 'श्यामला'], ['श्याम', 'श्यामलाच'], ['अंशु', 'अंशुला'], ['अंशु', 'अंशुलाच'],
        ['मंजु', 'मंजुला'], ['मधु', 'मधुला'], ['ऋतु', 'ऋतुला'], ['मृदु', 'मृदुला'], ['बकु', 'बकुला'], ['वत्स', 'वत्सला'], ['प्रेम', 'प्रेमला'], ['हेम', 'हेमला'],
        ['अंशू', 'अंशूला'], ['मंजू', 'मंजूला'], ['अंजू', 'अंजूला'],
        ['सुनी', 'सुनीला'], ['सुशी', 'सुशीला'], ['अनि', 'अनिला'], ['रामा', 'रामाला'], ['रामा', 'रामाने'], ['मा', 'माने'], ['सो', 'सोनं'],
        ['सुनील', 'सुनीलांना'], ['दीप', 'दीपांना'], ['ललित', 'ललितांनी'], // respectful "to Sunil" = "to Sunila"
        ['दीपा', 'दीपांना'], ['सुनीला', 'सुनीलांना'], ['रामा', 'रामाकडे'], ['रामा', 'रामाकडून'], // the same words, said of Deep, Sunil, Ram
        ['शिवा', 'शिवा नी'], ['रवी', 'रवी ना'], ['श्याम', 'श्याम ला'], ['मा', 'मा ने'], // one name heard as two words
    ])('%s is not picked by "%s", and is still picked by the bare name', (name, words) => {
        const team = [person('x', name, 'Worker')];
        expect(who(words, team)).toBeNull();
        expect(who(name, team)).toBe('x');
    });

    it.each([['रवी', 'रवींना'], ['शिवाजी', 'शिवाजींनी'], ['रेखा', 'रेखा यांना'], ['गणेश', 'गणेशकडे'], ['गणेश', 'गणेशकडून'], ['गणेश', 'गणेशच']])('%s is picked by "%s"', (name, words) => {
        expect(who(words, [person('x', name, 'Worker')])).toBe('x');
    });

    it.each([
        ['रमेश', 'रमेशला'], ['रमेश', 'रमेशलाच'], ['रमेश', 'रमेशने'], ['रमेश', 'रमेशनं'], ['रमेश पाटील', 'रमेशला'], ['बाळू', 'बाळूला'], ['श्याम', 'श्यामने'], ['अंशु', 'अंशुनं'],
    ])('%s is picked by "%s", the ordinary way work is handed over', (name, words) => {
        expect(who(words, [person('x', name, 'Worker')])).toBe('x');
    });

    it('a word that is itself somebody\'s name is that name, never another name with an ending', () => {
        expect(who('श्यामला', [person('m', 'श्याम', 'Worker'), person('f', 'श्यामला', 'Worker')])).toBe('f');
        expect(who('मंजुला', [person('a', 'मंजु', 'Worker'), person('b', 'मंजुला पाटील', 'Worker')])).toBe('b');
        expect(who('मंजुला', [person('a', 'मंजु', 'Worker'), person('b', 'मंजुला', 'Worker'), person('c', 'मंजुला', 'Worker')])).toBeNull();
        expect(who('मोहने', [person('a', 'मोह', 'Worker'), person('b', 'सचिन मोहने', 'Worker')])).toBeNull();
    });

    it('one name word picks only when exactly one member has that word anywhere in the name', () => {
        const surname = [person('a', 'पाटील रमेश', 'Worker'), person('b', 'सुरेश पाटील', 'Worker')];
        expect(who('पाटील', surname)).toBeNull();
        expect(who('पाटीलकडे', surname)).toBeNull();
        expect(who('पाटील यांना', surname)).toBeNull();
        expect(who('सुरेश', surname)).toBe('b');
        expect(who('पाटील रमेश', surname)).toBe('a');
        expect(who('पाटील', [surname[0]])).toBe('a');
        expect(who('पाटील', [person('me', 'आकाश पाटील', 'PrimaryOwner'), surname[0]])).toBeNull();
        expect(who('शंकर', [person('a', 'शंकर', 'Worker'), person('b', 'अनिल शंकर', 'Worker')])).toBeNull();
        const turned = [person('a', 'रमेश पाटील', 'Worker'), person('b', 'पाटील रमेश', 'Worker')];
        for (const words of ['रमेश', 'पाटील', 'रमेश पाटील', 'पाटील रमेश']) expect(who(words, turned)).toBeNull();
    });

    it('a seat word that is also another member\'s surname picks nobody', () => {
        const team = [person('sh', 'शंकर', 'Mukadam'), person('rm', 'रमेश मुकादम', 'Worker')];
        expect(who('मुकादम', team)).toBeNull();
        expect(who('मुकादमाला', team)).toBe('sh');
        expect(who('रमेश मुकादम', team)).toBe('rm');
    });

    it('"संजय कडे" can be a man called Kade; an honorific or an initial alone is nobody\'s name', () => {
        expect(who('संजय कडे', [person('s', 'संजय', 'Worker')])).toBeNull();
        expect(who('श्री', [person('r', 'श्री रमेश पाटील', 'Worker')])).toBeNull();
        expect(who('a', [person('r', 'A Patil', 'Worker')])).toBeNull();
        expect(who('श्री रमेश पाटील', [person('r', 'श्री रमेश पाटील', 'Worker')])).toBe('r');
    });

    it('"कामगाराला" is the one worker when there is exactly one; the bare "कामगार" may mean many and is not', () => {
        const team = [person('sh', 'शंकर', 'Mukadam'), person('rj', 'राजू', 'Worker')];
        expect(who('कामगाराला', team)).toBe('rj');
        expect(who('कामगार', team)).toBeNull();
    });

    it('two mukadams: "मुकादमाला" picks neither', () => {
        expect(who('मुकादमाला', [person('a', 'अ', 'Mukadam'), person('b', 'ब', 'Mukadam')])).toBeNull();
    });

    it('a vowel is no ending: "रमाला" is not "रम"', () => {
        expect(who('रमाला', [person('r', 'रम', 'Worker')])).toBeNull();
    });

    it('a seat with no list can still be heard as itself, and nobody else', () => {
        expect(who('मी', [])).toBe('self');
        expect(who('शंकर', [])).toBeNull();
    });
});
