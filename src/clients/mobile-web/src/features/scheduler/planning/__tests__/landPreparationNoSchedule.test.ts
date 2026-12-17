/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2)
 *
 * No schedule reminders before day 1: a plot still in land preparation follows NO schedule on any phone reader - the one rule
 * (`scheduleTemplateForPlot`: तुलना, the DFES window, the day state) and the शेड्यूल page (`resolvePlotSchedule`) - even when the crop has a
 * checked schedule, an adopted one, or a choice the server keeps. Once day 1 is there, the ordinary chain answers as before.
 * And the pull: the server's season that began with preparation lands on the plot as "preparation day, no day 1 yet" (or with day 1).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { setScheduleTemplatesFromReferenceData } from '../../../../infrastructure/reference/TemplateCatalog';
import { scheduleTemplateForPlot } from '../ClientPlanEngine';
import { resolvePlotSchedule } from '../../schedulePage/resolveSchedule';
import { SERVER_TEMPLATE, crop, plot } from '../../schedulePage/__tests__/scheduleFixtures';
import { upsertPlot } from '../../../sync/pull/helpers/plotSchedule';
import type { CropCycleDto, PlotDto } from '../../../../infrastructure/api/AgriSyncClient';
import type { CropProfile } from '../../../../types';

const EXPERT_ID = '10000000-0000-4000-8000-000000000003';
const EXPERT = {
    ...SERVER_TEMPLATE, id: EXPERT_ID, name: 'Grapes - Expert Schedule', cropType: 'Grapes', versionHash: 'h', ownerType: 'EXPERT', hasStoredDays: true,
    check: { state: 'Checked', checkerDisplayName: 'श्रमसफल कृषी तज्ज्ञ', checkedAtUtc: '2026-11-08T05:00:00Z', note: null },
};
const TODAY = '2026-12-16';
const inPrep = () => plot({ startDate: undefined, landPrep: { startedAt: '2026-12-12' } });

beforeEach(() => setScheduleTemplatesFromReferenceData([EXPERT]));

describe('a plot in land preparation follows no schedule', () => {
    it('the one rule and the page both say none, though the crop has a checked schedule and an adopted one', () => {
        const c = crop([inPrep()], { activeScheduleId: EXPERT_ID });
        expect(scheduleTemplateForPlot(c, c.plots[0])).toBeUndefined();
        expect(resolvePlotSchedule(c, c.plots[0], TODAY)).toBeNull();
    });

    it('a choice kept for the plot does not bring reminders before day 1 either', () => {
        const c = crop([inPrep()]);
        const choice = { templateId: EXPERT_ID, referenceDate: null } as unknown as Parameters<typeof resolvePlotSchedule>[3];
        expect(resolvePlotSchedule(c, c.plots[0], TODAY, choice)).toBeNull();
    });

    it('once day 1 is there the checked schedule follows, counting from day 1', () => {
        // as a pull leaves it: day 1 now the start, the stored schedule still without a day (it was made in preparation)
        const c = crop([plot({ startDate: '2026-12-15', landPrep: { startedAt: '2026-12-12' }, schedule: { ...plot().schedule, templateId: '', referenceDate: '' } })], { activeScheduleId: null });
        expect(scheduleTemplateForPlot(c, c.plots[0])?.id).toBe(EXPERT_ID);
        expect(resolvePlotSchedule(c, c.plots[0], TODAY)?.instance.referenceDate).toBe('2026-12-15');
    });
});

describe('the pull keeps the server\'s preparation days on the plot', () => {
    const FARM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const PLOT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const dto: PlotDto = { id: PLOT, farmId: FARM, name: 'S4', areaInAcres: 0.5, createdAtUtc: '2026-12-12T00:00:00Z', modifiedAtUtc: '2026-12-12T00:00:00Z' } as PlotDto;
    const season = (over: Record<string, unknown> = {}) =>
        ({ id: 'cy1', farmId: FARM, plotId: PLOT, cropName: 'Grapes', stage: 'unstated', startDate: '2026-12-12', ...over }) as unknown as CropCycleDto;
    const empty = (): CropProfile => ({ id: 'grapes', name: 'Grapes', plots: [] } as unknown as CropProfile);

    it('preparation, no day 1 yet: the preparation day kept, no start date, no schedule day', () => {
        const c = empty();
        upsertPlot(c, dto, season({ preparationStartedOn: '2026-12-12', dayOneOn: null }), EXPERT_ID);
        expect(c.plots[0].landPrep?.startedAt).toBe('2026-12-12');
        expect(c.plots[0].startDate).toBeUndefined();
        expect(c.plots[0].schedule.referenceDate).toBe('');
        expect(scheduleTemplateForPlot(crop(c.plots), c.plots[0])).toBeUndefined();
    });

    it('day 1 told later (on this phone or another): the next pull makes it the plot\'s start', () => {
        const c = empty();
        upsertPlot(c, dto, season({ preparationStartedOn: '2026-12-12', dayOneOn: null }), EXPERT_ID);
        upsertPlot(c, dto, season({ preparationStartedOn: '2026-12-12', dayOneOn: '2026-12-15' }), EXPERT_ID);
        expect(c.plots[0].startDate).toBe('2026-12-15');
        expect(c.plots[0].landPrep?.startedAt).toBe('2026-12-12');
    });

    it('an ordinary season (and every older server): its start is day 1, as before, and no preparation appears', () => {
        const c = empty();
        upsertPlot(c, dto, season(), EXPERT_ID);
        expect(c.plots[0].startDate).toBe('2026-12-12');
        expect('landPrep' in c.plots[0]).toBe(false);
    });
});
