/**
 * Spec 03 — a record the server refused, sent again
 *
 * Verifies that:
 *  1. A day record the server refuses stays on the phone, and the app says so with the conflict badge.
 *  2. Tapping the badge opens the page of records that were not taken (state-machine routing, NOT via URL, so the badge is
 *     tapped rather than page.goto('/offline-conflicts')).
 *  3. Once the server takes records again, "send again" on every row empties the page, and the server has APPLIED the record.
 *
 * The __e2e/fail-pushes toggle is armed before sign-in, so the push endpoint refuses every change as it refuses one from an
 * app that is too old. After the refusal is on screen the toggle is cleared, so sending again can succeed.
 *
 * Switched on again in R19 (G7). It was parked in June 2026 because it passed on chromium and always failed on webkit and
 * mobile-android; the cause was never found, and the screens it walked (the hand-filled form, the sync drawer) are gone. If
 * it fails on those two again, the fault may be in the app: find the cause before anybody parks it a second time.
 */
import { test, expect } from '@playwright/test';
import { resetAndSeed, setFailPushes } from '../fixtures/seed.api';
import { readMutationQueue } from '../fixtures/offlineHelper';
import { loginViaPassword } from '../fixtures/loginHelper';
import { saveNoWorkDay, selectFirstPlotLogContext } from '../fixtures/logContextHelper';

test.describe('Sync retry after rejected mutation', () => {
    // Sign-in takes about 20 s on webkit, and each "send again" waits for a whole sync round.
    test.describe.configure({ timeout: 150_000 });

    test('rejected mutation surfaces in OfflineConflictPage and can be retried after fix', async ({ page }) => {
        await resetAndSeed('purvesh-demo');

        // Arm the refusal BEFORE signing in
        await setFailPushes('CLIENT_TOO_OLD');

        // --- Login + pick a real plot (a record of the entire farm is not queued), then save a day record ---
        await loginViaPassword(page, '8888888888', 'Testuser@123');
        await selectFirstPlotLogContext(page);
        await saveNoWorkDay(page);

        // --- The app sends it at once by itself (startSyncAfterEnqueue.ts); the server refuses it, and the badge says so ---
        const conflictBadge = page.getByTestId('conflict-badge');
        await expect(conflictBadge).toBeVisible({ timeout: 30_000 });
        // His record is still on the phone, waiting for him; nothing else is on its way. (The page below reads the refused
        // records once, when it opens, so everything must have had its answer first.)
        await expect.poll(async () => {
            const { byStatus, dayRecords } = await readMutationQueue(page);
            return { dayRecords, onTheWay: (byStatus['PENDING'] ?? 0) + (byStatus['SENDING'] ?? 0) + (byStatus['FAILED'] ?? 0) };
        }, { timeout: 30_000 }).toEqual({ dayRecords: { REJECTED_USER_REVIEW: 1 }, onTheWay: 0 });

        // --- Open the page through the badge (NOT page.goto) ---
        await conflictBadge.click();
        await expect(page.getByTestId('conflict-list')).toBeVisible({ timeout: 10_000 });

        // --- The server takes records again ---
        await setFailPushes(null);

        // --- "Send again" on every row, in order ---
        // One tap sends one row (OfflineConflictPage.tsx handleRetry), and a day can be more than one change. The row leaves
        // when its sync round is over; one that could not be sent stays, and the wait below says which one it was.
        const retryButtons = page.locator('button[data-testid^="retry-"]');
        await expect(retryButtons.first()).toBeVisible({ timeout: 10_000 });
        const MAX_ROWS = 10;
        for (let row = 0; row < MAX_ROWS && await retryButtons.count() > 0; row += 1) {
            const testId = await retryButtons.first().getAttribute('data-testid') ?? '';
            await page.getByTestId(testId).click();
            await expect(page.getByTestId(testId), 'this record was sent again, but it did not leave the page')
                .toHaveCount(0, { timeout: 30_000 });
        }

        // --- Nothing is left: not on the page, not on the badge, not in the queue ---
        await expect(page.getByTestId('conflict-empty')).toBeVisible({ timeout: 30_000 });
        await expect(conflictBadge).toBeHidden();
        await expect.poll(async () => (await readMutationQueue(page)).unacknowledged, { timeout: 30_000 }).toBe(0);
        // His record was taken by the server: not dropped, not refused.
        expect((await readMutationQueue(page)).dayRecords).toEqual({ APPLIED: 1 });
    });
});
