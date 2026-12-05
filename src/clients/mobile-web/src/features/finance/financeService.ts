/**
 * Finance Service — Dexie Reads Only
 *
 * Pure cache hydration from Dexie and raw data access.
 * ZERO business computation. ZERO mutations (those are in financeCommandService).
 * Aggregation/selectors are in financeSelectors.ts.
 */

import { liveQuery, type Subscription } from 'dexie';
import { idGenerator } from '../../core/domain/services/IdGenerator';
import { systemClock } from '../../core/domain/services/Clock';
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';
import type { MutationQueueItem } from '../../infrastructure/storage/DexieDatabase.types';
import { SyncMutationName } from '../../infrastructure/sync/SyncMutationCatalog';
import { moneyDayKey } from './moneyDay';
import { splitsFromDayLedgers, type ConfirmedSplit } from './confirmedSplits';
import {
    correctionMarksOf, correctionStanding, ownCountingCorrections, OWN_CORRECTIONS_CHANGED,
    type CorrectionMark, type CorrectPayload,
} from './ownCorrections';
import {
    MoneyAdjustment,
    MoneyApproval,
    MoneyCategory,
    MoneyEvent,
    MoneyEventDirection,
    PriceBookItem,
} from './finance.types';


type ServerCostEntry = {
    id?: string;
    farmId?: string;
    plotId?: string;
    cropCycleId?: string;
    // DATA_PRINCIPLE_SPINE 02.5 — wire-shape rename: server now emits
    // `categoryId` (canonical 13-code). Older Dexie rows that pre-date
    // the migration may still carry `category` (free-text); we read
    // both and let `mapCategory` collapse legacy values into a
    // MoneyCategory bucket.
    categoryId?: string;
    /** @deprecated DATA_PRINCIPLE_SPINE 02.5 — retained only for backwards-compat with offline Dexie rows captured before the migration. */
    category?: string;
    description?: string;
    amount?: number;
    entryDate?: string;
    createdByUserId?: string;
    createdAtUtc?: string;
    isCorrected?: boolean;
    isFlagged?: boolean;
    flagReason?: string;
    /**
     * Which way the money moved, as the server holds it. ABSENT OR NULL means
     * nobody ever stated one — every row written before the column existed,
     * and those rows include sales, because income used to travel down this
     * same expense wire. Never resolved to `'Expense'` below.
     */
    direction?: 'Expense' | 'Income' | null;
    qty?: number | null;
    unit?: string | null;
    unitPrice?: number | null;
    paymentMode?: 'Cash' | 'UPI' | 'Bank' | 'Credit' | null;
    vendorName?: string | null;
    /** `null`/absent = no statement; `[]` = "none linked". */
    clientAttachmentIds?: string[] | null;
    // ── spec: plr-d10 lane BILL-1 (founder D-12) — sent by the pull from this lane on; absent from an older server. ──
    /** Which version of the bill this is. */
    billVersion?: number | null;
    /** "तपासायचे": the server set it aside and no stamp covers this version. Read INSTEAD of `isFlagged` when present. */
    needsReview?: boolean | null;
    /** Why it was set aside (the server's English words). */
    reviewReason?: string | null;
    /** The latest मंजूर stamp. */
    approval?: {
        id?: string;
        approvedByUserId?: string;
        approvedByName?: string | null;
        approvedAtUtc?: string;
        billVersion?: number;
    } | null;
    /** lane BILL-1b — when the main owner changed the price of this APPROVED bill (his latest such change); absent otherwise. */
    changedByOwnerAtUtc?: string | null;
};

type ServerFinanceCorrection = {
    id?: string;
    costEntryId?: string;
    correctedAmount?: number;
    reason?: string;
    correctedByUserId?: string;
    correctedAtUtc?: string;
};

type ServerPriceConfig = {
    id?: string;
    itemName?: string;
    unitPrice?: number;
    effectiveFrom?: string;
};

