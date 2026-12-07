/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - one place for warnings (founder, 7 Dec 2026, choice 1): the one
 * number "तुमच्यासाठी बाकी" that the home line, the bottom-bar badge and the लक्ष द्या page all read. A count that could
 * not be read is never added up, and "nothing waiting" is said only when everything was read.
 */
import { describe, expect, it } from 'vitest';
import { buildWaitingSummary, showsWaitingLine, type WaitingInput } from '../waitingSummary';

const none = { firstAlerts: 0, lateSteps: 0, lateReminders: 0, todaySteps: 0, todayReminders: 0, decisions: 0 };
const confirmer = (count: number | null, current = true) => ({ mayConfirm: true, count, current });
const stuck = (failed: number, unsendable = 0) => ({ failed, unsendable });
const input = (over: Partial<WaitingInput> = {}): WaitingInput => ({
    attention: { ...none, lateReminders: 9, decisions: 17 }, boardRead: true, needsYou: stuck(0), approvals: confirmer(47), ...over,
});

describe('buildWaitingSummary: the one number', () => {
    it('adds 47 approvals, 9 late reminders and 17 decisions to 73, one row for each', () => {
        const out = buildWaitingSummary(input());
        expect(out.total).toBe(73);
        expect(out.state).toBe('waiting');
        expect(out.rows.map(r => [r.key, r.count])).toEqual([['approvals', 47], ['late', 9], ['decide', 17]]);
    });

    it('a worker seat gets no approvals row and none in its number', () => {
        const out = buildWaitingSummary(input({ approvals: { mayConfirm: false, count: null, current: true } }));
        expect(out.rows.map(r => r.key)).toEqual(['late', 'decide']);
        expect(out.total).toBe(26);
        // Even a count that reaches it is not his.
        expect(buildWaitingSummary(input({ approvals: { mayConfirm: false, count: 47, current: true } })).total).toBe(26);
    });

    it('approvals never read: no total, and what is known still shows', () => {
        const out = buildWaitingSummary(input({ approvals: confirmer(null, false) }));
        expect(out.total).toBeNull();
        expect(out.state).toBe('waiting');
        expect(out.rows.map(r => r.key)).toEqual(['late', 'decide']);
        // A seat the phone does not know may be a confirmer: no total either.
        expect(buildWaitingSummary(input({ approvals: { mayConfirm: null, count: null, current: false } })).total).toBeNull();
    });

    it('the attention board or this phone\'s queue not read: no total', () => {
        expect(buildWaitingSummary(input({ boardRead: false })).total).toBeNull();
        expect(buildWaitingSummary(input({ needsYou: null })).total).toBeNull();
        expect(buildWaitingSummary(input({ boardRead: false, attention: none, approvals: confirmer(0) })))
            .toEqual({ rows: [], total: null, state: 'unknown' });
    });

    it('all zero and all read is quiet', () => {
        expect(buildWaitingSummary(input({ attention: none, approvals: confirmer(0) })))
            .toEqual({ rows: [], total: 0, state: 'quiet' });
    });

    it('an older "no approvals" after a failed re-read is not quiet', () => {
        expect(buildWaitingSummary(input({ attention: none, approvals: confirmer(0, false) })).state).toBe('unknown');
    });

    it('orders the rows first, needsYou, approvals, late, today, decide, with the approved words', () => {
        const out = buildWaitingSummary(input({
            attention: { firstAlerts: 1, lateSteps: 1, lateReminders: 1, todaySteps: 1, todayReminders: 1, decisions: 1 },
            needsYou: stuck(1, 1),
        }));
        expect(out.rows.map(r => [r.key, r.title, r.hint])).toEqual([
            ['first', 'चुकीचं मिश्रण', 'आधी हे पाहा'],
            ['needsYou', 'कामे अडकली आहेत — मी मदत करतो', 'उघडून पाहा'],
            ['unsendable', 'श्रम सफल पर्यन्त पोहचू शकले नाहीत', 'उघडून पाहा'],
            ['approvals', 'मंजुरी बाकी', 'नोंदी तपासून मंजूर करा'],
            ['late', 'कामे आणि आठवणी उशिराच्या', 'वेळ निघून गेली'],
            ['today', 'आज करायचे', 'आजची कामे आणि आठवणी'],
            ['decide', 'निर्णय बाकी', 'राहिलेल्या कामांचं काय करायचं'],
        ]);
        expect(out.total).toBe(1 + 2 + 47 + 2 + 2 + 1);
    });

    // P5 (finding F6, founder's own words of 24 Aug): nothing will ever send these records, so no promise of help.
    it('records nothing will send keep their own row and count; the promise of help never covers them', () => {
        const rows = (needsYou: WaitingInput['needsYou']) => buildWaitingSummary(input({ needsYou })).rows
            .filter(r => r.key === 'needsYou' || r.key === 'unsendable').map(r => [r.key, r.count, r.title]);
        expect(rows(stuck(0, 2))).toEqual([['unsendable', 2, 'श्रम सफल पर्यन्त पोहचू शकले नाहीत']]);
        expect(rows(stuck(1, 5))).toEqual([
            ['needsYou', 1, 'कामे अडकली आहेत — मी मदत करतो'],
            ['unsendable', 5, 'श्रम सफल पर्यन्त पोहचू शकले नाहीत'],
        ]);
    });

    it('names late work by what it is, one or many', () => {
        const title = (attention: Partial<typeof none>, key: 'first' | 'late') =>
            buildWaitingSummary(input({ attention: { ...none, ...attention } })).rows.find(r => r.key === key)?.title;
        expect(title({ lateReminders: 1 }, 'late')).toBe('आठवण उशिराची');
        expect(title({ lateReminders: 9 }, 'late')).toBe('आठवणी उशिराच्या');
        expect(title({ lateSteps: 1 }, 'late')).toBe('काम उशिराचे');
        expect(title({ lateSteps: 3 }, 'late')).toBe('कामे उशिराची');
        expect(title({ firstAlerts: 2 }, 'first')).toBe('चुकीची मिश्रणं');
    });

    it('the home line is on आजची कामे and आढावा only', () => {
        expect(showsWaitingLine('main', 'log')).toBe(true);
        expect(showsWaitingLine('main', 'reflect')).toBe(true);
        expect(showsWaitingLine('main', 'compare')).toBe(false);
        expect(showsWaitingLine('schedule', 'log')).toBe(false);
    });
});
