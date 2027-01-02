/**
 * spec: S5 lane R (D-206; plan S5 section 5 "Later owner edit", slice 6) — the changes of ONE money entry, oldest first, read
 * only from what this phone already holds (no new endpoint, no edit to the pull):
 *   - the confirmation of a rate-list estimate: the record line that made this money carries the mark `rateConfirmed`
 *     (`estimate`, `rateVersion`, `rateLineId`, `forBucket`; added to the line type by lane E — read here by a narrow reader of
 *     its own, with no type dependency). Who confirmed and when are read ONLY from the mark (`confirmedByUserId`,
 *     `confirmedAtUtc`, which a later server stamp may add). Absent = left out: the money entry's maker is NOT the confirmer
 *     (the money can be made later by another edit), so it is never used for this (fix round 1, B004);
 *   - each later correction the server holds (`financeCorrections`, the pull's `FinanceCorrectionDto`: was, is, who, when,
 *     reason) — from the money book (`correct_cost_entry`) or from an edit of the record (EditMoney).
 *
 * Read from the RAW rows, never from `mapCorrection` / `mapCostEntryToMoneyEvent`: those fill a missing person with
 * 'unknown', a missing time with NOW and a missing reason with 'Correction'. Here a field the phone does not hold stays
 * absent and the screen leaves it out (never a guess, P4). A reason the SYSTEM wrote (English, or a list of entry ids) is
 * never printed: it is recognised and said in the screen's own words (fix round 1, B001). A correction still on this phone
 * (not taken by the server) is not listed as a change: the line's own mark already says it is waiting (P10).
 */
import type { AgriLogDatabase } from '../../infrastructure/storage/DexieDatabase';
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';
import type { DailyLog } from '../../types';
import { moneyEntryIdFor } from './moneyEntryIdentity';
import { recordMoneySourceKey } from './recordMoneyLines';
import { namedAsKept } from './questions/moneySnapshot';

/** The confirmation of a rate-list estimate that made this money. */
export interface HistoryConfirm {
    amount?: number;
    byUserId?: string;
    atUtc?: string;
    estimate?: number;
    rateVersion?: number;
    /**
     * The confirmed line's rate MAY BE PAY (see wages), so a seat without see wages gets no rate version and no estimate. Fails
     * closed (fix round 2): only a mark whose `forBucket` is exactly 'machinery' is known not to be pay; 'labour', any other
     * word and no word at all are treated as pay.
     */
    mayBePay: boolean;
}

/**
 * Why a correction was made, as the screen says it:
 *   - `typed`: words a person wrote (shown as written);
 *   - `withRecord`: the server's "Changed with its record" (EditMoney: the record's line changed, its money followed);
 *   - `countedElsewhere`: "Duplicate of <ids>" (the same purchase is counted in another entry);
 *   - `none`: nothing a person wrote (empty, or the drawer's own fixed "Owner correction").
 */
export type CorrectionWhy = { kind: 'typed'; text: string } | { kind: 'withRecord' } | { kind: 'countedElsewhere' } | { kind: 'none' };

/** One correction the server holds: was → is, who, when, why. */
export interface HistoryCorrection {
    id: string;
    was?: number;
    is?: number;
    byUserId?: string;
    atUtc?: string;
    why: CorrectionWhy;
}

export interface MoneyHistory {
    confirm?: HistoryConfirm;
    corrections: HistoryCorrection[];
}

/** The parts of the mark this screen reads (the whole shape is lane E's; plan S5 section 5). */
export interface RateConfirmedMark {
    estimate?: number;
    rateVersion?: number;
    rateLineId?: string;
    forBucket?: string;
    confirmedByUserId?: string;
    confirmedAtUtc?: string;
}

/** The fixed words the system itself stores as a reason (never a person's words). */
export const EDIT_MONEY_REASON = 'Changed with its record'; // server EditMoney.CorrectionReason
export const DRAWER_FIX_REASON = 'Owner correction'; // what MoneyLensDrawer sent before R18 (older corrections still carry it); it now sends his typed reason

const amount = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const instant = (v: unknown): string | undefined => (typeof v === 'string' && !Number.isNaN(new Date(v).getTime()) ? v : undefined);
const version = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : undefined);

/** The mark on a record line, when it has one (an object); every field only when it can be read. */
export function readRateConfirmed(line: unknown): RateConfirmedMark | undefined {
    const raw = (line as { rateConfirmed?: unknown } | null)?.rateConfirmed;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const r = raw as Record<string, unknown>;
    const mark: RateConfirmedMark = {};
    const estimate = amount(r.estimate);
    const rateVersion = version(r.rateVersion);
    if (estimate !== undefined) mark.estimate = estimate;
    if (rateVersion !== undefined) mark.rateVersion = rateVersion;
    if (text(r.rateLineId)) mark.rateLineId = text(r.rateLineId);
    if (text(r.forBucket)) mark.forBucket = text(r.forBucket);
    if (text(r.confirmedByUserId)) mark.confirmedByUserId = text(r.confirmedByUserId);
    if (instant(r.confirmedAtUtc)) mark.confirmedAtUtc = instant(r.confirmedAtUtc);
    return mark;
}

/** Every marked expense line of the records held, by the id of the money it made (`<logId>:activity-expense:<lineId>`). */
export function rateConfirmedByMoneyId(logs: readonly DailyLog[]): Map<string, RateConfirmedMark> {
    const marks = new Map<string, RateConfirmedMark>();
    for (const log of logs) {
        for (const line of log.activityExpenses ?? []) {
            const mark = readRateConfirmed(line);
            if (mark) marks.set(moneyEntryIdFor(recordMoneySourceKey(log.id, 'activity-expense', `${line.id}`)).toLowerCase(), mark);
        }
    }
    return marks;
}

