// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder D-205; review B004) - Dexie v35 is an INDEX only: `voiceClips`
 * gains the multi-entry index `plotIds`, so a plot's page reads its own recordings (also one made for several plots)
 * instead of every clip on the phone with its sound. It takes nothing away: a phone at v34 opens at v35 with every store,
 * key, index and row it had, and the rows already there are found by the new index.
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
import { applyV34 } from '../versions/v34';

const NAME = 'agrisync-v35-test';

/** A database exactly as v34 left it. */
function openAtV34(): Dexie {
    const db = new Dexie(NAME);
    [applyV1, applyV2, applyV3, applyV4, applyV5, applyV6, applyV7, applyV8, applyV9, applyV10, applyV11, applyV12, applyV13, applyV14,
        applyV15, applyV16, applyV17, applyV18, applyV19, applyV20, applyV21, applyV22, applyV23, applyV24, applyV25, applyV26, applyV27, applyV28,
        applyV29, applyV30, applyV31, applyV32, applyV33, applyV34].forEach(apply => apply(db));
    return db;
}

const schemas = (db: Dexie): Record<string, string[]> => Object.fromEntries(db.tables.map(t => [t.name, [t.schema.primKey.src, ...t.schema.indexes.map(i => i.src).sort()]]));

const clip = (id: string, plotId: string, plotIds?: string[]) => ({
    id, farmId: 'f1', plotId, ...(plotIds && { plotIds }), recordedAtUtc: '2026-12-05T08:00:00.000Z', mimeType: 'audio/webm', sizeBytes: 3, status: 'parsed',
    retentionPolicy: 'processing_30d', expiresAtUtc: '2027-01-04T08:00:00.000Z', createdAt: 'x', updatedAt: 'x', localBlob: new Blob(['abc']),
});

beforeEach(async () => { await Dexie.delete(NAME); });
afterEach(async () => { await Dexie.delete(NAME); });

describe('Dexie v35 - a recording is found by every plot it is for', () => {
    it('DATABASE_VERSION is 35', () => {
        expect(DATABASE_VERSION).toBe(35);
        const db = new AgriLogDatabase(NAME);
        expect(db.verno).toBe(35);
        db.close();
    });

    it('voiceClips gains the multi-entry plotIds index; every other store, key and index is unchanged', async () => {
        const old = openAtV34();
        await old.open();
        const before = schemas(old);
        old.close();

        const db = new AgriLogDatabase(NAME);
        await db.open();
        const after = schemas(db);
        expect(after).toEqual({ ...before, voiceClips: [before.voiceClips[0], ...[...before.voiceClips.slice(1), '*plotIds'].sort()] });
        expect(db.table('voiceClips').schema.idxByName.plotIds.multi).toBe(true);
        db.close();
    });

    it('a v34 database opens at v35 with every row kept, and its several-plot recordings are found by each plot', async () => {
        const old = openAtV34();
        await old.open();
        await old.table('voiceClips').bulkPut([clip('one', 'p1'), clip('several', 'p1', ['p1', 'p2']), clip('other', 'p3')]);
        await old.table('appMeta').put({ key: 'kept', value: 1, updatedAt: 'x' });
        old.close();

        const db = new AgriLogDatabase(NAME);
        await db.open();
        const ids = async (index: 'plotId' | 'plotIds', plot: string) => (await db.table('voiceClips').where(index).equals(plot).primaryKeys()).sort();
        expect(await db.table('voiceClips').count()).toBe(3);
        expect((await db.table('voiceClips').get('several')).plotIds).toEqual(['p1', 'p2']);
        expect(await ids('plotId', 'p1')).toEqual(['one', 'several']);
        expect(await ids('plotIds', 'p2')).toEqual(['several']);
        expect(await ids('plotIds', 'p3')).toEqual([]);
        expect((await db.table('appMeta').get('kept')).value).toBe(1);
        db.close();
    });

    it('can be stepped back from: a build that only knows v34 still opens a v35 database and reads its recordings', async () => {
        const now = new AgriLogDatabase(NAME);
        await now.open();
        await now.table('voiceClips').put(clip('several', 'p1', ['p1', 'p2']));
        now.close();

        const older = openAtV34();
        await older.open(); // Dexie opens the newer installed version instead of refusing
        expect((await older.table('voiceClips').get('several')).plotIds).toEqual(['p1', 'p2']);
        expect(await older.table('voiceClips').where('plotId').equals('p1').count()).toBe(1);
        older.close();
    });
});
