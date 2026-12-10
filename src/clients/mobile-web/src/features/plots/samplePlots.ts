/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; plan decision "sample plots live on the phone only").
 *
 * "नमुना पहा" makes one or two SAMPLE plots: clearly marked, their name editable, nothing else. They are NEVER real plots:
 *   - they live in their own phone-only record (`uiPrefs`, no Dexie version change), never in the farm's crops and plots, so no total,
 *     list, schedule or setup count can include them;
 *   - nothing here reaches `/sync/push` or the pull (no queue row is ever made for one);
 *   - speech "on" a sample plot is anchored to the WHOLE FARM at save (`anchorSampleScope`): the record is farm-scoped and names no
 *     phone-only plot id. The farm it is stamped on is the open one, else the one the sample was made on, so a null farm context never
 *     drops the record (it used to be left unsent).
 * Pure helpers except the three store functions. The stored value is validated (Zod): an unreadable value is no samples, never a crash.
 */
import { z } from 'zod';
import type { LogScope } from '../../types';
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';

export const SAMPLE_PLOT_ID_PREFIX = 'sample-plot-';
export const SAMPLE_PLOTS_KEY = 'agrisync_sample_plots_v1';
export const SAMPLE_NAME_MAX = 40;

export const isSamplePlotId = (id: string | null | undefined): boolean => typeof id === 'string' && id.startsWith(SAMPLE_PLOT_ID_PREFIX);

const samplePlotSchema = z.object({
    id: z.string().startsWith(SAMPLE_PLOT_ID_PREFIX),
    cropKey: z.enum(['grape', 'pom']),
    name: z.string().min(1).max(SAMPLE_NAME_MAX),
    /** The farm that was open when the sample was made: the fallback farm for a record spoken on it. */
    farmId: z.string().nullable(),
});
const sampleStoreSchema = z.object({ version: z.literal(1), plots: z.array(samplePlotSchema).max(4) });

export type SamplePlot = z.infer<typeof samplePlotSchema>;

/** The drawing's two samples and their first names (the farmer may change the name, nothing else). */
export const SAMPLE_DEFAULTS: ReadonlyArray<Pick<SamplePlot, 'cropKey' | 'name'>> = [
    { cropKey: 'grape', name: 'द्राक्ष' },
    { cropKey: 'pom', name: 'डाळिंब' },
];

export async function readSamplePlots(): Promise<SamplePlot[]> {
    try {
        const row = await getDatabase().uiPrefs.get(SAMPLE_PLOTS_KEY);
        const parsed = sampleStoreSchema.safeParse(row?.value);
        return parsed.success ? parsed.data.plots : [];
    } catch {
        return [];
    }
}

async function writeSamplePlots(plots: SamplePlot[]): Promise<void> {
    await getDatabase().uiPrefs.put({ key: SAMPLE_PLOTS_KEY, value: { version: 1, plots } });
}

/** The two sample plots, made once: a second call returns the ones already there (the farmer's edited names stay). */
export async function ensureSamplePlots(farmId: string | null): Promise<SamplePlot[]> {
    const have = await readSamplePlots();
    if (have.length > 0) return have;
    const made: SamplePlot[] = SAMPLE_DEFAULTS.map(d => ({ id: `${SAMPLE_PLOT_ID_PREFIX}${d.cropKey}`, cropKey: d.cropKey, name: d.name, farmId }));
    await writeSamplePlots(made);
    return made;
}

/** Only the name changes. An empty name keeps the old one; a long one is cut. Returns the plots as they are now. */
export async function renameSamplePlot(id: string, name: string): Promise<SamplePlot[]> {
    const have = await readSamplePlots();
    const next = name.trim().slice(0, SAMPLE_NAME_MAX);
    if (!next) return have;
    const changed = have.map(p => (p.id === id ? { ...p, name: next } : p));
    await writeSamplePlots(changed);
    return changed;
}

/** The farm-scoped place a sample plot's speech is saved on, and the farm the sample was made on (for a null farm context). */
export interface AnchoredScope {
    scope: LogScope;
    /** True when a sample plot was in the scope and the record was moved to the whole farm. */
    anchored: boolean;
}

/**
 * A scope that names a sample plot is moved to the whole farm: the sample ids are dropped; with no real plot left it is the farm-wide
 * scope ('FARM_GLOBAL', no plots, the same scope the "संपूर्ण शेत" choice makes). Real plots chosen with it stay as they were.
 */
export function anchorSampleScope(scope: LogScope): AnchoredScope {
    if (!scope.selectedPlotIds.some(isSamplePlotId)) return { scope, anchored: false };
    const realPlots = scope.selectedPlotIds.filter(id => !isSamplePlotId(id));
    if (realPlots.length > 0) {
        return { scope: { ...scope, selectedPlotIds: realPlots, mode: realPlots.length > 1 ? 'multi' : 'single' }, anchored: true };
    }
    return { scope: { ...scope, selectedPlotIds: [], selectedCropIds: ['FARM_GLOBAL'], mode: 'single' }, anchored: true };
}

/** The farm a sample plot in this scope was made on (the fallback farm for the record), or null. */
export async function sampleFarmOf(scope: LogScope): Promise<string | null> {
    const sampleIds = scope.selectedPlotIds.filter(isSamplePlotId);
    if (sampleIds.length === 0) return null;
    const have = await readSamplePlots();
    return have.find(p => sampleIds.includes(p.id) && p.farmId)?.farmId ?? null;
}
