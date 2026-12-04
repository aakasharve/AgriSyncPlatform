// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - WHICH observation reminders the phone should hold, from the experiments as this phone
// knows them. Pure: no plugin, no store, no clock (the caller passes `now`).
//   - only a `running` experiment with reminders on, a start date and a confirmed plan;
//   - one reminder per plan item that has a day and no observation yet (an observation set aside as "not this" does not count as observed,
//     the same rule as `experimentModel`), at 08:00 LOCAL on start date + day, and only when that moment is still ahead of `now`;
//   - the id is stable per (experiment, plan item), so a rebuild replaces rather than doubles: fnv1a32(experimentId + ':' + planItemId) & 0x7fffffff;
//   - TEST seam (`soon`, from FEATURE_FLAGS.fisReminderSoon, never on in a release build): the next item fires 2 minutes from now instead.
import type { LocalExperiment } from '../data/experimentsLocal';
import type { ReminderNotificationWords } from './reminderWords';

export type ReminderExperiment = Pick<LocalExperiment, 'id' | 'displayNo' | 'status' | 'remindersOn' | 'startDate' | 'version' | 'observations'>;

export interface PlannedReminder {
    id: number;
    at: Date;
    title: string;
    body: string;
    extra: { kind: 'fis-observation'; experimentId: string; planItemId: string };
}

export const FIS_REMINDER_KIND = 'fis-observation' as const;
const REMIND_HOUR = 8;
const SOON_MS = 2 * 60_000;

/** FNV-1a 32-bit over the UTF-8 bytes, kept to 31 bits (Android notification ids are signed ints). */
export function fisReminderId(experimentId: string, planItemId: string): number {
    let hash = 0x811c9dc5;
    for (const byte of new TextEncoder().encode(`${experimentId}:${planItemId}`)) {
        hash ^= byte;
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash & 0x7fffffff;
}

/** 08:00 local on start date (YYYY-MM-DD, a local calendar day) + `day` days. */
function localMorning(startDate: string, day: number): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + day, REMIND_HOUR, 0, 0, 0);
}

/** Every dated plan item still waiting for its observation, in a running experiment with reminders on, with its 08:00. */
function openItems(experiments: readonly ReminderExperiment[]) {
    const open: { id: number; at: Date; experiment: ReminderExperiment; planItemId: string; what: string }[] = [];
    for (const e of experiments) {
        if (e.status !== 'running' || !e.remindersOn || !e.startDate || !e.version) continue;
        const observed = new Set(
            e.observations.filter(o => o.planItemId && o.latestReview?.decision !== 'notThis').map(o => o.planItemId),
        );
        for (const p of e.version.plan) {
            if (p.day === null || observed.has(p.id)) continue;
            const at = localMorning(e.startDate, p.day);
            if (at) open.push({ id: fisReminderId(e.id, p.id), at, experiment: e, planItemId: p.id, what: p.what });
        }
    }
    return open;
}

export function planReminders(
    experiments: readonly ReminderExperiment[],
    now: Date,
    words: ReminderNotificationWords,
    options: { soon?: boolean } = {},
): PlannedReminder[] {
    const ahead: PlannedReminder[] = openItems(experiments)
        .filter(o => o.at.getTime() > now.getTime())
        .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id)
        .map(o => ({
            id: o.id,
            at: o.at,
            title: words.title(o.experiment.displayNo),
            body: words.body(o.what),
            extra: { kind: FIS_REMINDER_KIND, experimentId: o.experiment.id, planItemId: o.planItemId },
        }));
    if (options.soon && ahead.length > 0) ahead[0] = { ...ahead[0], at: new Date(now.getTime() + SOON_MS) };
    return ahead;
}

/**
 * The still-open items whose 08:00 has already come TODAY (reminder id -> that moment, epoch ms). Nothing is scheduled for them; but the alarm is
 * inexact, so one set earlier for exactly that moment may still be on its way and a rebuild must not cancel it.
 */
export function remindersDueEarlierToday(experiments: readonly ReminderExperiment[], now: Date): Map<number, number> {
    return new Map(
        openItems(experiments)
            .filter(o => o.at.getTime() <= now.getTime() && o.at.toDateString() === now.toDateString())
            .map(o => [o.id, o.at.getTime()]),
    );
}
