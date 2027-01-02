/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I6, WP-3; lane RF2 — the founder's screen 1, 2026-10-30)
 *
 * प्लॉटनिहाय काम — what one plot's card (and the "संपूर्ण शेत" card) says for the chosen day. Pure.
 *
 * Lane RF2: the eight numbered squares and their colour key are gone. The card shows ONLY what actually happened that
 * day, as chips, each in its part's colour and with its part's icon — the result screen's own (`PARTS`), read the
 * result screen's way (`partEntriesOf`, through `withoutInventedStoppage`):
 *   - values come from the stored record only, as said; nothing is computed;
 *   - nothing is summed across recordings (P4): labour told in two recordings is two chips ("5 बायका · 2 पुरुष", "10
 *     जण"); so is water, a spray, a machine, planned work — one chip per part per recording;
 *   - crop work is names, not amounts: the day's work names share one chip ("छाटणी · फवारणी");
 *   - his note is an "निरीक्षण" chip (one per note), a stoppage an "अडथळे" chip;
 *   - money is NOT read from the record: the card's money is the server ledger's for that plot that day
 *     (`moneyModel.plotDayMoney`, passed in, gated by `mayShowFarmMoney` there) — the record's own amounts (a wage, a
 *     spray's cost) are left to the plot's day view, where they are masked the RF way;
 *   - an item the server could not verify keeps its "not sure" mark (`verified: false`), never a plain fact.
 * It keeps from lane RF: the status ("पक्कं नाही" / "✔ पक्कं केलं", confirmed only when EVERY recording is), how many
 * times the day was told, the plot's identity (crop, plot, variety, area, season day), water state, weather, and the
 * same non-deleted set of logs the day view shows (review B006).
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; A6, A7, G8): ONE record over several plots is kept apart from the plot's
 * own chips (`shared`), says it covers N plots, and shows its amounts whole, never a part of them. The plot's day and
 * context for it come from the server's row for THIS plot (`shared/plotRecordContext`); the weather is the record's
 * stamp, said as the farm's (`weatherWords`).
 */
import type { CropPhase, DailyLog } from '../../../types';
import { sharedPlotCountOf, plotEntryOf } from '../../../domain/logs/sharedRecord';
import { NO_EDIT_ON_ITS_WAY, NO_TEMPLATES, plotDayLabelOf, plotRowContext, type EditOnItsWay, type PlotRowContext, type TemplateOfSubscription } from '../shared/plotRecordContext';
import { plotCardWeather, type CardWeather } from './weatherWords';
import { entryText } from '../../logs/components/voiceResult/partNames';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import {
    PARTS, groupByRecording, isConfirmed, primaryOf, recordingKeyOf, recordingOf, whoSpoke, withoutInventedStoppage,
    type PartEntry, type PartKey, type WhoDeps,
} from '../../logs/components/voiceResult/resultModel';
import { dayLogsOf, plotLogFilter } from '../day/dayRecordings';
import { getPhaseAndDay } from '../../../shared/utils/timelineUtils';
import { getDayStatus, getIrrigationStatus } from '../helpers';
import type { MoneyFigure } from './moneyModel';
import type { PlotRef, ViewScope } from './reflectSelection';

const AREA_UNIT: Record<string, string> = { Acre: 'एकर', Guntha: 'गुंठे', Are: 'आर' };

export type WaterState = 'ON_TRACK' | 'MISSED' | 'EXTRA';
export const WATER_LABEL: Record<WaterState, string> = { ON_TRACK: 'पाणी वेळेवर', MISSED: 'पाणी चुकलं', EXTRA: 'जास्त पाणी' };

/** One thing that happened, as a chip: a part of the day (its colour and icon), or a stoppage. */
export interface DayChip {
    id: string;
    kind: PartKey | 'blocker';
    /** As said; '' when the part was mentioned with nothing more (the part's name stands for it). */
    text: string;
    /** False when the server could not find it in his words: shown with the "not sure" mark. */
    verified: boolean;
    /** The recording it came from; absent for crop work, whose names share one chip. */
    recordingKey?: string;
}

/** One record over several plots, as one plot's card shows it. */
export interface SharedBlock {
    /** The record's id. */
    key: string;
    /** How many plots this ONE record covers. */
    plots: number;
    /** What it says, as chips: the whole record's values, never a part of them for this plot. */
    chips: DayChip[];
    /** This plot's own row for it, in words; absent when nothing of the row can be shown. */
    context?: PlotRowContext;
}

