/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * lane MU-3 fix 1 (F11) — the money doors and the pull's purge read ONE answer: the server's last `accessScopes`
 * (kept by `accessScopeReconciler`). `/me/context` is only the stand-in before this phone's first pull since MU-3,
 * or for a farm that answer does not cover yet (one made on this phone a moment ago).
 */
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';
import { isReadableScope, readAccessScopes, scopeForFarm, type StoredAccessScopes } from '../../infrastructure/storage/accessScopeStore';
import { AUTHORITY, holdsAuthority } from './farmAuthorities';
import type { MeFarm } from './MeContextService';

/**
 * The server's last scopes, kept live, and whether this phone has READ them yet (`read` false = the first read has not answered; a door
 * that must fail closed waits for it - R18 W5.3). `stored` `null` with `read` true = none: never pulled since MU-3, or an older server.
 */
export function useStoredAccessScopesRead(): { stored: StoredAccessScopes | null; read: boolean } {
    const [state, setState] = useState<{ stored: StoredAccessScopes | null; read: boolean }>({ stored: null, read: false });
    useEffect(() => {
        let alive = true;
        const subscription = liveQuery(() => readAccessScopes(getDatabase())).subscribe({
            next: value => { if (alive) setState({ stored: value, read: true }); },
            error: () => { if (alive) setState({ stored: null, read: true }); },
        });
        return () => { alive = false; subscription.unsubscribe(); };
    }, []);
    return state;
}

/** The server's last scopes, kept live (`null` = none yet: never pulled since MU-3, or an older server). */
export function useStoredAccessScopes(): StoredAccessScopes | null {
    return useStoredAccessScopesRead().stored;
}

/**
 * F03 (phone half) - does this seat cover CHOSEN PLOTS ONLY on this farm? The stored answer for the farm when there is one (the
 * server's last pull is the authority); otherwise `/me/context`'s `plotScope` (the stand-in before this phone's first pull). The owner
 * (AllPlots), an own-work seat, an older server that sends no scope, and no farm at all are all `false`.
 */
export function plotsOnlyOnFarm(
    stored: StoredAccessScopes | null,
    farmId: string | null | undefined,
    meFarm: Pick<MeFarm, 'plotScope'> | null | undefined,
): boolean {
    const scope = scopeForFarm(stored, farmId);
    if (scope) return scope.plotScope === 'ChosenPlots';
    return meFarm?.plotScope === 'ChosenPlots';
}

/**
 * spec: r18-build-plan-2026-12-31 (W5.1, D-243) - the plots this seat may choose on this farm, or `null` for every plot. Only the server's
 * stored answer limits (a ChosenPlots seat with its `plotIds`), by the same rule the pull's purge applies (`plotScopePurge.coveredPlots`):
 * the owner, an own-work seat, an older server, no stored answer and no farm all choose from every plot, as before.
 */
export function coveredPlotsOnFarm(stored: StoredAccessScopes | null, farmId: string | null | undefined): ReadonlySet<string> | null {
    const scope = scopeForFarm(stored, farmId);
    return scope?.plotScope === 'ChosenPlots' && Array.isArray(scope.plotIds) ? new Set(scope.plotIds) : null;
}

/**
 * May the money doors open on this farm? The stored answer for the farm when there is one (a seat that is no longer
 * Active sees nothing); otherwise `/me/context`'s see-money authority; with no farm at all, `false` when the stored
 * answer says no farm's money is his, else `undefined` (the role rule, `mayShowFarmMoney`).
 */
export function seeMoneyDoor(
    stored: StoredAccessScopes | null,
    farmId: string | null | undefined,
    meFarm: Pick<MeFarm, 'role' | 'authorities'> | null | undefined,
): boolean | undefined {
    const scope = scopeForFarm(stored, farmId);
    if (scope) return isReadableScope(scope) && scope.seeMoney;
    if (meFarm) return holdsAuthority(meFarm, AUTHORITY.seeMoney);
    if (stored && !farmId) return stored.scopes.some(s => isReadableScope(s) && s.seeMoney) ? undefined : false;
    return undefined;
}

/**
 * spec: r18-build-plan-2026-12-31 (F6, शेड्यूल बघणे) - has the owner kept the schedule from this seat on this farm? Only the server's stored answer
 * says so (`seeSchedule: false`, written ONLY when false): the owner, an older server, no stored answer and no farm all see the schedule, as before.
 */
export function scheduleWithheldOnFarm(stored: StoredAccessScopes | null, farmId: string | null | undefined): boolean {
    return scopeForFarm(stored, farmId)?.seeSchedule === false;
}