interface FinanceCacheState {
    hydrated: boolean;
    hydrating: Promise<void> | null;
    events: MoneyEvent[];
    adjustments: MoneyAdjustment[];
    priceBook: PriceBookItem[];
    /** spec: plr-d10 lane G-MONEY (D-39) - the server's splits of an expense over plots (pulled day ledgers). */
    splits: ConfirmedSplit[];
    /** G-MONEY review 2 - this phone's own corrections: their outbox rows, and the ones made a moment ago. */
    ownRows: MutationQueueItem[];
    unsent: MoneyAdjustment[];
    /** The database `ownRows` and `unsent` belong to: another farmer's sign-in empties them. */
    ownDb: ReturnType<typeof getDatabase> | null;
}

type FinanceSyncPayload = {
    costEntries?: ServerCostEntry[];
    corrections?: ServerFinanceCorrection[];
    priceConfigs?: ServerPriceConfig[];
};

const cache: FinanceCacheState = {
    hydrated: false,
    hydrating: null,
    events: [],
    adjustments: [],
    priceBook: [],
    splits: [],
    ownRows: [],
    unsent: [],
    ownDb: null,
};

// ── Dexie hydration helpers (read-only transforms) ─────────────────────

/** The pulled day ledgers as splits; `null` when they cannot be read (what the cache holds is then kept). */
async function readDayLedgerSplits(db: ReturnType<typeof getDatabase>): Promise<ConfirmedSplit[] | null> {
    try {
        const rows = await db.dayLedgers?.toArray();
        return rows ? splitsFromDayLedgers(rows.map(row => row.payload)) : null;
    } catch (error) {
        console.warn('[financeService] could not read the expense splits on this phone', error);
        return null;
    }
}

function asArray<T>(value: unknown): T[] {
    return Array.isArray(value) ? value as T[] : [];
}

// ── His own corrections (G-MONEY review 2, findings 1 and 2) ────────────
// One rule (`ownCorrections.ts`) lays this phone's own corrections over the server's, at read time: a waiting one
// counts on every page, a refused one nowhere. Their outbox rows are watched, so a refusal shows at once.

const correctionIdOf = (row: MutationQueueItem): string | undefined => (row.payload as CorrectPayload | undefined)?.financeCorrectionId;

/** The corrections made a moment ago that neither the outbox nor the server shows yet. */
function unshown(): MoneyAdjustment[] {
    const known = new Set([...cache.adjustments.map(a => a.id), ...cache.ownRows.map(correctionIdOf)]);
    return cache.unsent.filter(u => !known.has(u.id));
}

/** The server's corrections with this phone's own ones that count now. */
function correctionsNow(): MoneyAdjustment[] {
    return [...cache.adjustments, ...ownCountingCorrections(cache.ownRows, new Set(cache.adjustments.map(a => a.id))), ...unshown()];
}

const ownSignature = (): string => JSON.stringify([
    cache.ownRows.map(row => `${row.clientRequestId}:${correctionStanding(row)}:${row.createdAt}`).sort(),
    cache.unsent.map(u => u.id),
]);

function announceOwnChange(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OWN_CORRECTIONS_CHANGED));
}

/** `ownRows` and `unsent` belong to one database: moving to another (another sign-in) empties them first. */
function ownBelongsTo(db: ReturnType<typeof getDatabase>): void {
    if (cache.ownDb === db) return;
    cache.ownDb = db;
    cache.ownRows = [];
    cache.unsent = [];
}

/** Takes the outbox's rows as they are now; `true` when what his corrections count or say has changed. */
function takeOwnRows(db: ReturnType<typeof getDatabase>, rows: MutationQueueItem[]): boolean {
    const before = ownSignature();
    ownBelongsTo(db);
    cache.ownRows = rows;
    const inOutbox = new Set(rows.map(correctionIdOf));
    // One with no amount is never sent (nothing would be in the outbox for it): it stays.
    cache.unsent = cache.unsent.filter(u => u.correctedFields?.amount === undefined || !inOutbox.has(u.id));
    return ownSignature() !== before;
}

