/**
 * spec: plr-d10 lane G-MONEY (founder D-18; audit B10) - two entries that may be one purchase (a bill photographed and
 * the same spend spoken), found to be SHOWN side by side and asked about. Nothing here changes money on its own, and
 * nothing is ever deleted: only his "एकच खरेदी" corrects the other entry to nothing, through the existing correction,
 * naming the one kept (`duplicateOfCostEntryId`) - and it is done only when the server has done it (review fix B001).
 *
 * Amount and day establish nothing (D-18), and neither does the kind of cost alone. Without the server's own
 * `isPotentialDuplicate` answer a pair needs a bill on one side against an unbilled entry of the same kind (or both
 * plainly खत-औषध / इतर), or two bills from the same shop. Wages are never asked on this phone's own reading, nor two
 * lines of one record, one bill, or two different plots. A repeat missed is better than one invented (review fix B003).
 */
import { v5 as uuidv5 } from 'uuid';
import { CorrectCostEntryCommand } from '../../../application/usecases/sync/CorrectCostEntryCommand';
import { backgroundSyncWorker } from '../../../infrastructure/sync/BackgroundSyncWorker';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { MutationQueueItem } from '../../../infrastructure/storage/DexieDatabase.types';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { ConflictResolutionService } from '../../sync/conflict/ConflictResolutionService';
import type { MoneyCategory } from '../finance.types';
import { moneyEntryIdFor } from '../moneyEntryIdentity';
import { recordMoneyLineKeys, recordMoneySourceKey } from '../recordMoneyLines';
import { toPaise } from '../confirmedSplits';
import { billPhotosOf } from './entryBills';
import type { CorrectPayload, MoneyFact, MoneySnapshot } from './moneySnapshot';
import { markSeparate } from './questionMarks';
import { sharedExpensesOf, type SharedExpense, type SplitState } from './sharedExpense';

export { countedElsewhere } from './moneySnapshot';

