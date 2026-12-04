/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (approved schedule drawing v7, 23 Nov) — a spoken plan is shown as
 * what was HEARD and what is MISSING. Three optional fields of a planned-task draft carry only what he literally said:
 *   placeWords     his own words for the place. Never a plot id, never a plot picked for him.
 *   assigneeWords  his own words for who should do it. Never a worker matched for him.
 *   headcount      a number of people he SAID. Never a count of names, never a default.
 * Absent means "not heard": the screen asks, and the phone fills, guesses and counts nothing. A value of the wrong shape
 * is "not heard" too, and never costs him the rest of the parse. A server that does not send them is a normal answer.
 *
 * Layer: Domain. No infrastructure / UI imports.
 */
import { z } from 'zod';

const SaidWords = z.string().trim().min(1).optional().catch(undefined);
const SaidHeadcount = z.number().int().positive().optional().catch(undefined);

/** Spread into `PlannedTaskDraftSchema`. */
export const PlanHeardFields = {
    placeWords: SaidWords,
    assigneeWords: SaidWords,
    headcount: SaidHeadcount,
} as const;

export interface PlanHeard {
    placeWords?: string;
    assigneeWords?: string;
    headcount?: number;
}

const PlanHeardSchema = z.object(PlanHeardFields);
const HEARD_KEYS = Object.keys(PlanHeardFields) as Array<keyof PlanHeard>;

/** What was heard on one planned-task row. A key is present only when something usable was heard. */
export function readPlanHeard(task: unknown): PlanHeard {
    const parsed = PlanHeardSchema.safeParse(task);
    if (!parsed.success) return {};
    const { placeWords, assigneeWords, headcount } = parsed.data;
    return {
        ...(placeWords !== undefined && { placeWords }),
        ...(assigneeWords !== undefined && { assigneeWords }),
        ...(headcount !== undefined && { headcount }),
    };
}

/**
 * The same reading applied to a whole parse, by whichever path it was read (the strict schema, or the raw fallback for
 * a drifted shape): on every planned-task row an unusable value is taken off. Nothing else is touched.
 */
export function normalizePlanHeard<T>(parsed: T): T {
    const tasks = parsed && typeof parsed === 'object' ? (parsed as { plannedTasks?: unknown }).plannedTasks : undefined;
    if (!Array.isArray(tasks)) return parsed;
    const rows = tasks.map((row: unknown) => {
        if (!row || typeof row !== 'object' || !HEARD_KEYS.some(key => key in row)) return row;
        const rest: Record<string, unknown> = { ...(row as Record<string, unknown>) };
        HEARD_KEYS.forEach(key => { delete rest[key]; });
        return { ...rest, ...readPlanHeard(row) };
    });
    return { ...(parsed as object), plannedTasks: rows } as T;
}
