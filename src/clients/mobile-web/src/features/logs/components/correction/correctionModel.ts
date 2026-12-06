/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane E1) — "बदला" by speaking (the founder's screen 4). Pure.
 *
 * THE MERGE RULE (orchestrator's call, kept simple and visible):
 *   - what he says is read as a NORMAL utterance in that entry's crop / plot (the same factory a recording's words go
 *     through, `LogFactory.createFromVoiceResult`, with the entry's own plot as the scope; the whole farm for an entry
 *     with no plot, which the factory cannot place otherwise);
 *   - every bucket present in that reading REPLACES the same bucket of the entry; a bucket he did not mention stays
 *     exactly as it was;
 *   - nothing is written here — the screen shows before → after, and only "जतन करा" saves (a new content version
 *     through lane F1's `revise_log_content`; the server keeps every version, P3);
 *   - KNOWN LIMIT (reported, not fixed): "पण / also" ("पाच बायका पण होत्या") replaces the whole bucket, it does not add.
 *
 * Fix pass (review B001, B003, B010):
 *   - LABOUR goes only to the engagement it is about, matched by IDENTITY (engagement type + group: male / female /
 *     mixed / not said), never by position. Each said row must match exactly one engagement, one-to-one, and state a
 *     number (never a count inferred from names — "बाळू नव्हता, गणेश होता" says no number); only the four numbers a
 *     labour correction can carry change (count, men, women, hours). Anything else — ambiguous, a new engagement, names
 *     only, a wage — changes NO labour here (`labourNotChanged`): worker changes for that entry are made in हजेरी;
 *   - NOTES change by TYPE: a stoppage note, an observation and a reminder / planned work are three things; saying one
 *     replaces only that type, and the others stay. Planned work and its reminder notes move together;
 *   - WATER said as NOT given is the stoppage he said (the water row with its reason), never silently nothing.
 *
 * Before → after is shown the result screen's way (`partEntriesOf`): a part is "changed" when what it says differs.
 */
import { LogVerificationStatus, type AgriLogResponse, type CropProfile, type DailyLog, type FarmerProfile, type LabourEvent, type LogScope, type MachineryEvent, type ObservationNote, type PlannedTask } from '../../../../types';
import { resolveDueDate } from '../../../../core/domain/dueDateResolver';
import { isCompletedIrrigationEvent } from '../../services/irrigationCompletion';
import { LogFactory } from '../../../../core/domain/LogFactory';
import { joinedByPlace } from '../../../../domain/logs/openPlace';
import { systemClock, type Clock } from '../../../../core/domain/services/Clock';
import { idGenerator, type IdGenerator } from '../../../../core/domain/services/IdGenerator';
import { reminderTasksOf } from '../../../../core/domain/helpers/plannedTaskTags';
import { asTypedNotes } from '../../../../core/domain/helpers/typedNotes';
import { getDateKey } from '../../../../core/domain/services/DateKeyService';
import { spokenTaskId } from '../../../plannedWork/data/plannedWorkIds';
import { entryText } from '../voiceResult/partNames';
import { ownershipAgrees } from '../../../finance/machineRates/machineEstimate';
import { PARTS, blockersOf, isConfirmed, partEntriesOf, type BlockerEntry, type ConfirmedLineStates, type PartEntry, type PartKey } from '../voiceResult/resultModel';

/** The buckets a spoken change can replace — the ones the content document and the labour route carry. */
export const CORRECTABLE_BUCKETS = ['cropActivities', 'irrigation', 'labour', 'inputs', 'machinery', 'activityExpenses', 'observations', 'plannedTasks'] as const;
export type CorrectableBucket = typeof CORRECTABLE_BUCKETS[number];

const FARM_GLOBAL = 'FARM_GLOBAL';
/** A note's type for the merge: a stoppage, a reminder (planned work), or an observation (anything else he noted). */
type NoteKind = 'issue' | 'reminder' | 'observation';
const noteKind = (o: ObservationNote): NoteKind => (o.noteType === 'issue' ? 'issue' : o.noteType === 'reminder' ? 'reminder' : 'observation');

/**
 * The entry's own crop and plot, as the recorder's scope. The whole farm for a farm-wide entry, and for an entry with
 * no plot (a crop-level record): the recorder and the factory work on a plot or the whole farm only (review B006).
 */
export function scopeOfLog(log: DailyLog): LogScope {
    const sel = log.context?.selection?.[0];
    const plotId = sel?.selectedPlotIds?.[0];
    if (!sel || sel.cropId === FARM_GLOBAL || !plotId) return { selectedCropIds: [FARM_GLOBAL], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };
    return { selectedCropIds: [sel.cropId], selectedPlotIds: [plotId], mode: 'single', applyPolicy: 'broadcast' };
}

/** Did he say anything a bucket can be changed with? (Nothing understood = nothing to show, nothing to save.) */
export function saysAnything(draft: AgriLogResponse): boolean {
    return CORRECTABLE_BUCKETS.some(b => said(draft, b)) || !!draft.disturbance;
}

export interface SpokenDeps {
    crops: CropProfile[];
    profile: FarmerProfile;
    /** register G65 (B4) - he typed these words: a note he adds by them carries the typed source, never 'voice'. */
    typed?: boolean;
    clock?: Clock;
    idGen?: IdGenerator;
}

/** His words read as a normal utterance in the entry's crop / plot: the log they would make there (never saved). */
export function spokenAsLog(draft: AgriLogResponse, log: DailyLog, deps: SpokenDeps): DailyLog | undefined {
    const scope = scopeOfLog(log);
    const made = LogFactory.createFromVoiceResult(draft, scope, deps.crops, deps.profile, undefined, undefined, deps.clock ?? systemClock, deps.idGen ?? idGenerator, true);
    const logs = deps.typed ? made.map(asTypedNotes) : made;
    const plotId = scope.selectedPlotIds[0];
    const here = logs.filter(l => !plotId || (l.context?.selection ?? []).some(s => (s.selectedPlotIds ?? []).includes(plotId)));
    // D-204: a spoken change is OF this entry - lines the factory set apart (said about another place) are read back into it.
    return joinedByPlace(here) ?? logs[0];
}

export interface CorrectionMerge {
    /** The buckets that change (only these are sent); a bucket he did not mention is absent. */
    updates: Partial<DailyLog>;
    /** Which buckets his words changed. */
    replaced: CorrectableBucket[];
    /** The entry as it would read after "जतन करा". */
    after: DailyLog;
    /** He spoke about workers, but not as a change this screen can make (see `correctLabour`): labour stays as it was. */
    labourNotChanged: boolean;
    /** S5 (review minor 2): his words touched expenses or machines, and a confirmed rate-list cost and its machine were kept as they were. */
    confirmKept?: boolean;
}

// Audit 29 Nov, lane L4a round 3 (review H5): a planned item the server tagged "said as done" / "not in his words" is not planned
// work he spoke about. An answer holding ONLY such items does not replace the entry's real plans (or drop their reminder notes).
const said = (draft: AgriLogResponse, bucket: CorrectableBucket): boolean => {
    const rows = draft[bucket as keyof AgriLogResponse] as unknown[] | undefined;
    return (bucket === 'plannedTasks' ? reminderTasksOf(rows) : rows ?? []).length > 0;
};

/** Every item keeps an id (the record's rows are keyed by it). */
const withIds = <T extends { id?: string }>(rows: readonly T[], idGen: IdGenerator): T[] => rows.map(r => (r.id ? r : { ...r, id: idGen.generate() }));

/**
 * In-app test 30 Nov (item 2): a planned item he says again keeps the id it was saved under, so its reminder (whose id is made from the
 * log and this id) stays the SAME reminder and is not made a second time. Matched by the trimmed title, one-to-one, in the order said.
 * Its day is read from his cue against the LOG's day (the rule the server and the phone's reminder copy use), so "परवा" is a date.
 *
 * Review round 2:
 *   - M2: a reminder that is FINISHED (ticked done, or cancelled) is not said again by its old id - that id's reminder would stay
 *     finished and nothing new would appear. Said again, it is a new item (the id the factory gave it), so a new reminder is made;
 *   - M3 (CTO ruling): the day is still read against the log's day, but a day EARLIER THAN TODAY is never applied (a correction made
 *     today of an older entry must not date work in the past): the old date stays. A cue with no clear day keeps the old date too.
 *     Only an item that is not the old one has no old date; it then has none (never today's, never a made-up one, P4).
 */
export interface PlannedKeepRules {
    /** Today (YYYY-MM-DD). */
    today: string;
    /** The ids of the entry's planned items whose reminder is finished (`finishedPlannedIds`). */
    finished?: ReadonlySet<string>;
}

export function keepPlannedIds(old: readonly PlannedTask[], fresh: readonly PlannedTask[], logDay: string, rules: PlannedKeepRules): PlannedTask[] {
    const free = old.filter(o => !rules.finished?.has(o.id) && o.status !== 'done' && o.status !== 'cancelled');
    return fresh.map(t => {
        const at = free.findIndex(o => o.title.trim() === t.title.trim());
        const kept = at >= 0 ? free.splice(at, 1)[0] : undefined;
        const due = t.dueHint ? resolveDueDate(t.dueHint, logDay) : null;
        const dueDate = due && due >= rules.today ? due : kept?.dueDate;
        return { ...t, ...(kept && { id: kept.id }), dueDate };
    });
}

/**
 * Review round 2 (M2): the entry's planned items whose reminder on the one list is finished. `tasks` is the one list as the app holds it
 * (`plannedWorkAsTasks`): a reminder's id there is made from the log and the item (`spokenTaskId`).
 */
export function finishedPlannedIds(log: DailyLog, tasks: readonly PlannedTask[]): Set<string> {
    const closed = new Set(tasks.filter(t => t.status === 'done' || t.status === 'cancelled').map(t => t.id));
    return new Set((log.plannedTasks ?? []).filter(t => closed.has(spokenTaskId(log.id, t.id))).map(t => t.id));
}

const positive = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
/** The engagement's kind, in the newer field's words (the older `type` maps onto it). */
const kindOf = (e: LabourEvent): string => e.engagementType ?? (e.type === 'CONTRACT' ? 'contract_piece' : e.type === 'SELF' ? 'self' : 'hired_daily');
/** The engagement's group: as recorded, else as its own numbers say; "not said" when they say nothing. */
const groupOf = (e: LabourEvent): string => {
    if (e.gender && e.gender !== 'unknown') return e.gender;
    if (positive(e.maleCount) && positive(e.femaleCount)) return 'mixed';
    if (positive(e.femaleCount)) return 'female';
    if (positive(e.maleCount)) return 'male';
    return 'unsaid';
};
const identityOf = (e: LabourEvent): string => `${kindOf(e)}|${groupOf(e)}`;
/** The numbers a labour correction can carry (`buildLabourCorrections`): nothing else of a row travels. */
const statesNumber = (e: LabourEvent): boolean => positive(e.count) || positive(e.maleCount) || positive(e.femaleCount) || positive(e.durationHours);
/** Money or names said on a row: no labour correction can carry them. */
const saysMoreThanNumbers = (e: LabourEvent): boolean =>
    positive(e.totalCost) || positive(e.wagePerPerson) || positive(e.rate) || (e.workerNames ?? []).length > 0;

/**
 * Review B001 — his labour words as corrections of the engagements they are ABOUT, matched by identity, one-to-one.
 * `null` when they cannot be (ambiguous, a new engagement, names only, money or names said): then no labour changes.
 */
export function correctLabour(old: readonly LabourEvent[], spoken: readonly LabourEvent[]): LabourEvent[] | null {
    if (spoken.length === 0 || spoken.some(r => !statesNumber(r) || saysMoreThanNumbers(r))) return null;
    const out = [...old];
    const used = new Set<number>();
    for (const r of spoken) {
        const matches = old.map((o, i) => ({ o, i })).filter(({ o }) => identityOf(o) === identityOf(r));
        if (matches.length !== 1 || used.has(matches[0].i)) return null;
        const { o, i } = matches[0];
        used.add(i);
        out[i] = {
            ...o,
            ...(positive(r.count) && { count: r.count }),
            ...(positive(r.maleCount) && { maleCount: r.maleCount }),
            ...(positive(r.femaleCount) && { femaleCount: r.femaleCount }),
            ...(positive(r.durationHours) && { durationHours: r.durationHours }),
        };
    }
    return out;
}

export function mergeCorrection(
    log: DailyLog, draft: AgriLogResponse, fresh: DailyLog, idGen: IdGenerator = idGenerator, planned: Partial<PlannedKeepRules> = {},
    /** Lane E fix round 4: owned / rented of a confirm's farm machine, where the caller holds the farm's machine list (optional). */
    machineOwnershipOf?: MachineOwnershipOf,
): CorrectionMerge {
    const updates: Partial<DailyLog> = {};
    const replaced: CorrectableBucket[] = [];
    for (const bucket of ['cropActivities', 'inputs', 'machinery', 'activityExpenses'] as const) {
        if (!said(draft, bucket)) continue;
        replaced.push(bucket);
        (updates as Record<string, unknown>)[bucket] = withIds((fresh[bucket] ?? []) as Array<{ id?: string }>, idGen);
    }
    // Water: what was given, and — review B010 — water he said was NOT given, kept as the stoppage he said.
    if (said(draft, 'irrigation')) {
        replaced.push('irrigation');
        const notGiven = (draft.irrigation ?? []).filter(e => e.role !== 'spray-carrier' && !isCompletedIrrigationEvent(e));
        updates.irrigation = withIds([...(fresh.irrigation ?? []), ...notGiven], idGen);
    }
    // Labour (review B001): only the engagements his words are about, by identity; else nothing.
    let labourNotChanged = false;
    if (said(draft, 'labour')) {
        const corrected = correctLabour(log.labour ?? [], draft.labour ?? []);
        if (corrected) { updates.labour = corrected; replaced.push('labour'); } else labourNotChanged = true;
    }
    // Notes by TYPE (review B003); planned work and its reminder notes move together.
    const freshNotes = fresh.observations ?? [];
    const kinds = new Set<NoteKind>(freshNotes.map(noteKind));
    if (said(draft, 'plannedTasks') || kinds.has('reminder')) {
        kinds.add('reminder');
        updates.plannedTasks = keepPlannedIds(log.plannedTasks ?? [], withIds(fresh.plannedTasks ?? [], idGen), log.date, { today: planned.today ?? getDateKey(), finished: planned.finished });
        replaced.push('plannedTasks');
    }
    if (kinds.size > 0) {
        updates.observations = [
            ...(log.observations ?? []).filter(o => !kinds.has(noteKind(o))),
            ...withIds(freshNotes.filter(o => kinds.has(noteKind(o))), idGen),
        ];
        replaced.push('observations');
    }
    if (draft.disturbance) updates.disturbance = fresh.disturbance ?? draft.disturbance;
    const confirmKept = keepConfirms(log, updates, machineOwnershipOf);
    return { updates, replaced, after: { ...log, ...updates }, labourNotChanged, ...(confirmKept && { confirmKept }) };
}

const machineIdentity = (m: MachineryEvent): string => (m.machineKind || m.type || '').toLowerCase();

/** The same numbers said: hours and quantity alike, and rent / fuel alike when either side states one. */
const sameStatedNumbers = (a: MachineryEvent, b: MachineryEvent): boolean =>
    a.hoursUsed === b.hoursUsed && a.fuelQuantity === b.fuelQuantity
    && ((a.rentalCost === undefined && b.rentalCost === undefined) || a.rentalCost === b.rentalCost)
    && ((a.fuelCost === undefined && b.fuelCost === undefined) || a.fuelCost === b.fuelCost);

/**
 * Lane E fix round 4 - where the farm's own machine list is in hand, the owned / rented of the machine a confirm was made against (its mark's
 * `rateLineId` is that machine's id). Optional: a caller without that list passes nothing.
 */
export type MachineOwnershipOf = (rateLineId: string) => 'owned' | 'rented' | undefined;

const statedOwnership = (o: string | undefined): 'owned' | 'rented' | undefined => (o === 'owned' || o === 'rented' ? o : undefined);

/**
 * Lane E fix rounds 2-4 (CTO rulings: never lose what he said, never count twice) - the newly said machine rows that RESTATE a confirmed
 * machine row. Per confirmed row, its EFFECTIVE ownership: the row's own when it says owned or rented; else the confirm's machine's, through
 * `machineOwnershipOf(mark.rateLineId)` when the caller has it; else not known. A said row is a candidate when it is the same kind AND:
 *   - the effective ownership is known: its own ownership agrees with it (`ownershipAgrees`; a said row with none fits);
 *   - the effective ownership is NOT known: it says no ownership itself (fail safe: a said owned or rented row is always kept).
 * Among the candidates, one with the same stated numbers first, else the first in the order said. At most one per confirmed row is taken;
 * every other row he said is kept.
 */
function restatementsOf(
    fresh: readonly MachineryEvent[], confirmedRows: ReadonlyArray<{ row: MachineryEvent; rateLineId: string | undefined }>, machineOwnershipOf?: MachineOwnershipOf,
): Set<MachineryEvent> {
    const taken = new Set<MachineryEvent>();
    for (const { row, rateLineId } of confirmedRows) {
        const effective = statedOwnership(row.ownership) ?? (rateLineId ? machineOwnershipOf?.(rateLineId) : undefined);
        const fits = (m: MachineryEvent): boolean => (effective ? ownershipAgrees(m.ownership, effective) : !statedOwnership(m.ownership));
        const candidates = fresh.filter(m => !taken.has(m) && machineIdentity(m) === machineIdentity(row) && fits(m));
        const pick = candidates.find(m => sameStatedNumbers(m, row)) ?? candidates[0];
        if (pick) taken.add(pick);
    }
    return taken;
}

/**
 * S5 (lane E review minor 2; lane S re-review) - a spoken correction never deletes or orphans a confirm, for ANY seat: a deliberate removal is
 * the tap edit / delete only. When his words replace the expenses, every confirmed (`rateConfirmed`) line stays as saved; when they replace
 * the machines, every machine row a confirm points at (`forLineId`) stays with its SAME id. A said row that restates a confirmed machine
 * (`restatementsOf`: same kind, ownership not contradicting the confirm's machine, at most one per confirmed row) is not added a second time
 * (it would be estimated again beside the confirmed cost); the kept row stands, and the screen says so (`confirmKept`). Every other row he
 * said (a hired tractor beside his own) is kept as a new machine row. Changes `updates` in place; answers whether anything was kept back.
 */
function keepConfirms(log: DailyLog, updates: Partial<DailyLog>, machineOwnershipOf?: MachineOwnershipOf): boolean {
    const confirmed = (log.activityExpenses ?? []).filter(e => !!e.rateConfirmed);
    if (confirmed.length === 0) return false;
    let kept = false;
    if (updates.activityExpenses) {
        const confirmedIds = new Set(confirmed.map(c => c.id));
        updates.activityExpenses = [...updates.activityExpenses.filter(e => !e.rateConfirmed && !confirmedIds.has(e.id)), ...confirmed];
        kept = true;
    }
    if (updates.machinery) {
        const pointed = new Set(confirmed.map(c => c.rateConfirmed?.forLineId));
        const keptRows = (log.machinery ?? []).filter(m => pointed.has(m.id));
        const fresh = updates.machinery.filter(m => !pointed.has(m.id));
        const pairs = keptRows.map(row => ({ row, rateLineId: confirmed.find(c => c.rateConfirmed?.forLineId === row.id)?.rateConfirmed?.rateLineId }));
        const restated = restatementsOf(fresh, pairs, machineOwnershipOf);
        updates.machinery = [...fresh.filter(m => !restated.has(m)), ...keptRows];
        kept = kept || keptRows.length > 0;
    }
    return kept;
}

/**
 * What "जतन करा" writes: the changed buckets, and — when the entry was confirmed — its new version's true status. A
 * confirmation applies to the version it was given for (lanes F1 / L6): the new version is not confirmed until someone
 * confirms IT.
 */
export function revisionUpdates(log: DailyLog, merge: CorrectionMerge): Partial<DailyLog> {
    return {
        ...merge.updates,
        ...(isConfirmed(log) ? { verification: { status: LogVerificationStatus.DRAFT, required: true } } : {}),
    };
}

export interface CorrectionRow {
    part: PartKey;
    before: PartEntry[];
    after: PartEntry[];
    /** What the part says is different after his words. */
    changed: boolean;
}

/** Shown in place of money the person holding this phone may not see (the same mark as आढावा). */
export const HIDDEN_MONEY = '—';

const valuesKey = (entries: readonly PartEntry[], language: string | null | undefined): string =>
    JSON.stringify(entries.map(e => [entryText(e, language), e.verified]));
const masked = (entries: PartEntry[], hideMoney: boolean): PartEntry[] =>
    (hideMoney ? entries.map(e => (e.part === 'expense' ? { ...e, value: HIDDEN_MONEY, quote: undefined } : e)) : entries);

/** The entry part by part, before and after, in the result screen's order; only parts that say something. */
export function correctionRows(before: DailyLog, after: DailyLog, opts: { hideMoney?: boolean; language?: string | null; confirms?: ConfirmedLineStates } = {}): CorrectionRow[] {
    // S5 review B001: a confirmed rate-list line reads "पक्का" only with the queue's facts (`confirms`); else the neutral label.
    const b = masked(partEntriesOf(before, opts.language, false, opts.confirms), !!opts.hideMoney);
    const a = masked(partEntriesOf(after, opts.language, false, opts.confirms), !!opts.hideMoney);
    return PARTS.map(m => {
        const was = b.filter(e => e.part === m.key);
        const now = a.filter(e => e.part === m.key);
        return { part: m.key, before: was, after: now, changed: valuesKey(was, opts.language) !== valuesKey(now, opts.language) };
    }).filter(r => r.before.length > 0 || r.after.length > 0);
}

/** The entry's stoppages, before and after, and those his words removed (shown struck through, review B003). */
export function blockerChange(before: DailyLog, after: DailyLog, language?: string | null): { before: BlockerEntry[]; after: BlockerEntry[]; gone: BlockerEntry[]; changed: boolean } {
    const was = blockersOf(before, language);
    const now = blockersOf(after, language);
    const key = (xs: BlockerEntry[]) => JSON.stringify(xs.map(x => x.value));
    const kept = new Set(now.map(x => x.value));
    return { before: was, after: now, gone: was.filter(x => !kept.has(x.value)), changed: key(was) !== key(now) };
}

/** A before value that is gone after his words: shown struck through on a changed part. */
export const goneValues = (row: CorrectionRow, language?: string | null): string[] => {
    const kept = new Set(row.after.map(e => entryText(e, language)));
    return row.before.map(e => entryText(e, language)).filter(v => v && !kept.has(v));
};

/** A record the हजेरी door saved holds labour only (B002): its details are refused on the server (lane F1), so here too. */
export const isLabourDoorLog = (log: DailyLog): boolean => log.captureScope === 'labour';
