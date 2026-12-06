/**
 * S5 stage 1 (review minor 6) - a plot's recorded area: the crop list wins over the server row; a missing or unknown unit is NO area
 * (the per-acre estimate refuses), never read as acres.
 */
import { describe, expect, it } from 'vitest';
import { areaInAcres } from '../../../sync/plots/plotArea';
import { plotAreasFrom } from '../usePlotAreas';

const crop = (plots: unknown[]) => ({ plots });

describe('plotAreasFrom', () => {
    it('the crop list in his unit wins over the server row (20 गुंठे = 0.5 acre, not the row\'s 0.49)', () => {
        const out = plotAreasFrom([crop([{ id: 'p1', baseline: { totalArea: 20, unit: 'Guntha' } }])], [{ id: 'p1', payload: { areaInAcres: 0.49 } }]);
        expect(out.get('p1')).toEqual({ totalArea: 20, unit: 'Guntha' });
        expect(areaInAcres(out.get('p1')?.totalArea, out.get('p1')?.unit)).toBe(0.5);
    });

    it('a plot only the server holds reads its acres', () => {
        expect(plotAreasFrom([], [{ id: 'p2', payload: { areaInAcres: 1.25 } }]).get('p2')).toEqual({ totalArea: 1.25, unit: 'Acre' });
    });

    it('a missing or unknown unit gives NO area (never a default of acres), and does not fall through to the server row', () => {
        const out = plotAreasFrom(
            [crop([{ id: 'p1', baseline: { totalArea: 20 } }, { id: 'p3', baseline: { totalArea: 5, unit: 'Bigha' } }])],
            [{ id: 'p1', payload: { areaInAcres: 0.5 } }, { id: 'p3', payload: { areaInAcres: 3 } }],
        );
        for (const id of ['p1', 'p3']) {
            const plot = out.get(id);
            expect(areaInAcres(plot?.totalArea, plot?.unit)).toBe(0);
        }
    });
});
