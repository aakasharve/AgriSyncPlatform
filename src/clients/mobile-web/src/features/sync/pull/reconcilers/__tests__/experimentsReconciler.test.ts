// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: farmer-experiments-fis-2026-11-30 (Task P2) - the pull's `experiments` key, through the real `reconcileSyncPull` over a fake-indexeddb phone
 * database. The key is FULL on every pull (asked with `experiments=1`): the seven cache stores are replaced whole. An ABSENT key (an old server, or a
 * phone that did not ask) leaves every store as it was. `experimentStart` lands in appMeta per farm. Nothing here throws into the pull.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../infrastructure/reference/TemplateCatalog', async importOriginal => ({
    ...(await importOriginal<object>()),
    setScheduleTemplatesFromReferenceData: vi.fn(),
}));
vi.mock('../../../../../infrastructure/storage/AuthTokenStore', async importOriginal => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getAuthSession: () => ({ userId: '0a0a0a0a-0000-4000-8000-00000000000a' }),
}));

import { reconcileSyncPull } from '../../SyncPullReconciler';
import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import type { SyncPullResponse } from '../../../../../infrastructure/api/AgriSyncClient';
import { EXP, FARM, reading, serverExperiment } from '../../../../experiments/data/__tests__/fisFixtures';
import { subscribeExperimentsReconciled } from '../../../../experiments/data/experimentsEvents';

const pull = (extra: Record<string, unknown> = {}): SyncPullResponse => ({
    serverTimeUtc: '2026-11-30T06:00:00.000Z', nextCursorUtc: '2026-11-30T06:00:00.000Z',
    farms: [], plots: [], cropCycles: [], dailyLogs: [], attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [],
    priceConfigs: [], plannedActivities: [], auditEvents: [], operators: [], scheduleTemplates: [], activityCategories: [],
    costCategories: [], referenceDataVersionHash: 'h', ...extra,
} as unknown as SyncPullResponse);

const OBS1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const fullExperiment = () => serverExperiment({
    answers: [{ id: 'cccccccc-0000-4000-8000-000000000001', question: null, answer: { key: 'q1', text: 'हो', mode: 'typed' }, questionSource: 'bank', byUserId: null, answeredAtUtc: '2026-11-30T06:00:00.000Z' }],
    observations: [{
        id: OBS1, source: 'work_log', dailyLogId: 'bbbbbbbb-0000-4000-8000-000000000001', planItemId: null, dayNumber: 3, byUserId: null,
        recordedAtUtc: '2026-11-30T06:00:00.000Z', said: 'फवारणी', saidMode: 'typed', outcome: null, reading, reviewedAtRecord: false,
        latestReview: { decision: 'keep', outcome: 'same', byUserId: null, atUtc: '2026-11-30T07:00:00.000Z' },
    }],
    logLinks: [{ id: 'dddddddd-0000-4000-8000-000000000001', dailyLogId: 'bbbbbbbb-0000-4000-8000-000000000001', observationId: OBS1 }],
});

const counts = async () => {
    const db = getDatabase();
    return Promise.all([db.experiments, db.experimentVersions, db.experimentAnswers, db.experimentObservations, db.experimentReadings, db.experimentReviews, db.experimentLogLinks].map(t => t.count()));
};

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.experiments, db.experimentVersions, db.experimentAnswers, db.experimentObservations, db.experimentReadings, db.experimentReviews, db.experimentLogLinks, db.appMeta].map(t => t.clear()));
});

describe('experiments on the pull', () => {
    it('a present key fills all seven cache stores', async () => {
        await reconcileSyncPull(pull({ experiments: [fullExperiment()], experimentStart: [{ farmId: FARM, mayStart: true }] }));
        expect(await counts()).toEqual([1, 1, 1, 1, 1, 1, 1]);
        const db = getDatabase();
        expect((await db.experimentObservations.get(OBS1))?.source).toBe('work_log');
        expect((await db.experimentReadings.get(OBS1))?.reading.measurements[0].value).toBe('३१२ ग्रॅम');
        expect((await db.appMeta.get(`fis.mayStart.${FARM}`))?.value).toBe(true);
    });

    // spec: r18-build-plan-2026-12-31 (F1) - the start rule now also says, per farm, whether he may record an observation and see experiments at all.
    it('the record and see rules land beside the start rule; an older server\'s entry (no such key) leaves them unknown', async () => {
        await reconcileSyncPull(pull({ experimentStart: [{ farmId: FARM, mayStart: false, mayRecord: false, maySee: true }, { farmId: 'old-farm', mayStart: true }] }));
        const db = getDatabase();
        expect((await db.appMeta.get(`fis.mayStart.${FARM}`))?.value).toBe(false);
        expect((await db.appMeta.get(`fis.mayRecord.${FARM}`))?.value).toBe(false);
        expect((await db.appMeta.get(`fis.maySee.${FARM}`))?.value).toBe(true);
        expect(await db.appMeta.get('fis.mayRecord.old-farm')).toBeUndefined();
        expect(await db.appMeta.get('fis.maySee.old-farm')).toBeUndefined();
    });

    it('absent experiments key leaves stores', async () => {
        await reconcileSyncPull(pull({ experiments: [fullExperiment()] }));
        const before = await counts();
        await reconcileSyncPull(pull());
        await reconcileSyncPull(pull({ experiments: null }));
        expect(await counts()).toEqual(before);
    });

    it('a present key replaces the cache whole (an experiment gone from the list leaves)', async () => {
        await reconcileSyncPull(pull({ experiments: [fullExperiment()] }));
        await reconcileSyncPull(pull({ experiments: [] }));
        expect(await counts()).toEqual([0, 0, 0, 0, 0, 0, 0]);
    });

    it('an unreadable experiment is skipped, never stored half; the pull goes on', async () => {
        await reconcileSyncPull(pull({ experiments: [{ id: 'not-a-guid' }, fullExperiment()] }));
        expect((await getDatabase().experiments.toArray()).map(e => e.id)).toEqual([EXP]);
    });

    it('tells its subscribers after the pull has landed', async () => {
        const seen = vi.fn();
        const stop = subscribeExperimentsReconciled(seen);
        await reconcileSyncPull(pull({ experiments: [] }));
        await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
        stop();
    });
});
