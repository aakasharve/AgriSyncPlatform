/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (founder fault F6 option B; sketch "R18 Fix Sketches" part 1) - the rules under the three-step ticks page. One
 * set of ticks for all his plots (option B): the kinds of work he records, the authorities (the same thirteen names the server enforces; the four
 * that are not on this page - शेताची रचना, lab records, schedule templates, reminder set-up - travel back untouched) and the three seat rights
 * (शेड्यूल बघणे, प्रयोग बघणे, निरीक्षण नोंदवणे). Rules mirrored from the server so the page never offers what the server would refuse:
 *  - a right this seat can never hold on the chosen plots is not drawn (FarmAuthorities.NotInForce / CanBeHeldBy, SeatRights.CanBeHeldBy);
 *  - an owner-tier seat holds the seat rights by role: they are not drawn and never sent;
 *  - ticking a right ticks what it needs (wages / checking money need money; recording an observation needs seeing experiments); unticking a need
 *    unticks what needs it.
 * The ONE save's body carries only the parts that changed: a part left out is left as it is on the server.
 */
import { LIMITABLE_WORK_KINDS, type WorkKind } from '../../../core/session/workKinds';
import { SWITCHABLE_AUTHORITIES, authorityNeeds } from '../../../core/session/farmAuthorities';
import { cropNameIn } from '../../../shared/names/namesIn';
import { plotScopeCopy, plotScopeSummary } from './plotScopeCopy';
import { kindName } from '../../workKinds/workKindWords';
import type { AuthorityGrant, LabourPermission } from '../data/labourPermissionsClient';
import type { PlotScopeChoice, PlotScopeName, SetRightsBody } from '../data/membershipAdminClient';
import type { FarmPlot } from './useFarmPlots';
import { rightsCopy, type RightsGroupKey } from './rightsCopy';

export type { RightsGroupKey } from './rightsCopy';
export type RightId = string;
export type TickState = 'all' | 'some' | 'none';

const KIND = (k: WorkKind): RightId => `kind:${k}`;

export const RIGHTS_GROUPS: readonly { key: RightsGroupKey; items: readonly RightId[] }[] = [
    { key: 'record', items: LIMITABLE_WORK_KINDS.map(KIND) },
    { key: 'see', items: ['seat:SeeSchedule', 'auth:SeeAllTasks', 'auth:SeeCompare', 'auth:SeeMoney', 'auth:SeeWages'] },
    { key: 'change', items: ['auth:PlanWork', 'auth:AssignWork', 'auth:ConfirmRecords', 'auth:ReviewMoney'] },
    { key: 'attendance', items: ['auth:TakeAttendance'] },
    { key: 'experiments', items: ['seat:SeeExperiments', 'seat:RecordObservations'] },
];

const SHEET_AUTHORITIES = new Set(RIGHTS_GROUPS.flatMap(g => g.items).filter(id => id.startsWith('auth:')).map(id => id.slice(5)));
/** The authorities not on the ticks page (शेताची रचना बदलणे, lab records, schedule templates, reminder set-up): they stay under the card's "आणखी". */
export const OFF_PAGE_AUTHORITIES: readonly string[] = SWITCHABLE_AUTHORITIES.filter(n => !SHEET_AUTHORITIES.has(n));
const SEAT_RIGHTS = ['SeeSchedule', 'SeeExperiments', 'RecordObservations'] as const;
type SeatRightName = typeof SEAT_RIGHTS[number];
const ALL_ITEMS = RIGHTS_GROUPS.flatMap(g => g.items);

/** What this right needs to mean anything (it is ticked with it). */
export function needOf(id: RightId): RightId | null {
    if (id === 'seat:RecordObservations') return 'seat:SeeExperiments';
    if (id.startsWith('auth:')) {
        const need = authorityNeeds(id.slice(5));
        return need ? `auth:${need}` : null;
    }
    return null;
}

const isOwnerTier = (row: Pick<LabourPermission, 'role' | 'seatRights'>): boolean =>
    row.seatRights?.ownerTier === true || row.role === 'PrimaryOwner' || row.role === 'SecondaryOwner';

/**
 * The rights not drawn for this seat on the chosen plots. The server's own lists are used while the plots stay as stored; a new plot choice is
 * read with the server's rules (the same ones FarmAuthorities.NotInForce and SeatRights.CanBeHeldBy apply).
 */
