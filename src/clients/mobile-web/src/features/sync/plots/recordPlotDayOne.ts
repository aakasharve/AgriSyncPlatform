// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2)
//
// "लागवड झाली? दिवस १ निवडा" - the crop's day 1 on a plot that was added during land preparation. Queued for the server in this order:
//   1. `cropcycle.day_one.set` against the plot's season (the server's, or the one a plot made on this phone is on its way with);
//   2. then, when the crop has a ShramSafal-checked schedule, the ordinary adopt counting from day 1 (`saveScheduleChoice`) - the
//      schedule the plot would have followed by itself had day 1 been told when it was added. The server refuses an adopt on a season
//      still in preparation, so the order matters, and the queue sends oldest first.
// A plot made on this phone that the server has not confirmed yet also keeps day 1 on its record, so the start-up retry and the
// editor's day 0 read it.
//
// Nothing is written into the phone's copies of the server's seasons: the next download says what the server kept (the server is the
// truth). The plot on screen is changed by the caller. Never throws (P9): a failure is logged and answered.

import { CropcycleDayOneSetCommand } from '../../../application/usecases/sync/CropcycleDayOneSetCommand';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { backgroundSyncWorker } from '../../../infrastructure/sync/BackgroundSyncWorker';
import { isInLandPreparation } from '../../../domain/schedule/landPreparation';
import { checkedScheduleForCrop } from '../../profile/plotStart/plotStartChoice';
import { cropCycleIdForSchedule, saveScheduleChoice } from '../../scheduler/schedulePage/saveScheduleChoice';
import type { Plot } from '../../../types';
import { readPendingPlotRegistrations, writePendingPlotRegistrations } from './pendingPlots';

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export type RecordDayOneOutcome = 'queued' | 'not-in-preparation' | 'bad-day' | 'no-season' | 'failed';

export async function recordPlotDayOne(args: { plot: Plot; cropName: string; dayOneKey: string; todayKey: string }): Promise<RecordDayOneOutcome> {
    const { plot, cropName, dayOneKey, todayKey } = args;
    if (!isInLandPreparation(plot)) return 'not-in-preparation';
    const prep = plot.landPrep!.startedAt!.slice(0, 10);
    if (!DAY_KEY.test(dayOneKey) || dayOneKey < prep || dayOneKey > todayKey) return 'bad-day';

    try {
        const db = getDatabase();
        const season = await cropCycleIdForSchedule(db, plot.id);
        if (!season) return 'no-season';

        await CropcycleDayOneSetCommand.enqueue({ cropCycleId: season.cropCycleId, farmId: season.farmId, plotId: plot.id, dayOneOn: dayOneKey });

        const pending = await readPendingPlotRegistrations();
        if (pending.some(reg => reg.plotId === plot.id)) {
            await writePendingPlotRegistrations(pending.map(reg => (reg.plotId === plot.id ? { ...reg, dayOneOn: dayOneKey } : reg)));
        }

        const checked = checkedScheduleForCrop(cropName);
        if (checked) {
            const result = await saveScheduleChoice([{ plotId: plot.id, templateId: checked.templateId, referenceDate: dayOneKey }]);
            if (result.notSent.length > 0 || result.missing.length > 0) {
                console.error('[recordPlotDayOne] the schedule counting from day 1 could not be queued', plot.id);
            }
        }

        backgroundSyncWorker.triggerNow().catch((err: unknown) => {
            console.error('[recordPlotDayOne] sync run after queueing day 1 failed', err);
        });
        return 'queued';
    } catch (err) {
        console.error('[recordPlotDayOne] day 1 could not be queued', plot.id, err);
        return 'failed';
    }
}

/** The plot as this phone shows it once day 1 is picked: day 1 is its start, and the crop's checked schedule (if any) counts from it. */
export function plotWithDayOne(plot: Plot, cropName: string, dayOneKey: string): Plot {
    const checked = checkedScheduleForCrop(cropName);
    return {
        ...plot,
        startDate: dayOneKey,
        schedule: {
            ...plot.schedule,
            templateId: checked?.templateId ?? plot.schedule?.templateId ?? '',
            referenceType: checked?.referenceType ?? plot.schedule?.referenceType ?? 'PLANTING',
            referenceDate: dayOneKey,
        },
    };
}
