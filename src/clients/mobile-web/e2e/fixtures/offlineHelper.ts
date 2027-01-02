import type { Page } from '@playwright/test';

export async function goOffline(page: Page): Promise<void> {
  await page.context().setOffline(true);
}

export async function goOnline(page: Page): Promise<void> {
  await page.context().setOffline(false);
}

export interface QueueSummary {
  /** Every row in the signed-in farmer's `mutationQueue`, by status. */
  byStatus: Record<string, number>;
  total: number;
  /** Rows not yet acknowledged by the server (anything but APPLIED / terminal drops). */
  unacknowledged: number;
  /** The day records alone (`create_daily_log`), by status: what became of the farmer's own note. */
  dayRecords: Record<string, number>;
}

const ACKNOWLEDGED_OR_TERMINAL = new Set(['APPLIED', 'REJECTED_DROPPED']);

/**
 * The named fields, as text, of every row of one store.
 *
 * Each farmer has a database of their own (`AgriLogDB_u_<id>`; the first user of a phone keeps the older `AgriLogDB`), so
 * the store is read from every AgriLog database on the origin, which is exactly the one farmer's in these specs.
 */
async function readRows<Field extends string>(page: Page, store: string, fields: Field[]): Promise<Array<Record<Field, string>>> {
  return page.evaluate(async ({ store, fields }) => {
    const names = (await indexedDB.databases()).map((d) => d.name ?? '').filter((n) => n.startsWith('AgriLogDB'));
    const found: Array<Record<string, string>> = [];
    for (const name of names) {
      await new Promise<void>((resolve) => {
        const req = indexedDB.open(name);
        req.onerror = () => resolve();
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(store)) { db.close(); resolve(); return; }
          const all = db.transaction(store, 'readonly').objectStore(store).getAll();
          all.onsuccess = () => {
            for (const row of all.result as Array<Record<string, unknown>>) {
              found.push(Object.fromEntries(fields.map((field) => [field, String(row[field] ?? 'UNKNOWN')])));
            }
            db.close();
            resolve();
          };
          all.onerror = () => { db.close(); resolve(); };
        };
      });
    }
    return found;
  }, { store, fields }) as Promise<Array<Record<Field, string>>>;
}

/**
 * The photos and papers this phone knows, with how far each one is: pending, uploading, uploaded or failed.
 *
 * Not all of them are of this test: `/__e2e/reset` deletes nothing when no owner account is allow-listed (as in e2e.yml),
 * so the farm's photos of an earlier browser or retry come down with the first sync. A spec finds its own by its file name.
 */
export async function readAttachments(page: Page): Promise<Array<{ id: string; status: string; originalFileName: string }>> {
  return readRows(page, 'attachments', ['id', 'status', 'originalFileName']);
}

/**
 * Reads the mutation queue straight out of IndexedDB.
 *
 * The header sync chip and its drawer opener were deleted by the oversight
 * rework (spec §4.1; AppHeader.oversight.test.tsx pins that
 * `sync-status-indicator` must NOT return), so an offline-pending record has no
 * UI affordance to open. The queue itself is the evidence the old drawer was
 * rendering, so it is read directly: the same rows, no UI in between.
 */
export async function readMutationQueue(page: Page): Promise<QueueSummary> {
  const rows = await readRows(page, 'mutationQueue', ['status', 'mutationType']);
  const countByStatus = (some: typeof rows) => some.reduce<Record<string, number>>(
    (counts, { status }) => ({ ...counts, [status]: (counts[status] ?? 0) + 1 }), {});
  return {
    byStatus: countByStatus(rows),
    total: rows.length,
    unacknowledged: rows.filter(({ status }) => !ACKNOWLEDGED_OR_TERMINAL.has(status)).length,
    dayRecords: countByStatus(rows.filter(({ mutationType }) => mutationType === 'create_daily_log')),
  };
}