export function hiddenRights(row: LabourPermission, scope: PlotScopeName): ReadonlySet<RightId> {
    const hidden = new Set<RightId>();
    const worker = row.role === 'Worker';
    const ownWork = scope === 'OwnWork';
    if (worker) { hidden.add('auth:SeeCompare'); hidden.add('auth:ManageReminders'); }
    if (worker || ownWork) { hidden.add('auth:SeeMoney'); hidden.add('auth:SeeWages'); }
    if (isOwnerTier(row)) {
        for (const r of SEAT_RIGHTS) hidden.add(`seat:${r}`);
    } else if (worker || ownWork) {
        hidden.add('seat:SeeSchedule');
    }
    if (scope === (row.plotScope ?? 'AllPlots')) {
        for (const name of row.authoritiesNotInForce ?? []) hidden.add(`auth:${name}`);
        for (const name of row.seatRights?.notHoldable ?? []) hidden.add(`seat:${name}`);
    }
    // a right whose need is not drawn is not drawn either (checking money needs money)
    for (const id of ALL_ITEMS) {
        const need = needOf(id);
        if (need && hidden.has(need)) hidden.add(id);
    }
    return hidden;
}

export const visibleItems = (group: RightsGroupKey, hidden: ReadonlySet<RightId>): RightId[] =>
    (RIGHTS_GROUPS.find(g => g.key === group)?.items ?? []).filter(id => !hidden.has(id));

/** What he holds now, as ticks (the owner tier's seat rights are always held). */
export function initialTicks(row: LabourPermission): Set<RightId> {
    const ticked = new Set<RightId>();
    const kinds = Array.isArray(row.workKinds) ? row.workKinds : LIMITABLE_WORK_KINDS;
    for (const k of LIMITABLE_WORK_KINDS) if (kinds.includes(k)) ticked.add(KIND(k));
    for (const a of row.authorities ?? []) if (SHEET_AUTHORITIES.has(a.name)) ticked.add(`auth:${a.name}`);
    const owner = isOwnerTier(row);
    if (owner || row.seatRights?.seeSchedule) ticked.add('seat:SeeSchedule');
    if (owner || row.seatRights?.seeExperiments) ticked.add('seat:SeeExperiments');
    if (owner || row.seatRights?.recordObservations) ticked.add('seat:RecordObservations');
    return ticked;
}

/** Tick or untick one right, with its need (tick) or what needs it (untick). */
export function toggleRight(ticked: ReadonlySet<RightId>, id: RightId, hidden: ReadonlySet<RightId>): Set<RightId> {
    const next = new Set(ticked);
    if (next.has(id)) {
        next.delete(id);
        for (const other of ALL_ITEMS) if (needOf(other) === id) next.delete(other);
    } else {
        next.add(id);
        const need = needOf(id);
        if (need && !hidden.has(need)) next.add(need);
    }
    return next;
}

export function groupState(ticked: ReadonlySet<RightId>, group: RightsGroupKey, hidden: ReadonlySet<RightId>): TickState {
    const items = visibleItems(group, hidden);
    const on = items.filter(id => ticked.has(id)).length;
    return items.length > 0 && on === items.length ? 'all' : on === 0 ? 'none' : 'some';
}

/** The group's "सगळं": every right of the group on (with what they need), or - when all were on - every one off (with what needs them). */
export function toggleGroup(ticked: ReadonlySet<RightId>, group: RightsGroupKey, hidden: ReadonlySet<RightId>): Set<RightId> {
    const items = visibleItems(group, hidden);
    let next = new Set(ticked);
    if (groupState(ticked, group, hidden) === 'all') {
        for (const id of items) if (next.has(id)) next = toggleRight(next, id, hidden);
    } else {
        for (const id of items) if (!next.has(id)) next = toggleRight(next, id, hidden);
    }
    return next;
}

// ── step 1: the plots ────────────────────────────────────────────────────────────────────────────────────────

/** The plots ticked when the page opens: every plot, his chosen plots, or none for स्वतःचं काम. */
export function initialPlotPick(row: LabourPermission, farmPlots: readonly FarmPlot[]): Set<string> {
    const scope = row.plotScope ?? 'AllPlots';
    if (scope === 'AllPlots') return new Set(farmPlots.map(p => p.id));
    if (scope === 'ChosenPlots') return new Set(farmPlots.filter(p => (row.plotIds ?? []).includes(p.id)).map(p => p.id));
    return new Set();
}

