/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3; founder decision D-204, the phone half;
 * doctrine P1, P4, P7, P8, P9, P11) - a line of a voice note that names ANOTHER place than the one he picked. Pure.
 *
 * The server only READS his place words (`PlaceSaidClassifier`: `placeSaid` + `placeKind` on the row, and
 * `targetPlotName` when exactly one plot of the farm fits) and never moves a row. The phone must not file such a line
 * under the plot picked on screen as if he had said so. So at save time those rows become their own record, "place not
 * decided": saved on the same chosen plots (a record always has a place, and the whole farm is his own assertion, never
 * a stand-in), with that anchor written beside each row (`placeAnchor`). It reads "not decided" until
 *   - the record is moved (the existing `move_daily_log`: only the place changes, never a quantity or an amount, P7), or
 *   - he says it was the anchor after all (`placeAnswered`).
 * A move the server refuses puts the record back on its anchor, so it reads "not decided" again by itself.
 *
 * His words and the server's reading stay on the row untouched (P8). Nothing here blocks a save (P9). A record saved
 * before this rule carries no anchor and reads exactly as before (P11).
 */
import type { AgriLogResponse, DailyLog } from '../types/log.types';

export interface PlaceMarks {
    placeSaid?: string;
    /** The server's reading: `chosen` | `otherPlace` | `allWord` | `unclear`. */
    placeKind?: string;
    targetPlotName?: string;
    /** The plots the row was saved on while its place was open. */
    placeAnchor?: string[];
    /** He said it was the anchor itself. */
    placeAnswered?: boolean;
}

export const PLACE_BUCKETS = [
    'cropActivities', 'irrigation', 'labour', 'inputs', 'machinery', 'activityExpenses', 'observations', 'plannedTasks',
] as const;
export type PlaceBucket = (typeof PLACE_BUCKETS)[number];

type Row = PlaceMarks & {
    sourceText?: string; textRaw?: string; provenanceVerified?: boolean; id?: string; linkedActivityId?: string;
    tags?: string[]; sourceType?: string; labourAssignmentId?: string;
};

/** The readings that are not "he meant the plot on screen". */
const OPEN_KINDS: ReadonlySet<string> = new Set(['otherPlace', 'allWord', 'unclear']);
/** The reminder note the log factories write beside every planned task (never a line of its own). */
const MIRROR_TAGS: ReadonlySet<string> = new Set(['planned_task', 'manual_task']);

const row = (value: unknown): Row => (value ?? {}) as Row;
const rowsIn = (source: object, bucket: PlaceBucket): unknown[] => {
    const rows = (source as Record<string, unknown>)[bucket];
    return Array.isArray(rows) ? rows : [];
};
const clean = (s: string | undefined): string => (typeof s === 'string' ? s.trim() : '');
const same = (s: string | undefined): string => clean(s).replace(/\s+/g, ' ').toLowerCase();
const unique = (list: string[]): string[] => [...new Set(list.filter(Boolean))];

const PLACE_FIELDS = ['placeSaid', 'placeKind', 'targetPlotName', 'placeAnchor', 'placeAnswered'] as const;
/** The row with none of its place marks (every other word of it stays). */
function withoutPlace<T>(value: T): T {
    const rest = { ...row(value) } as Record<string, unknown>;
    for (const field of PLACE_FIELDS) delete rest[field];
    return rest as unknown as T;
}
/** Does this row carry a plot name or a place reading of its own? Then nothing record-wide may replace it. */
const ownPlace = (value: unknown): boolean => !!row(value).placeKind || !!clean(row(value).targetPlotName) || !!clean(row(value).placeSaid);

/** The server read this row's place as not the choice (or could not read it), and he has not answered. */
export const saidElsewhere = (value: unknown): boolean => OPEN_KINDS.has(row(value).placeKind ?? '') && row(value).placeAnswered !== true;

/** The place marks a row carries (for a builder that writes a fresh object and would drop them). */
export function placeMarksOf(value: unknown): PlaceMarks {
    const { placeSaid, placeKind, targetPlotName, placeAnchor, placeAnswered } = row(value);
    return {
        ...(placeSaid !== undefined && { placeSaid }), ...(placeKind !== undefined && { placeKind }),
        ...(targetPlotName !== undefined && { targetPlotName }), ...(placeAnchor !== undefined && { placeAnchor }),
        ...(placeAnswered !== undefined && { placeAnswered }),
    };
}

export type PlaceGroup = Record<PlaceBucket, unknown[]>;

