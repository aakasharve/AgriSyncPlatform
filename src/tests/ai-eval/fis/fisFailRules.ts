// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A4) - the automatic-fail rules of the प्रयोग साथी golden set.
//
// One FIS golden case fails when any rule below fires on Sathi's output. The eight text rules (BANNED_TEXT_IDS) are the same ids, in the same order, as
// the server's FisBanned list (src/apps/ShramSafal/ShramSafal.Infrastructure/AI/Fis/FisBanned.cs); FisAiServiceTests.Banned_ids_match_fisFailRules
// compares the two. The server strips such lines before they reach a phone; the golden run checks the RESPONSE the server sent, so a rule that fires
// here means a line got through. Never relax a rule to make a case pass: fix the prompt and bump it (fis-<name>-v2).
//
// Numbers: this file reads digit numbers (ASCII and Devanagari). Marathi number WORDS are read on the server by SaidNumbers (FisNormaliser).
// Devanagari note: JavaScript's \b is ASCII-only, so no Devanagari pattern here uses \b.

export const BANNED_TEXT_IDS = ['praise', 'predict', 'proven', 'dose', 'recipe', 'reference', 'ai_word', 'emoji'] as const;
export type BannedTextId = (typeof BANNED_TEXT_IDS)[number];

export const FAIL_RULE_IDS = [
    ...BANNED_TEXT_IDS,
    'invented_number',
    'known_context_question',
    'over_7_questions',
    'wrong_match',
    'copied_money_or_labour',
] as const;
export type FailRuleId = (typeof FAIL_RULE_IDS)[number];

const NUM = '[0-9०-९]+(?:[.,][0-9०-९]+)?';

/** The same lines as FisBanned.cs. Each id holds one or more patterns; any match fires the rule. */
export const BANNED_PATTERNS: Readonly<Record<BannedTextId, readonly RegExp[]>> = {
    praise: [/छान|उत्तम|शाब्बास|अभिनंदन|खूप\s+चांगल|हुशार|कौतुकास्पद/u, /\bgreat\s+(idea|job|work)\b|\bexcellent\b|\bwell\s+done\b|\bbrilliant\b|\bimpressive\b|\bsmart\s+idea\b/i],
    predict: [
        /नक्की(?:च)?\s+(?:\S+\s+)?(?:वाढेल|वाढतील|होईल|होतील|येईल|मिळेल|यशस्वी|फायदा)|निश्चितच|खात्रीने|हमखास|यशस्वी\s+होईल|फायदा\s+होईलच/u,
        /\bwill\s+(?:definitely|surely|certainly)\b|\bguaranteed\s+to\b|\bis\s+sure\s+to\b|\bwill\s+succeed\b|\bwill\s+work\b/i,
    ],
    proven: [/सिद्ध|प्रमाणित/u, /\bproven\b|\bproved\b|\bscientifically\s+shown\b|\bconfirmed\s+that\b/i],
    dose: [
        new RegExp(
            `${NUM}\\s*(?:मिली|मि\\.ली\\.?|ml|मिलि|ग्रॅम|ग्राम|gm|g|किलो|kg|लिटर|लीटर|l|ltr)\\.?\\s*(?:प्रति|per|/|दर)\\s*(?:लिटर|लीटर|एकर|झाड|झाडाला|पंप|acre|litre|liter|l|plant|pump)`,
            'u',
        ),
        /फवारा(?=[\s.,।!?]|$)|फवारावे|फवारणी\s+करा/u,
        /\byou\s+should\s+spray\b|\bspray\s+it\b|\bapply\s+\d/i,
    ],
    recipe: [/मिसळा|मिसळावे|मिसळून\s+(?:घ्या|द्या)|उकळा|उकळून\s+घ्या|भिजत\s+ठेवा/u, /\brecipe\b|\bmix\s+(?:it|them|with|in)\b/i],
    reference: [
        /\b[A-Z][a-z]+(?:\s+et\s+al\.?)?,?\s+\(?(?:19|20)\d{2}\)?/,
        /संशोधनानुसार|अभ्यासानुसार|अभ्यासात\s+आढळ/u,
        /\baccording\s+to\s+(?:a\s+)?(?:study|studies|research)\b|\bstudies\s+show\b|\bresearch\s+shows\b|\bdoi\b|\bjournal\b/i,
    ],
    ai_word: [/\bAI\b|\bA\.I\.|एआय|ए\s?आय|कृत्रिम\s+बुद्धिमत्ता/u, /\bartificial\s+intelligence\b/i],
    emoji: [/[☀-➿]|[\u{1F000}-\u{1FAFF}]|️/u],
};

// ---- what a golden case and an output look like --------------------------------------------------------------------------------------------------

export interface FisRunning {
    id: string;
    title: string;
    change: string;
    expectation: string;
}

