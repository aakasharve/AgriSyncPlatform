/**
 * spec: plr-d10 lane G-MONEY (founder D-39) - when the money question may come up on its own: after the save, never over
 * the recording, the review, the saved result he is reading, a task's own question or another sheet he opened.
 */
import { describe, expect, it } from 'vitest';
import { moneyQuestionsMustWait, type WaitFacts } from '../questionWait';

const home = {
    status: 'idle' as const, currentRoute: 'main' as const, mainView: 'log' as const,
    completingTask: null, showReviewInbox: false, showQuickLog: false, showNoWorkReason: false,
};

describe('when the money question waits', () => {
    it('comes up on the home page once the save is behind him', () => {
        expect(moneyQuestionsMustWait(home)).toBe(false);
    });

    it.each(['recording', 'processing', 'confirming', 'error'] as const)('waits while the app is %s', status => {
        expect(moneyQuestionsMustWait({ ...home, status })).toBe(true);
    });

    it('waits while the saved result is on screen, and not once he has gone to another page', () => {
        expect(moneyQuestionsMustWait({ ...home, status: 'success' })).toBe(true);
        expect(moneyQuestionsMustWait({ ...home, status: 'success', currentRoute: 'finance-ledger' })).toBe(false);
        expect(moneyQuestionsMustWait({ ...home, status: 'success', mainView: 'reflect' })).toBe(false);
    });

    it('review fix B007 - comes up on आढावा and the money pages, and on no other page', () => {
        expect(moneyQuestionsMustWait({ ...home, mainView: 'reflect' })).toBe(false);
        expect(moneyQuestionsMustWait({ ...home, currentRoute: 'finance-manager' })).toBe(false);
        expect(moneyQuestionsMustWait({ ...home, currentRoute: 'finance-ledger' })).toBe(false);
        for (const currentRoute of ['labour', 'procurement', 'settings', 'schedule'] as const) {
            expect(moneyQuestionsMustWait({ ...home, currentRoute } as WaitFacts)).toBe(true);
        }
        expect(moneyQuestionsMustWait({ ...home, mainView: 'compare' } as WaitFacts)).toBe(true);
    });

    it('review fix B007 - waits while a form is open on the log tab', () => {
        expect(moneyQuestionsMustWait({ ...home, draftLog: {} } as unknown as WaitFacts)).toBe(true);
        expect(moneyQuestionsMustWait({ ...home, mode: 'manual', hasActiveLogContext: true } as WaitFacts)).toBe(true);
        expect(moneyQuestionsMustWait({ ...home, recordingSegment: 'labour' } as WaitFacts)).toBe(true);
        expect(moneyQuestionsMustWait({ ...home, logIntent: 'labour' } as WaitFacts)).toBe(true);
        expect(moneyQuestionsMustWait({ ...home, mode: 'voice', hasActiveLogContext: true } as WaitFacts)).toBe(false);
    });

    it('waits for a task\'s own question and for a sheet he opened', () => {
        const task = { plannedWorkId: 'p', farmId: 'f', title: 't', plotIds: [], savedAtStart: null, openedAtISO: '2026-12-04T05:00:00Z' };
        expect(moneyQuestionsMustWait({ ...home, completingTask: task })).toBe(true);
        expect(moneyQuestionsMustWait({ ...home, showReviewInbox: true })).toBe(true);
        expect(moneyQuestionsMustWait({ ...home, showQuickLog: true })).toBe(true);
        expect(moneyQuestionsMustWait({ ...home, showNoWorkReason: true })).toBe(true);
    });
});