/** The plot a card is of, for the records it shares with other plots. */
export interface CardPlace {
    plotId?: string;
    templateOf: TemplateOfSubscription;
    /** Which records' changes are still waiting to be sent (register G62, B007); absent = none. */
    editOnItsWay?: EditOnItsWay;
}

/** What a card (a plot's, or the whole farm's) says for the day. */
export interface DayCardCore {
    log?: DailyLog;
    status: 'worked' | 'blocked' | 'empty';
    stoppedReason?: string;
    /** Only what happened; empty = nothing told. On a plot's card, only what is the plot's own: see `shared`. */
    chips: DayChip[];
    /** The records over several plots that name this plot, each apart; absent when there is none. */
    shared?: SharedBlock[];
    /** The ledger's money for this place that day; absent when there is none to show. */
    money?: MoneyFigure;
    /** Every recording of the day is confirmed; absent when nothing was told. */
    confirmed?: boolean;
    /** How many recordings the day holds (0 = nothing told). */
    recordings: number;
}

export interface PlotDayCard extends DayCardCore {
    ref: PlotRef;
    /** The farm's weather as a record of that day holds it; absent when none does. */
    weather?: CardWeather;
    /** `2.5 एकर` — only when the plot records its area. */
    area?: string;
    /** `दिवस 25`, `जमीन तयारी · दिवस 3`, `जमीन तयारी`; absent when the plot has no season at all, or `plotDayLabelOf` says none. */
    dayLabel?: string;
    phase: CropPhase;
    water?: WaterState;
    /**
     * spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT5, Task 2; founder 2026-11-06) - who told this plot's day, each REAL
     * name once, in the order told. Nobody recorded = the unknown word, never a guess, never "तुम्ही". Empty when nothing was told
     * (or the caller gave no name source).
     */
    speakers: string[];
    /**
     * lane IT5 - the server's one "tell more" line for this plot, in his language: words only, never a number or a bar. Set by
     * `withNextHint` and only on a plot that has something told; absent everywhere else.
     */
    nextHint?: string | null;
    /**
     * spec: r18-build-plan-2026-12-31 (Task W7.1) - when the newest record of this plot's day was told: that record's own
     * `meta.createdAtISO`, as stored. Only on a card that holds a record with a time; absent otherwise (never a guess, P4).
     * The section's order (`dayCardOrder`) and the card's "शेवटचं" line read it.
     */
    lastAtIso?: string;
}

const dayLabelOf = (phase: CropPhase, day: number | null, hasPlot: boolean, language?: string | null): string | undefined => {
    if (!hasPlot) return undefined;
    // Lane IT-D2 (founder D-123b): the day number follows the language's digits (Marathi mode: Devanagari).
    const n = day == null ? '' : digitsFor(day, language);
    if (phase === 'CROP_CYCLE') return day == null ? undefined : `दिवस ${n}`;
    return day == null ? 'जमीन तयारी' : `जमीन तयारी · दिवस ${n}`;
};

/** When a log was saved (ms); unknown times go last. */
const savedAt = (log: DailyLog): number => {
    const ms = Date.parse(log.meta?.createdAtISO ?? '');
    return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
};

/** The day's non-deleted logs that pass `inView`, morning first: the SAME set the day view shows (review B006). */
export const placeDayLogs = (history: readonly DailyLog[], dateKey: string, inView: (log: DailyLog) => boolean): DailyLog[] =>
    dayLogsOf(history, dateKey).filter(inView).sort((a, b) => savedAt(a) - savedAt(b));

export const plotDayLogs = (history: readonly DailyLog[], ref: PlotRef, dateKey: string): DailyLog[] =>
    placeDayLogs(history, dateKey, plotLogFilter(ref));

/** The newest record's own time among these logs, as stored; undefined when none holds a readable time. */
export function newestTimeOf(logs: readonly DailyLog[]): string | undefined {
    let newest: { iso: string; ms: number } | undefined;
    for (const log of logs) {
        const iso = log.meta?.createdAtISO;
        const ms = Date.parse(iso ?? '');
        if (iso && Number.isFinite(ms) && (!newest || ms > newest.ms)) newest = { iso, ms };
    }
    return newest?.iso;
}

/** The chips name nobody: who spoke is the day view's business. */
const NO_WHO: WhoDeps = { youIds: new Set(), nameOf: () => undefined, youLabel: '', unknownLabel: '' };
/** Parts whose names are joined across recordings: names, never amounts. */
const NAMES_ONLY: ReadonlySet<PartKey> = new Set(['crop']);
/** Each entry its own chip (a note is a sentence of its own). */
const ONE_EACH: ReadonlySet<PartKey> = new Set(['observation']);