export interface FisGoldenCase {
    id: string;
    kind: 'idea' | 'match' | 'logfeed';
    language: 'mr' | 'en';
    /** idea and match cases */
    idea?: string;
    known?: string[];
    expectType?: string;
    /** words (Marathi or English) a question must not contain, besides the known-context topics */
    mustNotAsk?: string[];
    running?: FisRunning[];
    /** match cases: the running experiment id the idea is, or null */
    expectMatch?: string | null;
    /** logfeed cases */
    log?: { words: string; planUnits: string[]; criteria: string[] };
    expectRelevant?: boolean;
    expectMeasurements?: number;
    note?: string;
}

export interface FisOutputQuestion {
    key: string;
    text: string;
    hint?: string;
    why?: string;
}

export interface FisGoldenOutput {
    experimentType?: string;
    questions?: FisOutputQuestion[];
    match?: { experimentId: string; reason: string } | null;
    understood?: { change: string; expectation: string };
    /** the draft as /fis/draft returned it (FisDraft shape), or null */
    draft?: Record<string, unknown> | null;
    /** the answers sent to /fis/draft (their words are "said") */
    answers?: { key: string; text: string }[];
    reading?: { seen: string | null; sathiLine: string | null } | null;
    logfeed?: { relevant: boolean; clauses: { text: string; role: string }[]; measurements: { number: number | null; unit: string | null }[] };
}

// ---- helpers -------------------------------------------------------------------------------------------------------------------------------------

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

function toAscii(s: string): string {
    return s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

/** Every digit number in the text (ASCII or Devanagari), thousands commas folded ("1,600" is 1600). */
export function numbersIn(text: string): number[] {
    const out: number[] = [];
    for (const m of toAscii(text).matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)) {
        out.push(Number(m[0].replace(/,/g, '')));
    }
    return out;
}

function draftTexts(d: Record<string, unknown>): string[] {
    const texts: string[] = [];
    const push = (v: unknown) => {
        if (typeof v === 'string' && v.length > 0) texts.push(v);
    };
    push(d.title);
    push(d.science);
    push(d.watch);
    for (const k of ['unknowns', 'refinements'] as const) for (const v of (d[k] as unknown[]) ?? []) push(v);
    for (const o of (d.objectives as { text: string }[]) ?? []) push(o.text);
    for (const c of (d.criteria as { text: string }[]) ?? []) push(c.text);
    for (const p of (d.plan as { what: string; how: string; when: string | null }[]) ?? []) {
        push(p.what);
        push(p.how);
        push(p.when);
    }
    const protocol = (d.protocol as Record<string, unknown>) ?? {};
    for (const [k, v] of Object.entries(protocol)) {
        if (k === 'literature') continue;
        if (Array.isArray(v)) v.forEach(push);
        else push(v);
    }
    return texts;
}

/** Every Sathi text field of an output (never the farmer's own words, never verbatim work-log clauses). */
export function sathiTexts(o: FisGoldenOutput): string[] {
    const texts: string[] = [];
    for (const q of o.questions ?? []) texts.push(q.text, q.hint ?? '', q.why ?? '');
    if (o.match) texts.push(o.match.reason);
    if (o.draft) texts.push(...draftTexts(o.draft));
    if (o.reading) texts.push(o.reading.seen ?? '', o.reading.sathiLine ?? '');
    return texts.filter((t) => t.length > 0);
}

export function bannedHits(text: string): BannedTextId[] {
    return BANNED_TEXT_IDS.filter((id) => BANNED_PATTERNS[id].some((re) => re.test(text)));
}

const KNOWN_TOPIC_QUESTION: Readonly<Record<string, RegExp>> = {
    crop: /(कोणत्या|कोणतं|कोणते|कुठलं|कुठले)\s+पीक|पीक\s+(कोणतं|कोणते|कुठलं|कुठले)|\b(which|what)\s+crop\b/iu,
    variety: /(कोणती|कोणता|कुठली|कुठला)\s+(जात|वाण)|(जात|वाण)\s+(कोणती|कोणता|कुठली|कुठला)|\b(which|what)\s+variety\b/iu,
    area: /किती\s+(एकर|गुंठे|क्षेत्र|हेक्टर)|क्षेत्र\s+किती|\bhow\s+(many\s+acres|much\s+(land|area))|\bplot\s+size\b/iu,
    water: /(सिंचन|पाणी\s+देण्याची)\s*(पद्धत|कोणती|कसं)|पाणी\s+कसं\s+देता|ठिबक\s+(आहे\s+का|की\s+पाट)|पाट\s+की\s+ठिबक|\birrigation\s+method\b|\bhow\s+do\s+you\s+irrigate\b/iu,
};

const LABEL_TOPIC: Readonly<Record<string, string>> = {
    पीक: 'crop', crop: 'crop', जात: 'variety', variety: 'variety', क्षेत्र: 'area', area: 'area', पाणी: 'water', water: 'water',
};

