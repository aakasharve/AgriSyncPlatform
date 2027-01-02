/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13; inventory LP-09..LP-15, LP-21, LP-24)
 *
 * The ONE result screen's view model, built from REAL logs (never the preview's sample day). Pure.
 *
 * Rules it keeps (founder PLR-D1 rounds 2-5, doctrine P4):
 *   - EIGHT parts of a day. A part he did not mention is listed as "not mentioned" — never as a 0.
 *   - A value is shown only as it was recorded: no count, hour or rupee is computed, nothing is summed.
 *   - His words are colour-marked ONLY with a phrase that is VERIFIED: the item's `sourceText`, not flagged
 *     unverified by the server (`provenanceVerified !== false`), and found word-for-word in his transcript.
 *     An item without such a phrase is shown without a quote; no phrase is ever made up.
 *   - An item the server could NOT verify (`provenanceVerified === false`) is never a plain fact: it carries
 *     `verified: false` (the screen shows the approved "हे मी नक्की ऐकलं नाही" flag) and does not make its
 *     part "told" — the ring's own rule (`dayCategoryCoverage` drops such items too). Its part reads "not sure",
 *     never "not said" (PLR-D1 LP-19: never tell him he did not say what the screen shows he said).
 *   - ONE rule for the ring and the eight parts (round 3): a part is "told" exactly when the ring's own coverage
 *     says so (`toldParts`). So the money he states on labour, a spray or a machine makes खर्च told (and is shown
 *     there, as he said it; since R15, 16 Dec, a machine's money is shown with the machine and खर्च reads इतर खर्च), water that was not given is a stoppage (not पाणी ✓), a spray tank's water belongs
 *     to the spray, and an "issue" note is a stoppage — each exactly where the ring puts it.
 *   - The screen is the plot's WHOLE DAY: the recording just made, and the day's earlier ones newest first.
 *     One recording that named several plots became several logs; it is still ONE recording here.
 */
import { addedFromOf, type AddedFrom } from '../../../../domain/logs/addedFrom';
import { LogVerificationStatus, type ActivityExpenseEvent, type DailyLog, type IrrigationEvent, type ObservationNote, type PlannedTask } from '../../../../types';
import { t } from '../../../../i18n/translations';
import { formatFarmerLogTime } from '../../../../core/navigation/helpers';
import { isCompletedIrrigationEvent } from '../../services/irrigationCompletion';
import type { IconName } from '../shramsathi/understandingRing/icons';
import { EACH, inputNamesOf, productBoxesOf, type ProductBox } from './productModel';
import { verifiedParts, verifiedPhrase, type Sourced } from './phraseModel';
import { toldParts } from './dayRingModel';
import { workTypeNameIn } from '../../../../shared/names/namesIn';
import { ruleWithheldCopy } from '../../../../i18n/ruleWithheldTranslations';
import { toDevanagariDigits } from '../../../../shared/utils/marathiDigits';
import { reminderTasksOf } from '../../../../core/domain/helpers/plannedTaskTags';
import { saidMachineWord } from '../../../../shared/names/machineWord';
import { rateBasisWords, rateIsPerPersonDay } from './rateBasisWords';
import { machineMoneyKind, machineMoneyLines } from './machineMoney';
import { withoutMoney } from './hiddenMoney';
import { estimateWords } from '../../../finance/estimates/estimateWords';
import { labourPartsView, type LabourPartsView } from './labourParts';

export type PartKey = 'crop' | 'labour' | 'irrigation' | 'inputs' | 'expense' | 'machinery' | 'observation' | 'planned';

export interface PartMeta {
    key: PartKey;
    label: string;
    /** Tint of the part's row and of its phrases in his words. */
    tint: string;
    /** The ring's own icon for this part: one picture for "water" everywhere. */
    icon: IconName;
}

// PROPOSED (Marathi) — the part names of the founder-approved design preview (postVoiceResult/model.ts), not yet reviewed.
export const PARTS: readonly PartMeta[] = [
    { key: 'crop', label: 'पीक काम', tint: '#dcfce7', icon: 'work' },
    { key: 'labour', label: 'मजूर', tint: '#fef3c7', icon: 'labour' },
    { key: 'irrigation', label: 'पाणी', tint: '#cffafe', icon: 'water' },
    { key: 'inputs', label: 'औषध / खत', tint: '#ede9fe', icon: 'inputs' },
    { key: 'expense', label: 'इतर खर्च', tint: '#e0f2fe', icon: 'expenses' }, // R15 founder 16 Dec: a machine's money shows with the machine
    { key: 'machinery', label: 'यंत्र', tint: '#fee2e2', icon: 'machinery' },
    { key: 'observation', label: 'निरीक्षण', tint: '#fce7f3', icon: 'observations' },
    { key: 'planned', label: 'उद्याचं काम', tint: '#ffedd5', icon: 'reminders' },
];

export const partMeta = (key: PartKey): PartMeta => PARTS.find(p => p.key === key) ?? PARTS[0];

/** spec I18 — the eight part names in English (PROPOSED (English)); `partNames.partNameIn` reads both. */
export const PART_LABEL_EN: Readonly<Record<PartKey, string>> = {
    crop: 'Crop work', // PROPOSED (English)
    labour: 'Labour', // PROPOSED (English)
    irrigation: 'Water', // PROPOSED (English)
    inputs: 'Sprays / fertiliser', // PROPOSED (English)
    expense: 'Other expenses', // PROPOSED (English) — R15: a machine's money shows with the machine
    machinery: 'Machines', // PROPOSED (English)
    observation: 'Observation', // PROPOSED (English)
    planned: 'Planned work', // PROPOSED (English)
};
const partLabelIn = (key: PartKey, language: string): string => (language === 'en' ? PART_LABEL_EN[key] : partMeta(key).label);

/** One thing Sathi understood, tied to the log (recording) it came from. */
export interface PartEntry {
    id: string;
    logId: string;
    part: PartKey;
    /** What was noted, as recorded. `null` = the part was mentioned with nothing more to show. */
    value: string | null;
    /** His own verified phrase for it, if any. A phrase the parser wrote with a gap ("कराटे 250 ml ... फवारलं") reads "कराटे 250 ml … फवारलं". */
    quote?: string;
    /** Lane RWF: only when the phrase has a gap - his words on either side of it, each exactly as he said it, in order. */
    quoteParts?: string[];
    /** False when the server could not find the item's phrase in his words: flagged, never a plain fact. */
    verified: boolean;
    /** Lane L6b — an input's products as recorded (design ProductCard): the chip row and the spray / drip box. */
    products?: ProductBox;
    /** R14 A1c — a labour row its record reads in parts (`labourPartsView`): the total he said and the job cards. */
    labourParts?: LabourPartsView;
}

/**
 * A stoppage he reported ("पाऊस आला, काम झालं नाही", "लाईट नव्हती, पाणी दिलं नाही", an "issue" note): not one of
 * the eight parts, but understood all the same — the ring's अडथळे / अडचणी.
 */
export interface BlockerEntry { id: string; logId: string; value: string | null; quote?: string; verified: boolean }

// Finding a phrase in his words lives in `./phraseModel`, the ring's reading of a day in `./dayRingModel` (800-line cap).
export { findPhrase, phraseSpans, verifiedParts, verifiedPhrase } from './phraseModel';
export { PART_OF_NODE, RING_V2_ORDER, ringNodesForDay, ringNodesV2, toldParts } from './dayRingModel';

const LATIN = /[A-Za-z]/;
const DEVANAGARI = /[ऀ-ॿ]/;
const clean = (s?: string | null): string => (s ?? '').trim();
/** A number exactly as recorded (no rounding up into something he did not say). */
const asRecorded = (n: number): string => String(n);
/** How a number is written on a screen: the same digits, in this reader's script (IT-D2). Display only; `asRecorded` is the default. */
type Numeral = (n: number) => string;
const devanagariNumeral: Numeral = n => toDevanagariDigits(asRecorded(n));
/**
 * A label the PARSER wrote (an activity title, a reason, a product name). Kept when it is Marathi — a brand
 * name in Latin letters inside Marathi words stays, they are his words. A label with NO Marathi at all
 * ("Spraying") is NOT shown (founder rule: no English on his screens): the entry then shows his own verified
 * phrase, or only its part's name. The value itself is untouched in the record ("बदला" shows it).
 */
const marathiOnly = (text: string | undefined | null): string => {
    const s = clean(text);
    return LATIN.test(s) && !DEVANAGARI.test(s) ? '' : s;
};
/** spec I18 — English mode: a label the parser wrote, only when it has no Marathi in it (the mirror of `marathiOnly`). */
const englishOnly = (text: string | undefined | null): string => {
    const s = clean(text);
    return DEVANAGARI.test(s) ? '' : s;
};
/** A parser label in this language (Marathi mode: Marathi only; English mode: English only). */
export const labelIn = (language: string) => (text: string | undefined | null): string => (language === 'en' ? englishOnly(text) : marathiOnly(text));
const firstIn = (language: string, ...texts: Array<string | undefined | null>): string => texts.map(labelIn(language)).find(Boolean) ?? '';
/**
 * His own words kept on the record (an observation's `textRaw`, a stoppage's note): Marathi mode keeps the Marathi rule
 * (`marathiOnly`); English mode shows them as he said them — they are his words, not a label (spec I18 "as entered").
 */
const saidIn = (language: string) => (text: string | undefined | null): string => (language === 'en' ? clean(text) : marathiOnly(text));
/**
 * A work type / work title in this language: the app's own work words first ("फवारणी" ↔ "Spraying", `workTypeNameIn`),
 * then the label itself when it is written in this language.
 */
export const workIn = (language: string, ...texts: Array<string | undefined | null>): string =>
    texts.map(t => workTypeNameIn(t, language, { strict: true })).find(Boolean) ?? '';

// PROPOSED (Marathi) — machine names for the parser's machine types.
const MACHINE: Partial<Record<string, string>> = {
    tractor: 'ट्रॅक्टर', tiller: 'टिलर', harvester: 'हार्वेस्टर', drone: 'ड्रोन', sprayer: 'फवारणी यंत्र',
};
// PROPOSED (English) — the same machines in English mode (spec I18).
const MACHINE_EN: Partial<Record<string, string>> = {
    tractor: 'Tractor', tiller: 'Tiller', harvester: 'Harvester', drone: 'Drone', sprayer: 'Sprayer',
};
// APPROVED — the app's words for the two halves of a labour split (workSummary), for money on a machine
// (workSummary.rentalCost / fuelCost) and for a day's typed total (reflectPage.totalCost).
const MALE = t('workSummary.maleWorkers', 'mr');
const FEMALE = t('workSummary.femaleWorkers', 'mr');
const RENT = t('workSummary.rentalCost', 'mr');
const FUEL = t('workSummary.fuelCost', 'mr');
const DAY_TOTAL = t('reflectPage.totalCost', 'mr');
// PROPOSED (Marathi) — the unit words built into the values on this screen, not yet reviewed.
const PEOPLE = 'जण'; // PROPOSED (Marathi) — "4 जण"
const HOURS = 'तास'; // PROPOSED (Marathi) — "2 तास"
const LITRES = 'लिटर'; // PROPOSED (Marathi) — "600 लिटर"
// EACH ('प्रत्येकी', PROPOSED (Marathi) — a wage per person, "₹400 प्रत्येकी") lives in `productModel` (the tank pill uses the same word).
const RATE = 'दर'; // PROPOSED (Marathi) — a rate he stated, "₹30 दर"
const DRIVER_WAGE = 'चालकाची मजुरी'; // PROPOSED (Marathi) — R16 D-226 (R15 A1 drawing): money for a machine's driver, with the machine

/** spec I18 — the unit words of this screen per language (English: APPROVED where the app has them, else PROPOSED (English)). */
interface Units { male: string; female: string; rent: string; fuel: string; driver: string; dayTotal: string; people: string; hours: string; litres: string; each: string; rate: string; machine: Partial<Record<string, string>> }
const UNITS_MR: Units = { male: MALE, female: FEMALE, rent: RENT, fuel: FUEL, driver: DRIVER_WAGE, dayTotal: DAY_TOTAL, people: PEOPLE, hours: HOURS, litres: LITRES, each: EACH, rate: RATE, machine: MACHINE };
const UNITS_EN: Units = {
    male: t('workSummary.maleWorkers', 'en'), female: t('workSummary.femaleWorkers', 'en'), // APPROVED
    rent: t('workSummary.rentalCost', 'en'), fuel: t('workSummary.fuelCost', 'en'), dayTotal: t('reflectPage.totalCost', 'en'), // APPROVED
    people: 'people', hours: 'hours', litres: 'litres', each: 'each', rate: 'rate', driver: "driver's wage", // PROPOSED (English)
    machine: MACHINE_EN,
};
const unitsIn = (language: string): Units => (language === 'en' ? UNITS_EN : UNITS_MR);

// Audit 29 Nov, lane L4a (finding D14): the app's name for a machine type it knows, as before; for a row whose type is missing
// or has no name here ("unknown", a hand pump), HIS word for the machine (`implement`), else the server's fuller word (`machineKind`).
// Round 3 (review M4): that word comes from the one shared rule (`saidMachineWord`).
export const machineNameOf = (e: DailyLog['machinery'][number], language: string): string => unitsIn(language).machine[e.type] ?? saidMachineWord(e, language);

const join = (...parts: Array<string | null | undefined>): string => parts.map(clean).filter(Boolean).join(' · ');
const positive = (n: number | undefined): n is number => typeof n === 'number' && n > 0;
/** A rupee amount exactly as stated; nothing when none was stated (never "₹0"). */
const rupees = (n: number | undefined, unit = '', num: Numeral = asRecorded): string => (positive(n) ? `₹${num(n)}${unit ? ` ${unit}` : ''}` : '');

/**
 * Labour as he said it, by the app's own headcount rule (`resolveLabourHeadcount`: a total counts only when it
 * is above 0, else the split): his total ("4 जण"), his split ("3 पुरुष · 2 महिला") — and when the split IS his
 * total ("५ बायका": count 5 AND femaleCount 5) the split, so it still says who they were. A total beside a split
 * that is not the same people is shown with it. Never a sum the app made, never a 0 for a job workers did.
 *
 * Register F23 (lane AI-1): a labour count of 0 is never shown as "0 जण". On a labour row it is the parser's "not
 * understood" (the server now removes it at the source); "nobody came" is an observation, not a labour row. So a 0
 * reads like silence: the task, else his own words (the entry's quote).
 */
const labourValue = (e: { count?: number; maleCount?: number; femaleCount?: number; activity?: string }, language = 'mr', num: Numeral = asRecorded): string => {
    const u = unitsIn(language);
    const split = join(positive(e.maleCount) ? `${num(e.maleCount)} ${u.male}` : '', positive(e.femaleCount) ? `${num(e.femaleCount)} ${u.female}` : '');
    if (positive(e.count)) {
        if (!split) return `${num(e.count)} ${u.people}`;
        // Compared, never shown: is the split the same people as his total?
        return (e.maleCount ?? 0) + (e.femaleCount ?? 0) === e.count ? split : join(`${num(e.count)} ${u.people}`, split);
    }
    return split || workIn(language, e.activity) || labelIn(language)(e.activity);
};

/**
 * The money he said on a labour row, as said: the total, the wage per person, a rate. Lane MU-3 fix 1 (F10): an amount
 * held back by rule reads "नियमानुसार दिसत नाही" (W3) where the ₹ would be — never silence that reads "not stated".
 */
const labourMoney = (
    e: { totalCost?: number; wagePerPerson?: number; rate?: number; rateBasis?: string; totalCostWithheld?: true; wageWithheld?: true },
    language = 'mr',
    num: Numeral = asRecorded,
): string =>
    join(
        e.totalCostWithheld || e.wageWithheld ? ruleWithheldCopy(language).amount : '',
        rupees(e.totalCost, '', num), rupees(e.wagePerPerson, unitsIn(language).each, num), labourRate(e, language, num),
    );

/**
 * Register S6 (D7) — a stated rate, AS A RATE: "₹50 प्रति वेल" (its basis words, `rateBasisWords`), or "₹30 दर" when no basis
 * or an unknown one (`other`) was said. Never "प्रत्येकी", never summed. Left out only beside an EQUAL stated wage when it is per
 * person per day (it would say the same thing twice).
 */
const labourRate = (e: { wagePerPerson?: number; rate?: number; rateBasis?: string }, language: string, num: Numeral): string => {
    if (rateIsPerPersonDay(e.rateBasis) && e.rate === e.wagePerPerson) return '';
    return rupees(e.rate, rateBasisWords(e.rateBasis, language) || unitsIn(language).rate, num);
};

/** Water actually given, by the app's own rule; a spray tank's water belongs to the spray, not to पाणी. */
const isGivenWater = (e: IrrigationEvent): boolean => e.role !== 'spray-carrier' && isCompletedIrrigationEvent(e);
/** Water he tried to give and could not ("लाईट नव्हती, पाणी दिलं नाही"): a stoppage, as the ring reads it. */
const isWaterStoppage = (e: IrrigationEvent): boolean => e.role !== 'spray-carrier' && !isCompletedIrrigationEvent(e);

/**
 * S5 (D-206; lane E review B001) - where a confirmed rate-list line stands, as the CALLER knows it from the sync queue
 * (`finance/estimates/confirmState.ts`): `sent` = the server holds it; `held` = still waiting to go; `refused` = the server did not take it.
 * Keyed by the expense line's id.
 */
export type ConfirmedLineState = 'held' | 'refused' | 'sent';
export type ConfirmedLineStates = ReadonlyMap<string, ConfirmedLineState>;

/**
 * An expense line confirmed from a rate-list estimate, named by the app's rule for HIS machine row it was for (the part's own name when
 * that row has no name here). "पक्का" only where the caller KNOWS the server holds it (`sent`); while held it reads the held words, while
 * refused the refused words; a caller with no queue facts gets the NEUTRAL label "<machine> — दरपत्रकातून" (never done before it is, P10).
 */
const confirmedLineLabel = (log: DailyLog, line: ActivityExpenseEvent, language: string, confirms?: ConfirmedLineStates): string => {
    const row = (log.machinery ?? []).find(m => m.id === line.rateConfirmed?.forLineId);
    const machine = (row && machineNameOf(row, language)) || partLabelIn('machinery', language);
    const w = estimateWords(language);
    switch (confirms?.get(line.id ?? '')) {
        case 'sent': return w.confirmedLine(machine);
        case 'held': return w.heldLine(machine);
        case 'refused': return w.refusedLine(machine);
        default: return w.neutralLine(machine);
    }
};

/**
 * In-app test 30 Nov (item 7): an "issue" note is a STOPPAGE ("अडथळा") only in a log that holds one - a day-level disturbance, or water
 * he could not give. In any other log it is something he saw ("पानांवर भुरीचे डाग दिसले"): it stays a note, among the observations.
 */
export const issueIsStoppage = (log: DailyLog): boolean => !!log.disturbance || (log.irrigation ?? []).some(isWaterStoppage);

// The log factories write every planned task TWICE: once as the task and once as a mirrored "reminder" note
// (voice tag 'planned_task', manual tag 'manual_task'); and a reminder note becomes a task that points back
// at it (`sourceObservationId`). Shown once each, never twice ("उद्या फवारणी" is one thing he said).
const MIRROR_TAGS = new Set(['planned_task', 'manual_task']);

/**
 * Planned work shown ONCE (the result screen, the ring, and — lane OF fix 1, M6 — the बदला screen's taps): the notes and
 * tasks that stand for themselves, and `partnersOf(id)` — what moves WITH a shown item: a task's mirrored reminder notes,
 * or the task a reminder note produced. Removing one by tap removes its partners, as the spoken rule moves planned work
 * and its reminders together (`correctionModel.mergeCorrection`).
 */
export function plannedOnce(log: DailyLog): { observations: ObservationNote[]; tasks: PlannedTask[]; partnersOf: (id: string) => string[]; titleOf: (id: string) => string } {
    const notes = log.observations ?? [];
    const noteIds = new Set(notes.map(o => o.id));
    // F8: the same future work can arrive as a note (with its own extracted task) AND as a top-level planned task
    // with the same title ("उद्या urea टाकायचा आहे" + "युरिया टाकणे"): the note stands for both, shown once, under the
    // app's own wording of the task.
    const ownTitle = new Map<string, string>();
    const sameWork = new Set<string>();
    const noteHas = (id: string | undefined, title?: string) => { const t = clean(title); if (id && t) { ownTitle.set(id, t); sameWork.add(t); } };
    notes.forEach(o => (o.extractedTasks ?? []).forEach(t => noteHas(o.id, t.title)));
    (log.plannedTasks ?? []).forEach(t => { if (t.sourceObservationId && noteIds.has(t.sourceObservationId)) noteHas(t.sourceObservationId, t.title); });
    // A task made FROM one of this log's notes is that note (or that note's own task): the note stands for it.
    // A cancelled task is not something he plans to do (the ring does not count it either).
    // Audit 29 Nov, lane L4a: an item tagged "said as done" / "not in his words" is not planned work - never a row here, of any kind.
    const tasks = reminderTasksOf(log.plannedTasks).filter(task => task.status !== 'cancelled' && !(task.sourceObservationId && noteIds.has(task.sourceObservationId))
        && !(task.sourceType !== 'manual' && task.sourceType !== 'schedule' && sameWork.has(clean(task.title))));
    const titles = new Set(tasks.map(task => clean(task.title)).filter(Boolean));
    const observations = notes.filter(o => o.noteType !== 'reminder'
        || !((o.tags ?? []).some(tag => MIRROR_TAGS.has(tag)) || titles.has(clean(o.textRaw))));
    const shownNotes = new Set(observations.map(o => o.id));
    const partnersOf = (id: string): string[] => {
        const task = tasks.find(t => t.id === id);
        if (task) {
            return notes.filter(o => o.noteType === 'reminder' && !shownNotes.has(o.id) && clean(o.textRaw) === clean(task.title)).map(o => o.id);
        }
        return shownNotes.has(id) ? (log.plannedTasks ?? []).filter(t => t.sourceObservationId === id).map(t => t.id) : [];
    };
    return { observations, tasks, partnersOf, titleOf: (id: string) => ownTitle.get(id) ?? '' };
}

/**
 * Everything understood from ONE log, part by part, in the parts' order — its words in `language` (spec I18: Marathi
 * mode Marathi only, English mode English only; his own quoted words stay as he said them).
 * R18 `hideMoney` (the seat may not see money, his own recording too): every amount is left out (`hiddenMoney`).
 */
export function partEntriesOf(log: DailyLog, language: string | null | undefined = 'mr', nativeDigits = false, confirms?: ConfirmedLineStates, hideMoney = false): PartEntry[] {
    const lang = language === 'en' ? 'en' : 'mr';
    // IT-D2 (founder D-123b): only the result screen asks for Devanagari digits; every other reader of this model keeps what it had.
    const num: Numeral = nativeDigits && lang === 'mr' ? devanagariNumeral : asRecorded;
    const u = unitsIn(lang);
    const inLang = labelIn(lang);
    const transcript = log.fullTranscript;
    const out: PartEntry[] = [];
    const costs: PartEntry[] = [];
    const add = (part: PartKey, index: number, item: Sourced & { id?: string }, value: string, products?: ProductBox) => {
        const pieces = verifiedParts(item, transcript);
        const quote = pieces?.join(' … ');
        out.push({
            id: item.id || `${log.id}:${part}:${index}`, logId: log.id, part, value: value || quote || null, quote,
            ...(pieces && pieces.length > 1 && { quoteParts: pieces }),
            verified: item.provenanceVerified !== false, ...(products && { products }),
        });
    };
    // Money he said on ANOTHER part (a wage, a spray's cost) is listed under खर्च too, as he said
    // it and named by what it paid for. Without its phrase: that phrase already marks the other part in his words.
    const addCost = (src: PartKey, index: number, item: Sourced & { id?: string }, what: string, money: string) => {
        if (!money) return;
        costs.push({ id: `${item.id || `${log.id}:${src}:${index}`}:cost`, logId: log.id, part: 'expense', value: join(what || partLabelIn(src, lang), money), verified: item.provenanceVerified !== false });
    };

    // The parser writes the Marathi title beside English work types ({title:'फवारणी', workTypes:['Spraying']}).
    // A free note on the work or on the water is shown with it when it reads in Marathi (the feed card's old
    // "Note:" line, I13 round 3); an English note stays in the record ("बदला").
    (log.cropActivities ?? []).forEach((a, i) => add('crop', i, a, join(
        workIn(lang, a.title, ...(a.workTypes ?? [])) || firstIn(lang, a.title, a.workTypes?.filter(Boolean).join(', ')),
        inLang(a.notes),
    )));
    // R14 A1c — a row with parts keeps its own value (the total he said); the record's parts view rides on the rows it stands for.
    const inParts = labourPartsView(log.labour ?? [], log.cropActivities ?? [], lang);
    (log.labour ?? []).forEach((e, i) => {
        add('labour', i, e, labourValue(e, lang, num));
        if (inParts?.rowIds.includes(e.id)) out[out.length - 1].labourParts = inParts;
        addCost('labour', i, e, '', labourMoney(e, lang, num));
    });
    (log.irrigation ?? []).forEach((e, i) => {
        if (!isGivenWater(e)) return; // not given: a stoppage (blockersOf); a spray's water: the spray's
        add('irrigation', i, e, join(
            positive(e.durationHours) ? `${num(e.durationHours)} ${u.hours}` : '',
            positive(e.waterVolumeLitres) ? `${num(e.waterVolumeLitres)} ${u.litres}` : '',
            inLang(e.notes),
        ));
    });
    const boxes = productBoxesOf(log);
    (log.inputs ?? []).forEach((e, i) => {
        // Never the sync task's "Spray …" / "Fertilizer …" wording a pulled log carries (L6b fix). HIS word first (test app S3).
        const what = inputNamesOf(e, inLang);
        add('inputs', i, e, what, boxes[i]);
        addCost('inputs', i, e, what, rupees(e.cost, '', num));
    });
    // R15 (founder 16 Dec): a machine's money is shown WITH the machine ("ट्रॅक्टर · भाडे खर्च ₹1000"), never under इतर खर्च (`machineMoney`).
    const machineMoney = machineMoneyLines(log);
    const moneyOn = (kind: 'rent' | 'fuel' | 'driver' | null, n: number | undefined): string => (!hideMoney && rupees(n) ? [kind && u[kind], rupees(n, '', num)].filter(Boolean).join(' ') : '');
    (log.activityExpenses ?? []).forEach((e, i) => {
        if (!machineMoney.has(i)) add('expense', i, e, join(e.rateConfirmed ? confirmedLineLabel(log, e, lang, confirms) : inLang(e.reason), rupees(e.totalAmount, '', num)));
    });
    (log.machinery ?? []).forEach((e, i) => {
        const said = [...machineMoney].filter(([, at]) => at === i).map(([x]) => log.activityExpenses![x]);
        add('machinery', i, e, join(machineNameOf(e, lang), positive(e.hoursUsed) ? `${num(e.hoursUsed)} ${u.hours}` : '',
            moneyOn('rent', e.rentalCost), moneyOn('fuel', e.fuelCost), ...said.map(x => moneyOn(machineMoneyKind(x, e), x.totalAmount))));
    });
    // A day total he typed on the form (no voice behind it): shown as typed, under its approved name.
    if (positive(log.manualTotalCost)) costs.push({ id: `${log.id}:manualTotal`, logId: log.id, part: 'expense', value: `${u.dayTotal} ${rupees(log.manualTotalCost, '', num)}`, verified: true });
    const { observations, tasks, titleOf } = plannedOnce(log);
    // An "issue" note is a stoppage (blockersOf) only in a log that holds one (`issueIsStoppage`); else it is a note he made, as the ring
    // reads it. A reminder he said with English words shows under the app's own Marathi wording of its task (F8).
    const stopped = issueIsStoppage(log);
    observations.forEach((o, i) => { if (o.noteType !== 'issue' || !stopped) add(o.noteType === 'reminder' ? 'planned' : 'observation', i, o, (o.noteType === 'reminder' && /[A-Za-z]/.test(o.textRaw ?? '') && inLang(titleOf(o.id))) || saidIn(lang)(o.textRaw)); });
    tasks.forEach((task, i) => add('planned', i, task, inLang(task.title)));

    const order = new Map(PARTS.map((p, i) => [p.key, i]));
    const all = [...out, ...costs].sort((a, b) => (order.get(a.part) ?? 0) - (order.get(b.part) ?? 0));
    return hideMoney ? all.map(e => (e.part === 'expense' ? withoutMoney(e) : e)) : all;
}

/** The stoppage the log's day-level disturbance records, as he said it; null when there is none. */
export function blockerOf(log: DailyLog, language: string | null | undefined = 'mr'): BlockerEntry | null {
    const d = log.disturbance;
    if (!d) return null;
    const quote = verifiedPhrase(d, log.fullTranscript);
    const lang = language === 'en' ? 'en' : 'mr';
    const value = lang === 'en' ? englishOnly(d.reason) || saidIn(lang)(d.note) || englishOnly(d.impact) : firstIn(lang, d.reason, d.note, d.impact);
    return { id: `${log.id}:blocker`, logId: log.id, value: value || quote || null, quote, verified: true };
}

/** Every stoppage in a log, as the ring reads them: its disturbance, water that was not given, and - only beside one of those - an "issue" note. */
export function blockersOf(log: DailyLog, language: string | null | undefined = 'mr'): BlockerEntry[] {
    const lang = language === 'en' ? 'en' : 'mr';
    const transcript = log.fullTranscript;
    const out: BlockerEntry[] = [];
    const day = blockerOf(log, lang);
    if (day) out.push(day);
    (log.irrigation ?? []).forEach((e, i) => {
        if (!isWaterStoppage(e)) return;
        const quote = verifiedPhrase(e, transcript);
        out.push({
            id: `${e.id || `${log.id}:irrigation:${i}`}:stopped`, logId: log.id, quote, verified: e.provenanceVerified !== false,
            value: join(partLabelIn('irrigation', lang), firstIn(lang, e.issue?.reason, e.issue?.note, e.notes)),
        });
    });
    const stopped = issueIsStoppage(log);
    (log.observations ?? []).forEach((o, i) => {
        if (o.noteType !== 'issue' || !stopped) return;
        const quote = verifiedPhrase(o, transcript);
        const value = saidIn(lang)(o.textRaw) || quote || null;
        // R15 (founder 16 Dec, "the same entry counted twice"): his one sentence stored as the day's stoppage AND as an issue note
        // beside it is listed once. A different wording stays its own line.
        const same = value ? out.find(b => b.value?.trim() === value.trim()) : undefined;
        if (same) { same.verified ||= o.provenanceVerified !== false; same.quote ??= quote; return; }
        out.push({ id: `${o.id || `${log.id}:issue:${i}`}:issue`, logId: log.id, value, quote, verified: o.provenanceVerified !== false });
    });
    return out;
}

/** "He confirmed it": the same rule the rest of the app uses for a verified log. */
export const isConfirmed = (log: DailyLog): boolean =>
    log.verification?.status === LogVerificationStatus.VERIFIED || log.verification?.status === LogVerificationStatus.APPROVED;

/**
 * No voice behind it: filled in by hand on the form, or (lane L6b) typed to Sathi in the "लिहून सांगा" sheet. The
 * preview's "लिहिलेलं". Only a positive claim counts.
 */
export const isTyped = (log: DailyLog): boolean => log.meta?.provenance?.source === 'manual' || log.typedEntry === true;

export interface Who { name: string; you: boolean }

/**
 * R14 B4 (founder round 1, card 9 = B): a speaker's name stands on a day's lines only when TWO OR MORE people recorded that day -
 * two or more distinct (name, you) pairs among the day's recordings. A form entry counts (it is a person's record too). On a day he
 * alone recorded, his name on every line says nothing. Each screen's parent decides it once from that day's recordings.
 */
export function namesWorthShowing(whos: readonly Who[]): boolean {
    const seen = new Set<string>();
    for (const w of whos) {
        seen.add(`${w.you ? 'you' : 'other'}|${w.name}`);
        if (seen.size > 1) return true;
    }
    return false;
}

export interface WhoDeps {
    /** Ids that mean "the person holding this phone" (the active operator and the signed-in user). */
    youIds: ReadonlySet<string>;
    nameOf: (operatorId: string) => string | undefined;
    /**
     * spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT4 Task 0b; founder 2026-11-06) - the phone holder's OWN name, from
     * the session profile. "Who said it" is always a real name, never "you": the result screen passes this and no `youLabel`.
     */
    ownName?: string;
    /**
     * LEGACY (lane IT4 Task 0b): the word the screens used for the phone holder. The result screen no longer passes it and shows
     * a real name. Only a caller outside this lane that still passes one (Reflect / आढावा: lane IT5 "Reflect names" removes it)
     * keeps the old swap, so that screen is not changed behind IT5's back. A blank value is no swap.
     */
    youLabel?: string;
    /** Shown when nobody was recorded as speaking it, or the name is not known (never a guessed name, never "तुम्ही"). */
    unknownLabel: string;
    /** spec I18 — the language the entries' words are built in (default Marathi). */
    language?: string;
    /**
     * Lane IT-D2 (founder D-123b): write the numbers and the time of a Marathi-mode recording in Devanagari digits. Only the result
     * screen sets it; आढावा, the activity feed and the check / correction screens read the same model and are left as they were.
     */
    nativeDigits?: boolean;
    /** S5 (review B001): where each confirmed rate-list line stands, when the caller read the sync queue; absent = the neutral label. */
    confirms?: ConfirmedLineStates;
    /** R18 - this seat may NOT see money (`!mayShowFarmMoney`): every amount is left out, his own recording too. Absent = shown. */
    hideMoney?: boolean;
    /** R18 - the farm owner's user id (the pulled farm row's `ownerUserId`) when the phone holds it (`approvalTrailOf`). */
    farmOwnerId?: string | null;
}

/**
 * Who spoke a recording: ALWAYS a real name. The phone holder is named by the operator list, else by his own session-profile
 * name (`ownName`); a name nobody knows reads `unknownLabel`, never "तुम्ही" (lane IT4 Task 0b). `you` still says whose phone it
 * is (colour and "my recording" rules), it no longer changes the words.
 */
export const whoSpoke = (log: DailyLog, deps: WhoDeps): Who => {
    const id = log.meta?.createdByOperatorId ?? '';
    const known = (id && deps.nameOf(id)) || '';
    if (id && deps.youIds.has(id)) return { name: clean(deps.youLabel) || known || clean(deps.ownName) || deps.unknownLabel, you: true };
    return { name: known || deps.unknownLabel, you: false };
};

/**
 * Which recording a log came from. The log factories stamp every log of one save with ONE clock reading, one
 * speaker and one parse (`sourceAiJobId`), so logs sharing all three are one recording that named several
 * plots. No time = its own recording.
 */
export const recordingKeyOf = (log: DailyLog): string =>
    log.meta?.createdAtISO
        ? `${log.meta.createdAtISO}|${log.meta.createdByOperatorId ?? ''}|${log.meta.provenance?.sourceAiJobId ?? ''}`
        : `log:${log.id}`;

/** The log of a recording that carries his words (one record holds the day's facts); else the first. */
export const primaryOf = (logs: readonly DailyLog[]): DailyLog | undefined => logs.find(l => !!l.fullTranscript) ?? logs[0];

/** Logs grouped by recording, in first-seen order. */
export function groupByRecording(logs: readonly DailyLog[]): DailyLog[][] {
    const groups = new Map<string, DailyLog[]>();
    for (const l of logs) {
        const key = recordingKeyOf(l);
        groups.set(key, [...(groups.get(key) ?? []), l]);
    }
    return [...groups.values()];
}

/** One recording of the day (the logs it became, read as one). */
export interface RecordingView {
    /** The log that carries his words (its clip is linked to it). */
    log: DailyLog;
    id: string;
    /** Every log this recording became (one per plot when he named several). */
    logIds: string[];
    timeLabel: string;
    who: Who;
    confirmed: boolean;
    /** No recording behind it: filled in by hand, or (L6b) typed to Sathi. */
    typed: boolean;
    /** Filled in on the form (not told to Sathi): not a time he "said" it (L6b: what he TYPED to Sathi is). */
    byForm: boolean;
    transcript: string;
    entries: PartEntry[];
    /** The stoppages it reported. */
    blockers: BlockerEntry[];
    /** Lane F1 (review N9): rebuilt from the server's task lines only, so some of its details are not available. */
    legacyPartial: boolean;
    /**
     * Lane MU-3 fix 1 (F3, D-66): it mentions money and, by ShramSafal's rule, its words and voice are not sent to this
     * person — the card shows the rule line (W1) in their place, never an empty transcript.
     */
    wordsWithheld: boolean;
    /** founder 8 Dec 2026 — it was added later, from this. Absent = he told it by himself. */
    addedFrom?: AddedFrom;
}

/** The clock label of a recording: the app's fixed Marathi time words; in Devanagari digits only where the screen asked (IT-D2). */
const timeLabelOf = (log: DailyLog, deps: WhoDeps): string => {
    // English mode is English only: "9:09 pm", never the Marathi time-of-day word.
    if (deps.language === 'en') {
        const at = new Date(log.meta?.createdAtISO ?? '');
        if (Number.isNaN(at.getTime())) return '';
        const h = at.getHours(), m = String(at.getMinutes()).padStart(2, '0');
        return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
    }
    const label = formatFarmerLogTime(log.meta?.createdAtISO);
    return deps.nativeDigits && deps.language !== 'en' ? toDevanagariDigits(label) : label;
};

/** One recording from the (non-empty) list of logs it became. */
export const recordingOf = (all: readonly DailyLog[], deps: WhoDeps): RecordingView => {
    const log = primaryOf(all) as DailyLog;
    return {
        log,
        id: log.id,
        logIds: all.map(l => l.id),
        timeLabel: timeLabelOf(log, deps), // '' for a typed log's placeholder: no made-up time
        who: whoSpoke(log, deps),
        confirmed: all.every(isConfirmed),
        typed: all.every(isTyped),
        legacyPartial: all.some(l => l.legacyPartial === true),
        wordsWithheld: all.some(l => l.wordsWithheldForMoney === true),
        addedFrom: addedFromOf(all.find(l => l.addedFrom)?.addedFrom),
        byForm: all.every(l => l.meta?.provenance?.source === 'manual'),
        transcript: clean(log.fullTranscript),
        entries: all.flatMap(l => partEntriesOf(l, deps.language, deps.nativeDigits, deps.confirms, deps.hideMoney === true)),
        blockers: all.flatMap(l => blockersOf(l, deps.language)),
    };
};

/** The only stoppages ending this way are water this model reads as "not given" (`blockersOf`). */
const WATER_STOPPED = ':stopped';

/**
 * An older record kept only as task lines (lane F1, `legacyPartial`) carries its water as a bare "Irrigation" line:
 * no method, no hours, no reason. `blockersOf` reads such water as NOT given — a stoppage — but nothing in the
 * line says so. Here it is what the line says and no more: water was mentioned (the part, no value). Never a
 * stoppage that was not reported (P4). ONE rule for every screen that reads a recording: the result screen's
 * earlier recordings (register F63) and आढावा (`dayRecordings`).
 */
export function withoutInventedStoppage(view: RecordingView, logs: readonly DailyLog[]): RecordingView {
    const legacy = new Set(logs.filter(l => l.legacyPartial === true).map(l => l.id));
    if (legacy.size === 0) return view;
    const invented = (id: string, logId: string) => legacy.has(logId) && id.endsWith(WATER_STOPPED);
    const water: PartEntry[] = view.blockers
        .filter(b => invented(b.id, b.logId))
        .map((b): PartEntry => ({ id: `${b.id.slice(0, -WATER_STOPPED.length)}:legacy`, logId: b.logId, part: 'irrigation', value: null, verified: true }));
    if (water.length === 0) return view;
    const order = new Map(PARTS.map((p, i) => [p.key, i]));
    return {
        ...view,
        blockers: view.blockers.filter(b => !invented(b.id, b.logId)),
        entries: [...view.entries, ...water].sort((a, b) => (order.get(a.part) ?? 0) - (order.get(b.part) ?? 0)),
    };
}

/** A recording read through the shared legacy-water rule (`withoutInventedStoppage`). */
const readRecording = (logs: readonly DailyLog[], deps: WhoDeps): RecordingView => withoutInventedStoppage(recordingOf(logs, deps), logs);

const plotIdsOf = (logs: readonly DailyLog[]): Set<string> =>
    new Set(logs.flatMap(l => l.context?.selection?.flatMap(s => s.selectedPlotIds ?? []) ?? []));

/**
 * The plot's day: every log of the same day that touches one of the plots of `current` (or, for a record
 * of the whole farm, the other whole-farm records of that day). Deleted logs never count, and neither does
 * a log the phone KNOWS belongs to another farm (both farms recorded and different; no guess either way).
 */
export function sameDayLogs(current: readonly DailyLog[], history: readonly DailyLog[]): DailyLog[] {
    const date = current[0]?.date;
    if (!date) return [];
    const plots = plotIdsOf(current);
    const farm = current.find(l => l.meta?.farmId)?.meta?.farmId;
    return history.filter(l => {
        if (l.date !== date || l.deletion) return false;
        if (farm && l.meta?.farmId && l.meta.farmId !== farm) return false;
        const its = plotIdsOf([l]);
        return plots.size === 0 ? its.size === 0 : [...its].some(p => plots.has(p));
    });
}

const createdMs = (log: DailyLog): number => {
    const ms = Date.parse(log.meta?.createdAtISO ?? '');
    return Number.isFinite(ms) ? ms : 0;
};

export interface Speaker { name: string; you: boolean; times: number }

export interface DayView {
    /** The recording he just made, one view per log (one log per plot when he named several). */
    current: RecordingView[];
    /** Today's earlier recordings for the same plot(s), NEWEST FIRST — one row per recording. */
    earlier: RecordingView[];
    /** Every log id of the day → the recording it belongs to. */
    recordingByLog: ReadonlyMap<string, RecordingView>;
    /** Every part, in order, with what the whole day says about it. */
    byPart: Record<PartKey, PartEntry[]>;
    /** Parts the day does not tell and holds nothing about: shown in red as "not said", never as 0. */
    missing: PartKey[];
    /**
     * Parts the day mentions but does not TELL (by the ring's rule) and holds NOTHING the server verified: only what
     * the server could not find in his words. Shown as "not sure" — never as "not said", for the screen lists what he
     * said right below.
     */
    unsure: PartKey[];
    /**
     * F1 ("it must not lie"): parts the ring's rule does not call told yet that hold an entry the server VERIFIED.
     * Sathi understood that: shown as what he said, never as "not understood"; where the ring wants a detail he did
     * not give, the screen names it (`missingDetailOf`).
     */
    partial: PartKey[];
    /**
     * 15 Dec 2026 (R14 founder check): parts the day's stoppage names (`disturbance.blockedSegments`, "Motor खराब असल्यामुळे
     * पाणी देता आलं नाही") that hold nothing else. He did say them: they did not happen. Shown as "आज झालं नाही", never in
     * `missing` (red "सांगितलं नाही").
     */
    stopped: PartKey[];
    /** Parts the recording just made added to. */
    touchedNow: Set<PartKey>;
    /** Stoppages the recording just made reported. */
    blockersNow: BlockerEntry[];
    /** Who told Sathi today, each counted once per RECORDING (not per plot it named); a form entry is not "said". */
    speakers: Speaker[];
}

/** R14 B4: who recorded each of the day's recordings (the one just made and the earlier ones, form entries included). */
export const dayWhos = (day: Pick<DayView, 'current' | 'earlier'>): Who[] => [...day.current, ...day.earlier].map(r => r.who);

/** A stoppage's segment (`LogSegment`) → the part it stopped. */
const PART_OF_SEGMENT: Readonly<Record<string, PartKey>> = {
    crop_activity: 'crop', irrigation: 'irrigation', labour: 'labour', input: 'inputs', machinery: 'machinery',
};

export function buildDayView(current: readonly DailyLog[], history: readonly DailyLog[], deps: WhoDeps): DayView {
    const currentIds = new Set(current.map(l => l.id));
    const earlierLogs = sameDayLogs(current, history)
        .filter(l => !currentIds.has(l.id))
        .sort((a, b) => createdMs(b) - createdMs(a));
    const now = current.map(l => readRecording([l], deps));
    const earlier = groupByRecording(earlierLogs).map(g => readRecording(g, deps));

    const recordingByLog = new Map<string, RecordingView>();
    for (const r of earlier) for (const id of r.logIds) recordingByLog.set(id, r);
    for (const r of now) recordingByLog.set(r.id, r);

    const byPart = Object.fromEntries(PARTS.map(p => [p.key, [] as PartEntry[]])) as Record<PartKey, PartEntry[]>;
    for (const r of [...now, ...earlier]) for (const e of r.entries) byPart[e.part].push(e);

    const speakers: Speaker[] = [];
    const nowWho = (now.find(r => !!r.transcript) ?? now[0])?.who;
    for (const who of [...[...earlier].reverse().filter(r => !r.byForm).map(r => r.who), ...(nowWho ? [nowWho] : [])]) {
        const hit = speakers.find(s => s.name === who.name && s.you === who.you);
        if (hit) hit.times += 1; else speakers.push({ ...who, times: 1 });
    }

    const told = toldParts([...current, ...earlierLogs], current[0]?.date);
    const notTold = PARTS.map(p => p.key).filter(k => !told.has(k));
    const blockedParts = new Set(
        [...current, ...earlierLogs].flatMap(l => l.disturbance?.blockedSegments ?? []).map(s => PART_OF_SEGMENT[s]).filter((p): p is PartKey => !!p),
    );
    const empty = notTold.filter(k => byPart[k].length === 0);
    return {
        current: now,
        earlier,
        recordingByLog,
        byPart,
        missing: empty.filter(k => !blockedParts.has(k)),
        stopped: empty.filter(k => blockedParts.has(k)),
        unsure: notTold.filter(k => byPart[k].length > 0 && !byPart[k].some(e => e.verified)),
        partial: notTold.filter(k => byPart[k].some(e => e.verified)),
        touchedNow: new Set(now.flatMap(r => r.entries.map(e => e.part))),
        blockersNow: now.flatMap(r => r.blockers),
        speakers,
    };
}

/**
 * A run of his words. `part` is set when the run is a verified phrase that made Sathi understand that part; `also` lists the OTHER parts
 * the same words made it understand (lane RWF: "सहा जण आली होती त्यांनी माती लावून घेतली" is the soil work AND the six people - each part is flagged).
 */
export interface WordRun { text: string; part?: PartKey; also?: PartKey[] }

/**
 * His transcript cut into runs, each verified phrase marked with its part. Lane RWF (founder 2026-11-20: "each part must be flagged"):
 * words that made Sathi understand several parts carry all of them (cut where one part's words begin or end), a phrase the parser wrote
 * with a gap is marked piece by piece, and two entries with the same words are each flagged. Only verified phrases are ever marked (P4).
 */
export function markTranscript(transcript: string, entries: readonly PartEntry[]): WordRun[] {
    if (!transcript) return [];
    const ranges: Array<{ start: number; end: number; part: PartKey }> = [];
    for (const e of entries) {
        if (!e.quote) continue;
        const pieces = e.quoteParts && e.quoteParts.length > 0 ? e.quoteParts : [e.quote];
        let cursor = 0;
        for (const piece of pieces) {
            // The first stretch of his words this part has not already taken, after the piece before it; when this part already holds
            // every stretch (two inputs that share "फवारलं"), that stretch stands for this one too.
            let taken = -1;
            let first = -1;
            for (let at = transcript.indexOf(piece, cursor); at >= 0; at = transcript.indexOf(piece, at + 1)) {
                if (first < 0) first = at;
                if (!ranges.some(r => r.part === e.part && r.start === at && r.end === at + piece.length)) { taken = at; break; }
            }
            if (taken >= 0) ranges.push({ start: taken, end: taken + piece.length, part: e.part });
            const at = taken >= 0 ? taken : first;
            if (at < 0) break; // not in his words: nothing more of this phrase is marked
            cursor = at + piece.length;
        }
    }
    const order = new Map(PARTS.map((p, i) => [p.key, i]));
    const cuts = [...new Set([0, transcript.length, ...ranges.flatMap(r => [r.start, r.end])])].sort((a, b) => a - b);
    const runs: WordRun[] = [];
    for (let i = 0; i + 1 < cuts.length; i += 1) {
        const start = cuts[i];
        const end = cuts[i + 1];
        const parts = [...new Set(ranges.filter(r => r.start <= start && r.end >= end).map(r => r.part))].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
        const text = transcript.slice(start, end);
        const prev = runs[runs.length - 1];
        if (prev && (prev.part ?? null) === (parts[0] ?? null) && (prev.also ?? []).join() === parts.slice(1).join()) prev.text += text;
        else runs.push({ text, ...(parts.length > 0 && { part: parts[0] }), ...(parts.length > 1 && { also: parts.slice(1) }) });
    }
    return runs;
}

/** The parts his words were marked with, in the order he first said them, each with its phrases (a stretch several parts share is listed under each). */
export function phrasesByPart(runs: readonly WordRun[]): Array<{ part: PartKey; phrases: string[] }> {
    const out: Array<{ part: PartKey; phrases: string[] }> = [];
    for (const r of runs) {
        for (const part of r.part ? [r.part, ...(r.also ?? [])] : []) {
            const hit = out.find(o => o.part === part);
            if (hit) hit.phrases.push(r.text.trim()); else out.push({ part, phrases: [r.text.trim()] });
        }
    }
    return out;
}
