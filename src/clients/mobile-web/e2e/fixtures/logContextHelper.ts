import { expect, type Page } from '@playwright/test';

/**
 * Takes the first crop and its first plot, as a farmer does on the log tab's home: "झालेले काम सांगा" (`home-tell`,
 * WorkHome.tsx), the crop, then the plot (`flow-step-crop` and `flow-step-plot`, CropPlotStepper.tsx). It ends with a real
 * plot of the seed chosen, so a note saved next is hung on that plot and queued for the server.
 *
 * Found by test id only: the words on these screens are Marathi and may change.
 */
export async function selectFirstPlotLogContext(page: Page): Promise<void> {
    const tell = page.getByTestId('home-tell');
    await expect(tell).toBeVisible({ timeout: 15_000 });
    await tell.click();

    // The crops come with the first download, so the grid may still be empty. "संपूर्ण शेत" is not a crop.
    const firstCrop = page.getByTestId('flow-step-crop').getByTestId('flow-crop-grid')
        .locator('button[data-testid^="flow-crop-"]:not([data-testid="flow-crop-whole-farm"])').first();
    await expect(firstCrop).toBeVisible({ timeout: 15_000 });
    await firstCrop.click();

    // A crop with one plot has it chosen already (data-ready "yes"); tapping it then would take the choice off.
    const plotStep = page.getByTestId('flow-step-plot');
    await expect(plotStep).toBeVisible({ timeout: 10_000 });
    if (await plotStep.getAttribute('data-ready') !== 'yes') {
        await plotStep.locator('button[data-testid^="flow-plot-"]').first().click();
    }
    await expect(plotStep).toHaveAttribute('data-ready', 'yes', { timeout: 10_000 });
}

/**
 * Saves "आज काम नाही" on the plot chosen before (selectFirstPlotLogContext): the + button, its one choice, and "no reason".
 *
 * It is the one day record this phone makes by itself, with no server to sort his words (spoken and typed words both wait
 * for the server), so it is the record the offline and refused-record specs use (R19 G4). It is a real DailyLog and goes
 * through the same queue as every other record (globalSheets.tsx, declareNoWorkDay).
 */
export async function saveNoWorkDay(page: Page): Promise<void> {
    const plus = page.getByTestId('add-log-fab');
    await expect(plus).toBeVisible({ timeout: 10_000 });
    await plus.click();

    await page.getByTestId('quick-log-chip-no-work').click();

    await expect(page.getByTestId('no-work-reason-sheet')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('no-work-skip-reason').click();

    await expect(page.getByTestId('saved-to-ledger')).toBeVisible({ timeout: 15_000 });
}