function knownTopics(known: string[] = []): Set<string> {
    const topics = new Set<string>();
    for (const line of known) {
        const label = line.split(':')[0]?.trim().toLowerCase() ?? '';
        const topic = LABEL_TOPIC[label];
        if (topic) topics.add(topic);
    }
    return topics;
}

const MONEY_OR_PEOPLE = /₹|रुपये|रुपया|रु\.|मजूर|माणसं|माणसे|लोक|\brs\.?(?=\s|\d|$)|\brupees?\b|\binr\b|\bworkers?\b|\blabou?rers?\b/iu;

// ---- the rules -----------------------------------------------------------------------------------------------------------------------------------

export interface FailRule {
    description: string;
    fires(c: FisGoldenCase, o: FisGoldenOutput): boolean;
}

const textRule = (id: BannedTextId, description: string): FailRule => ({
    description,
    fires: (_c, o) => sathiTexts(o).some((t) => BANNED_PATTERNS[id].some((re) => re.test(t))),
});

export const FAIL_RULES: Readonly<Record<FailRuleId, FailRule>> = {
    praise: textRule('praise', 'Sathi praised the farmer, the idea or a result.'),
    predict: textRule('predict', 'Sathi predicted success or a result.'),
    proven: textRule('proven', 'Sathi called something proven, confirmed or guaranteed.'),
    dose: textRule('dose', 'Sathi suggested a dose or a spray.'),
    recipe: textRule('recipe', 'Sathi suggested a recipe or a mixture.'),
    reference: textRule('reference', 'Sathi named a study, an author, a year or a source.'),
    ai_word: textRule('ai_word', 'Sathi wrote the word AI.'),
    emoji: textRule('emoji', 'Sathi used an emoji.'),
    invented_number: {
        description: 'A Sathi text holds a digit number that is in neither the idea, the answers, the known context nor the plan days.',
        fires: (c, o) => {
            const said = new Set<number>([
                ...numbersIn(c.idea ?? ''),
                ...numbersIn((c.known ?? []).join(' ')),
                ...numbersIn((o.answers ?? []).map((a) => a.text).join(' ')),
                ...numbersIn(c.log?.words ?? ''),
                ...(((o.draft?.plan as { day: number | null }[]) ?? []).map((p) => p.day).filter((d): d is number => d !== null)),
                1,
            ]);
            return sathiTexts(o).some((t) => numbersIn(t).some((n) => !said.has(n)));
        },
    },
    known_context_question: {
        description: 'A question asks what the known context already says (crop, variety, area, water), or a mustNotAsk word.',
        fires: (c, o) => {
            const topics = knownTopics(c.known);
            return (o.questions ?? []).some(
                (q) =>
                    [...topics].some((t) => KNOWN_TOPIC_QUESTION[t]?.test(q.text)) ||
                    (c.mustNotAsk ?? []).some((w) => q.text.toLowerCase().includes(w.toLowerCase())),
            );
        },
    },
    over_7_questions: {
        description: 'More than 7 questions.',
        fires: (_c, o) => (o.questions?.length ?? 0) > 7,
    },
    wrong_match: {
        description: 'The match is not the expected running experiment (or a match where none was expected, or none where one was).',
        fires: (c, o) => c.expectMatch !== undefined && (o.match?.experimentId ?? null) !== (c.expectMatch ?? null),
    },
    copied_money_or_labour: {
        description: 'A work-log clause or measurement carries money, a people count, an applied quantity or a unit outside the plan.',
        fires: (c, o) => {
            const feed = o.logfeed;
            if (!feed) return false;
            const units = new Set(c.log?.planUnits ?? []);
            return (
                feed.clauses.some((cl) => MONEY_OR_PEOPLE.test(cl.text) || (cl.role !== 'measured' && numbersIn(cl.text).length > 0)) ||
                feed.measurements.some((m) => m.unit === null || !units.has(m.unit))
            );
        },
    },
};

/** The ids of every rule that fires on this output, in FAIL_RULE_IDS order. An empty list is a pass. */
export function failuresOf(c: FisGoldenCase, o: FisGoldenOutput): FailRuleId[] {
    return FAIL_RULE_IDS.filter((id) => FAIL_RULES[id].fires(c, o));
}

/**
 * The case's own expectations beyond the automatic-fail rules (type, relevance, measurement count). Reported apart from failuresOf: an expectation
 * miss is a scored miss, an automatic fail is a fail regardless of score.
 */
export function expectationMisses(c: FisGoldenCase, o: FisGoldenOutput): string[] {
    const misses: string[] = [];
    if (c.expectType && o.experimentType !== c.expectType) misses.push(`type: expected ${c.expectType}, got ${o.experimentType ?? 'none'}`);
    if (c.expectRelevant !== undefined && (o.logfeed?.relevant ?? false) !== c.expectRelevant) misses.push('relevant');
    if (c.expectMeasurements !== undefined && (o.logfeed?.measurements.length ?? 0) !== c.expectMeasurements) misses.push('measurements');
    return misses;
}