/** The stored reason, recognised: the system's own words are never passed through. */
export function correctionWhy(reason: unknown): CorrectionWhy {
    const said = text(reason);
    if (!said || said === DRAWER_FIX_REASON) return { kind: 'none' };
    if (said === EDIT_MONEY_REASON) return { kind: 'withRecord' };
    if (namedAsKept(said).length > 0) return { kind: 'countedElsewhere' };
    return { kind: 'typed', text: said };
}

/** One pulled correction as held; `undefined` when it names no id. */
export function readCorrection(raw: unknown): HistoryCorrection | undefined {
    const r = (raw ?? {}) as Record<string, unknown>;
    const id = text(r.id);
    if (!id) return undefined;
    const correction: HistoryCorrection = { id, why: correctionWhy(r.reason) };
    const was = amount(r.originalAmount);
    const is = amount(r.correctedAmount);
    if (was !== undefined) correction.was = was;
    if (is !== undefined) correction.is = is;
    if (text(r.correctedByUserId)) correction.byUserId = text(r.correctedByUserId);
    if (instant(r.correctedAtUtc)) correction.atUtc = instant(r.correctedAtUtc);
    return correction;
}

/** Oldest first; one with no time the phone can read goes last (its place is not known). */
const byTime = (a: HistoryCorrection, b: HistoryCorrection): number =>
    a.atUtc && b.atUtc ? Date.parse(a.atUtc) - Date.parse(b.atUtc) : a.atUtc ? -1 : b.atUtc ? 1 : 0;

/** One entry's history from its raw row (its amount only), the mark and its raw corrections. */
export function historyOf(rawEntry: unknown, mark: RateConfirmedMark | undefined, rawCorrections: readonly unknown[]): MoneyHistory {
    const corrections = rawCorrections.flatMap(c => readCorrection(c) ?? []).sort(byTime);
    if (!mark) return { corrections };
    const confirm: HistoryConfirm = { mayBePay: mark.forBucket !== 'machinery' };
    const confirmAmount = amount((rawEntry as { amount?: unknown } | null | undefined)?.amount);
    if (confirmAmount !== undefined) confirm.amount = confirmAmount;
    if (mark.confirmedByUserId) confirm.byUserId = mark.confirmedByUserId;
    if (mark.confirmedAtUtc) confirm.atUtc = mark.confirmedAtUtc;
    if (mark.estimate !== undefined) confirm.estimate = mark.estimate;
    if (mark.rateVersion !== undefined) confirm.rateVersion = mark.rateVersion;
    return { confirm, corrections };
}

/** True when there is something to list (a confirmation or a correction). */
export const hasHistory = (history: MoneyHistory | undefined): history is MoneyHistory =>
    !!history && (!!history.confirm || history.corrections.length > 0);

/** The marks of every record held (read once per opening and when the records change, never per money event). */
export async function readRateMarks(db: AgriLogDatabase = getDatabase()): Promise<Map<string, RateConfirmedMark>> {
    const rows = await db.logs.toArray();
    return rateConfirmedByMoneyId(rows.filter(r => r.isDeleted !== 1 && r.log).map(r => r.log));
}

/** The raw entries and corrections of the entries asked for (keys lower-case), through the tables' own keys. */
export interface EntryFacts {
    entries: Map<string, unknown>;
    corrections: Map<string, unknown[]>;
}

export async function readEntryFacts(entryIds: readonly string[], db: AgriLogDatabase = getDatabase()): Promise<EntryFacts> {
    const ids = [...new Set(entryIds.filter(Boolean).flatMap(id => [id, id.toLowerCase()]))];
    const facts: EntryFacts = { entries: new Map(), corrections: new Map() };
    if (ids.length === 0) return facts;
    const [entryRows, correctionRows] = await Promise.all([
        db.costEntries.bulkGet(ids),
        // Letter case never hides a correction (fix round 2, m3): the index is matched ignoring case, then grouped lower-cased.
        db.financeCorrections.where('costEntryId').anyOfIgnoreCase(ids).toArray(),
    ]);
    for (const row of entryRows) if (row) facts.entries.set(String(row.id).toLowerCase(), row.payload);
    const seen = new Set<string>();
    for (const row of correctionRows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        const of = String(row.costEntryId).toLowerCase();
        facts.corrections.set(of, [...(facts.corrections.get(of) ?? []), row.payload]);
    }
    return facts;
}

/** The histories from what was read (keys lower-case). */
export function historiesOf(entryIds: readonly string[], facts: EntryFacts, marks: ReadonlyMap<string, RateConfirmedMark>): Map<string, MoneyHistory> {
    const result = new Map<string, MoneyHistory>();
    for (const id of new Set(entryIds.map(i => i.toLowerCase()))) {
        result.set(id, historyOf(facts.entries.get(id), marks.get(id), facts.corrections.get(id) ?? []));
    }
    return result;
}

/** The histories of the entries asked for, from this phone's tables (keys lower-case). */
export async function readMoneyHistories(entryIds: readonly string[], db: AgriLogDatabase = getDatabase()): Promise<Map<string, MoneyHistory>> {
    const [facts, marks] = await Promise.all([readEntryFacts(entryIds, db), readRateMarks(db)]);
    return historiesOf(entryIds, facts, marks);
}
