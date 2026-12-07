/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "a login screen where the test user can log in").
 *
 * A link for the TEST sign-in: `…/?signin=password` opens straight on the phone-and-password sign-in, skipping स्वागत
 * and the join questions, so the founder can reach the seeded test user from his phone in one step.
 *
 * Honoured ONLY in the field-test build (`MODE === 'fieldtest'`, the build the test servers and the test APK use). In any
 * other build, a production build included, the parameter is ignored and the first-run order is exactly as approved
 * (E01, E02, E05). The password sign-in itself is not new: it is the quiet link already on the sign-in card.
 */
export function testSigninLinkWanted(): boolean {
    if (import.meta.env.MODE !== 'fieldtest' || typeof window === 'undefined') return false;
    try {
        return new URLSearchParams(window.location.search).get('signin') === 'password';
    } catch {
        return false;
    }
}