/**
 * Everything that happened, as chips, in the result screen's part order (stoppages last). One chip per part per
 * recording — never a number added across recordings (P4), and within one recording each value as said, a value said
 * twice shown twice (review B007); the record's money is not a chip (the ledger's is).
 *
 * Lane RF2 fix pass (founder live test):
 *   - an older record kept only as task lines (`legacyPartial`) gives its parts LABEL chips only — never the free text
 *     its task line carries ("टोरस + मँकोझेब स्प्रे केले. थ्रिप्स दिसत होते."); that text stays in the day view;
 *   - a label-only chip (a part told with nothing more) shows ONCE per card, however many recordings told it: a label
 *     is not a number, so this adds nothing up (P4). Values are never merged across recordings.
 */
export function dayChipsOf(logs: readonly DailyLog[], language?: string | null, hideMoney = false): DayChip[] {
    const byPart = new Map<PartKey, DayChip[]>(PARTS.map(p => [p.key, []]));
    const blockers: DayChip[] = [];
    const names = new Map<string, DayChip>(); // `${part}|${verified}` → the one shared crop-work chip
    const labels = new Set<string>(); // `${part}|${verified}` → a label-only chip already on the card
    const labelOnce = (part: PartKey, verified: boolean, key?: string) => {
        const id = `${part}|${verified ? 'yes' : 'no'}`;
        if (labels.has(id)) return;
        labels.add(id);
        byPart.get(part)!.push({ id: `chip:label:${id}`, kind: part, text: '', verified, ...(key && { recordingKey: key }) });
    };
    for (const group of groupByRecording(logs)) {
        // Lane IT-D2: the card's chips carry the numbers he said in Devanagari digits in Marathi mode (English mode keeps 0-9).
        // R18: a seat that may not see money gets no amount on a chip (a machine's money rides its chip since R15).
        const view = withoutInventedStoppage(recordingOf(group, { ...NO_WHO, language: language ?? undefined, nativeDigits: true, hideMoney }), group);
        const key = recordingKeyOf(view.log);
        const legacy = view.legacyPartial;
        const textOf = (e: PartEntry): string => (legacy ? '' : entryText(e, language, true));
        const perPart = new Map<PartKey, PartEntry[]>();
        for (const e of view.entries) {
            if (e.part === 'expense') continue; // money: the ledger's, on its own chip
            perPart.set(e.part, [...(perPart.get(e.part) ?? []), e]);
        }
        for (const [part, entries] of perPart) {
            for (const verified of [true, false]) {
                const mine = entries.filter(e => e.verified === verified);
                if (mine.length === 0) continue;
                const texts = mine.map(textOf).filter(Boolean);
                if (texts.length === 0) { labelOnce(part, verified, key); continue; }
                if (NAMES_ONLY.has(part)) {
                    // Work names, not amounts: the day's names share one chip, each name once.
                    const id = `${part}|${verified ? 'yes' : 'no'}`;
                    const chip = names.get(id) ?? { id: `chip:${id}`, kind: part, text: '', verified };
                    const have = chip.text ? chip.text.split(' · ') : [];
                    chip.text = [...have, ...texts.filter((t, i) => !have.includes(t) && texts.indexOf(t) === i)].join(' · ');
                    if (!names.has(id)) { names.set(id, chip); byPart.get(part)!.push(chip); }
                    continue;
                }
                if (ONE_EACH.has(part)) {
                    mine.forEach(e => { const t = textOf(e); if (t) byPart.get(part)!.push({ id: `chip:${e.id}`, kind: part, text: t, verified, recordingKey: key }); });
                    continue;
                }
                // One recording, one chip: its own values side by side as said (a value said twice, twice), never added up.
                byPart.get(part)!.push({ id: `chip:${key}:${part}:${verified ? 'yes' : 'no'}`, kind: part, text: texts.join(' · '), verified, recordingKey: key });
            }
        }
        view.blockers.forEach(b => blockers.push({ id: `chip:${b.id}`, kind: 'blocker', text: legacy ? '' : (b.value ?? ''), verified: b.verified, recordingKey: key }));
    }
    return [...PARTS.flatMap(p => byPart.get(p.key) ?? []), ...blockers];
}

