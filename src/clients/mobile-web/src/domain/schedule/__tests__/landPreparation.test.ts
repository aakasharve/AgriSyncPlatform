// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2)
import { describe, expect, it } from 'vitest';
import { isInLandPreparation, landPreparationDay, plotSeasonDaysFromServer } from '../landPreparation';

describe('land preparation (pure)', () => {
    it('a plot is in तयारी only with a preparation day and no day 1', () => {
        expect(isInLandPreparation({ landPrep: { startedAt: '2026-12-11' } })).toBe(true);
        expect(isInLandPreparation({ landPrep: { startedAt: '2026-12-11' }, startDate: '2026-12-15' })).toBe(false);
        expect(isInLandPreparation({ startDate: '2026-12-15' })).toBe(false);
        expect(isInLandPreparation({})).toBe(false);
        expect(isInLandPreparation(null)).toBe(false);
    });

    it('the preparation day is day 1 of तयारी', () => {
        const plot = { landPrep: { startedAt: '2026-12-12' } };
        expect(landPreparationDay(plot, '2026-12-12')).toBe(1);
        expect(landPreparationDay(plot, '2026-12-16')).toBe(5);
    });

    it('says no day when there is no तयारी or the day is before it (never invented)', () => {
        expect(landPreparationDay({ startDate: '2026-12-01' }, '2026-12-16')).toBeNull();
        expect(landPreparationDay({ landPrep: { startedAt: '2026-12-12' }, startDate: '2026-12-14' }, '2026-12-16')).toBeNull();
        expect(landPreparationDay({ landPrep: { startedAt: '2026-12-12' } }, '2026-12-10')).toBeNull();
        expect(landPreparationDay({ landPrep: { startedAt: 'soon' } }, '2026-12-16')).toBeNull();
    });

    it('reads the server season: day 1 and the preparation day as the plot keeps them', () => {
        expect(plotSeasonDaysFromServer({ startDate: '2026-12-01' })).toEqual({ startDate: '2026-12-01', preparationStartedOn: null });
        expect(plotSeasonDaysFromServer({ startDate: '2026-12-11', preparationStartedOn: '2026-12-11' }))
            .toEqual({ startDate: undefined, preparationStartedOn: '2026-12-11' });
        expect(plotSeasonDaysFromServer({ startDate: '2026-12-11', preparationStartedOn: '2026-12-11', dayOneOn: '2026-12-15' }))
            .toEqual({ startDate: '2026-12-15', preparationStartedOn: '2026-12-11' });
        // An older server sends neither: an ordinary season, as before.
        expect(plotSeasonDaysFromServer({ startDate: '2026-12-11', preparationStartedOn: null, dayOneOn: null }))
            .toEqual({ startDate: '2026-12-11', preparationStartedOn: null });
    });
});
