/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane PERM) - the words of "kinds of work he may record". One language at a time (Marathi
 * mode: Marathi only; English mode: English only). A kind's own name is the result screen's part name (REUSED, `partNameIn`); every other line is
 * PROPOSED, with its English twin.
 */
import { LIMITABLE_WORK_KINDS, type WorkKind } from '../../core/session/workKinds';
import type { PartKey } from '../logs/components/voiceResult/resultModel';
import { partNameIn } from '../logs/components/voiceResult/partNames';

/** The result screen's part for each kind (one vocabulary with the record). */
export const PART_OF_KIND: Readonly<Record<WorkKind, PartKey>> = {
    cropActivities: 'crop',
    irrigation: 'irrigation',
    inputs: 'inputs',
    labour: 'labour',
    machinery: 'machinery',
    activityExpenses: 'expense',
};

/** A kind's name in his language: पीक काम, पाणी, औषध / खत, मजूर, यंत्र, खर्च (REUSED part names). */
export const kindName = (kind: WorkKind, language: string | null | undefined): string => partNameIn(PART_OF_KIND[kind], language);

const kindNames = (kinds: readonly WorkKind[], language: string | null | undefined): string => kinds.map(k => kindName(k, language)).join(', ');

export interface WorkKindWords {
    /** CTO ruling Q3 A: "‹kind› नोंदवण्याची परवानगी नाही — मालकाला सांगा". */
    notAllowedLine: (kinds: readonly WorkKind[]) => string;
    /** The rest of the record was saved; his recording is kept with it. */
    restSavedLine: string;
    /** A recording that held ONLY such kinds: nothing was saved, his recording is kept. */
    nothingSavedTitle: string;
    keptLine: string;
}

const mr = (language: string | null | undefined): WorkKindWords => ({
    notAllowedLine: kinds => `${kindNames(kinds, language)} नोंदवण्याची परवानगी नाही — मालकाला सांगा`, // PROPOSED (Marathi) - CTO ruling Q3 A
    restSavedLine: 'बाकी काम जतन झालं. तुमचा आवाज नोंदीसोबत आहे.', // PROPOSED (Marathi)
    nothingSavedTitle: 'हे जतन झालं नाही', // PROPOSED (Marathi)
    keptLine: 'जे बोललात ते फोनमध्ये ठेवलं आहे — काही हरवत नाही.', // REUSED - checkSaveWords.keptNote
});

const en = (language: string | null | undefined): WorkKindWords => ({
    notAllowedLine: kinds => `You may not record ${kindNames(kinds, language)} — tell the owner`, // PROPOSED (English)
    restSavedLine: 'The rest of the work was saved. Your voice is kept with the record.', // PROPOSED (English)
    nothingSavedTitle: 'This was not saved', // PROPOSED (English)
    keptLine: 'What you said is kept on this phone — nothing is lost.', // REUSED - checkSaveWords.keptNote (English)
});

/** English only for 'en'; every other language reads Marathi. */
export const workKindWords = (language: string | null | undefined): WorkKindWords => (language === 'en' ? en(language) : mr(language));

/** pilot lane PERM (S4.5) - the words of the team card's row "काय नोंदवू शकतात" and its tick sheet. */
export interface TeamWorkKindWords {
    rowLabel: string;
    all: string;
    sheetTitle: string;
    alwaysOpen: string;
    newOnly: string;
    pickOne: string;
    save: string;
    cancel: string;
    /** The row's value: "सर्व कामं", or the kinds he may record in the contract's order. */
    summary: (kinds: readonly WorkKind[] | null) => string;
}