function sharedBlockOf(log: DailyLog, plots: number, place: CardPlace, language?: string | null, hideMoney = false): SharedBlock {
    const context = place.plotId
        ? plotRowContext(plotEntryOf(log, place.plotId), place.templateOf, language, log, place.editOnItsWay?.(log.id) === true)
        : undefined;
    return {
        key: log.id,
        plots,
        chips: dayChipsOf([log], language, hideMoney).map(chip => ({ ...chip, id: `shared:${log.id}:${chip.id}` })),
        ...(context && { context }),
    };
}

/**
 * The card facts every place shares: status, chips, money, trust, how many times told. For a plot's card (`place`) a
 * record over several plots is kept out of the plot's chips and drawn as its own block (D-205, A6).
 */
export function buildDayCardCore(logs: readonly DailyLog[], money?: MoneyFigure, language?: string | null, place?: CardPlace, hideMoney = false): DayCardCore {
    const statuses = logs.map(l => getDayStatus(l));
    // Worked when any recording of the day says work was done; stopped only when none did and one says it stopped.
    const status: DayCardCore['status'] = statuses.includes('worked') ? 'worked' : statuses.includes('blocked') ? 'blocked' : 'empty';
    const stopper = logs.find(l => l.disturbance?.scope === 'FULL_DAY');
    const own: DailyLog[] = [];
    const shared: SharedBlock[] = [];
    for (const log of logs) {
        const plots = place ? sharedPlotCountOf(log) : null;
        if (place && plots !== null) shared.push(sharedBlockOf(log, plots, place, language, hideMoney));
        else own.push(log);
    }
    return {
        log: logs[0],
        status,
        stoppedReason: status === 'blocked' ? stopper?.disturbance?.reason : undefined,
        chips: dayChipsOf(own, language, hideMoney),
        ...(shared.length > 0 && { shared }),
        ...(money && money.amount !== null && !money.hidden ? { money } : {}),
        ...(logs.length > 0 ? { confirmed: logs.every(isConfirmed) } : {}),
        recordings: groupByRecording(logs).length,
    };
}

/** Who told these logs: one name per speaker, in the order the recordings were told; the same name is said once. */
export function speakersOf(logs: readonly DailyLog[], who: WhoDeps): string[] {
    const names: string[] = [];
    for (const group of groupByRecording(logs)) {
        const log = primaryOf(group);
        if (!log) continue;
        const { name } = whoSpoke(log, who);
        if (name && !names.includes(name)) names.push(name);
    }
    return names;
}

/**
 * The card with the server's "tell more" line, when there is something told on the plot to tell more of. A plot with nothing told
 * keeps its plain "nothing told" line and takes no hint (the line would make the empty plot look half done).
 */
export function withNextHint(card: PlotDayCard, hint: string | null | undefined): PlotDayCard {
    const text = hint?.trim();
    return card.recordings > 0 && text ? { ...card, nextHint: text } : card;
}

export function buildPlotDayCard(ref: PlotRef, history: readonly DailyLog[], _scope: ViewScope, dateKey: string, date: Date, money?: MoneyFigure, language?: string | null, who?: WhoDeps, templateOf: TemplateOfSubscription = NO_TEMPLATES, editOnItsWay: EditOnItsWay = NO_EDIT_ON_ITS_WAY): PlotDayCard {
    const logs = plotDayLogs(history, ref, dateKey);
    const timelinePlot = ref.plot ?? ref.crop.plots?.[0];
    const timeline = getPhaseAndDay(timelinePlot, date);
    const water = getIrrigationStatus(date, ref.plot, logs.find(l => (l.irrigation ?? []).length > 0) ?? logs[0]);
    const baseline = ref.plot?.baseline;
    const lastAtIso = newestTimeOf(logs);
    return {
        ref,
        ...buildDayCardCore(logs, money, language, { plotId: ref.plotId, templateOf, editOnItsWay }, who?.hideMoney === true),
        weather: plotCardWeather(logs, ref.plotId, language),
        area: baseline?.totalArea ? `${digitsFor(baseline.totalArea, language)} ${AREA_UNIT[baseline.unit] ?? baseline.unit}` : undefined,
        dayLabel: plotDayLabelOf(logs, ref.plotId, dayLabelOf(timeline.phase, timeline.day, !!timelinePlot, language), language),
        phase: timeline.phase,
        water: water === 'ON_TRACK' || water === 'MISSED' || water === 'EXTRA' ? water : undefined,
        speakers: who ? speakersOf(logs, who) : [],
        ...(lastAtIso && { lastAtIso }),
    };
}