/** What step 1 writes: `choice` null = the plots stay as they are; `valid` false = no plot is ticked (he cannot go on). */
export function plotChoiceOf(row: LabourPermission, farmPlots: readonly FarmPlot[], picked: ReadonlySet<string>): { valid: boolean; choice: PlotScopeChoice | null } {
    const stored = row.plotScope ?? 'AllPlots';
    if (farmPlots.length === 0) return { valid: true, choice: null };
    const ids = farmPlots.map(p => p.id).filter(id => picked.has(id));
    if (ids.length === 0) return stored === 'OwnWork' ? { valid: true, choice: null } : { valid: false, choice: null };
    if (ids.length === farmPlots.length) return { valid: true, choice: stored === 'AllPlots' ? null : { plotScope: 'AllPlots' } };
    const same = stored === 'ChosenPlots' && ids.length === (row.plotIds ?? []).length && ids.every(id => (row.plotIds ?? []).includes(id));
    return { valid: true, choice: same ? null : { plotScope: 'ChosenPlots', plotIds: ids } };
}

// ── the one save ─────────────────────────────────────────────────────────────────────────────────────────────

const sameNames = (a: readonly AuthorityGrant[], b: readonly AuthorityGrant[]): boolean =>
    a.length === b.length && a.every(x => b.some(y => y.name === x.name));

/** The body of the ONE save, or null when nothing changed. */
export function rightsBody(
    row: LabourPermission, plots: PlotScopeChoice | null, ticked: ReadonlySet<RightId>, hidden: ReadonlySet<RightId>,
): SetRightsBody | null {
    const body: SetRightsBody = {};
    if (plots) {
        body.plotScope = plots.plotScope;
        if (plots.plotScope === 'ChosenPlots') body.plotIds = [...(plots.plotIds ?? [])];
    }

    const held = row.authorities ?? [];
    // every authority not on this page, and every one not drawn for him, travels back exactly as it is (with its end)
    const kept = held.filter(a => !SHEET_AUTHORITIES.has(a.name) || hidden.has(`auth:${a.name}`)).map(a => ({ ...a }));
    const onPage = ALL_ITEMS.filter(id => id.startsWith('auth:') && !hidden.has(id) && ticked.has(id)).map(id => id.slice(5));
    const chosen = onPage.map(name => held.find(a => a.name === name) ?? { name, expiresAtUtc: null }).map(a => ({ ...a }));
    const keptNames = new Set(kept.map(a => a.name));
    const desired = [...kept, ...chosen.filter(a => !keptNames.has(a.name))];
    const ordered = [...held.filter(a => desired.some(d => d.name === a.name)).map(a => ({ ...a })), ...desired.filter(d => !held.some(a => a.name === d.name))];
    if (!sameNames(ordered, held)) body.authorities = ordered;

    const kinds = LIMITABLE_WORK_KINDS.filter(k => ticked.has(KIND(k)));
    const before = Array.isArray(row.workKinds) ? LIMITABLE_WORK_KINDS.filter(k => row.workKinds!.includes(k)) : [...LIMITABLE_WORK_KINDS];
    if (kinds.length !== before.length || kinds.some((k, i) => k !== before[i])) body.workKinds = [...kinds];

    if (!isOwnerTier(row)) {
        const now = row.seatRights;
        const pick = (name: SeatRightName, was: boolean | undefined): boolean | null => {
            const id = `seat:${name}`;
            if (hidden.has(id)) return null;
            const on = ticked.has(id);
            return on === (was === true) ? null : on;
        };
        const seat = {
            seeSchedule: pick('SeeSchedule', now?.seeSchedule),
            seeExperiments: pick('SeeExperiments', now?.seeExperiments),
            recordObservations: pick('RecordObservations', now?.recordObservations),
        };
        if (seat.seeSchedule !== null || seat.seeExperiments !== null || seat.recordObservations !== null) body.seatRights = seat;
    }
    return Object.keys(body).length === 0 ? null : body;
}

// ── the words: step 3's summary and the card's line ──────────────────────────────────────────────────────────

interface RightsParts { record: string[]; see: string[]; change: string[]; attendance: string[]; seesExperiments: boolean; records: boolean; everyKind: boolean }