const teamMr = (language: string | null | undefined): TeamWorkKindWords => ({
    rowLabel: 'काय नोंदवू शकतात', // PROPOSED (Marathi) - contract §2.1
    all: 'सर्व कामं', // PROPOSED (Marathi) - contract §2.1
    sheetTitle: 'हे काय नोंदवू शकतात?', // PROPOSED (Marathi)
    alwaysOpen: 'निरीक्षण आणि आठवणी नेहमी नोंदवता येतात.', // PROPOSED (Marathi) - CTO ruling Q2
    newOnly: 'बदल फक्त यापुढच्या नोंदींना लागू. आधीच्या नोंदी आहेत तशाच राहतील.', // PROPOSED (Marathi) - founder 1-B
    pickOne: 'किमान एक काम निवडा. एखाद्याचं काम थांबवायचं असेल तर "काम थांबवा" वापरा.', // PROPOSED (Marathi)
    save: 'ठेवा', // REUSED - the plot row's word (plotScopeCopy.save)
    cancel: 'राहू द्या', // REUSED - the plot row's word (plotScopeCopy.cancel)
    summary: kinds => (kinds === null ? 'सर्व कामं' : kindNames(kinds, language)),
});

const teamEn = (language: string | null | undefined): TeamWorkKindWords => ({
    rowLabel: 'May record', // PROPOSED (English)
    all: 'All work', // PROPOSED (English)
    sheetTitle: 'What may this person record?', // PROPOSED (English)
    alwaysOpen: 'Observations and reminders can always be recorded.', // PROPOSED (English)
    newOnly: 'A change applies to new records only. Earlier records stay as they are.', // PROPOSED (English)
    pickOne: 'Choose at least one. To stop someone else from working, use "Pause work".', // PROPOSED (English)
    save: 'Keep', // REUSED - plotScopeCopy.save (English)
    cancel: 'Not now', // REUSED - plotScopeCopy.cancel (English)
    summary: kinds => (kinds === null ? 'All work' : kindNames(kinds, language)),
});

export const teamWorkKindWords = (language: string | null | undefined): TeamWorkKindWords => (language === 'en' ? teamEn(language) : teamMr(language));

// ── R18 W5.2 / W5.3 (D-243; approved R18 picture 8): the limits said BEFORE he speaks ─────────────────────────────────────────────────

/** Does this answer limit him at all? `null` (every kind, or not known) and a full list do not: nothing is drawn. */
export const limitsKinds = (allowed: ReadonlySet<WorkKind> | null): allowed is ReadonlySet<WorkKind> =>
    allowed !== null && LIMITABLE_WORK_KINDS.some(kind => !allowed.has(kind));

/** The kinds he may record, and those closed to him, in the contract's order. */
export const splitKinds = (allowed: ReadonlySet<WorkKind>): { open: WorkKind[]; closed: WorkKind[] } => ({
    open: LIMITABLE_WORK_KINDS.filter(kind => allowed.has(kind)),
    closed: LIMITABLE_WORK_KINDS.filter(kind => !allowed.has(kind)),
});

export interface LimitWords {
    /** The mic page's box (picture 8, "Mukadam's mic page"). */
    onlyThese: string;
    alwaysOpen: string;
    closedLine: (kinds: readonly WorkKind[]) => string;
    /** The हजेरी door with मजूर closed (picture 8, last screen). */
    labourClosed: string;
    tellOwner: string;
    youMay: (kinds: readonly WorkKind[]) => string;
    /** The closed mic card's title: the door he came from. */
    attendanceTitle: string;
    micOff: string;
    needsOwner: string;
    goBack: string;
    /** "असं सांगा" on the mic card, built from what he may record. */
    example: (allowed: ReadonlySet<WorkKind>) => string;
}

