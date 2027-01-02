import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * Shared login helper for Sub-plan 05 specs.
 *
 * A fresh browser context first shows स्वागत (plr-d10 I16); `passFirstRunWelcomeIfPresent` taps
 * "सुरू करूया". The mobile-web LoginPage then renders the OTP flow by default ("OTP पाठवा").
 * Specs use the legacy password form because OTP requires SMS delivery
 * which CI does not have. To reach the password form, click the
 * "पासवर्डने लॉग इन करा" toggle button (Marathi only since plr-d10 I16).
 *
 * Then fill phone + password + optionally toggle the "Remember this device"
 * checkbox (pre-checked by default; pass rememberDevice: false to uncheck it),
 * then click submit. Asserts the home shell visible (proves auth + initial sync
 * pull completed).
 *
 * spec: secure-remembered-device-sessions-2026-06-24 — Task 7.1
 * Added `options.rememberDevice` — when false, unchecks the "Remember this
 * device" checkbox before submit. The checkbox is pre-checked by default
 * (founder decision 2026-06-27), so callers that want the default behaviour
 * can omit the option or pass `true`.
 *
 * Selector note: the checkbox has id="remember-device-password" and its label
 * text is "हे डिव्हाइस लक्षात ठेवा" (Marathi only since plr-d10 I16 — the English half is gone).
 */
/**
 * The testid that proves the signed-in app shell (the Home log view) is on screen.
 *
 * `the home shell` (the "Owner: <name>" chip) was removed from Home by the
 * home-reorder change (spec §4.2; `log-view-home-reorder.test.tsx` pins that it
 * must NOT come back). The owner now shows in the header, so the greeting chip
 * is the wrong thing to wait for. `main-view-transition` wraps every main view
 * and is rendered only for an authenticated user past the consent / login gates,
 * so "visible" still means "auth + shell rendered", exactly what the old
 * assertion proved.
 */
export const HOME_READY_TESTID = 'main-view-transition';

export interface LoginOptions {
    /** When explicitly false, unchecks the "Remember this device" checkbox. Default: true (leave pre-checked). */
    rememberDevice?: boolean;
}

/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A) — consent is the ONE long permissions and
 * privacy page (it replaced the tick of plr-d10-x1-consent-tick-on-phone-screen-2026-10-25). It opens when the number is
 * SENT (OTP, the password sign-in, the QR join page) and is shown on EVERY login (consent belongs to the person logging
 * in, not the phone); its green button turns on only once the end of the page has been on screen.
 *
 * DELIBERATELY NOT FLAG-GATED AWAY. A real farmer has to read to the end and tap, so the test does the same - scrolls the
 * page to its end and taps "मी वाचलं, पुढे चला" - and the acceptance is recorded for real before signing in, so every
 * login spec exercises the consent write.
 *
 * Call it right AFTER tapping the send / sign-in button. Returns true when the page was there and accepted; never throws
 * on absence (the caller's own wait produces the real failure).
 */
export async function acceptPermissionsPageIfPresent(page: Page): Promise<boolean> {
    const pageRoot = page.getByTestId('permissions-page');
    try {
        await pageRoot.waitFor({ timeout: 15_000 });
    } catch {
        return false;
    }
    const go = page.getByTestId('permissions-page-go');
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        await page.getByTestId('permissions-page-scroll').evaluate((el) => {
            el.scrollTop = el.scrollHeight;
            el.dispatchEvent(new Event('scroll'));
        });
        if ((await go.getAttribute('data-ready').catch(() => null)) === 'yes') break;
        await page.waitForTimeout(250);
    }
    await expect(go).toHaveAttribute('data-ready', 'yes', { timeout: 5_000 });
    await go.click();
    await expect(pageRoot).toBeHidden({ timeout: 20_000 });
    return true;
}

/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I16 — FR-1) — स्वागत is the first screen on a
 * phone (browser context) that has not seen it, before the login. Tap "सुरू करूया" when it is there;
 * return quietly when the login is already on screen.
 */
export async function passFirstRunWelcomeIfPresent(page: Page): Promise<void> {
    const start = page.getByTestId('first-run-start');
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane JOIN, V1-A) — after स्वागत comes "तुम्ही कोण?"; a returning
    // person takes its "आधीच श्रमसफल वापरता? लॉगिन करा" to the login.
    const alreadyUse = page.getByTestId('join-start-login');
    const login = page.getByRole('button', { name: /पासवर्डने/ });
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        if (await start.isVisible().catch(() => false)) await start.click();
        if (await alreadyUse.isVisible().catch(() => false)) await alreadyUse.click();
        if (await login.isVisible().catch(() => false)) return;
        await page.waitForTimeout(250);
    }
}

