// spec: farmer-experiments-fis-2026-11-30 (CTO call 8; Global Constraints "Language") - the fixed question bank on the phone, in the language he uses.
//
// The Marathi questions are the shared bank (`sync-contract/schemas/fis-question-bank.json`, read by the server too). It holds Marathi only, so the
// English twins live here, one per (type, question key); Marathi mode reads the bank and nothing else. Only a question whose words ARE a bank
// question is ever swapped: a question Sathi wrote is left exactly as it came. An English twin keeps the bank's Marathi fill cues (his answer may
// still be spoken in Marathi) and adds the English one. Pure.
import { FisQuestion, type FisQuestionType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import bankJson from '../../../../../../../sync-contract/schemas/fis-question-bank.json';

type Language = 'mr' | 'en';

interface Words {
    text: string;
    hint: string;
    why: string;
    chips: string[];
    noComparison: string[];
}

const w = (text: string, hint: string, why: string, chips: string[] = [], noComparison: string[] = []): Words => ({ text, hint, why, chips, noComparison });

const WHY_CHANGE = 'If the exact change is known, the same can be done again.';
const WHY_USUAL_PART = 'With a part kept as usual, you can see whether the difference comes from the trial.';
const WHY_BASELINE = 'With a starting number, a later difference can be measured.';
const WHY_ENOUGH = 'If you decide beforehand how much is enough, the result is judged by your own measure.';
const WHY_STOP = 'Better to decide beforehand when to stop if something goes wrong.';
const WHY_OTHER = 'With another change, you cannot tell what caused the difference.';
const HINT_ONE = 'In one sentence';
const HINT_ROWS = '‘rows 1 to 4 trial, rows 5 to 8 as usual’';
const NO_COMPARISON = ['No comparison'];
const YES_NO = ['No', 'Yes'];
const SMALL_OR_UNKNOWN = ['Even a small difference', 'Do not know'];
const TIME_SAVED = ['A quarter', 'Half', 'Do not know'];

// PROPOSED (English) - every line below, until the founder reads them.
const ENGLISH: Record<string, Record<string, Words>> = {
    nutrition: {
        change: w('Exactly what will you give, how much and how often?', '‘what · how much · every how many days · how (drip / spray)’', WHY_CHANGE),
        comparison: w('Which rows will get it, and which will stay as usual?', HINT_ROWS, WHY_USUAL_PART, NO_COMPARISON, NO_COMPARISON),
        baseline: w('What you want to see change: how much is it now?', 'Say a number, or ‘not measured yet’', WHY_BASELINE, ['Not measured yet', 'No weighing scale']),
        min_effect: w('How much difference would make you call it ‘useful’?', '‘ten percent more’ · ‘20 grams more’', WHY_ENOUGH, ['Even a small difference', 'More than 10%', 'Do not know']),
        stop_rule: w('If no difference shows, or the leaves get worse, what will you do?', HINT_ONE, WHY_STOP),
        other_changes: w('Any other change in water, fertiliser or spraying in this period?', 'Yes / No', WHY_OTHER, YES_NO),
    },
    irrigation: {
        change: w('When and how long do you water now, and what will you change?', '‘now 12 to 2 in the afternoon, then 5 to 7 early morning’', 'If both the old and the new way are known, they can be compared.'),
        comparison: w('Which part gets the new way, and which the old way?', '‘valve 1 at the new time, valve 2 at the old time’', 'With a part on the old way, you can see whether the difference comes from the trial.', ['Will change both'], ['Will change both']),
        measure: w('How will you measure the water?', 'Meter · motor hours', 'If the water can be measured, the difference shows in numbers.', ['Water meter', 'Motor hours', 'Cannot measure']),
        min_effect: w('How much water saved would make you call it ‘useful’?', '‘a quarter’ · ‘500 litres a day’', WHY_ENOUGH, ['Even a little', 'A quarter', 'Do not know']),
        stop_rule: w('How will you know the plant is under stress, and what will you do then?', HINT_ONE, WHY_STOP),
        other_changes: w('Any change in fertiliser or spraying in this period?', 'Yes / No', WHY_OTHER, YES_NO),
    },
    machinery: {
        build: w('What is the machine made from: motor, battery, cost?', '‘drill motor, 12 volt, 2800 rupees’', 'If how it was built is known, someone else can build it the same way.'),
        comparison: w('How will you compare: same person, half the time the old way, half with the machine?', 'Yes, or tell your own way', 'If one person works both ways, you can see whether the difference comes from the machine.', ['Yes, like that', 'No comparison'], NO_COMPARISON),
        baseline_rate: w('How much of this work gets done in an hour the old way now?', 'Say a number', 'If today’s speed is known, the difference the machine makes can be measured.', ['Do not know']),
        safety: w('What is there to stop anyone getting hurt?', '‘stops when the button is let go’', 'No one should get hurt while using the machine.', ['There is a lock', 'Nothing']),
        min_effect: w('How much time saved would make you call it ‘useful’?', '‘a quarter’ · ‘half’', WHY_ENOUGH, TIME_SAVED),
        stop_rule: w('If the machine jams or your hand hurts, what will you do?', HINT_ONE, WHY_STOP),
        reliability: w('How long does the machine run on one charge, or in one go?', 'Hours', 'How long the machine lasts is also a useful measure.', ['Two hours', 'Four hours', 'Do not know']),
    },
    soil: {
        change: w('Exactly what will you change in the soil, and on how much area?', '‘what you will do · how many rows or gunthas’', WHY_CHANGE),
        comparison: w('Which part will get it, and which will stay as usual?', HINT_ROWS, WHY_USUAL_PART, NO_COMPARISON, NO_COMPARISON),
        baseline: w('How is the soil now: moisture, hardness, soil test?', 'Say what you know', 'If the starting state is known, a later difference can be told.', ['Soil test done', 'No soil test']),
        min_effect: w('What difference would make you call it ‘useful’?', HINT_ONE, WHY_ENOUGH, SMALL_OR_UNKNOWN),
        stop_rule: w('If you see a bad effect on the crop, what will you do?', HINT_ONE, WHY_STOP),
        other_changes: w('Any other change in water, fertiliser or spraying in this period?', 'Yes / No', WHY_OTHER, YES_NO),
    },
    pest: {
        change: w('Which pest or disease, and what will you do differently for it?', '‘which pest · what you will do · how often’', WHY_CHANGE),
        comparison: w('Which part will get it, and which will stay as usual?', HINT_ROWS, WHY_USUAL_PART, NO_COMPARISON, NO_COMPARISON),
        baseline: w('On how many plants or leaves do you see this pest now?', '‘on 5 plants out of 20’', WHY_BASELINE, ['Not counted yet']),
        min_effect: w('How much difference would make you call it ‘useful’?', '‘half as many plants’ · ‘even a small difference’', WHY_ENOUGH, SMALL_OR_UNKNOWN),
        stop_rule: w('If you see harm to the crop or the leaves, what will you do?', HINT_ONE, WHY_STOP),
        other_changes: w('Any other spraying or fertiliser change in this period?', 'Yes / No', WHY_OTHER, YES_NO),
    },
    labour: {
        change: w('Which way of doing the work will you change?', '‘who does the work · how · how many people’', WHY_CHANGE),
        comparison: w('How will you compare: the same work done the old way and the new way?', 'Yes, or tell your own way', 'If both ways are tried on similar work, you can see whether the difference comes from the way of working.', ['Yes, like that', 'No comparison'], NO_COMPARISON),
        baseline: w('How much time, or how many people, does this work take now?', 'Say a number', 'If today’s time is known, the difference the new way makes can be measured.', ['Do not know']),
        min_effect: w('How much time saved would make you call it ‘useful’?', '‘a quarter’ · ‘half’', WHY_ENOUGH, TIME_SAVED),
        stop_rule: w('If the work gets worse or someone has trouble, what will you do?', HINT_ONE, WHY_STOP),
        other_changes: w('Any other change in the work in this period?', 'Yes / No', WHY_OTHER, YES_NO),
    },
    general: {
        change: w('Exactly what will you change?', HINT_ONE, WHY_CHANGE),
        comparison: w('Where will you make the change, and where will you keep things as usual?', HINT_ROWS, WHY_USUAL_PART, NO_COMPARISON, NO_COMPARISON),
        baseline: w('How are things now: has anything been measured?', 'Say a number, or ‘not measured yet’', WHY_BASELINE, ['Not measured yet']),
        min_effect: w('How much difference would make you call it ‘useful’?', HINT_ONE, WHY_ENOUGH, SMALL_OR_UNKNOWN),
        stop_rule: w('If no difference shows, or something goes wrong, what will you do?', HINT_ONE, WHY_STOP),
        other_changes: w('Any other change in this period?', 'Yes / No', WHY_OTHER, YES_NO),
    },
};

/** The bank's fill cue "as usual", and its English twin (PROPOSED (English)). */
const CUE_AS_USUAL: Readonly<Record<string, string>> = { 'नेहमीसारख': 'as usual' };

const rawTypes = (): Record<string, unknown[]> => (bankJson as unknown as { types: Record<string, unknown[]> }).types;

/** One type's Marathi questions, each through the contract's own schema (an unreadable bank gives none, never a crash). */
function marathi(type: string): FisQuestionType[] {
    try {
        const list = rawTypes()[type];
        return (Array.isArray(list) ? list : []).slice(0, 7).map(q => FisQuestion.parse(q));
    } catch {
        return [];
    }
}

function english(type: string, mr: FisQuestionType): FisQuestionType | null {
    const words = ENGLISH[type]?.[mr.key];
    if (!words) return null;
    const fills = mr.fills.map(f => ({ key: f.key, cues: [...f.cues, ...f.cues.flatMap(c => (CUE_AS_USUAL[c] ? [CUE_AS_USUAL[c]] : []))].slice(0, 6) }));
    return { ...mr, ...words, chips: [...words.chips], noComparison: [...words.noComparison], fills };
}

/** The bank's questions of one type in one language. */
export function bankQuestions(type: string, language: Language): FisQuestionType[] {
    const list = marathi(type);
    return language === 'en' ? list.map(q => english(type, q) ?? q) : list;
}

/**
 * A ready answer (chip) of a BANK question as it reads in `language`, whichever language he tapped it in. Only what is SHOWN: the stored answer
 * is never changed. Anything that is not a bank question's ready answer (his own words, a question Sathi wrote) comes back as it is.
 */
export function chipIn(question: Pick<FisQuestionType, 'key' | 'text'> | null | undefined, text: string, language: Language): string {
    if (!question) return text;
    for (const type of Object.keys(ENGLISH)) {
        const mr = marathi(type).find(b => b.key === question.key);
        const en = mr ? english(type, mr) : null;
        if (!mr || !en || (question.text !== mr.text && question.text !== en.text)) continue;
        const [from, to] = language === 'en' ? [mr, en] : [en, mr];
        const at = from.chips.indexOf(text);
        if (at >= 0 && to.chips[at]) return to.chips[at];
    }
    return text;
}

/** These questions with every BANK question among them in `language`; `type` is looked at first. Any other question comes back untouched. */
export function localiseBankQuestions(questions: readonly FisQuestionType[], type: string | null, language: Language): FisQuestionType[] {
    const order = [...new Set([type ?? 'general', 'general', ...Object.keys(ENGLISH)])];
    return questions.map(q => {
        for (const t of order) {
            const mr = marathi(t).find(b => b.key === q.key);
            const en = mr ? english(t, mr) : null;
            if (!mr || !en || (q.text !== mr.text && q.text !== en.text)) continue;
            return language === 'en' ? en : mr;
        }
        return q;
    });
}