/**
 * The outbox's correction rows. `anyOf`, NOT `equals`, on purpose: Dexie (4.3.0) keeps a live copy of a table for a plain
 * range read inside `liveQuery`, and one refused add (the same request queued twice) then breaks that copy, so no later
 * change is told. An `anyOf` read walks a cursor and keeps none (`ownCorrectionsWatch.gmoney.test.ts`).
 */
const ownCorrectionQuery = (db: ReturnType<typeof getDatabase>) =>
    db.mutationQueue.where('mutationType').anyOf([SyncMutationName.CorrectCostEntry]).toArray();

/** This phone's correction rows; `null` when they cannot be read (what the cache holds is then kept). */
async function readOwnCorrectionRows(db: ReturnType<typeof getDatabase>): Promise<MutationQueueItem[] | null> {
    try {
        const rows = db.mutationQueue ? await ownCorrectionQuery(db) : null;
        return rows;
    } catch (error) {
        console.warn('[financeService] could not read the corrections waiting on this phone', error);
        return null;
    }
}

let watched: { db: ReturnType<typeof getDatabase>; subscription?: Subscription } | null = null;

/** Follows the correction rows of the active database: sent, refused, taken back - said as soon as it is written. */
function watchOwnCorrections(db: ReturnType<typeof getDatabase>): void {
    if (watched?.db === db || !db.mutationQueue?.where) return;
    watched?.subscription?.unsubscribe();
    const watch: NonNullable<typeof watched> = { db };
    watched = watch;
    watch.subscription = liveQuery(() => ownCorrectionQuery(db))
        .subscribe({
            next: rows => {
                if (watched !== watch || cache.ownDb !== db || !takeOwnRows(db, rows)) return;
                emitFinanceCacheUpdated();
                announceOwnChange();
            },
            error: error => {
                console.warn('[financeService] stopped following the corrections waiting on this phone', error);
                if (watched === watch) watched = null;
            },
        });
}

/** lane OF-M (F88) — one rule for a money day (`moneyDay.ts`). */
const toDateKey = moneyDayKey;

function mapCategory(category?: string): MoneyCategory {
    const normalized = (category || '').toLowerCase();
    // DATA_PRINCIPLE_SPINE 02.5 — exact-match canonical CostCategoryId
    // codes first (server's new wire shape), then fall back to the
    // legacy free-text substring heuristics for older offline rows.
    switch (normalized) {
        case 'labour_payout':
        case 'labour_misc':
            return 'Labour';
        case 'seeds':
        case 'fertilizer':
        case 'pesticide':
        case 'irrigation':
            return 'Input';
        case 'machinery_rent':
        case 'equipment':
            return 'Machinery';
        case 'transport':
            return 'Transport';
        case 'fuel':
            return 'Fuel';
        case 'electricity':
            return 'Electricity';
        case 'packaging':
        case 'other':
            return 'Other';
    }
    if (normalized.includes('labour')) return 'Labour';
    if (normalized.includes('fert') || normalized.includes('pesticide') || normalized.includes('seed') || normalized.includes('input')) return 'Input';
    if (normalized.includes('machinery') || normalized.includes('equipment')) return 'Machinery';
    if (normalized.includes('transport')) return 'Transport';
    if (normalized.includes('repair')) return 'Repair';
    if (normalized.includes('fuel')) return 'Fuel';
    if (normalized.includes('electric')) return 'Electricity';
    return 'Other';
}

/**
 * Read the stored direction back, TOTALLY and explicitly.
 *
 * This one function is where the defect used to live. It read `'Expense'` for
 * every row, unconditionally, so a farmer's ₹50,000 grape sale — pushed as an
 * `add_cost_entry` because that was the only money mutation there was — came
 * back on a reinstalled phone as ₹50,000 he had SPENT, and his profit rendered
 * as a loss.
 *
 * Absent, null or empty now returns `'Unknown'`, not `'Expense'`. That is the
 * honest reading and it is deliberately the LESS convenient one: an Unknown row
 * falls out of both totals, so a farmer whose history predates the column will
 * see totals that no longer silently absorb it. An unrecognised value is also
 * `'Unknown'` — a string this client cannot read is not evidence of a
 * direction, and picking one from it would be the same guess in a new coat.
 */
