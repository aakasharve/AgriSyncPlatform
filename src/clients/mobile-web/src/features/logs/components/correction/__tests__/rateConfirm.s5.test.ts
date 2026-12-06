/**
 * S5 stage 1 (D-206) - the correction path's share of the rate-list confirm:
 *   - a confirm the server refuses for the right (lane S's `ShramSafal.RateConfirm.Conflict`) is said in its own words on the parked-revision
 *     path, one language at a time;
 *   - the mark of a confirmed line is a money key: an editor whose prices are locked keeps it exactly as saved, with its amount.
 */
import { describe, expect, it } from 'vitest';
import type { DailyLog } from '../../../../../domain/types/log.types';
import { refusalHint, refusalLines, refusalReasonOf } from '../refusedRevision';
import { isConfirmedPart, keepConfirmedLines, keepSavedPrices } from '../pricesKept';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import { categorizeRejection } from '../../../../../infrastructure/sync/RejectionPolicy';
import { confirmStateOf } from '../../../../finance/estimates/confirmState';

describe('a refused confirm', () => {
    it('reads its own reason and words, Marathi or English', () => {
        expect(refusalReasonOf('ShramSafal.RateConfirm.Conflict')).toBe('rateConfirmNotYours');
        expect(refusalLines({ kind: 'revision', reason: 'rateConfirmNotYours' }, 'mr')).toEqual([
            'आधी जतन केलेला बदल सर्व्हरने घेतला नाही. तो फक्त या फोनवर आहे.',
            'हा खर्च पक्का झाला नाही — पैशांच्या नोंदी तपासणारी व्यक्ती हा खर्च पक्का करेल.',
        ]);
        expect(refusalHint(SyncMutationName.ReviseLogContent, 'ShramSafal.RateConfirm.Conflict', 'en'))
            .toBe('Not confirmed — someone who checks money entries confirms this cost.');
    });

    it('a mark the server could not take (lane S InvalidCommand) reads its own words', () => {
        expect(refusalReasonOf('ShramSafal.RateConfirmMark.InvalidCommand')).toBe('rateConfirmMarkInvalid');
        expect(refusalHint(SyncMutationName.ReviseLogContent, 'ShramSafal.RateConfirmMark.InvalidCommand', 'mr'))
            .toBe('हा खर्च पक्का करता आला नाही. नवा अंदाज पाहून पुन्हा पक्का करा.');
        expect(refusalLines({ kind: 'revision', reason: 'rateConfirmMarkInvalid' }, 'en')[1])
            .toBe('This cost could not be confirmed. Look at the new estimate and confirm again.');
    });
});

describe('a refused confirm is parked, never retried, never shown as saved', () => {
    const ORPHAN = 'ShramSafal.RateConfirmOrphan.Conflict';
    const ORPHAN_MESSAGE = 'An earlier confirmed cost on this record no longer matches a line. Remove it, or point it at the current line, first. Nothing was saved.';
    const parked = (errorCode: string, lastError?: string) => ({ id: 1, status: 'REJECTED_USER_REVIEW', retryCount: 0, createdAt: '2026-11-25T10:00:00.000Z',
        errorCode, lastError, mutationType: SyncMutationName.ReviseLogContent, payload: {} });

    it('all three refusal codes are PERMANENT (parked for him, no automatic retry)', () => {
        expect(categorizeRejection({ errorCode: 'ShramSafal.RateConfirm.Conflict' })).toBe('PERMANENT');
        expect(categorizeRejection({ errorCode: 'ShramSafal.RateConfirmMark.InvalidCommand' })).toBe('PERMANENT');
        expect(categorizeRejection({ errorCode: ORPHAN, errorMessage: ORPHAN_MESSAGE })).toBe('PERMANENT');
    });

    it('lane S round 3: the orphan refusal has its OWN reason and words (not the right words), Marathi or English', () => {
        expect(refusalReasonOf(ORPHAN, ORPHAN_MESSAGE)).toBe('rateConfirmOrphan');
        expect(refusalLines({ kind: 'revision', reason: 'rateConfirmOrphan' }, 'mr')).toEqual([
            'आधी जतन केलेला बदल सर्व्हरने घेतला नाही. तो फक्त या फोनवर आहे.',
            'या नोंदीतला आधी पक्का केलेला खर्च आता कोणत्याही ओळीशी जुळत नाही. आधी तो काढा.',
        ]);
        expect(refusalHint(SyncMutationName.ReviseLogContent, ORPHAN, 'en'))
            .toBe('A cost confirmed earlier on this record no longer matches any line. Remove it first.');
        // The "who confirms it" words stay with the old code only.
        expect(refusalHint(SyncMutationName.ReviseLogContent, ORPHAN, 'en')).not.toContain('someone who checks money entries');
        expect(refusalHint(SyncMutationName.ReviseLogContent, 'ShramSafal.RateConfirm.Conflict', 'en')).toContain('someone who checks money entries');
    });

    it('a parked confirm reads refused with its own why, never held and never sent', () => {
        expect(confirmStateOf('c', [{ row: parked('ShramSafal.RateConfirm.Conflict') as never, expenseIds: new Set(['c']) }])).toEqual({ state: 'refused', why: 'right' });
        expect(confirmStateOf('c', [{ row: parked(ORPHAN, ORPHAN_MESSAGE) as never, expenseIds: new Set(['c']) }])).toEqual({ state: 'refused', why: 'orphan' });
    });
});

describe('the mark rides with its amount when prices are locked', () => {
    const mark = { forBucket: 'machinery', forLineId: 'm1', rateLineId: 'r', rateVersion: 1, basis: 'PerHour', quantity: 2, quantityFrom: 'saidHours', rateAmount: 900, estimate: 1800 };
    const saved = { id: 'l', activityExpenses: [{ id: 'c1', reason: 'x', category: 'Machinery', items: [], totalAmount: 1800, rateConfirmed: mark }] } as unknown as DailyLog;

    it('a locked edit that dropped or changed the amount and the mark gets both back as saved', () => {
        const working = { id: 'l', activityExpenses: [{ id: 'c1', reason: 'x', category: 'Machinery', items: [], totalAmount: 99 }] } as unknown as DailyLog;
        const kept = keepSavedPrices(saved, working);
        expect(kept.activityExpenses?.[0]).toMatchObject({ totalAmount: 1800, rateConfirmed: mark });
    });

    it('for a seat without the review-money right (its maker included) a confirmed line is kept exactly as saved, even when removed', () => {
        const changed = { id: 'l', activityExpenses: [{ id: 'c1', reason: 'y', category: 'Machinery', items: [], totalAmount: 5 }] } as unknown as DailyLog;
        expect(keepConfirmedLines(saved, changed).activityExpenses).toEqual(saved.activityExpenses);
        const removed = { id: 'l', activityExpenses: [{ id: 'e2', reason: 'खत', items: [], totalAmount: 10 }] } as unknown as DailyLog;
        expect(keepConfirmedLines(saved, removed).activityExpenses?.map(e => e.id)).toEqual(['e2', 'c1']);
        expect(isConfirmedPart(saved, 'activityExpenses', 'c1')).toBe(true);
        expect(isConfirmedPart(saved, 'activityExpenses', 'e2')).toBe(false);
        const plain = { id: 'l', activityExpenses: [] } as unknown as DailyLog;
        expect(keepConfirmedLines(plain, removed)).toBe(removed);
    });
});