const emptyGroup = (): PlaceGroup => Object.fromEntries(PLACE_BUCKETS.map(b => [b, [] as unknown[]])) as PlaceGroup;

export interface PlaceSplit {
    /** The rows that belong to the choice, as before. */
    placed: PlaceGroup;
    /** One group per other place he named: each is one record and one question. */
    open: PlaceGroup[];
}

/**
 * The rows of one voice answer, split by place. A row with no place words of its own that the parser TIED to a piece of
 * work said elsewhere (`linkedActivityId`) goes with that work: the same job is never cut in two.
 */
export function splitByOpenPlace(source: object, anchorPlotIds: readonly string[]): PlaceSplit {
    const placed = emptyGroup();
    const groups = new Map<string, PlaceGroup>();
    const work = new Map<string, Row>();
    for (const value of rowsIn(source, 'cropActivities')) {
        const r = row(value);
        if (r.id && saidElsewhere(r)) work.set(r.id, r);
    }
    for (const bucket of PLACE_BUCKETS) {
        for (const value of rowsIn(source, bucket)) {
            const r = row(value);
            const lead = saidElsewhere(r) ? r : (!r.placeKind && r.linkedActivityId ? work.get(r.linkedActivityId) : undefined);
            if (!lead) { placed[bucket].push(value); continue; }
            const id = `${lead.placeKind}|${clean(lead.targetPlotName) || same(lead.placeSaid) || same(lead.sourceText ?? lead.textRaw)}`;
            const group = groups.get(id) ?? emptyGroup();
            groups.set(id, group);
            group[bucket].push({ ...r, ...placeMarksOf(lead), ...placeMarksOf(r), placeKind: lead.placeKind, placeAnchor: [...anchorPlotIds] });
        }
    }
    return { placed, open: [...groups.values()] };
}

const plotIdsOf = (log: DailyLog): string[] => (log.context?.selection ?? []).flatMap(s => s.selectedPlotIds ?? []);
const samePlots = (a: readonly string[], b: readonly string[]): boolean => {
    const x = a.map(id => id.toLowerCase()).sort();
    const y = b.map(id => id.toLowerCase()).sort();
    return x.length === y.length && x.every((id, i) => id === y[i]);
};
const openOn = (value: unknown, plots: readonly string[]): boolean => {
    const anchor = row(value).placeAnchor;
    return saidElsewhere(value) && Array.isArray(anchor) && samePlots(anchor, plots);
};
const isMirror = (bucket: PlaceBucket, value: unknown): boolean =>
    !saidElsewhere(value) && (
        (bucket === 'observations' && (row(value).tags ?? []).some(tag => MIRROR_TAGS.has(tag)))
        || (bucket === 'plannedTasks' && row(value).sourceType === 'observation_derived'));

/**
 * Is this saved record's place still not decided? Every line of it was said elsewhere and it still sits where it was
 * saved. Labour rows do not count against it (as the server reads it, `OpenPlace.cs`): they only decide where the record
 * has no other line.
 */
export function isOpenPlaceLog(log: DailyLog | null | undefined): boolean {
    if (!log) return false;
    const plots = plotIdsOf(log);
    const lines = PLACE_BUCKETS.filter(b => b !== 'labour').flatMap(b => rowsIn(log, b).filter(v => !isMirror(b, v)));
    return lines.every(v => openOn(v, plots)) && [...lines, ...rowsIn(log, 'labour')].some(v => openOn(v, plots));
}

/**
 * Was this record ever one whose place was open (answered or not)? Its notes and reminders were written with no plot of
 * their own (the anchor was never claimed for them), so a reader places them by the record.
 */
export const wasOpenPlaceLog = (log: DailyLog): boolean =>
    PLACE_BUCKETS.some(b => rowsIn(log, b).some(v => Array.isArray(row(v).placeAnchor)));

export interface OpenPlaceQuestion {
    /** He said an "all" word with only some plots chosen (the question is which plots). */
    allWord: boolean;
    /** His own words for the lines, as the record holds them. */
    quotes: string[];
    /** The one plot the server read his words as, when there is one. A mark in the picker, never chosen for him. */
    suggestedPlotName?: string;
}

export function openPlaceQuestionOf(log: DailyLog): OpenPlaceQuestion {
    const plots = plotIdsOf(log);
    const open = PLACE_BUCKETS.flatMap(b => rowsIn(log, b)).filter(v => openOn(v, plots)).map(row);
    const names = unique(open.map(r => clean(r.targetPlotName)));
    // His phrase for the line; where the server could not find that phrase in his words, only his place word (P4).
    const quoteOf = (r: Row): string => (r.provenanceVerified === false ? '' : clean(r.sourceText) || clean(r.textRaw)) || clean(r.placeSaid);
    return {
        allWord: open.length > 0 && open.every(r => r.placeKind === 'allWord'),
        quotes: unique(open.map(quoteOf)),
        ...(names.length === 1 && { suggestedPlotName: names[0] }),
    };
}