function readDirection(direction: ServerCostEntry['direction']): MoneyEventDirection {
    switch (direction) {
        case 'Expense':
            return 'Expense';
        case 'Income':
            return 'Income';
        default:
            return 'Unknown';
    }
}

/** `null` and `undefined` both mean "not stated"; `0` and `''` do not. */
function stated<T>(value: T | null | undefined): T | undefined {
    return value ?? undefined;
}

const wholePositive = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined;

/** lane BILL-1 — the stamp as the server sent it, or `undefined` when it is absent or cannot be read (never guessed). */
function readApproval(raw: ServerCostEntry['approval']): MoneyApproval | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const billVersion = wholePositive(raw.billVersion);
    if (!raw.id || !raw.approvedByUserId || !raw.approvedAtUtc || billVersion === undefined) return undefined;
    return {
        id: raw.id,
        approvedByUserId: raw.approvedByUserId,
        ...(raw.approvedByName ? { approvedByName: raw.approvedByName } : {}),
        approvedAtUtc: raw.approvedAtUtc,
        billVersion,
    };
}

export function mapCostEntryToMoneyEvent(entry: ServerCostEntry): MoneyEvent {
    const id = entry.id || `me_${idGenerator.generate()}`;
    const amount = Number(entry.amount || 0);
    const createdAt = entry.createdAtUtc || systemClock.nowISO();
    // spec: plr-d10 lane BILL-1 (founder D-12) — a server from this lane on says "तपासायचे" as `needsReview` (cleared by a
    // stamp for the bill's current version) and sends the latest stamp. An older server (and a row pulled from one) still
    // reads `isFlagged`, exactly as before.
    const billVersion = wholePositive(entry.billVersion);
    const approval = readApproval(entry.approval);
    const needsReview = typeof entry.needsReview === 'boolean' ? entry.needsReview : !!entry.isFlagged;
    const reviewReason = typeof entry.needsReview === 'boolean' ? entry.reviewReason : entry.flagReason;
    const approvedNow = !!approval && billVersion !== undefined && approval.billVersion === billVersion;

    return {
        id,
        farmId: entry.farmId || 'farm_unknown',
        plotId: entry.plotId,
        cropId: entry.cropCycleId,
        dateTime: entry.entryDate ? `${toDateKey(entry.entryDate)}T00:00:00Z` : createdAt,
        type: readDirection(entry.direction),
        // DATA_PRINCIPLE_SPINE 02.5 — prefer `categoryId` (new wire) and
        // fall back to legacy `category` for Dexie rows captured pre-migration.
        category: mapCategory(entry.categoryId ?? entry.category),
        amount,
        // The line detail, rebuilt from the wire rather than lost with the
        // phone. `undefined` where the server states nothing — never a zero, an
        // empty string or a computed value.
        qty: stated(entry.qty),
        unit: stated(entry.unit),
        unitPrice: stated(entry.unitPrice),
        paymentMode: stated(entry.paymentMode),
        vendorName: stated(entry.vendorName),
        sourceType: 'Manual',
        sourceId: id,
        createdByUserId: entry.createdByUserId || 'unknown',
        // मंजूर only when a stamp covers the version the bill stands at; a stamp for an older version is not.
        trustStatus: approvedNow ? 'Verified' : entry.isCorrected ? 'Adjusted' : 'Unverified',
        reviewStatus: needsReview ? 'NeedsReview' : 'OK',
        reviewReasons: needsReview && reviewReason ? [reviewReason] : [],
        priceSource: 'Unknown',
        notes: entry.description,
        // Tri-state preserved: undefined = the server made no statement,
        // [] = it said "none linked". The photo list on screen still reads the
        // `attachments` table by linkedEntityId — this is the capture-time
        // claim, and the two can legitimately differ.
        attachments: stated(entry.clientAttachmentIds),
        createdAt,
        ...(billVersion !== undefined ? { billVersion } : {}),
        ...(approval ? { approval } : {}),
        // lane BILL-1b — a day the phone cannot read is never shown (no guess); absent from an older server.
        ...(typeof entry.changedByOwnerAtUtc === 'string' && !Number.isNaN(new Date(entry.changedByOwnerAtUtc).getTime())
            ? { changedByOwnerAtUtc: entry.changedByOwnerAtUtc }
            : {}),
    };
}