/** One short spoken clause per kind; the first two allowed are said (R18 picture 8: "आज पाच मजूर होते, ठिबकने दोन तास पाणी दिलं."). */
const SAID_ORDER: readonly WorkKind[] = ['labour', 'cropActivities', 'irrigation', 'inputs', 'machinery', 'activityExpenses'];
const CLAUSE_MR: Readonly<Record<WorkKind, string>> = {
    labour: 'पाच मजूर होते', // APPROVED R18 picture 8
    irrigation: 'ठिबकने दोन तास पाणी दिलं', // APPROVED R18 picture 8
    cropActivities: 'पूर्ण दिवस छाटणी केली', // APPROVED R18 picture 5 (his words)
    inputs: 'कॉन्फिडॉर अडीचशे एमएल फवारलं', // PROPOSED (Marathi) - today's example's product
    machinery: 'ट्रॅक्टरने रोटर मारला', // PROPOSED (Marathi)
    activityExpenses: 'डिझेलवर पाचशे रुपये खर्च झाले', // PROPOSED (Marathi)
};
const CLAUSE_EN: Readonly<Record<WorkKind, string>> = {
    labour: 'there were five workers', // PROPOSED (English)
    irrigation: 'gave two hours of drip water', // PROPOSED (English)
    cropActivities: 'did pruning all day', // PROPOSED (English)
    inputs: 'sprayed 250 ml of Confidor', // PROPOSED (English)
    machinery: 'ran the rotavator with the tractor', // PROPOSED (English)
    activityExpenses: 'spent 500 rupees on diesel', // PROPOSED (English)
};
const NOTHING_OPEN_MR = 'पानांवर डाग दिसले'; // PROPOSED (Marathi) - an observation, always open
const NOTHING_OPEN_EN = 'saw spots on the leaves'; // PROPOSED (English)

const exampleOf = (allowed: ReadonlySet<WorkKind>, clauses: Readonly<Record<WorkKind, string>>, none: string, today: string): string => {
    const said = SAID_ORDER.filter(kind => allowed.has(kind)).slice(0, 2).map(kind => clauses[kind]);
    return `“${today} ${(said.length > 0 ? said : [none]).join(', ')}.”`;
};

const limitMr = (language: string | null | undefined): LimitWords => ({
    onlyThese: 'तुम्ही फक्त हे काम नोंदवू शकता', // APPROVED R18 picture 8
    alwaysOpen: 'निरीक्षण आणि उद्याचं काम कधीही सांगू शकता.', // APPROVED R18 picture 8
    closedLine: kinds => `${kindNames(kinds, language)} — मालकाची परवानगी नाही`, // APPROVED R18 picture 8
    labourClosed: 'तुम्हाला मजूर (हजेरी) नोंदवण्याची परवानगी नाही.', // APPROVED R18 picture 8
    tellOwner: 'मालकाला सांगा. परवानगी मिळाली की इथेच बोलता येईल.', // APPROVED R18 picture 8
    youMay: kinds => `तुम्ही ${kindNames(kinds, language)} नोंदवू शकता.`, // APPROVED R18 picture 8
    attendanceTitle: 'आजची हजेरी', // REUSED - entryWords HOME_WORDS.attendance (R18 picture 8)
    micOff: 'माइक बंद आहे', // APPROVED R18 picture 8
    needsOwner: 'आधी मालकाची परवानगी लागेल', // APPROVED R18 picture 8
    goBack: 'मागे जा', // APPROVED R18 picture 8
    example: allowed => exampleOf(allowed, CLAUSE_MR, NOTHING_OPEN_MR, 'आज'),
});

const limitEn = (language: string | null | undefined): LimitWords => ({
    onlyThese: 'You may record only this work', // PROPOSED (English)
    alwaysOpen: 'You can always tell an observation and tomorrow’s work.', // PROPOSED (English)
    closedLine: kinds => `${kindNames(kinds, language)} — not allowed by the owner`, // PROPOSED (English)
    labourClosed: 'You may not record workers (attendance).', // PROPOSED (English)
    tellOwner: 'Tell the owner. Once he allows it, you can speak right here.', // PROPOSED (English)
    youMay: kinds => `You may record ${kindNames(kinds, language)}.`, // PROPOSED (English)
    attendanceTitle: 'Today’s attendance', // PROPOSED (English)
    micOff: 'The mic is off', // PROPOSED (English)
    needsOwner: 'The owner’s permission comes first', // PROPOSED (English)
    goBack: 'Go back', // PROPOSED (English)
    example: allowed => exampleOf(allowed, CLAUSE_EN, NOTHING_OPEN_EN, 'Today'),
});

/** English only for 'en'; every other language reads Marathi. */
export const limitWords = (language: string | null | undefined): LimitWords => (language === 'en' ? limitEn(language) : limitMr(language));
