// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: farmer-experiments-fis-2026-11-30 (Task P1) - Dexie v34 adds the nine stores of शेतीतील प्रयोग (seven server-cache stores and the two
 * phone-owned `fisPendingAi` / `fisDrafts`) and takes nothing away: a phone at v33 opens at v34 with every store, key, index and row it had.
 */
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgriLogDatabase, DATABASE_VERSION } from '../../DexieDatabase';
import { applyV1 } from '../versions/v1';
import { applyV2 } from '../versions/v2';
import { applyV3 } from '../versions/v3';
import { applyV4 } from '../versions/v4';
import { applyV5 } from '../versions/v5';
import { applyV6 } from '../versions/v6';
import { applyV7 } from '../versions/v7';
import { applyV8 } from '../versions/v8';
import { applyV9 } from '../versions/v9';
import { applyV10 } from '../versions/v10';
import { applyV11 } from '../versions/v11';
import { applyV12 } from '../versions/v12';
import { applyV13 } from '../versions/v13';
import { applyV14 } from '../versions/v14';
import { applyV15 } from '../versions/v15';
import { applyV16 } from '../versions/v16';
import { applyV17 } from '../versions/v17';
import { applyV18 } from '../versions/v18';
import { applyV19 } from '../versions/v19';
import { applyV20 } from '../versions/v20';
import { applyV21 } from '../versions/v21';
import { applyV22 } from '../versions/v22';
import { applyV23 } from '../versions/v23';
import { applyV24 } from '../versions/v24';
import { applyV25 } from '../versions/v25';
import { applyV26 } from '../versions/v26';
import { applyV27 } from '../versions/v27';
import { applyV28 } from '../versions/v28';
import { applyV29 } from '../versions/v29';
import { applyV30 } from '../versions/v30';
import { applyV31 } from '../versions/v31';
import { applyV32 } from '../versions/v32';
import { applyV33 } from '../versions/v33';

const NAME = 'agrisync-v34-test';
const NEW_STORES: Record<string, string[]> = {
    experiments: ['id', 'farmId', 'plotId', 'status'],
    experimentVersions: ['id', 'experimentId', '[experimentId+versionNo]'],
    experimentAnswers: ['id', 'experimentId'],
    experimentObservations: ['id', 'experimentId', '[experimentId+dayNumber]', 'source'],
    experimentReadings: ['observationId', 'experimentId'],
    experimentReviews: ['id', 'observationId', 'experimentId'],
    experimentLogLinks: ['id', 'experimentId', 'dailyLogId'],
    fisPendingAi: ['++id', 'kind', 'experimentId', 'status', 'createdAt'],
    fisDrafts: ['experimentId', 'updatedAt'],
};
const NEW_NAMES = Object.keys(NEW_STORES);

/** A database exactly as v33 left it. */
function openAtV33(): Dexie {
    const db = new Dexie(NAME);
    [applyV1, applyV2, applyV3, applyV4, applyV5, applyV6, applyV7, applyV8, applyV9, applyV10, applyV11, applyV12, applyV13, applyV14,
        applyV15, applyV16, applyV17, applyV18, applyV19, applyV20, applyV21, applyV22, applyV23, applyV24, applyV25, applyV26, applyV27, applyV28,
        applyV29, applyV30, applyV31, applyV32, applyV33].forEach(apply => apply(db));
    return db;
}

beforeEach(async () => { await Dexie.delete(NAME); });
afterEach(async () => { await Dexie.delete(NAME); });

describe('Dexie v34 - the stores of शेतीतील प्रयोग', () => {
    it('DATABASE_VERSION is at least 34', () => {
        expect(DATABASE_VERSION).toBeGreaterThanOrEqual(34); // v35 (plr-d10 D-205, an index) follows; its own test pins the number
        const db = new AgriLogDatabase(NAME);
        expect(db.verno).toBe(DATABASE_VERSION);
        db.close();
    });

    it('the 9 stores exist, keyed and indexed as the plan says', () => {
        const db = new AgriLogDatabase(NAME);
        for (const [name, [primKey, ...indexes]] of Object.entries(NEW_STORES)) {
            const schema = db.table(name).schema;
            expect(schema.primKey.src).toBe(primKey);
            expect(schema.indexes.map(i => i.src).sort()).toEqual([...indexes].sort());
        }
        db.close();
    });

    it('every v33 store and index is unchanged', async () => {
        const old = openAtV33();
        await old.open();
        const v33Schemas = Object.fromEntries(old.tables.map(t => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map(i => i.src).sort()]]));
        old.close();

        const db = new AgriLogDatabase(NAME);
        await db.open();
        expect(db.tables.map(t => t.name).sort()).toEqual([...Object.keys(v33Schemas), ...NEW_NAMES].sort());
        for (const t of db.tables.filter(t => !NEW_NAMES.includes(t.name))) {
            // v35 (plr-d10 D-205) later gave voiceClips one index, `*plotIds`; its own test pins it
            expect([t.schema.primKey.src, ...t.schema.indexes.map(i => i.src).filter(src => src !== '*plotIds').sort()]).toEqual(v33Schemas[t.name]);
        }
        db.close();
    });

    it('a v33 database opens at v34 with every row kept', async () => {
        const old = openAtV33();
        await old.open();
        await old.table('farmWaterSources').put({ id: 'w1', farmId: 'f1' });
        await old.table('plotWater').put({ plotId: 'p1', farmId: 'f1' });
        await old.table('appMeta').put({ key: 'kept', value: 1, updatedAt: 'x' });
        await old.table('mutationQueue').add({ deviceId: 'd', clientRequestId: 'r', clientCommandId: 'r', mutationType: 'x', payload: {}, status: 'PENDING', createdAt: 'x', updatedAt: 'x', retryCount: 0 });
        old.close();

        const db = new AgriLogDatabase(NAME);
        await db.open();
        expect((await db.table('farmWaterSources').get('w1')).farmId).toBe('f1');
        expect((await db.table('plotWater').get('p1')).farmId).toBe('f1');
        expect((await db.table('appMeta').get('kept')).value).toBe(1);
        expect(await db.table('mutationQueue').count()).toBe(1);
        for (const store of NEW_NAMES) expect(await db.table(store).count()).toBe(0);
        db.close();
    });
});
