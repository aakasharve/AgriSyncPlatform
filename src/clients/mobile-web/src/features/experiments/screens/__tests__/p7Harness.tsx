// spec: farmer-experiments-fis-2026-11-30 (Task P7) - shared set-up for the experiment page, observation deck and work-log review tests: the experiment
// as the pull sends it, read back as this phone knows it, and a page harness that re-reads it whenever the page says something changed.
import React, { useState } from 'react';
import { vi } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { reconcileExperiments } from '../../../sync/pull/reconcilers/experimentsReconciler';
import { getLocalExperiment, type LocalExperiment } from '../../data/experimentsLocal';
import { EXP, serverExperiment } from '../../data/__tests__/fisFixtures';
import { ExperimentPage, type ExperimentPageProps } from '../ExperimentPage';

export const MUK = '0b0b0b0b-0000-4000-8000-00000000000b';
export const WLOG = '77777777-7777-4777-8777-777777777777';

export const workLogObservation = (extra: Record<string, unknown> = {}) => ({
    id: WLOG, source: 'WorkLog', dailyLogId: '88888888-8888-4888-8888-888888888888', planItemId: null, dayNumber: 3, byUserId: MUK,
    recordedAtUtc: '2026-12-03T06:00:00.000Z', said: 'ओळ १ ते ४ ला आंबवलेलं सोयाबीन दिलं; ओळ ५ ते ८ ला नाही', saidMode: 'voice', outcome: null,
    reading: {
        measurements: [
            { label: 'प्रयोगाचा भाग · १०० मणी', value: '३१२ ग्रॅम', number: 312, unit: 'ग्रॅम', part: 'trial' },
            { label: 'नेहमीचा भाग · १०० मणी', value: '२९८ ग्रॅम', number: 298, unit: 'ग्रॅम', part: 'normal' },
        ],
        seen: null, sathiLine: null, followUp: null,
    },
    reviewedAtRecord: false, latestReview: null, ...extra,
});

export async function freshDb(): Promise<void> {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([
        db.experiments.clear(), db.experimentVersions.clear(), db.experimentAnswers.clear(), db.experimentObservations.clear(), db.experimentReadings.clear(),
        db.experimentReviews.clear(), db.experimentLogLinks.clear(), db.mutationQueue.clear(), db.appMeta.clear(), db.fisPendingAi.clear(), db.fisDrafts.clear(),
    ]);
}

export async function seed(extra: Record<string, unknown> = {}, today = '2026-11-30'): Promise<LocalExperiment> {
    await reconcileExperiments(getDatabase(), { experiments: [serverExperiment(extra)] } as unknown as SyncPullResponse);
    return (await getLocalExperiment(getDatabase(), EXP, today))!;
}

export const queued = async (type: string) => getDatabase().mutationQueue.where('mutationType').equals(type).toArray();

/** The page with its parent's re-read on every change (as ExperimentsPlace does). */
export const PageHarness: React.FC<{ start: LocalExperiment; today: string } & Partial<ExperimentPageProps>> = ({ start, today, ...rest }) => {
    const [e, setE] = useState(start);
    return (
        <ExperimentPage experiment={e} today={today} farmRole="PrimaryOwner" onBack={vi.fn()} onObserve={vi.fn()}
            onChanged={() => { void getLocalExperiment(getDatabase(), e.id, today).then(next => { if (next) setE(next); }); }} {...rest} />
    );
};