export function mapCorrection(entry: ServerFinanceCorrection): MoneyAdjustment {
    return {
        id: entry.id || `madj_${idGenerator.generate()}`,
        adjustsMoneyEventId: entry.costEntryId || '',
        correctedFields: entry.correctedAmount !== undefined ? { amount: Number(entry.correctedAmount) } : undefined,
        reason: entry.reason || 'Correction',
        correctedByUserId: entry.correctedByUserId || 'unknown',
        correctedAt: entry.correctedAtUtc || systemClock.nowISO(),
    };
}

function mapPriceConfig(entry: ServerPriceConfig): PriceBookItem {
    return {
        id: entry.id || `pb_${idGenerator.generate()}`,
        name: entry.itemName || 'Price Config',
        category: 'Other',
        defaultUnit: 'unit',
        defaultUnitPrice: Number(entry.unitPrice || 0),
        effectiveFrom: entry.effectiveFrom || systemClock.nowISO(),
        isActive: true,
    };
}

function emitFinanceCacheUpdated(): void {
    if (typeof window === 'undefined') {
        return;
    }

    window.dispatchEvent(new CustomEvent('agrisync:finance-cache-updated'));
}

function applyFinanceSnapshot(payload: FinanceSyncPayload): void {
    const costEntries = asArray<ServerCostEntry>(payload.costEntries);
    const corrections = asArray<ServerFinanceCorrection>(payload.corrections);
    const priceConfigs = asArray<ServerPriceConfig>(payload.priceConfigs);

    cache.events = costEntries.map(mapCostEntryToMoneyEvent);
    cache.adjustments = corrections.map(mapCorrection);
    cache.priceBook = priceConfigs.map(mapPriceConfig);
    cache.hydrated = true;

    emitFinanceCacheUpdated();
}

/** `next` replaces the item of `current` with the same id, or is added; every other item is kept. */
function upsertById<T extends { id: string }>(current: readonly T[], next: readonly T[]): T[] {
    const byId = new Map(current.map(item => [item.id, item] as const));
    for (const item of next) byId.set(item.id, item);
    return [...byId.values()];
}

/** A full read from the phone's tables is under way and may have read them before a pull wrote new rows. */
let rehydrateAfterCurrent = false;

/**
 * spec: plr-d10 lane RF (review B003) — a PULL's finance rows arrive here. A pull is INCREMENTAL: it carries only
 * the rows changed since the last one (the reconciler has already written them into the phone's tables). This used
 * to REPLACE the whole cache with them, so after any later pull the money pages and आढावा summed only the newest
 * rows — totals shrank and older corrections vanished, with nothing saying so. The rows are now MERGED by id into
 * what the cache holds; the complete set stays the phone's tables (`hydrateFromDexie`), and a full read that was
 * already under way when the pull landed is followed by one more, so it cannot leave the newer rows out.
 */
function mergeFinanceSnapshot(payload: FinanceSyncPayload): void {
    cache.events = upsertById(cache.events, asArray<ServerCostEntry>(payload.costEntries).map(mapCostEntryToMoneyEvent));
    cache.adjustments = upsertById(cache.adjustments, asArray<ServerFinanceCorrection>(payload.corrections).map(mapCorrection));
    cache.priceBook = upsertById(cache.priceBook, asArray<ServerPriceConfig>(payload.priceConfigs).map(mapPriceConfig));
    if (cache.hydrating) rehydrateAfterCurrent = true;
    emitFinanceCacheUpdated();
    refreshSplits();
}

