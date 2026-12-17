/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 - R17 lane L1, the founder's farm switch "E" (17 Dec 2026).
 *
 * THE NOTE THE FARMS SCREEN LEAVES FOR THE SEAL
 * After a switch a round seal shows his role on the new farm, for 2.4 s when the role changed and 1.6 s when it did not. Only the farms
 * screen (`FarmSwitcherSheet`) knows both roles at the moment of the tap: it lists every farm with his role there. The header that draws
 * the seal (`AppHeader`, another lane's file) hands `FarmSwitchNote` the new farm's name and colour only, and it closes the screen in the
 * same tap. So the screen writes down here which farm, which role, and whether the role changed, just before it reports the switch, and
 * the seal reads it back for that farm. A farm with no note (a switch the screen did not make) gets a seal with no role, never a guess.
 *
 * One note at a time: a newer switch replaces it. Phone memory only; nothing is stored or sent.
 */

/** How long the seal stays when his role on the new farm is different (the founder's 2.4 s). */
export const SEAL_MS_ROLE_CHANGED = 2400;
/** How long the seal stays when his role is the same (the founder's 1.6 s). */
export const SEAL_MS_SAME_ROLE = 1600;

/** The role line under the board: the focus goes back to it when the seal goes (FarmNameBoard draws it). */
export const ROLE_LINE_TEST_ID = 'farm-role-line';

export interface SwitchMoment {
    farmId: string;
    /** The farm's name as the farms screen listed it. */
    name: string;
    /** His role word there ("मुकादम"), or null when the screen did not know it. */
    role: string | null;
    /** True when his role there differs from his role on the farm he left. */
    roleChanged: boolean;
}

let last: (SwitchMoment & { seq: number }) | null = null;
let seq = 0;

/** The farms screen, at the tap on a different farm. */
export function noteSwitchMoment(moment: SwitchMoment): void {
    seq += 1;
    last = { ...moment, seq };
}

/** The latest note, or null. `seq` tells two notes for the same farm apart. */
export function lastSwitchMoment(): (SwitchMoment & { seq: number }) | null {
    return last;
}

/** Tests start clean. */
export function forgetSwitchMoment(): void {
    last = null;
}

/** The seal's time for a switch. */
export function sealMs(roleChanged: boolean): number {
    return roleChanged ? SEAL_MS_ROLE_CHANGED : SEAL_MS_SAME_ROLE;
}

/** Puts the focus back on the role line (a button only when there is a second farm to switch to). */
export function focusRoleLine(): void {
    if (typeof document === 'undefined') return;
    const line = document.querySelector<HTMLElement>(`button[data-testid="${ROLE_LINE_TEST_ID}"]`);
    line?.focus({ preventScroll: true });
}