/** Correction ids of a "same purchase" answer: derived from the pair, so a second tap corrects once. */
const REPEAT_CORRECTION_NAMESPACE = '8b0d5f8e-3b53-4a8e-9d4e-0c2f6f1b7a21';
const BILL_SOURCE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(total|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/** The server compares entries made within two hours (`DuplicateDetector`); a little slack for the two clocks. */
const SERVER_WINDOW_MS = 125 * 60 * 1000;
/** The kinds that do not tell two purchases apart: this phone sends a spoken input as "इतर". */
const UNSORTED: ReadonlySet<MoneyCategory> = new Set<MoneyCategory>(['Input', 'Other']);

/**
 * What the plots stand to lose if this entry stops counting: 3 a split made or on its way, 2 several plots named, 1 its
 * own plot, 0 nothing. Only the side that stands to lose most may be the one kept (review fix B005).
 */
export type PlotStake = 0 | 1 | 2 | 3;
const SPLIT_MADE: ReadonlySet<SplitState> = new Set<SplitState>(['confirmed', 'waiting', 'sent', 'standing']);

export interface RepeatSide {
    key: string;
    entryIds: string[];
    facts: MoneyFact[];
    amount: number;
    dateKey: string;
    categories: MoneyCategory[];
    plotIds: string[];
    fromBill: boolean;
    plotStake: PlotStake;
    createdAt: string;
    queuedAt?: string;
}

/**
 * `asking` = not answered · `sending` = "same purchase" answered, the server has not said yet · `failed` = the server
 * refused it, or a try failed: not done. A done pair is no pair (the other entry stands at nothing).
 */
export type RepeatState = 'asking' | 'sending' | 'failed';

export interface RepeatPair {
    key: string;
    farmId: string;
    earlier: RepeatSide;
    newer: RepeatSide;
    serverFlagged: boolean;
    state: RepeatState;
    /** `sending` / `failed`: the side he chose to keep. */
    kept?: 'earlier' | 'newer';
}

interface Candidate extends RepeatSide { origin: string; farmId: string }

/** One entry's "same purchase" answer that the server has not applied: `repeat` is to stop counting, `kept` stays. */
interface Answer { repeat: string; kept: string; row: MutationQueueItem }

const answerOf = (row: MutationQueueItem): Answer | null => {
    const p = row.payload as CorrectPayload | undefined;
    return p?.costEntryId && p.duplicateOfCostEntryId ? { repeat: p.costEntryId, kept: p.duplicateOfCostEntryId, row } : null;
};

const openAnswers = (rows: readonly MutationQueueItem[]): Answer[] =>
    rows.filter(r => r.status !== 'APPLIED' && r.status !== 'REJECTED_DROPPED').map(answerOf).filter((a): a is Answer => !!a);

const createdAtOf = (f: MoneyFact): string => f.queuedAt ?? f.event.createdAt;

const countedFacts = (snapshot: MoneySnapshot): MoneyFact[] => snapshot.facts.filter(f => f.event.type === 'Expense'
    && toPaise(f.effectiveAmount) > 0 && !!f.event.farmId && f.event.farmId !== 'farm_unknown');

function stakeOf(entryIds: readonly string[], plotIds: readonly string[], shared: readonly SharedExpense[]): PlotStake {
    const severalPlots = shared.filter(x => entryIds.includes(x.costEntryId));
    if (severalPlots.some(x => SPLIT_MADE.has(x.state))) return 3;
    if (severalPlots.length > 0) return 2;
    return plotIds.length > 0 ? 1 : 0;
}

function sideOf(facts: MoneyFact[], origin: string, snapshot: MoneySnapshot, shared: readonly SharedExpense[]): Candidate {
    const entryIds = facts.map(f => f.event.id).sort();
    const plotIds = [...new Set(facts.map(f => f.event.plotId).filter((p): p is string => !!p))];
    const queued = facts.map(f => f.queuedAt).filter((q): q is string => !!q).sort();
    return {
        key: entryIds.join('+'),
        entryIds,
        facts,
        origin,
        farmId: facts[0].event.farmId,
        amount: facts.reduce((s, f) => s + toPaise(f.effectiveAmount), 0) / 100,
        dateKey: facts[0].event.dateTime.slice(0, 10),
        categories: [...new Set(facts.map(f => f.event.category))],
        plotIds,
        fromBill: facts.some(f => BILL_SOURCE.test(f.event.notes ?? '') || billPhotosOf(f, snapshot.attachments).length > 0),
        plotStake: stakeOf(entryIds, plotIds, shared),
        createdAt: facts.map(createdAtOf).sort()[0],
        ...(queued.length > 0 ? { queuedAt: queued[queued.length - 1] } : {}),
    };
}

/** Where an entry came from: one record, one bill, or only itself. */
function originOf(fact: MoneyFact, recordOf: ReadonlyMap<string, string>, snapshot: MoneySnapshot): string {
    const record = recordOf.get(fact.event.id);
    if (record) return `record:${record}`;
    const bill = BILL_SOURCE.exec(fact.event.notes ?? '');
    if (bill) return `bill:${bill[1]}`;
    const photo = billPhotosOf(fact, snapshot.attachments).find(p => fact.event.attachments?.includes(p.id));
    return photo ? `bill:${photo.id}` : `entry:${fact.event.id}`;
}

const shopOf = (side: Candidate): string => (side.facts.map(f => f.event.vendorName ?? '').find(v => v.trim()) ?? '')
    .normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

const sameKind = (a: Candidate, b: Candidate): boolean => a.categories.some(c => b.categories.includes(c))
    || [a, b].every(side => side.categories.every(c => UNSORTED.has(c)));

function detailsAgree(a: Candidate, b: Candidate): boolean {
    if (a.plotIds.length === 1 && b.plotIds.length === 1 && a.plotIds[0] !== b.plotIds[0]) return false;
    if ([a, b].some(side => side.categories.includes('Labour'))) return false;
    if (a.fromBill && b.fromBill) return !!shopOf(a) && shopOf(a) === shopOf(b);
    return (a.fromBill || b.fromBill) && sameKind(a, b);
}

/** The server's flag on `flagged`: same kind, plot and amount, entered within the two hours before it. */
function serverSays(flagged: Candidate, other: Candidate, marks: Record<string, string>): boolean {
    if (flagged.facts.length !== 1 || other.facts.length !== 1 || !marks[flagged.entryIds[0]]) return false;
    const a = flagged.facts[0].event;
    const b = other.facts[0].event;
    const apart = Date.parse(createdAtOf(flagged.facts[0])) - Date.parse(createdAtOf(other.facts[0]));
    return a.category === b.category && (a.plotId ?? '') === (b.plotId ?? '') && apart >= 0 && apart <= SERVER_WINDOW_MS;
}

/** Is this answer about these two sides, keeping `kept`? */
const answers = (a: Answer, kept: RepeatSide, other: RepeatSide): boolean =>
    other.entryIds.includes(a.repeat) && kept.entryIds.includes(a.kept);

const isAbout = (a: Answer, one: RepeatSide, two: RepeatSide): boolean => answers(a, one, two) || answers(a, two, one);

/** Not done reads as not done: refused, or a try that failed (the server read it and said no). */
const stateOf = (rows: readonly MutationQueueItem[]): RepeatState =>
    (rows.some(r => r.status === 'REJECTED_USER_REVIEW' || (r.status !== 'SENDING' && r.retryCount > 0)) ? 'failed' : 'sending');

function pairFrom(a: Candidate, b: Candidate, serverFlagged: boolean, open: readonly Answer[]): RepeatPair {
    const [earlier, newer] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
    const pair: RepeatPair = { key: [a.key, b.key].sort().join('~'), farmId: a.farmId, earlier, newer, serverFlagged, state: 'asking' };
    for (const keep of ['earlier', 'newer'] as const) {
        const other = keep === 'earlier' ? newer : earlier;
        const rows = open.filter(x => answers(x, pair[keep], other)).map(x => x.row);
        if (rows.length > 0) return { ...pair, state: stateOf(rows), kept: keep };
    }
    return pair;
}

export function possibleRepeatsOf(snapshot: MoneySnapshot): RepeatPair[] {
    const recordOf = new Map<string, string>();
    for (const log of snapshot.logs) {
        for (const line of recordMoneyLineKeys(log)) recordOf.set(moneyEntryIdFor(recordMoneySourceKey(log.id, line.kind, line.lineId)), log.id);
    }
    const shared = sharedExpensesOf(snapshot);
    const open = openAnswers(snapshot.sameAsRows);
    const singles = countedFacts(snapshot).map(f => sideOf([f], originOf(f, recordOf, snapshot), snapshot, shared));
    const byBill = new Map<string, MoneyFact[]>();
    for (const s of singles) {
        if (!s.origin.startsWith('bill:')) continue;
        const key = `${s.farmId}|${s.origin}|${s.dateKey}`;
        byBill.set(key, [...(byBill.get(key) ?? []), s.facts[0]]);
    }
    const bills = [...byBill.entries()].filter(([, facts]) => facts.length > 1)
        .map(([key, facts]) => sideOf(facts, key.split('|')[1], snapshot, shared));

    const pairs: RepeatPair[] = [];
    const covered = new Set<string>();
    // Whole bills first: when a whole bill matches, its single lines are not asked against the same entry.
    // Only entries of one farm, one day and one amount can pair, so only those are compared with each other.
    const alike = new Map<string, Candidate[]>();
    for (const side of [...bills, ...singles]) {
        const group = `${side.farmId}|${side.dateKey}|${toPaise(side.amount)}`;
        const held = alike.get(group);
        if (held) held.push(side);
        else alike.set(group, [side]);
    }
    for (const sides of alike.values()) {
        for (let i = 0; i < sides.length; i += 1) {
            for (let j = i + 1; j < sides.length; j += 1) {
                const a = sides[i];
                const b = sides[j];
                if (a.origin === b.origin) continue;
                if (a.entryIds.some(x => b.entryIds.some(y => covered.has(`${x}|${y}`)))) continue;
                const flagged = serverSays(a, b, snapshot.marks.serverRepeat) || serverSays(b, a, snapshot.marks.serverRepeat);
                if (!flagged && !detailsAgree(a, b)) continue;
                for (const x of a.entryIds) for (const y of b.entryIds) { covered.add(`${x}|${y}`); covered.add(`${y}|${x}`); }
                const pair = pairFrom(a, b, flagged, open);
                if (pair.state === 'asking' && snapshot.marks.separate.includes(pair.key)) continue;
                pairs.push(pair);
            }
        }
    }

    // An answer the server has not done stays in sight until it is, even where the reading above does not pair the two
    // (he named the entry himself, or part of a bill is already done).
    const unseen = open.filter(x => !pairs.some(p => isAbout(x, p.earlier, p.newer)));
    for (const keptId of new Set(unseen.map(x => x.kept))) {
        const kept = singles.find(s => s.entryIds[0] === keptId);
        const repeated = unseen.filter(x => x.kept === keptId)
            .flatMap(x => singles.find(s => s.entryIds[0] === x.repeat)?.facts ?? []);
        if (!kept || repeated.length === 0) continue;
        pairs.push(pairFrom(kept, sideOf(repeated, `answer:${keptId}`, snapshot, shared), false, open));
    }
    return pairs.sort((x, y) => y.newer.createdAt.localeCompare(x.newer.createdAt));
}

/** Two entries he named himself as one purchase, or `null` when either is no longer counted. */
export function pairOf(snapshot: MoneySnapshot, oneIds: readonly string[], otherIds: readonly string[]): RepeatPair | null {
    const counted = new Map(countedFacts(snapshot).map(f => [f.event.id, f]));
    const shared = sharedExpensesOf(snapshot);
    const side = (ids: readonly string[]) => {
        const facts = ids.map(id => counted.get(id)).filter((f): f is MoneyFact => !!f);
        return facts.length === ids.length && facts.length > 0 ? sideOf(facts, `named:${ids.join('+')}`, snapshot, shared) : null;
    };
    const one = side(oneIds);
    const other = side(otherIds);
    if (!one || !other || one.farmId !== other.farmId || oneIds.some(id => otherIds.includes(id))) return null;
    return pairFrom(one, other, false, openAnswers(snapshot.sameAsRows));
}

const SAME_AS_OFFERED = 20;

/** The entries one entry may be a repeat of, for him to name: the same amount first, then the nearest day. */
export function sameAsCandidates(snapshot: MoneySnapshot, entryId: string): MoneyFact[] {
    const asked = snapshot.byId.get(entryId);
    if (!asked) return [];
    const leaving = new Set(openAnswers(snapshot.sameAsRows).map(x => x.repeat));
    const apart = (f: MoneyFact) => Math.abs(Date.parse(f.event.dateTime.slice(0, 10)) - Date.parse(asked.event.dateTime.slice(0, 10)));
    const differs = (f: MoneyFact) => (toPaise(f.effectiveAmount) === toPaise(asked.effectiveAmount) ? 0 : 1);
    return countedFacts(snapshot)
        .filter(f => f.event.farmId === asked.event.farmId && f.event.id !== entryId && !leaving.has(f.event.id))
        .sort((a, b) => differs(a) - differs(b) || apart(a) - apart(b) || createdAtOf(b).localeCompare(createdAtOf(a)))
        .slice(0, SAME_AS_OFFERED);
}

/** Takes back the answers the server has not applied (never one being sent right now). */
async function takeBack(which: (a: Answer) => boolean): Promise<void> {
    const rows = await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.CorrectCostEntry).toArray();
    for (const a of openAnswers(rows)) {
        if (a.row.status !== 'SENDING' && which(a)) await ConflictResolutionService.discard(a.row.clientRequestId);
    }
}

