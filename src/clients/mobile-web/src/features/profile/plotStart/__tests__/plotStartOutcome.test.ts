/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2)
 *
 * The date question's answer with land preparation: "आज", "आधी केली" (day 1, and a preparation day before it), "अजून नाही - जमिनीची तयारी
 * चालू आहे" (a preparation day, today until he picks another; no day 1).
 */
import { describe, expect, it } from 'vitest';
import { plotStartOutcome } from '../plotStartChoice';

const TODAY = '2026-12-16';

describe('plotStartOutcome', () => {
    it('nothing chosen answers nothing', () => {
        expect(plotStartOutcome(null, '', '', TODAY)).toEqual({ dayOneKey: null, preparationKey: null, ready: false, problem: null });
    });

    it('"आज": day 1 is today, no preparation', () => {
        expect(plotStartOutcome('today', '', '2026-12-10', TODAY)).toEqual({ dayOneKey: TODAY, preparationKey: null, ready: true, problem: null });
    });

    it('"आधी केली": day 1 alone, or with a preparation day before it', () => {
        expect(plotStartOutcome('earlier', '2026-12-02', '', TODAY)).toMatchObject({ dayOneKey: '2026-12-02', preparationKey: null, ready: true });
        expect(plotStartOutcome('earlier', '2026-12-02', '2026-11-24', TODAY)).toMatchObject({ dayOneKey: '2026-12-02', preparationKey: '2026-11-24', ready: true });
    });

    it('"आधी केली": a preparation day on or after day 1 is not kept, and no day 1 makes no plot', () => {
        expect(plotStartOutcome('earlier', '2026-12-02', '2026-12-02', TODAY).preparationKey).toBeNull();
        expect(plotStartOutcome('earlier', '2026-12-02', '2026-12-05', TODAY).preparationKey).toBeNull();
        expect(plotStartOutcome('earlier', '', '2026-11-24', TODAY)).toMatchObject({ dayOneKey: null, preparationKey: null, ready: false });
        expect(plotStartOutcome('earlier', '2026-12-20', '', TODAY)).toMatchObject({ dayOneKey: null, ready: false, problem: 'future' });
    });

    it('"अजून नाही": no day 1; the preparation day is today until he picks one', () => {
        expect(plotStartOutcome('preparing', '', '', TODAY)).toEqual({ dayOneKey: null, preparationKey: TODAY, ready: true, problem: null });
        expect(plotStartOutcome('preparing', '2026-12-02', '2026-12-11', TODAY)).toEqual({ dayOneKey: null, preparationKey: '2026-12-11', ready: true, problem: null });
    });

    it('"अजून नाही": a future or unreadable preparation day is refused', () => {
        expect(plotStartOutcome('preparing', '', '2026-12-17', TODAY)).toEqual({ dayOneKey: null, preparationKey: null, ready: false, problem: 'future' });
        expect(plotStartOutcome('preparing', '', '2026-13-01', TODAY)).toMatchObject({ ready: false, problem: 'unreadable' });
    });
});
