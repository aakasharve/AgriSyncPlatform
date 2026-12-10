/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - what happens to a plot the add-plot cards made: the same
 * steps `useCropPlotState.handleAddPlot` takes (queue the plot and its crop cycle, then its water, update the farm's crops) plus the new crop (one
 * combined list update) and the walked boundary (sent AFTER the plot). Every effect is injected, so this runs with no database and no server.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CropProfile, Plot, PlotGeoData } from '../../../types';
import { commitMadePlot, type CommitDeps } from '../commitMadePlot';
import type { MadePlot } from '../PlotCardsDeck';

const PLOT = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'G16', baseline: { totalArea: 2, unit: 'Acre' } } as unknown as Plot;
const OLD_CROP = { id: 'c_old', name: 'Pomegranate', plots: [{ id: 'p0', name: 'D1' }] } as unknown as CropProfile;
const NEW_CROP = { id: 'c_new', name: 'Grapes', plots: [] } as unknown as CropProfile;
const GEO = { boundary: [], center: { lat: 1, lng: 2 }, calculatedAreaAcres: 2, drawnAt: 'T', source: 'gps_walk' } as unknown as PlotGeoData;
const START = { scheduleTemplateId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', referenceDate: '2026-12-10' };

function deps(over: Partial<CommitDeps> = {}) {
    const order: string[] = [];
    const d: CommitDeps = {
        crops: [OLD_CROP], farmId: 'farm-1',
        onUpdateCrops: vi.fn(() => { order.push('crops'); }),
        register: vi.fn(async () => { order.push('register'); return 'queued' as const; }),
        setWater: vi.fn(async () => { order.push('water'); }),
        afterPlot: vi.fn(async (_id: string, opts: { save: () => Promise<boolean> }) => { order.push('boundary'); return opts.save(); }),
        saveBoundary: vi.fn(async () => true),
        ...over,
    };
    return { d, order };
}

describe('commitMadePlot', () => {
    it('into an existing crop: queues the plot with its schedule choice and farm, then adds it to that crop only', async () => {
        const { d } = deps();
        const made: MadePlot = { crop: { id: 'c_old', name: 'Pomegranate', isNew: false }, plot: PLOT, start: START };
        await commitMadePlot(made, d);
        expect(d.register).toHaveBeenCalledWith({ plot: PLOT, cropName: 'Pomegranate', farmId: 'farm-1', schedule: { templateId: START.scheduleTemplateId, referenceDate: '2026-12-10' } });
        const next = (d.onUpdateCrops as ReturnType<typeof vi.fn>).mock.calls[0][0] as CropProfile[];
        expect(next).toHaveLength(1);
        expect(next[0].plots.map(p => p.id)).toEqual(['p0', PLOT.id]);
    });

    it('a crop with no checked schedule sends none', async () => {
        const { d } = deps();
        await commitMadePlot({ crop: { id: 'c_old', name: 'Pomegranate', isNew: false }, plot: PLOT, start: { scheduleTemplateId: null, referenceDate: '2026-12-10' } }, d);
        expect((d.register as ReturnType<typeof vi.fn>).mock.calls[0][0].schedule).toBeNull();
    });

    it('a NEW crop is added together with its plot in ONE list update (never two writes on a stale list)', async () => {
        const { d } = deps();
        await commitMadePlot({ crop: { id: 'c_new', name: 'Grapes', isNew: true, profile: NEW_CROP }, plot: PLOT, start: START }, d);
        expect(d.onUpdateCrops).toHaveBeenCalledTimes(1);
        const next = (d.onUpdateCrops as ReturnType<typeof vi.fn>).mock.calls[0][0] as CropProfile[];
        expect(next.map(c => c.id)).toEqual(['c_old', 'c_new']);
        expect(next[1].plots.map(p => p.id)).toEqual([PLOT.id]);
        expect((d.register as ReturnType<typeof vi.fn>).mock.calls[0][0].cropName).toBe('Grapes');
    });

    it('the plot\'s water is queued only after the plot itself was queued', async () => {
        const { d, order } = deps();
        const water = { farmId: 'farm-1', method: 'drip' as const, links: [] };
        await commitMadePlot({ crop: { id: 'c_old', name: 'Pomegranate', isNew: false }, plot: PLOT, start: START, water: water as never }, d);
        expect(d.setWater).toHaveBeenCalledWith({ ...water, plotId: PLOT.id });
        expect(order.indexOf('register')).toBeLessThan(order.indexOf('water'));
    });

    it('no water is queued for a plot that never reached the outbox', async () => {
        const { d } = deps({ register: vi.fn(async () => 'no-farm' as const) });
        await commitMadePlot({ crop: { id: 'c_old', name: 'Pomegranate', isNew: false }, plot: PLOT, start: START, water: { farmId: 'f', method: 'none', links: [] } as never }, d);
        expect(d.setWater).not.toHaveBeenCalled();
    });

    it('a walked boundary is saved AFTER the plot (through the ordinary save of a measured boundary), for this plot', async () => {
        const { d, order } = deps();
        const choice = { points: [], source: 'gps_walk', useAsPlotArea: true } as never;
        await commitMadePlot({ crop: { id: 'c_old', name: 'Pomegranate', isNew: false }, plot: PLOT, start: START, boundary: { geoData: GEO, choice } }, d);
        expect(d.afterPlot).toHaveBeenCalledWith(PLOT.id, expect.objectContaining({ save: expect.any(Function) }));
        expect(d.saveBoundary).toHaveBeenCalledWith('c_old', PLOT.id, GEO, choice);
        expect(order.indexOf('register')).toBeLessThan(order.indexOf('boundary'));
    });

    it('no boundary walked: nothing is sent for one', async () => {
        const { d } = deps();
        await commitMadePlot({ crop: { id: 'c_old', name: 'Pomegranate', isNew: false }, plot: PLOT, start: START }, d);
        expect(d.afterPlot).not.toHaveBeenCalled();
    });

    it('never throws into the screen: a failing queue is logged and the plot is still on the farm\'s list', async () => {
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const { d } = deps({ register: vi.fn(async () => { throw new Error('queue down'); }) });
        await expect(commitMadePlot({ crop: { id: 'c_old', name: 'Pomegranate', isNew: false }, plot: PLOT, start: START }, d)).resolves.toBeUndefined();
        expect(d.onUpdateCrops).toHaveBeenCalledTimes(1);
        quiet.mockRestore();
    });
});
