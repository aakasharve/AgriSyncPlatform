/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G57 / G60 - which queued rows change or confirm a record or one of its expenses, and which of them speak of the
 * same thing. Shared by the sending order (`recordChangeOrder.ts`) and by what a confirmation rests on
 * (`decisionRests.ts`).
 */
import { getDatabase } from '../storage/DexieDatabase';
import { moneyRowsOfRecord } from './MutationDependency';
import type { QueueRowWithFacts } from './queueRowFacts';
import { MAX_AUTO_RETRY_COUNT } from './retryCap';
import { SyncMutationName } from './SyncMutationCatalog';

/** Still on its way from this phone: it will reach the server without a tap. */
export const onItsWay = (row: Pick<QueueRowWithFacts, 'status' | 'retryCount'>): boolean =>
    row.status === 'PENDING' || row.status === 'SENDING'
    || (row.status === 'FAILED' && row.retryCount < MAX_AUTO_RETRY_COUNT);

/** What changes a record or one of its expenses. `add_log_task` is the tail of a new record: waited for, never held. */
const CHANGES: readonly string[] = [
    SyncMutationName.ReviseLogContent, SyncMutationName.CorrectLabourAssignment, SyncMutationName.MoveDailyLog,
    SyncMutationName.AllocateGlobalExpense, SyncMutationName.CorrectCostEntry,
];
export const SHOWN_CHANGES: readonly string[] = [...CHANGES, SyncMutationName.AddLogTask];
/** What confirms or doubts one. */
export const DECISIONS: ReadonlySet<string> = new Set([
    SyncMutationName.VerifyLog, SyncMutationName.VerifyLogV2, SyncMutationName.ApproveCostEntry,
]);
export const ONE_AT_A_TIME: ReadonlySet<string> = new Set([...CHANGES, ...DECISIONS]);
export const WAITED_FOR: ReadonlySet<string> = new Set([...SHOWN_CHANGES, ...DECISIONS]);
export const OF_AN_EXPENSE: ReadonlySet<string> = new Set([
    SyncMutationName.AllocateGlobalExpense, SyncMutationName.CorrectCostEntry, SyncMutationName.ApproveCostEntry,
]);

export type Said = Pick<QueueRowWithFacts, 'deviceId' | 'mutationType' | 'payload'>;

export const field = (row: Pick<Said, 'payload'>, name: string): string => {
    const value = (row.payload as Record<string, unknown> | null | undefined)?.[name];
    return typeof value === 'string' ? value : '';
};

export const recordNamed = (row: Pick<Said, 'mutationType' | 'payload'>): string =>
    field(row, 'dailyLogId') || (row.mutationType === SyncMutationName.VerifyLogV2 ? field(row, 'logId') : '');

export const expensesNamed = (row: Pick<Said, 'mutationType' | 'payload'>): string[] =>
    (OF_AN_EXPENSE.has(row.mutationType) ? [field(row, 'costEntryId'), field(row, 'duplicateOfCostEntryId')].filter(Boolean) : []);

/** Which record is this expense of? Told by its first money's row, else by this phone's copy of one of `records`; '' = none known. */
async function recordOfExpense(deviceId: string, costEntryId: string, records: readonly string[]): Promise<string> {
    // `anyOf`: some of these reads are made inside `liveQuery` (register G44).
    const added: QueueRowWithFacts | undefined = await getDatabase().mutationQueue
        .where('[deviceId+clientRequestId]')
        .anyOf([[deviceId, `${SyncMutationName.AddCostEntry}:${costEntryId}`]])
        .first();
    if (added?.moneySource) return added.moneySource.split(':')[0];
    for (const record of records) {
        if ((await moneyRowsOfRecord(record)).some(money => money.id === costEntryId)) return record;
    }
    return '';
}

/** What each of these rows speaks of: its record, its expenses, and the record each of those expenses is of. */
export async function subjectsOf(rows: readonly Said[]): Promise<(row: Said) => string[]> {
    const records = [...new Set(rows.map(recordNamed).filter(Boolean))];
    const recordOf = new Map<string, string>();
    for (const row of rows) {
        for (const expense of expensesNamed(row)) {
            if (!recordOf.has(expense)) recordOf.set(expense, await recordOfExpense(row.deviceId, expense, records));
        }
    }
    return row => [
        ...[recordNamed(row)].filter(Boolean).map(id => `record:${id}`),
        ...expensesNamed(row).flatMap(id => [`expense:${id}`, ...(recordOf.get(id) ? [`record:${recordOf.get(id)}`] : [])]),
    ];
}

export const meet = (left: readonly string[], right: readonly string[]): boolean => left.some(item => right.includes(item));
