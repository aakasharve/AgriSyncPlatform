/**
 * Spec 05 - Farm switch
 *
 * Verifies that a person with two farms can:
 *  1. See on the name board which farm is open, and find both farms on the farms screen, the open one marked.
 *  2. Open Farm Alpha, then Farm Beta: the seal names the new farm, and the board and the mark follow.
 *  3. Close the farms screen without changing the farm.
 *
 * Fixture: admin_two_orgs
 *   - Phone 7777777777 / password admin123.
 *   - Two farms: "E2E Farm Alpha" and "E2E Farm Beta", both his own.
 *
 * Switched on again in R19 (G7): it was parked while the switch was half built. R17 finished it (the founder's farm switch
 * "E", 17 Dec 2026): the line under the board opens a full screen of farms, and a round seal says where he is now. The
 * pill and the English sheet the old steps used are gone.
 *
 * WHICH FARM IS OPEN FIRST is not checked. The old steps expected Alpha, but the server lists his farms in no set order
 * (ShramSafalRepository.GetMyFarmsAsync), and in the GitHub run its database login is above the row rules, so the list also
 * holds every other farm of that database, Purvesh's too. Each test therefore opens Alpha itself and goes on from there.
 */

import { test, expect, type Locator, type Page } from '@playwright/test';
import { resetAndSeed } from '../fixtures/seed.api';
import { loginViaPassword } from '../fixtures/loginHelper';

const FARM_ALPHA = 'E2E Farm Alpha';
const FARM_BETA = 'E2E Farm Beta';

async function loginAsAdmin(page: Page): Promise<void> {
    await resetAndSeed('admin_two_orgs');
    await loginViaPassword(page, '7777777777', 'admin123');
}

/** The open farm's name on the board (FarmNameBoard.tsx:334). */
const board = (page: Page): Locator => page.getByTestId('farm-nameboard-name');

/** A farm's row on the farms screen (FarmContextSwitcher.tsx:319): a button, found by the farm's own name. */
const rowOf = (sheet: Locator, farm: string): Locator =>
    sheet.locator('button[data-testid^="farm-switcher-row-"]').filter({ hasText: farm });

/** Taps the line under the board (farmSwitchMoment.ts:23), a button only for a person with a second farm. */
async function openFarmsScreen(page: Page): Promise<Locator> {
    const roleLine = page.locator('button[data-testid="farm-role-line"]');
    await expect(roleLine).toBeVisible({ timeout: 15_000 });
    await roleLine.click();
    const sheet = page.getByTestId('farm-switcher-sheet');
    await expect(sheet).toBeVisible({ timeout: 5_000 });
    return sheet;
}

/** Opens Farm Alpha, whichever farm is open now (its own row only closes the screen when it is the open one). */
async function openFarmAlpha(page: Page): Promise<void> {
    const sheet = await openFarmsScreen(page);
    await rowOf(sheet, FARM_ALPHA).click();
    await expect(sheet).toBeHidden({ timeout: 5_000 });
    await expect(board(page)).toHaveText(FARM_ALPHA, { timeout: 10_000 });
}

test.describe('Farm context switch', () => {
    // Sign-in takes about 20 s on webkit.
    test.describe.configure({ timeout: 120_000 });

    test('the board names the open farm, and the farms screen lists both farms and marks the open one', async ({ page }) => {
        await loginAsAdmin(page);

        const sheet = await openFarmsScreen(page);
        await expect(rowOf(sheet, FARM_ALPHA)).toHaveCount(1);
        await expect(rowOf(sheet, FARM_BETA)).toHaveCount(1);

        // One farm is marked "you are here", and it is the one on the board.
        const marked = sheet.locator('button[aria-current="true"]');
        await expect(marked).toHaveCount(1);
        await expect(marked.getByTestId('farm-switcher-row-current')).toBeVisible();
        await expect(marked.getByTestId('farm-switcher-row-name')).toHaveText(await board(page).textContent() ?? '');
    });

    test('a tap on Farm Beta opens it: the seal names it, and the board and the mark follow', async ({ page }) => {
        await loginAsAdmin(page);
        await openFarmAlpha(page);

        const sheet = await openFarmsScreen(page);
        await expect(rowOf(sheet, FARM_ALPHA).getByTestId('farm-switcher-row-current')).toBeVisible();
        await expect(rowOf(sheet, FARM_BETA).getByTestId('farm-switcher-row-current')).toHaveCount(0);

        // The seal stays 1.6 s when his role is the same on both farms, so the wait for it starts before the tap.
        await Promise.all([
            page.getByTestId('farm-switch-seal-farm').filter({ hasText: FARM_BETA }).waitFor({ timeout: 10_000 }),
            rowOf(sheet, FARM_BETA).click(),
        ]);
        await expect(sheet).toBeHidden({ timeout: 5_000 });
        await expect(board(page)).toHaveText(FARM_BETA, { timeout: 10_000 });
        await expect(page.getByTestId('farm-switch-seal')).toBeHidden({ timeout: 5_000 });

        const again = await openFarmsScreen(page);
        await expect(rowOf(again, FARM_BETA).getByTestId('farm-switcher-row-current')).toBeVisible();
        await expect(rowOf(again, FARM_ALPHA).getByTestId('farm-switcher-row-current')).toHaveCount(0);
    });

    test('the farms screen can be closed without switching', async ({ page }) => {
        await loginAsAdmin(page);
        await openFarmAlpha(page);

        const sheet = await openFarmsScreen(page);
        await sheet.getByTestId('farm-switcher-close').click();

        await expect(sheet).toBeHidden({ timeout: 5_000 });
        await expect(board(page)).toHaveText(FARM_ALPHA);
    });
});
