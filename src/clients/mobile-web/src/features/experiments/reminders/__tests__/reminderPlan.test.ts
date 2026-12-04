// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - which reminders the phone plans: 08:00 local on start + day, never in the past, never
// for an item already observed, only for running experiments with reminders on. Pure: no plugin, no store.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { draft, EXP } from '../../data/__tests__/fisFixtures';
import { fisReminderId, planReminders, remindersDueEarlierToday, type ReminderExperiment } from '../reminderPlan';
import { reminderNotificationWords } from '../reminderWords';

const mr = reminderNotificationWords('mr');

const exp = (extra: Partial<ReminderExperiment> = {}): ReminderExperiment => ({
    id: EXP, displayNo: 3, status: 'running', remindersOn: true, startDate: '2026-11-30', version: draft, observations: [], ...extra,
});

const observed = (planItemId: string) => ({ planItemId, latestReview: null }) as unknown as ReminderExperiment['observations'][number];

describe('planReminders', () => {
    it('schedules at 08:00 local on start+day', () => {
        const now = new Date(2026, 10, 30, 9, 0, 0); // day 0, after 08:00: p1 (day 0) has passed, p2 (day 7) is ahead
        const plan = planReminders([exp()], now, mr);
        expect(plan).toHaveLength(1);
        const r = plan[0];
        expect(r.at.getTime()).toBe(new Date(2026, 11, 7, 8, 0, 0).getTime());
        expect(r.at.getHours()).toBe(8);
        expect(r.id).toBe(fisReminderId(EXP, 'p2'));
        expect(r.extra).toEqual({ kind: 'fis-observation', experimentId: EXP, planItemId: 'p2' });
        expect(r.title).toBe('प्रयोग ०३ — आज निरीक्षणाचा दिवस');
    });

    it('past day is never scheduled', () => {
        const now = new Date(2026, 11, 8, 6, 0, 0); // day 8: both days are behind
        expect(planReminders([exp()], now, mr)).toEqual([]);
        const early = new Date(2026, 10, 30, 7, 0, 0); // day 0 before 08:00: today's reminder is still ahead
        expect(planReminders([exp()], early, mr).map(r => r.extra.planItemId)).toEqual(['p1', 'p2']);
    });

    it('names the open items whose 08:00 has come today, and no other day\'s', () => {
        const p1At = new Date(2026, 10, 30, 8, 0, 0).getTime();
        expect([...remindersDueEarlierToday([exp()], new Date(2026, 10, 30, 8, 0, 20))]).toEqual([[fisReminderId(EXP, 'p1'), p1At]]);
        expect(remindersDueEarlierToday([exp()], new Date(2026, 10, 30, 7, 0, 0)).size).toBe(0);
        expect(remindersDueEarlierToday([exp()], new Date(2026, 11, 1, 9, 0, 0)).size).toBe(0);
        expect(remindersDueEarlierToday([exp({ observations: [observed('p1')] })], new Date(2026, 10, 30, 9, 0, 0)).size).toBe(0);
    });

    it('observed item is not scheduled', () => {
        const now = new Date(2026, 10, 30, 7, 0, 0);
        expect(planReminders([exp({ observations: [observed('p1')] })], now, mr).map(r => r.extra.planItemId)).toEqual(['p2']);
    });

    it('only running experiments with reminders on, and only dated items', () => {
        const now = new Date(2026, 10, 30, 7, 0, 0);
        expect(planReminders([exp({ status: 'stopped' })], now, mr)).toEqual([]);
        expect(planReminders([exp({ remindersOn: false })], now, mr)).toEqual([]);
        expect(planReminders([exp({ startDate: null })], now, mr)).toEqual([]);
        const undated = { ...draft, plan: [{ ...draft.plan[0], day: null, when: 'फुलोऱ्यात' }] };
        expect(planReminders([exp({ version: undated })], now, mr)).toEqual([]);
    });

    it('id is fnv1a32 of experimentId:planItemId, positive 31-bit', () => {
        const id = fisReminderId(EXP, 'p2');
        expect(Number.isInteger(id)).toBe(true);
        expect(id).toBeGreaterThanOrEqual(0);
        expect(id).toBeLessThanOrEqual(0x7fffffff);
        expect(fisReminderId(EXP, 'p1')).not.toBe(id);
        expect(fisReminderId('x', 'p1')).toBe(1056142316); // fnv1a32('x:p1') = 3203625964, masked to 31 bits
    });

    it('English mode words are English only', () => {
        const now = new Date(2026, 10, 30, 9, 0, 0);
        const [r] = planReminders([exp()], now, reminderNotificationWords('en'));
        expect(r.title).toBe('Experiment 03 — observation day today');
        expect(r.body.startsWith("Today's observation")).toBe(true);
    });

    it('the TEST seam schedules the next item 2 minutes from now', () => {
        const now = new Date(2026, 10, 30, 9, 0, 0);
        const plan = planReminders([exp()], now, mr, { soon: true });
        expect(plan[0].at.getTime()).toBe(now.getTime() + 2 * 60_000);
        expect(plan[0].extra.planItemId).toBe('p2');
    });

    it('release env has no VITE_FIS_REMINDER_SOON=1', () => {
        const env = readFileSync(resolve(__dirname, '../../../../../.env.production.example'), 'utf8');
        expect(env).not.toMatch(/^\s*VITE_FIS_REMINDER_SOON\s*=\s*(1|true|yes|on)\s*$/im);
    });
});
