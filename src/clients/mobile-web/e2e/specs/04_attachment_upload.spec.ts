/**
 * Spec 04 — A bill photo waits on the phone, then reaches the server (Sub-plan 05 Phase 4A; rewritten in R19 G5)
 *
 * Verifies that:
 *  1. खरेदी opens from the bottom bar (state-machine routing, no URL), and the photo sheet opens from its button.
 *  2. With no internet a chosen photo is kept on the phone: the sheet says it has still to be sent, and the phone holds it
 *     as `pending`.
 *  3. Back online the AttachmentUploadWorker sends that same photo: `uploaded` on the phone, and the sheet says so.
 *
 * Why offline first? The photo is sent the moment it is chosen (ReceiptCaptureSheet.tsx, queuePhoto), so with internet
 * "still to be sent" may be gone before the test looks. The old green "queued" banner went on 29 Oct 2026 (b7091460e,
 * honest money states); the photo's own status badge took its place.
 *
 * AI independence: the photo is queued before the bill is read and whether or not it can be read. Nothing here asserts
 * what was read from the bill. (The app may say in a browser alert that it could not read it; Playwright closes it.)
 */

import { test, expect, type Page } from '@playwright/test';
import { resetAndSeed } from '../fixtures/seed.api';
import { loginViaPassword } from '../fixtures/loginHelper';
import { loseInternet, readAttachments, regainInternet } from '../fixtures/offlineHelper';

// Minimal 1×1 transparent PNG — inline base64, no binary file committed.
// Generated from: Buffer containing the canonical 1×1 PNG bytes.
const ONE_PIXEL_PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function base64ToBuffer(b64: string): Buffer {
    return Buffer.from(b64, 'base64');
}

/** What the bill sheet shows and what the app complained of, for the message of a failed check. Changes nothing on the page. */
function watchBillSheet(page: Page): () => Promise<string> {
    const complaints: string[] = [];
    page.on('pageerror', (error) => complaints.push(`page error: ${error.message}`));
    page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') complaints.push(`${message.type()}: ${message.text()}`);
    });
    return async () => {
        const parts = ['attachment-input', 'bill-farm-unknown', 'bill-photo-not-kept', 'bill-photo-state'];
        const shown = await Promise.all(parts.map(async (id) => `${id}=${await page.getByTestId(id).count()}`));
        return `On the bill sheet: ${shown.join(', ')}. Last complaints of the app:\n${complaints.slice(-15).join('\n') || 'none'}`;
    };
}

test.describe('Attachment upload state machine', () => {
    // Sign-in takes about 20 s on webkit, and the upload may take 45 s.
    test.describe.configure({ timeout: 150_000 });

    test('selecting a receipt image queues attachment as pending, then worker uploads it', async ({ page }) => {
        await resetAndSeed('purvesh-demo');
        const billSheet = watchBillSheet(page);

        // --- Login ---
        // loginViaPassword also waits for home shell, which ensures the initial
        // sync pull has run (shramsafal_last_pull_payload is written; farmId available).
        await loginViaPassword(page, '8888888888', 'Testuser@123');

        // --- Navigate to Procurement via bottom nav (state-machine routing — NOT page.goto) ---
        const procurementNavBtn = page.getByTestId('procurement-nav-btn');
        await expect(procurementNavBtn).toBeVisible({ timeout: 10_000 });
        await procurementNavBtn.click();

        // Assert Procurement page content is visible (the redesigned खरेदी page, PLR-D10 I8)
        const procurementHeading = page.getByRole('heading', { name: 'खरेदी' }).first();
        await expect(procurementHeading).toBeVisible({ timeout: 10_000 });

        // --- Open the receipt capture sheet ---
        const scanReceiptBtn = page.getByTestId('scan-receipt-btn');
        await expect(scanReceiptBtn).toBeVisible({ timeout: 10_000 });
        await scanReceiptBtn.click();

        // --- Wait for the hidden file input to be present in DOM ---
        // The input is hidden (className="hidden") but must be in the DOM for setInputFiles.
        const attachmentInput = page.locator('[data-testid="attachment-input"]');
        await attachmentInput.waitFor({ state: 'attached', timeout: 10_000 });

        // --- No internet, then choose the photo (a 1×1 PNG, no binary in tree) ---
        // Its name is this run's own: the phone also lists the farm's photos of earlier runs (see readAttachments).
        const photoName = `test-receipt-${Date.now()}.png`;
        const thisPhoto = async () => (await readAttachments(page)).filter((a) => a.originalFileName === photoName);
        await loseInternet(page);
        expect(await page.evaluate(() => navigator.onLine)).toBe(false);
        await attachmentInput.setInputFiles({
            name: photoName,
            mimeType: 'image/png',
            buffer: base64ToBuffer(ONE_PIXEL_PNG_BASE64),
        });

        // --- The sheet says the photo is kept and has still to be sent ---
        const photoState = page.getByTestId('bill-photo-state');
        await photoState.waitFor({ state: 'visible', timeout: 15_000 }).catch(async () => {
            throw new Error(`The chosen photo is not shown as kept on the phone. ${await billSheet()}`);
        });
        await expect(page.getByTestId('bill-photo-not-kept')).toHaveCount(0);
        // The badge tells its state in words only (AttachmentStatusBadge.tsx, STATE_CONFIG).
        const photoBadge = photoState.getByTestId('attachment-status');
        await expect(photoBadge).toHaveText('पाठवायचा बाकी');

        // --- ... and the phone really holds it, once, not sent ---
        const waiting = await thisPhoto();
        expect(waiting.map((a) => a.status)).toEqual(['pending']);

        // --- Back online: the worker sends it by itself (its `online` handler, then every 10 s) ---
        await regainInternet(page);
        await expect
            .poll(async () => (await readAttachments(page)).find((a) => a.id === waiting[0].id)?.status, {
                // Worker interval is 10s; allow 3 cycles + network latency.
                timeout: 45_000,
                intervals: [2_000, 5_000, 5_000],
                message: 'AttachmentUploadWorker did not transition this photo to uploaded within 45s',
            })
            .toBe('uploaded');
        // The sheet reads the phone again every 3 s (moneyEntryState.ts, useMoneyEvidence).
        await expect(photoBadge).toHaveText('पाठवला', { timeout: 10_000 });
        // Sending kept it one photo.
        expect((await thisPhoto()).map((a) => a.status)).toEqual(['uploaded']);
    });
});
