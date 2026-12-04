// spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01).
//
// FarmContextCache - the server's LAST `/me/context` answer for this person, kept on the phone so that opening
// the app with no (or a hanging) connection still knows which farm he is on and what his seat there is. Without
// it an owner who opened offline lost his farm's name, the हजेरी card and the planning door, because the farm
// list and seats lived in memory only.
//
// It is the last thing the server SAID, not a permission: every request is still judged by the server, and the
// next answer replaces it.
//
// Bounds enforced here:
//   - keyed by userId, and the stored answer must name that same user, so nobody reads another's farms;
//   - maximum age 14 days (the offline reopening window of the sign-in marker), then deleted on read;
//   - erased on every session end (`clearAuthSession`: sign-out, rejected refresh);
//   - an answer with no Active seat removes the copy (an ended seat never comes back from the phone);
//   - alerts and waiting invitations are not kept: they count days and ask for answers that need the server;
//   - an authority whose end time has passed is dropped, and with it that seat's permission names.
//
// No token and no money is stored. Every call is try/catch'd: a blocked store only means "no offline copy".

import type { MeContext, MeFarm } from '../../core/session/MeContextService';
import { isActiveSeat } from '../../core/session/seatStatus';

const PREFIX = 'agrisync_me_context_v1:';

/** The same window the offline sign-in marker is honoured for (`PRESENCE_MAX_AGE_MS`; pinned by a test). */
export const FARM_CONTEXT_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function ls(): Storage | null {
    try {
        return typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
        return null;
    }
}

const keyFor = (userId: string) => `${PREFIX}${encodeURIComponent(userId)}`;

interface StoredContext {
    savedAtUtc: string;
    context: MeContext;
}

function seatAsOfNow(farm: MeFarm, now: number): MeFarm {
    if (!Array.isArray(farm.authorities)) return farm;
    const held = farm.authorities.filter(a => {
        if (!a.expiresAtUtc) return true;
        const end = Date.parse(a.expiresAtUtc);
        return !Number.isNaN(end) && end > now;
    });
    if (held.length === farm.authorities.length) return farm;
    return { ...farm, authorities: held, permissions: [] };
}

/** Keeps a successful server answer. An answer that is not this user's is ignored. */
export function writeCachedFarmContext(userId: string, context: MeContext, now: number = Date.now()): void {
    try {
        if (!userId || context?.me?.userId !== userId || !Array.isArray(context.farms)) return;
        if (!context.farms.some(isActiveSeat)) {
            ls()?.removeItem(keyFor(userId));
            return;
        }
        const kept: MeContext = { ...context, alerts: [], invitations: [] };
        ls()?.setItem(keyFor(userId), JSON.stringify({ savedAtUtc: new Date(now).toISOString(), context: kept }));
    } catch {
        /* storage unavailable or full: no offline copy */
    }
}

/** The last kept answer for this user, or null when there is none (never another user's, never an expired one). */
export function readCachedFarmContext(userId: string | null | undefined, now: number = Date.now()): MeContext | null {
    if (!userId) return null;
    try {
        const raw = ls()?.getItem(keyFor(userId));
        if (!raw) return null;
        const stored = JSON.parse(raw) as Partial<StoredContext>;
        const savedAt = Date.parse(stored.savedAtUtc ?? '');
        const context = stored.context;
        if (Number.isNaN(savedAt) || now - savedAt > FARM_CONTEXT_CACHE_MAX_AGE_MS
            || context?.me?.userId !== userId || !Array.isArray(context.farms)) {
            ls()?.removeItem(keyFor(userId));
            return null;
        }
        const farms = context.farms
            .filter((f): f is MeFarm => !!f && typeof f.farmId === 'string' && typeof f.name === 'string')
            .map(f => seatAsOfNow(f, now));
        return { ...context, farms, alerts: [], invitations: [] };
    } catch {
        return null;
    }
}

/** Sign-out and every other session end. */
export function clearAllCachedFarmContexts(): void {
    try {
        const store = ls();
        if (!store) return;
        const keys: string[] = [];
        for (let i = 0; i < store.length; i += 1) {
            const key = store.key(i);
            if (key?.startsWith(PREFIX)) keys.push(key);
        }
        keys.forEach(key => store.removeItem(key));
    } catch {
        /* nothing to clear */
    }
}
