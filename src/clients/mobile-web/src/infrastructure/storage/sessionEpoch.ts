// spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01).
//
// A number that moves on every change of the signed-in session (a sign-in, a stored refresh, a sign-out).
//
// The app no longer holds its first screen back for the boot refresh, so a farmer can now sign out, or sign
// in again, while an older refresh is still on its way. Whoever asked the server notes this number first; an
// answer that comes back under a different number is about a session that is gone and must change nothing.
//
// In memory only: it carries no token and no user, and a reload starts it again with nothing in flight.

let epoch = 0;

export function getSessionEpoch(): number {
    return epoch;
}

export function bumpSessionEpoch(): void {
    epoch += 1;
}