/** दोन वेगळ्या खरेद्या - no money changes; an unapplied "same purchase" is taken back; remembered on this phone. */
export async function keepBoth(pair: RepeatPair): Promise<void> {
    await takeBack(a => isAbout(a, pair.earlier, pair.newer));
    await markSeparate(pair.key);
}

/**
 * एकच खरेदी - the one he keeps counts; the server is asked to correct each entry of the other to nothing, naming the
 * kept one. Both stay counted until it has. Calling it again after a refusal sends the answer again.
 */
export async function keepOne(pair: RepeatPair, keep: 'earlier' | 'newer'): Promise<void> {
    const kept = pair[keep];
    const other = keep === 'earlier' ? pair.newer : pair.earlier;
    if (other.plotStake > kept.plotStake) throw new Error('The entry carrying the plots must be the one kept.');
    // An earlier answer the other way round is taken back first: both entries are never asked down to nothing.
    await takeBack(a => answers(a, other, kept));
    for (const fact of other.facts) {
        await CorrectCostEntryCommand.enqueueSameAs({
            costEntryId: fact.event.id,
            financeCorrectionId: uuidv5(`${fact.event.id}>${kept.key}`, REPEAT_CORRECTION_NAMESPACE),
            correctedAmount: 0,
            currencyCode: 'INR',
            reason: `Duplicate of ${kept.entryIds.join(',')}`,
            duplicateOfCostEntryId: kept.entryIds[0],
        });
    }
    void backgroundSyncWorker.triggerNow();
}