/** A pull writes its day ledgers before it announces: read them again, and announce only when they changed. */
function refreshSplits(): void {
    let db: ReturnType<typeof getDatabase>;
    try {
        db = getDatabase();
    } catch {
        return;
    }
    void readDayLedgerSplits(db).then(splits => {
        if (!splits || getDatabase() !== db || JSON.stringify(splits) === JSON.stringify(cache.splits)) return;
        cache.splits = splits;
        emitFinanceCacheUpdated();
    });
}

async function hydrateFromDexie(force = false): Promise<void> {
    if (cache.hydrating) {
        return cache.hydrating;
    }

    if (cache.hydrated && !force) {
        return;
    }

    cache.hydrating = (async () => {
        // A farmer signing in on this handset swaps the active database and
        // CLOSES the handle this read was using (`getDatabase()`); Dexie then
        // rejects the in-flight read with DatabaseClosedError. That is the
        // switch working, not a fault, and the rows read from the database the
        // app has left must never be published to the farmer who is now
        // signed in (cross-user leak). So a read is only trusted if the active
        // handle is still the one it started on; otherwise start again on the
        // database the app is on now. Any other failure is a real error and
        // propagates to the caller.
        for (;;) {
            const db = getDatabase();
            try {
                watchOwnCorrections(db);
                const [costEntryRows, correctionRows, priceConfigsMeta, splits, ownRows] = await Promise.all([
                    db.costEntries.toArray(),
                    db.financeCorrections.toArray(),
                    db.appMeta.get('shramsafal_finance_price_configs_v1'),
                    readDayLedgerSplits(db),
                    readOwnCorrectionRows(db),
                ]);
                if (getDatabase() !== db) {
                    continue;
                }
                if (splits) cache.splits = splits;
                const ownChanged = ownRows ? takeOwnRows(db, ownRows) : false;

                const costEntries = costEntryRows
                    .map(row => row.payload as ServerCostEntry)
                    .filter(Boolean);
                const corrections = correctionRows
                    .map(row => row.payload as ServerFinanceCorrection)
                    .filter(Boolean);
                const priceConfigs = asArray<ServerPriceConfig>(priceConfigsMeta?.value);
                applyFinanceSnapshot({
                    costEntries,
                    corrections,
                    priceConfigs,
                });
                if (ownChanged) announceOwnChange();
                return;
            } catch (err) {
                if (getDatabase() !== db) {
                    continue;
                }
                throw err;
            }
        }
    })().finally(() => {
        cache.hydrating = null;
        // A pull merged rows while this read was running; it may have read the tables before they were written.
        if (rehydrateAfterCurrent) {
            rehydrateAfterCurrent = false;
            hydrateInBackground(true);
        }
    });

    return cache.hydrating;
}

/**
 * Fire-and-forget entry point for hydration. The returned promise is never
 * awaited by these callers, so a genuine failure must be reported here or it
 * surfaces as an unhandled rejection with no owner.
 */
function hydrateInBackground(force: boolean): void {
    hydrateFromDexie(force).catch(err => {
        console.error('[financeService] could not hydrate the finance cache from Dexie', err);
    });
}

function refreshInBackground(): void {
    hydrateInBackground(true);
}

// ── Auto-hydrate on load ───────────────────────────────────────────────

hydrateInBackground(false);

if (typeof window !== 'undefined') {
    window.addEventListener('agrisync:finance-sync-payload', event => {
        const detail = (event as CustomEvent<FinanceSyncPayload>).detail;
        if (!detail) {
            return;
        }

        // An incremental pull: merged, never a replacement of the whole cache (review B003).
        mergeFinanceSnapshot(detail);
    });
    // spec: plr-d10 lane PRV — a money record this person may no longer see left the phone's store: re-read it.
    // A read already under way may have read the tables before the records left: it is followed by one more.
    window.addEventListener('agrisync:finance-records-withdrawn', () => {
        if (cache.hydrating) rehydrateAfterCurrent = true;
        refreshInBackground();
    });
}

