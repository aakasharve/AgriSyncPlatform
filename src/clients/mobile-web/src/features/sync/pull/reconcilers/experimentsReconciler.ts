/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: farmer-experiments-fis-2026-11-30 (Task P2) - the SERVER WINS on download for शेतीतील प्रयोग.
 *
 * The pull carries `experiments` only for a phone that asks (`experiments=1`): every experiment this person may read, FULL on every pull. A present key
 * CLEARS the seven cache stores and puts what came (an experiment gone from the list leaves the phone). An ABSENT key - an older server, or a phone that
 * did not ask - leaves every store as it was (P11). `experimentStart` (the caller's start rule per farm, D-208) is written to
 * `appMeta['fis.mayStart.<farmId>']`, so the start button can be shown or greyed offline.
 *
 * A change made on this phone and not yet answered is never touched here: it is in the mutation queue (P10), and `getLocalExperiments` shows it over
 * these rows. The phone-owned `fisPendingAi` and `fisDrafts` are never touched. An entry that cannot be read is skipped and counted, never stored
 * half. Never throws into the pull. Runs inside the orchestrator's transaction (the seven stores and appMeta are in its list).
 */
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import type { AgriLogDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { experimentRowsFromDto, type ExperimentRowSet } from '../../../../infrastructure/storage/experimentRows';

export interface ExperimentsReconcileOutcome {
    /** `false` = the key was absent: nothing was touched. */
    applied: boolean;
    experiments: number;
    skipped: number;
}

export const fisMayStartKey = (farmId: string): string => `fis.mayStart.${farmId}`;
/** spec: r18-build-plan-2026-12-31 (F1) - निरीक्षण नोंदवणे and प्रयोग बघणे, per farm, beside the start rule (written only when the server says). */
export const fisMayRecordKey = (farmId: string): string => `fis.mayRecord.${farmId}`;
export const fisMaySeeKey = (farmId: string): string => `fis.maySee.${farmId}`;

const noteLater = (action: string, detail: Record<string, unknown>): void => {
    setTimeout(() => console.warn(JSON.stringify({ component: 'experimentsReconciler', action, ...detail })), 0);
};

export async function reconcileExperiments(db: AgriLogDatabase, payload: SyncPullResponse): Promise<ExperimentsReconcileOutcome> {
    const raw = payload as SyncPullResponse & { experiments?: unknown; experimentStart?: unknown };
    const outcome: ExperimentsReconcileOutcome = { applied: false, experiments: 0, skipped: 0 };
    try {
        if (Array.isArray(raw.experimentStart)) {
            const now = new Date().toISOString();
            for (const entry of raw.experimentStart) {
                const e = entry as { farmId?: unknown; mayStart?: unknown; mayRecord?: unknown; maySee?: unknown } | null;
                if (!e || typeof e.farmId !== 'string' || typeof e.mayStart !== 'boolean') { outcome.skipped += 1; continue; }
                await db.appMeta.put({ key: fisMayStartKey(e.farmId), value: e.mayStart, updatedAt: now });
                if (typeof e.mayRecord === 'boolean') await db.appMeta.put({ key: fisMayRecordKey(e.farmId), value: e.mayRecord, updatedAt: now });
                if (typeof e.maySee === 'boolean') await db.appMeta.put({ key: fisMaySeeKey(e.farmId), value: e.maySee, updatedAt: now });
            }
        }
        if (!Array.isArray(raw.experiments)) return outcome;

        const sets: ExperimentRowSet[] = [];
        for (const entry of raw.experiments) {
            const set = experimentRowsFromDto(entry);
            if (!set) { outcome.skipped += 1; continue; }
            outcome.skipped += set.skipped;
            sets.push(set);
        }
        const stores = [
            db.experiments, db.experimentVersions, db.experimentAnswers, db.experimentObservations, db.experimentReadings, db.experimentReviews,
            db.experimentLogLinks,
        ];
        await Promise.all(stores.map(t => t.clear()));
        await db.experiments.bulkPut(sets.map(s => s.experiment));
        await db.experimentVersions.bulkPut(sets.flatMap(s => s.versions));
        await db.experimentAnswers.bulkPut(sets.flatMap(s => s.answers));
        await db.experimentObservations.bulkPut(sets.flatMap(s => s.observations));
        await db.experimentReadings.bulkPut(sets.flatMap(s => s.readings));
        await db.experimentReviews.bulkPut(sets.flatMap(s => s.reviews));
        await db.experimentLogLinks.bulkPut(sets.flatMap(s => s.logLinks));
        outcome.applied = true;
        outcome.experiments = sets.length;
        if (outcome.skipped > 0) noteLater('experiment_rows_skipped', { skipped: outcome.skipped });
    } catch (error) {
        noteLater('experiments_not_kept_this_pull', { reason: error instanceof Error ? error.message : String(error) });
    }
    return outcome;
}
