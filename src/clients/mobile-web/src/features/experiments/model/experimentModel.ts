// spec: farmer-experiments-fis-2026-11-30 (Task P3) - readiness, the plan's days and what waits for review. Pure functions: no store, no clock.
//
// Readiness (Task 0b, prototype v3-app.js readiness() plus the reviewed rule P1), stages 0..4 = कल्पना नोंदली → शोधक निरीक्षण → तुलनात्मक अभ्यास →
// रचनाबद्ध चाचणी → तज्ज्ञ तपासणीसाठी तयार, never a score. ONLY REVIEWED observations contribute measurements and outcomes; an unreviewed one counts only
// toward "an observation exists". An observation the farmer set aside (`notThis`) counts for nothing. A missed plan day is shown as missed and never
// filled in: nothing here makes an observation that was not recorded.
import type { FisDraftType, OutcomeType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import type { ExperimentStatus } from '../../../infrastructure/storage/experimentRows';
import type { LocalObservation } from '../data/experimentsLocal';

export type ReadinessStage = 0 | 1 | 2 | 3 | 4;

export interface ReadinessInput {
    comparative: boolean;
    status: string;
    observations: ReadonlyArray<{ outcome: string | null; measurementCount: number; reviewed: boolean }>;
}

export function readinessStage(input: ReadinessInput): ReadinessStage {
    const reviewed = input.observations.filter(o => o.reviewed);
    const paired = reviewed.filter(o => o.measurementCount >= 2);
    const base = reviewed.some(o => o.outcome === 'base');
    const after = paired.filter(o => o.outcome !== 'base').length;
    let stage: ReadinessStage = input.observations.length > 0 ? 1 : 0;
    if (input.comparative && paired.length > 0) stage = 2;
    if (input.comparative && base && after >= 2) stage = 3;
    if (input.status === 'done' && stage >= 3) stage = 4;
    return stage;
}

/** The part of a LocalExperiment these functions read. */
export interface ExperimentLike {
    status: ExperimentStatus;
    startDate: string | null;
    version: FisDraftType | null;
    observations: LocalObservation[];
}

export interface DueItem {
    planItemId: string;
    day: number;
    /** YYYY-MM-DD (local calendar day). */
    date: string;
    what: string;
}

export const isComparative = (draft: FisDraftType | null | undefined): boolean => draft?.design.kind === 'comparative';

const setAside = (o: LocalObservation): boolean => o.latestReview?.decision === 'notThis';

export function readinessOf(e: ExperimentLike): ReadinessStage {
    return readinessStage({
        comparative: isComparative(e.version),
        status: e.status,
        observations: e.observations.filter(o => !setAside(o)).map(o => ({
            outcome: o.outcome, measurementCount: o.reading?.measurements.length ?? 0, reviewed: o.reviewed,
        })),
    });
}

/** Observations waiting for the farmer's review: a reading he has not seen, or anything from a work log - unless he set it aside. */
export function toReview(e: Pick<ExperimentLike, 'observations'>): LocalObservation[] {
    return e.observations.filter(o => !o.reviewed && !setAside(o) && (o.reading !== null || o.source === 'work_log'));
}

const DAY_MS = 86_400_000;
const utcDay = (ymd: string): number => {
    const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
};
const addDays = (ymd: string, days: number): string => new Date(utcDay(ymd) + days * DAY_MS).toISOString().slice(0, 10);

/** Day 0 is the start date. Both are local calendar days (YYYY-MM-DD). */
export function dayIndex(startDate: string, localToday: string): number {
    return Math.round((utcDay(localToday) - utcDay(startDate)) / DAY_MS);
}

/** The dated plan points not yet observed, in day order (points named by `when` have no date). */
function openDated(e: ExperimentLike): DueItem[] {
    if (e.status !== 'running' || !e.startDate || !e.version) return [];
    const observed = new Set(e.observations.filter(o => !setAside(o) && o.planItemId).map(o => o.planItemId));
    const start = e.startDate;
    return e.version.plan
        .filter((p): p is typeof p & { day: number } => p.day !== null && !observed.has(p.id))
        .sort((a, b) => a.day - b.day)
        .map(p => ({ planItemId: p.id, day: p.day, date: addDays(start, p.day), what: p.what }));
}

export function dueToday(e: ExperimentLike, localToday: string): DueItem | null {
    if (!e.startDate) return null;
    const today = dayIndex(e.startDate, localToday);
    return openDated(e).find(p => p.day === today) ?? null;
}

export function nextDue(e: ExperimentLike, localToday: string): DueItem | null {
    if (!e.startDate) return null;
    const today = dayIndex(e.startDate, localToday);
    return openDated(e).find(p => p.day >= today) ?? null;
}

/** Plan days that passed with no observation. Shown as missed; never filled in, never counted. */
export function missed(e: ExperimentLike, localToday: string): DueItem[] {
    if (!e.startDate) return [];
    const today = dayIndex(e.startDate, localToday);
    return openDated(e).filter(p => p.day < today);
}

/** The next objective id (O1, O2, ...) after the ones the current version has. */
export function nextObjectiveId(e: Pick<ExperimentLike, 'version'>): string {
    const used = (e.version?.objectives ?? []).map(o => Number(o.id.slice(1))).filter(n => Number.isFinite(n));
    return `O${Math.max(0, ...used) + 1}`;
}

/** The outcome words the farmer may choose on a given day: `base` (सुरुवातीची नोंद) on day 0 only. */
export function outcomeChoices(day: number): OutcomeType[] {
    const later: OutcomeType[] = ['up', 'same', 'down', 'odd', 'maybe'];
    return day === 0 ? ['base', ...later] : later;
}
