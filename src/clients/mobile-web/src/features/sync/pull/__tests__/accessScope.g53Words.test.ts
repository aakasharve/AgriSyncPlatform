/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G53 (privacy) — the server counts `wageSourceText`, `alsoSaid` and `typeSaid` as HIS WORDS
 * (`LogContentDocument.WordKeys`); the phone's list lacked them, so a person who may not see money or wages kept the
 * phrase a per-person wage came from on his phone after every other word was taken off it.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { AgriLogDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { FarmAccessScopeDto } from '../../../../infrastructure/api/dtos';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { reconcileAccessScopes } from '../reconcilers/accessScopeReconciler';
import { WORD_KEYS } from '../helpers/moneyMention';
import type { DailyLog } from '../../../../types';

const ME = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const FARM = 'aaaaaaaa-0000-4000-8000-00000000000a';
const LOG = 'f2f2f2f2-0000-4000-8000-000000000053';
const AT = '2026-12-01T06:00:00.000Z';

const WAGE_PHRASE = 'प्रत्येकी चारशे रुपये दिले';
const KEPT_BESIDE = 'रोजंदारी चारशे';
const MACHINE_WORD = 'ब्लोअरवाला';
const WORDS = [WAGE_PHRASE, KEPT_BESIDE, MACHINE_WORD];

const scope = (over: Partial<FarmAccessScopeDto> = {}): FarmAccessScopeDto => ({
    farmId: FARM, ownRecordsOnly: false, seeMoney: true, seeWages: true, seeAttendance: true, seeTests: true,
    seeCompliance: true, seeFarmOverview: true, ...over,
});

/** The owner's record with the three keys the AI edge writes (`SaidAmountGuard`, `RowKeyCanonicalGuard`). */
const ownersRecord = (over: Record<string, unknown> = {}): DailyLog => ({
    id: LOG, date: '2026-11-30', context: { selection: [] }, dayOutcome: null,
    cropActivities: [], irrigation: [], inputs: [], activityExpenses: [],
    labour: [{ id: 'crew', type: 'HIRED', count: 4, wagePerPerson: 400, wageSourceText: WAGE_PHRASE, alsoSaid: { wage: KEPT_BESIDE } }],
    machinery: [{ id: 'm', type: 'sprayer', hoursUsed: 2, typeSaid: MACHINE_WORD }],
    contentVersion: 1,
    meta: { createdAtISO: AT, createdByOperatorId: OWNER, farmId: FARM },
    ...over,
} as unknown as DailyLog);

let db: AgriLogDatabase;
beforeEach(async () => {
    db = getDatabase();
    await db.open();
    await Promise.all(db.tables.map(t => t.clear()));
});

const put = (log: DailyLog) => db.logs.put({
    id: log.id, schemaVersion: 2, log, date: log.date, createdByOperatorId: OWNER, isDeleted: 0, serverModifiedAtUtc: AT,
});
const run = (s: FarmAccessScopeDto) => reconcileAccessScopes(db, { accessScopes: [s] } as unknown as SyncPullResponse, {
    userId: ME, pendingLogIds: new Set(), receivedAtUtc: AT,
});
const held = async () => JSON.stringify((await db.logs.get(LOG))!.log);

describe('G53 — the phone treats the same keys as his words as the server does', () => {
    it.each([
        ['without see money and wages', scope({ seeMoney: false, seeWages: false })],
        ['with see money but without see wages', scope({ seeWages: false })],
        ['with see wages but on chosen plots only (D-70)', scope({ plotScope: 'ChosenPlots' })],
    ])('a person %s is left none of those words', async (_who, seat) => {
        await put(ownersRecord());
        await run(seat);

        const kept = await held();
        for (const word of WORDS) expect(kept).not.toContain(word);
        expect(kept).not.toMatch(/wageSourceText|alsoSaid|typeSaid/);
        const log = (await db.logs.get(LOG))!.log;
        expect(log.wordsWithheldForMoney).toBe(true);
        expect(log.machinery[0]).toMatchObject({ type: 'sprayer', hoursUsed: 2 });
        expect(log.labour[0].count).toBe(4);
    });

    it('a person who may see wages keeps every word', async () => {
        await put(ownersRecord());
        await run(scope());

        const kept = await held();
        for (const word of WORDS) expect(kept).toContain(word);
    });

    it('a copy an earlier build already trimmed, still holding those keys, is cleaned by the next pull', async () => {
        // What the earlier phone list left behind: marked as trimmed, no transcript, the three keys still there — and no
        // money word among them, so the record no longer even "mentions money".
        await put(ownersRecord({
            wordsWithheldForMoney: true, amountsWithheld: true,
            labour: [{ id: 'crew', type: 'HIRED', count: 4, wageWithheld: true }],
            machinery: [{ id: 'm', type: 'sprayer', typeSaid: MACHINE_WORD, alsoSaid: { equipment: KEPT_BESIDE } }],
        }));

        const first = await run(scope({ seeMoney: false, seeWages: false }));
        const kept = await held();
        expect(kept).not.toContain(MACHINE_WORD);
        expect(kept).not.toContain(KEPT_BESIDE);
        expect(first.trimmedLogs).toBe(1);

        const second = await run(scope({ seeMoney: false, seeWages: false }));
        expect(second.trimmedLogs).toBe(0);
    });

    it('the phone list is the server list, key for key', () => {
        const source = readFileSync(resolve(__dirname,
            '../../../../../../../apps/ShramSafal/ShramSafal.Application/UseCases/Logs/Content/LogContentDocument.cs'), 'utf8');
        const block = /IReadOnlySet<string> WordKeys = new HashSet<string>\(StringComparer\.Ordinal\)\s*\{([\s\S]*?)\n\s*\};/.exec(source);
        const server = [...(block?.[1] ?? '').replace(/\/\/.*$/gm, '').matchAll(/"(\w+)"/g)].map(m => m[1]);

        expect(server.length).toBeGreaterThanOrEqual(15);
        expect([...WORD_KEYS].sort()).toEqual([...server].sort());
    });
});
