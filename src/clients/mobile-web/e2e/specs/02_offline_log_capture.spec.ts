/**
 * Spec 02 — Offline log capture + sync on reconnect
 *
 * Verifies that:
 *  1. A farmer can save a day record while offline (saved on the phone at once → success view).
 *  2. The sync queue holds that record, unsent, while offline.
 *  3. Going back online drains the queue to 0 and the server has APPLIED that record.
 *
 * Flow overview:
 *  login → first crop + plot → go offline → + button → "आज काम नाही" → no reason given
 *   → assert the saved view
 *   → read the mutation queue → assert the record is there and not acknowledged
 *   → go online → queue drains: unacknowledged = 0 and the record is APPLIED
 *
 * Why "आज काम नाही"? The hand-filled form and its quick chips are gone (Lane E1, founder 30 Oct 2026), and spoken or
 * typed words wait for the server to sort them, so offline they make no record. This one the phone makes by itself
 * (R19 G4, see saveNoWorkDay).
 */
import { test, expect } from '@playwright/test';
import { resetAndSeed } from '../fixtures/seed.api';
import { goOffline, goOnline, readMutationQueue } from '../fixtures/offlineHelper';
import { loginViaPassword } from '../fixtures/loginHelper';
import { saveNoWorkDay, selectFirstPlotLogContext } from '../fixtures/logContextHelper';

test.describe('Offline log capture', () => {
    // Sign-in takes about 20 s on webkit, and the queue may take 60 s to drain.
    test.describe.configure({ timeout: 150_000 });

    test('user can log a daily activity while offline; it queues and syncs on reconnect', async ({ page }) => {
        await resetAndSeed('purvesh-demo');

        // --- Login + pick a real plot, as a farmer does ---
        await loginViaPassword(page, '8888888888', 'Testuser@123');
        await selectFirstPlotLogContext(page);

        // What the phone had sent before this record (signing in may already have queued something of its own).
        const before = await readMutationQueue(page);

        // --- Go offline, and save a day record: the saved view comes without the server ---
        await goOffline(page);
        await saveNoWorkDay(page);

        // --- Assert the record is queued (unacknowledged) while offline ---
        // The header sync indicator / drawer opener no longer exists (oversight rework, spec 4.1), so the queue is read
        // from IndexedDB - the same rows the drawer used to count. Intent unchanged: pending > 0 while offline ...
        await expect.poll(async () => (await readMutationQueue(page)).unacknowledged, { timeout: 15_000 })
            .toBeGreaterThan(0);
        // ... and what waits is his own day record (a fresh browser has no other).
        expect((await readMutationQueue(page)).dayRecords).toEqual({ PENDING: 1 });

        // --- Go online: the worker's `online` handler drains the queue ---
        await goOnline(page);

        // ... and it drains to 0 once the server has acknowledged it.
        await expect.poll(async () => (await readMutationQueue(page)).unacknowledged, { timeout: 60_000 })
            .toBe(0);
        const after = await readMutationQueue(page);
        expect(after.byStatus['APPLIED'] ?? 0).toBeGreaterThan(before.byStatus['APPLIED'] ?? 0);
        // His own record was taken by the server: not dropped, not refused.
        expect(after.dayRecords).toEqual({ APPLIED: 1 });
    });
});