/** "It was this plot": the buckets that change, each open row marked answered and nothing else of it touched. */
export function placeAnsweredUpdates(log: DailyLog): Partial<DailyLog> {
    const plots = plotIdsOf(log);
    const updates: Record<string, unknown[]> = {};
    for (const bucket of PLACE_BUCKETS) {
        const rows = rowsIn(log, bucket);
        if (rows.some(v => openOn(v, plots))) updates[bucket] = rows.map(v => (openOn(v, plots) ? { ...row(v), placeAnswered: true } : v));
    }
    return updates as Partial<DailyLog>;
}

/**
 * One answer's records read back as one. A spoken CHANGE is of one saved entry: no line he said may fall out of it
 * because it was split off for another place.
 */
export function joinedByPlace(records: readonly DailyLog[]): DailyLog | undefined {
    const [first, ...rest] = records;
    if (!first || rest.length === 0) return first;
    const out = { ...first } as unknown as Record<string, unknown>;
    for (const bucket of PLACE_BUCKETS) {
        const rows = records.flatMap(r => rowsIn(r, bucket));
        if (rows.length > 0) out[bucket] = rows;
    }
    return out as unknown as DailyLog;
}

/**
 * A change of a record whose place is not decided leaves it not decided: a line the change brings with no place reading
 * of its own takes the record's marks (he changed the work, not where it was). His answer and a move change no such thing.
 */
export function keepRecordOpen(log: DailyLog, updates: Partial<DailyLog>): Partial<DailyLog> {
    if (!isOpenPlaceLog(log)) return updates;
    const plots = plotIdsOf(log);
    const anyOpen = PLACE_BUCKETS.flatMap(b => rowsIn(log, b)).find(v => openOn(v, plots));
    const out = { ...updates } as Record<string, unknown>;
    for (const bucket of PLACE_BUCKETS) {
        const rows = out[bucket];
        if (!Array.isArray(rows)) continue;
        const held = rowsIn(log, bucket).map(row);
        out[bucket] = rows.map(value => {
            const next = row(value);
            if (next.placeKind || isMirror(bucket, next)) return value;
            const same = next.id ? held.find(h => h.id === next.id) : undefined;
            const marks = placeMarksOf(same ?? held.find(h => openOn(h, plots)) ?? anyOpen);
            return marks.placeKind ? { ...next, ...marks } : value;
        });
    }
    return out as Partial<DailyLog>;
}

/** He picked the place for the whole answer before it was saved (the check screen): nothing in it is left open. */
export function placeAnsweredDraft(draft: AgriLogResponse): AgriLogResponse {
    const out = { ...draft } as unknown as Record<string, unknown>;
    for (const bucket of PLACE_BUCKETS) {
        const rows = rowsIn(draft, bucket);
        if (rows.length > 0) out[bucket] = rows.map(v => (saidElsewhere(v) ? { ...row(v), placeAnswered: true } : v));
    }
    return out as unknown as AgriLogResponse;
}

/**
 * A pull hands labour back from the server's own engagement rows, which hold no place words of their own: only the record's ONE
 * mark (`withLabourPlace`). A line this phone already holds with a plot name or a reading of its own keeps exactly that - the
 * record's mark never replaces it. Only his ANSWER travels: where the server says the question was answered and this line is
 * still open on the same plots, it is answered here too.
 */
export function keepPlaceMarks<T extends { labourAssignmentId?: string }>(incoming: T[], existing: readonly T[] | undefined): T[] {
    const held = new Map((existing ?? []).filter(e => e.labourAssignmentId && ownPlace(e)).map(e => [e.labourAssignmentId as string, e]));
    if (held.size === 0) return incoming;
    return incoming.map(e => {
        const mine = e.labourAssignmentId ? held.get(e.labourAssignmentId) : undefined;
        if (!mine) return e;
        const answered = row(e).placeAnswered === true && saidElsewhere(mine) && samePlots(row(mine).placeAnchor ?? [], row(e).placeAnchor ?? []);
        return { ...withoutPlace(e), ...placeMarksOf(mine), ...(answered && { placeAnswered: true }) };
    });
}