export async function loginViaPassword(
    page: Page,
    phone: string,
    password: string,
    options: LoginOptions = {},
): Promise<void> {
    await page.goto('/');
    await passFirstRunWelcomeIfPresent(page);

    // Toggle from OTP (default) to password (legacy) form. The button is only
    // visible while topMode === 'otp'; clicking switches to topMode='password'.
    // spec: plr-d10 I16 (LANG-2) — LoginPage.tsx renders "पासवर्डने लॉग इन करा" only (no "/ Use password").
    const useLegacyButton = page.getByRole('button', { name: /पासवर्डने लॉग इन करा/ });
    await useLegacyButton.waitFor({ timeout: 15_000 });
    await useLegacyButton.click();

    // Now the legacy form is rendered with id="auth-phone" + id="auth-password".
    const phoneInput = page.locator('#auth-phone');
    await phoneInput.waitFor({ timeout: 10_000 });
    await phoneInput.fill(phone);

    const passwordInput = page.locator('#auth-password');
    await passwordInput.waitFor({ timeout: 10_000 });
    await passwordInput.fill(password);

    // spec: secure-remembered-device-sessions-2026-06-24 — Task 7.1
    // The "Remember this device" checkbox (id="remember-device-password") is
    // pre-checked. Only interact when the caller explicitly wants it OFF.
    // We use getByLabel so the selector is tied to the visible label text,
    // not to a fragile id — label text: "हे डिव्हाइस लक्षात ठेवा" (Marathi only since plr-d10 I16)
    if (options.rememberDevice === false) {
        const rememberCheckbox = page.getByLabel(/हे डिव्हाइस लक्षात ठेवा/);
        await rememberCheckbox.waitFor({ timeout: 10_000 });
        // The checkbox is pre-checked; we need to uncheck it.
        await rememberCheckbox.uncheck();
    }

    // The submit button text varies by mode (Sign In / Register / etc).
    // Use the form's button[type="submit"] as the canonical selector.
    const submitButton = page.locator('button[type="submit"]').first();
    await expect(submitButton).toBeEnabled({ timeout: 10_000 });
    await submitButton.click();
    await acceptPermissionsPageIfPresent(page);

    // spec: plr-d10 I16 — after sign-in, a first-run phone shows the founder's welcome story (it plays by itself; specs
    // skip it through its "please listen" sheet) and the welcome written for the role. Click through whichever is on
    // screen until home. (The phone-permissions explainer is no longer a first-run step: AppRouter.tsx:101.)
    // Repair R1-g 1a / R3 lane S2: an owner seat then gets the first-record card (the primary owner instead of the
    // role welcome); "नंतर सांगेन" goes home.
    for (let step = 0; step < 5; step += 1) {
        const landing = await waitForLoginLanding(page);
        if (landing === 'home') break;
        if (landing === 'voice') {
            await page.getByTestId('welcome-story-skip').click();
            await tapAndWaitUntilGone(page, 'welcome-skip-confirm');
            continue;
        }
        if (landing === 'firstRecord') {
            await tapAndWaitUntilGone(page, 'first-record-later');
            continue;
        }
        if (landing === 'deviceCheck') {
            // spec: plr-d10 lane NP-1 (founder D-56) — a password sign-in on a phone the account has not used asks once
            // "is this account yours?"; every fresh test browser is such a phone. "हो" goes on to the farm.
            await tapAndWaitUntilGone(page, 'device-check-yes');
            continue;
        }
        await tapAndWaitUntilGone(page, 'welcome-continue');
    }

    // Auth + initial sync pull takes a moment; the home shell only appears once
    // both complete. Generous timeout for CI.
    await expect(page.getByTestId(HOME_READY_TESTID)).toBeVisible({ timeout: 30_000 });
}

/**
 * Taps the button of a step and waits until that button has left the page. A step may keep its button on screen, disabled,
 * while the answer is being sent (`DeviceCheckQuestion.tsx:92`); without this wait the loop above took the same step for a
 * new one and tapped it a second time (repair R19 G1).
 */
async function tapAndWaitUntilGone(page: Page, testId: string): Promise<void> {
    const button = page.getByTestId(testId);
    await button.click();
    await expect(button, `"${testId}" was tapped, but its screen did not go away`).toBeHidden({ timeout: 30_000 });
}

async function waitForLoginLanding(page: Page): Promise<'home' | 'voice' | 'welcome' | 'firstRecord' | 'deviceCheck'> {
    const deadline = Date.now() + 30_000;
    const homeGreeting = page.getByTestId(HOME_READY_TESTID);
    const welcomeContinue = page.getByTestId('welcome-continue');
    const voiceSkip = page.getByTestId('welcome-story-skip');
    const firstRecordLater = page.getByTestId('first-record-later');
    const deviceCheckYes = page.getByTestId('device-check-yes');
    const alert = page.getByRole('alert').first();

    while (Date.now() < deadline) {
        if (await homeGreeting.isVisible().catch(() => false)) {
            return 'home';
        }

        if (await welcomeContinue.isVisible().catch(() => false)) {
            return 'welcome';
        }

        if (await voiceSkip.isVisible().catch(() => false)) {
            return 'voice';
        }

        if (await firstRecordLater.isVisible().catch(() => false)) {
            return 'firstRecord';
        }

        // Visible AND enabled: a disabled button is an answer already on its way, not a question waiting for one.
        if (await deviceCheckYes.isVisible().catch(() => false)
            && await deviceCheckYes.isEnabled({ timeout: 1_000 }).catch(() => false)) {
            return 'deviceCheck';
        }

        if (await alert.isVisible().catch(() => false)) {
            const text = (await alert.textContent())?.trim() ?? 'unknown auth error';
            throw new Error(`Login failed before the app shell rendered: ${text}`);
        }

        await page.waitForTimeout(250);
    }

    await expect(homeGreeting).toBeVisible({ timeout: 1 });
    return 'home';
}
