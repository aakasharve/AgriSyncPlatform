/**
 * spec: r18-build-plan-2026-12-31 (F9) — two small rules the saved screens share about the work on his list.
 *   - `myOwnTasksToAskAbout`: the phone's own "हे काम पूर्ण झालं का?" (taskAutoClose) asks only about tasks whose "झाले" can be said on
 *     this phone (his own reminders, and the demo list that has no server source). Work GIVEN to him is closed through the server
 *     with the note, so it is asked about only when the server names it (`HandedTaskAskSlot`); before, होय on it did nothing.
 *   - `plotNameOfCrops`: a plot's name as he wrote it (plot names are his own words, never translated).
 */
import type { CropProfile, PlannedTask } from '../../../types';

export const myOwnTasksToAskAbout = (tasks: readonly PlannedTask[]): PlannedTask[] =>
    tasks.filter(task => task.listSource?.tickable !== false);

export const plotNameOfCrops = (crops: readonly Pick<CropProfile, 'plots'>[] | undefined) => (plotId: string): string | undefined => {
    for (const crop of crops ?? []) {
        const plot = crop.plots?.find(p => p.id === plotId);
        if (plot?.name) return plot.name;
    }
    return undefined;
};