/**
 * register G58 / G65 - the ONE mark the server holds for a record's labour (`content.labourPlace`, `ZLabourPlace`): labour
 * rows are not in the content document, so where they were said to be travels beside it. A reading and a plot name only.
 */
export interface LabourPlaceMark {
    placeKind: 'otherPlace' | 'allWord' | 'unclear';
    targetPlotName?: string;
    placeAnchor: string[];
    placeAnswered?: boolean;
}

/** The contract's own shape, or nothing: a mark it cannot carry is not sent and not read. */
function readLabourPlace(value: unknown): LabourPlaceMark | undefined {
    const { placeKind, targetPlotName, placeAnchor, placeAnswered } = row(value);
    if (!OPEN_KINDS.has(placeKind ?? '') || !Array.isArray(placeAnchor) || placeAnchor.length < 1 || placeAnchor.length > 200
        || !placeAnchor.every(id => typeof id === 'string' && id.length >= 1 && id.length <= 64)) return undefined;
    return {
        placeKind: placeKind as LabourPlaceMark['placeKind'],
        ...(typeof targetPlotName === 'string' && targetPlotName.length <= 200 && { targetPlotName }),
        placeAnchor: [...placeAnchor],
        ...(placeAnswered === true && { placeAnswered: true }),
    };
}

/** What the record says about where its labour was: the row still open where it sits, else his answer, else the mark it keeps. */
export function labourPlaceOf(log: DailyLog): LabourPlaceMark | undefined {
    const plots = plotIdsOf(log);
    const marked = rowsIn(log, 'labour').filter(value => readLabourPlace(value) !== undefined);
    return readLabourPlace(marked.find(v => openOn(v, plots)) ?? marked.find(v => row(v).placeAnswered === true) ?? marked[0]);
}

/** Does `after` say something new about where the labour was (so the server must be told)? */
export function changesLabourPlace(before: DailyLog, after: DailyLog): boolean {
    const now = labourPlaceOf(after);
    return now !== undefined && JSON.stringify(now) !== JSON.stringify(labourPlaceOf(before) ?? null);
}

/**
 * `rows` of labour with the record's mark on the lines that have no plot name and no place reading of their own. A line that has
 * either keeps it (the mark is one for the whole record, never a reading of that line). An unreadable or absent mark changes nothing.
 */
export function withLabourPlace<T>(rows: T[], mark: unknown): T[] {
    const stated = readLabourPlace(mark);
    if (!stated) return rows;
    return rows.map(value => (ownPlace(value) ? value : { ...row(value), ...stated } as unknown as T));
}

/** One labour line's OWN place marks as they stood, kept on a queued edit so a removed edit can take them back (register G58 / G65). */
export interface HeldLabourPlace { id?: string; labourAssignmentId?: string; marks: PlaceMarks }

const sameLine = (a: Row, b: Row): boolean => (!!a.labourAssignmentId && a.labourAssignmentId === b.labourAssignmentId) || (!!a.id && a.id === b.id);

/** Each labour line that `after` marks differently from `before`, with its own marks as `before` held them. */
export function labourMarksBefore(before: DailyLog, after: DailyLog): HeldLabourPlace[] {
    const now = rowsIn(after, 'labour').map(row);
    return rowsIn(before, 'labour').map(row).flatMap(was => {
        const is = now.find(r => sameLine(r, was));
        const marks = placeMarksOf(was);
        if (!is || JSON.stringify(placeMarksOf(is)) === JSON.stringify(marks)) return [];
        return [{ ...(was.id && { id: was.id }), ...(was.labourAssignmentId && { labourAssignmentId: was.labourAssignmentId }), marks }];
    });
}

/** `rows` of labour with each held line's own place marks as they were; every other line is left as it is. */
export function putLabourMarksBack<T>(rows: T[], held: unknown): T[] {
    if (!Array.isArray(held)) return rows;
    return rows.map(value => {
        const was = (held as HeldLabourPlace[]).find(h => sameLine(row(value), h as Row));
        return was ? { ...withoutPlace(value), ...was.marks } as unknown as T : value;
    });
}

/** The held lines of two queued edits: for a line both held, what stood before the EARLIER edit wins. */
export function mergeHeldLabourPlaces(earlier: unknown, later: unknown): HeldLabourPlace[] | undefined {
    const first = Array.isArray(earlier) ? earlier as HeldLabourPlace[] : [];
    const rest = (Array.isArray(later) ? later as HeldLabourPlace[] : []).filter(l => !first.some(f => sameLine(f as Row, l as Row)));
    const all = [...first, ...rest];
    return all.length > 0 ? all : undefined;
}