function partsOf(ticked: ReadonlySet<RightId>, hidden: ReadonlySet<RightId>, language: string | null | undefined): RightsParts {
    const c = rightsCopy(language);
    const on = (id: RightId) => ticked.has(id) && !hidden.has(id);
    const kinds = LIMITABLE_WORK_KINDS.filter(k => on(KIND(k)));
    return {
        record: kinds.map(k => kindName(k, language)),
        everyKind: kinds.length === LIMITABLE_WORK_KINDS.length,
        see: visibleItems('see', hidden).filter(on).map(id => c.seeShort[id] ?? c.item[id]),
        change: visibleItems('change', hidden).filter(on).map(id => c.item[id]),
        attendance: visibleItems('attendance', hidden).filter(on).map(id => c.item[id]),
        seesExperiments: on('seat:SeeExperiments') || (hidden.has('seat:SeeExperiments') && ticked.has('seat:SeeExperiments')),
        records: on('seat:RecordObservations') || (hidden.has('seat:RecordObservations') && ticked.has('seat:RecordObservations')),
    };
}

/** Step 3: one line per part he holds ("नोंद: पाणी, मजूर"), or "अजून काहीही नाही". */
export function summaryLines(ticked: ReadonlySet<RightId>, hidden: ReadonlySet<RightId>, language: string | null | undefined): string[] {
    const c = rightsCopy(language);
    const p = partsOf(ticked, hidden, language);
    const lines: string[] = [];
    if (p.record.length > 0) lines.push(`${c.prefix.record}: ${p.record.join(', ')}`);
    if (p.see.length > 0) lines.push(`${c.prefix.see}: ${p.see.join(', ')}`);
    if (p.change.length > 0) lines.push(`${c.prefix.change}: ${p.change.join(', ')}`);
    if (p.attendance.length > 0) lines.push(`${c.prefix.attendance}: ${p.attendance.join(', ')}`);
    const exp = [p.seesExperiments ? c.experimentsSee : null, p.records ? c.experimentsRecord : null].filter((x): x is string => !!x);
    if (exp.length > 0) lines.push(`${c.prefix.experiments}: ${exp.join(', ')}`);
    return lines.length > 0 ? lines : [c.nothingYet];
}

/** The card's one short line, from the server's row ("नोंद: पाणी, मजूर · बघणे: शेड्यूल · हजेरी घेणे · प्रयोग: निरीक्षण"). */
export function cardRightsLine(row: LabourPermission, language: string | null | undefined): string {
    const c = rightsCopy(language);
    const hidden = hiddenRights(row, row.plotScope ?? 'AllPlots');
    const p = partsOf(initialTicks(row), hidden, language);
    const parts: string[] = [];
    if (p.record.length > 0) parts.push(`${c.prefix.record}: ${p.everyKind ? c.everyKind : p.record.join(', ')}`);
    if (p.see.length > 0) parts.push(`${c.prefix.see}: ${p.see.join(', ')}`);
    if (p.change.length > 0) parts.push(`${c.prefix.change}: ${p.change.join(', ')}`);
    parts.push(...p.attendance);
    if (p.records) parts.push(`${c.prefix.experiments}: ${c.cardExperimentsRecord}`);
    else if (p.seesExperiments) parts.push(`${c.prefix.experiments}: ${c.cardExperimentsSee}`);
    return parts.length > 0 ? parts.join(' · ') : c.nothingYet;
}

/** The card's plots line: "सर्व प्लॉट", his chosen plots (with their crop when they are of one crop: "द्राक्ष: थॉम्पसन १, सोनाका"), or स्वतःचं काम. */
export function cardPlotsLine(
    row: LabourPermission, farmPlots: readonly FarmPlot[], plotNames: ReadonlyMap<string, string>, language: string | null | undefined,
): string {
    const words = plotScopeCopy(language);
    const scope = row.effectivePlotScope ?? row.plotScope ?? 'AllPlots';
    const line = plotScopeSummary(words, scope, row.plotIds, plotNames);
    if (scope !== 'ChosenPlots') return line;
    const crops = new Set(farmPlots.filter(p => (row.plotIds ?? []).includes(p.id)).map(p => (p.crop ? cropNameIn(p.crop.name, language, p.crop.masterId) : '')));
    const [crop] = [...crops];
    return crops.size === 1 && crop ? `${crop}: ${line}` : line;
}