// ── Public API: Dexie reads + settings ─────────────────────────────────

export const financeService = {
    // D-18 (founder 2026-10-26, CHANGE): the "large amount" limit and the "duplicate window" settings are REMOVED —
    // the server never read them (it keeps its own fixed rules), so they did nothing (P5). Their page went with
    // lane L2a; the last read / write of them is gone here. Duplicate detection itself is unchanged.

    // ── Raw reads from Dexie cache ─────────────────────────────────────

    getPriceBook(): PriceBookItem[] {
        refreshInBackground();
        return [...cache.priceBook].sort((a, b) => toDateKey(b.effectiveFrom).localeCompare(toDateKey(a.effectiveFrom)));
    },

    getMoneyEvents(): MoneyEvent[] {
        refreshInBackground();
        return [...cache.events].sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime());
    },

    getAdjustments(): MoneyAdjustment[] {
        refreshInBackground();
        return correctionsNow();
    },

    // ── spec: plr-d10 lane RF (review B003) — reads that do NOT ask for a refresh ──
    // `getMoneyEvents` / `getAdjustments` start a full re-read every call, and every re-read announces
    // `agrisync:finance-cache-updated`; a screen that re-reads on that announcement would never stop. A screen
    // that listens reads these instead, and asks for a full read only when it chooses (`refreshFromPhone`).

    /** The cache as it stands (same order as `getMoneyEvents`), without starting a re-read. */
    peekMoneyEvents(): MoneyEvent[] {
        return [...cache.events].sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime());
    },

    /** The corrections as they stand (his own that count now included), without starting a re-read. */
    peekAdjustments(): MoneyAdjustment[] {
        return correctionsNow();
    },

    /** Per entry, what its row must say about his own correction: waiting to be sent, or refused. */
    peekCorrectionMarks(): Map<string, CorrectionMark> {
        return correctionMarksOf(cache.ownRows, cache.adjustments, unshown());
    },

    /** spec: plr-d10 lane G-MONEY (D-39) - the server's expense splits as the cache holds them. */
    peekSplits(): ConfirmedSplit[] {
        return [...cache.splits];
    },

    /**
     * One full read of the phone's copy of the server's ledger into the cache. Resolves when the cache holds the
     * COMPLETE set; rejects when it could not be read (the caller must then not present its totals as complete).
     */
    refreshFromPhone(): Promise<void> {
        return hydrateFromDexie(true);
    },

    // ── Internal mutation helpers (used by financeCommandService only) ──

    /** @internal Money on this phone changed without a read of its tables (a correction made here; an entry queued or kept): say so. */
    announceChange(): void {
        emitFinanceCacheUpdated();
    },

    /** @internal Add a new event to the cache */
    _addEvent(event: MoneyEvent): void {
        cache.events = [event, ...cache.events];
    },

    /** @internal A correction made a moment ago: counted at once, marked as waiting, until the outbox shows it. */
    _addAdjustment(adjustment: MoneyAdjustment): void {
        try {
            ownBelongsTo(getDatabase());
        } catch (error) {
            console.warn('[financeService] no active database for a new correction', error);
        }
        cache.unsent = [...cache.unsent.filter(u => u.id !== adjustment.id), adjustment];
        announceOwnChange();
    },

    /** @internal Takes back a correction that never reached the outbox: nothing will ever send it, so it never counts. */
    _dropAdjustment(id: string): void {
        cache.unsent = cache.unsent.filter(u => u.id !== id);
        emitFinanceCacheUpdated();
        announceOwnChange();
    },

    /** @internal Add a new price book item to the cache */
    _addPriceBookItem(item: PriceBookItem): void {
        cache.priceBook = [item, ...cache.priceBook];
    },

    /** @internal Update events in the cache */
    _updateEvents(updater: (events: MoneyEvent[]) => MoneyEvent[]): void {
        cache.events = updater(cache.events);
    },
};
