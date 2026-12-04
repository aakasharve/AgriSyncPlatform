/**
 * FarmContext — real farm context backed by /user/auth/me/context.
 *
 * Key behaviours:
 *   - Fetches on mount and after login.
 *   - Until (or unless) the server answers, shows its LAST answer kept on the phone for this
 *     person (`FarmContextCache`), so an offline or slow start still knows the farm and the seat.
 *   - 2-minute in-memory TTL (MeContextService).
 *   - `currentFarmId` persists to localStorage; always falls back to first farm.
 *   - `switchFarm` updates localStorage + triggers a context refresh.
 *
 * Shape matches spec 2026-04-20-user-is-multitenant-base: pre-computed
 * capabilities and alerts so consumers render, never compute.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    fetchMeContext,
    invalidateMeContext,
    type MeContext,
    type MeFarm,
} from './MeContextService';
import { useAuth } from '../../app/providers/AuthProvider';
import { SessionStore } from '../../infrastructure/storage/SessionStore';
import { purgeLabourCachesForFarm } from '../../infrastructure/storage/labourFarmAccess';
import { readCachedFarmContext, writeCachedFarmContext } from '../../infrastructure/storage/FarmContextCache';
import { isActiveSeat } from './seatStatus';
import { rememberSeats } from './lastKnownSeats';

interface FarmContextValue {
    meContext: MeContext | null;
    isLoading: boolean;
    currentFarmId: string | null;
    currentFarm: MeFarm | null;
    farms: MeFarm[];
    switchFarm: (farmId: string) => void;
    /**
     * Task 6f (spec: 2026-08-28-labour-v2-release-1) — this reference is NOT
     * memo-stable: it is rebuilt inside the `value` `useMemo` below, whose
     * deps include `isLoading` and `meContext`, both of which change at
     * least twice per `/me` call (once when the fetch starts, again when it
     * settles). So `refresh` gets a new identity on every fetch cycle, not
     * just on the renders that actually change what it does.
     *
     * That must stay true for every consumer to call it imperatively
     * (`onClick`, or — per Task 6e — from inside `useLabourState`'s own
     * `refresh`) and NEVER put it in a `useEffect` dependency array: an
     * effect keyed on this identity would re-fire on every fetch it
     * triggers, i.e. loop. Nothing does that today, but `useLabourState`'s
     * retry wiring now reads this reference to make its own retry work
     * (Task 6e) — so an accidental future stabilisation of this into a
     * fixed reference is not a free simplification either; anything that
     * changes when this identity changes needs re-checking against both
     * directions.
     */
    refresh: () => Promise<void>;
    /**
     * Task 6e (spec: 2026-08-28-labour-v2-release-1, P5, Ruling R8) — true
     * when the LAST `/me` attempt threw. PURELY ADDITIVE: the swallow below
     * is unchanged and deliberate (other screens legitimately keep stale
     * data through a failed refresh), so no existing consumer's behaviour
     * moves. This only makes the failure *visible* to the consumers that
     * need to tell "we could not find out" apart from "there is nothing".
     *
     * Why that distinction is not cosmetic: on a fresh install there is no
     * cached `currentFarmId`, so a failed `/me` settles as
     * `currentFarmId: null, isLoading: false` — indistinguishable from an
     * account that genuinely has no farm. The labour screen read that as an
     * answer and told a farmer he had no workers when he may have twelve
     * (see `useLabourState.ts`). Absence of any record means unknown; a
     * record that exists and contains nothing is a real, honest empty.
     *
     * NOT a general "is the app offline" flag, and not a licence to blank a
     * screen: consumers that are content with stale data should keep
     * ignoring it.
     */
    loadFailed: boolean;
}

const FarmCtx = createContext<FarmContextValue | null>(null);

/**
 * The farm to open before /me answers: the one remembered for this person, else the first farm he is in
 * on the server's kept answer, else none. Never invented.
 */
function rememberedFarmId(userId: string | null, kept: MeContext | null): string | null {
    const pointer = userId ? SessionStore.getCurrentFarmIdForUser(userId) : SessionStore.getCurrentFarmId();
    return pointer || (kept?.farms.find(isActiveSeat)?.farmId ?? null);
}

export const FarmContextProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { isAuthenticated, session } = useAuth();
    // A token-less offline PRESENCE session is upgraded to a real one without
    // isAuthenticated changing; refetch then, or the offline failure sticks.
    const hasRealToken = Boolean(session?.accessToken);
    const userId = session?.userId ?? null;
    const [meContext, setMeContext] = useState<MeContext | null>(
        () => (isAuthenticated ? readCachedFarmContext(userId) : null),
    );
    const [isLoading, setIsLoading] = useState(false);
    const [currentFarmId, setCurrentFarmId] = useState<string | null>(
        () => rememberedFarmId(userId, meContext),
    );
    // Task 6e — see the `loadFailed` note on FarmContextValue.
    const [loadFailed, setLoadFailed] = useState(false);

    const refresh = useCallback(async (force = false) => {
        if (!isAuthenticated) return;
        setIsLoading(true);
        try {
            const ctx = await fetchMeContext({ force });
            setLoadFailed(false);
            setMeContext(ctx);
            // Kept on the phone so the next start without a connection knows this farm and seat.
            if (userId) writeCachedFarmContext(userId, ctx);
            // lane CMP-D1 - keep the seat(s) the server just described, so an offline cold start still knows who this is
            // (the तुलना tab is decided from it, fail closed). Fire and forget: a failed write only hides the tab next time.
            void rememberSeats(ctx.farms, userId);
            // spec: plr-d7-m1-multiuser-2026-10-26 (step 1, F2) — /me/context lists every seat
            // that has not ended, a typed-code join request (PendingApproval) included. Only an
            // Active seat is a farm this person is in, so only one can become the current farm.
            const ids = ctx.farms.filter(isActiveSeat).map(f => f.farmId);
            setCurrentFarmId(prev => {
                const valid = prev && ids.includes(prev) ? prev : (ids[0] ?? null);
                if (prev && !ids.includes(prev)) {
                    // The server ANSWERED and this farm is not in it: access
                    // ended. Purge the cached read-out + roster for it (founder
                    // 2026-10-12). Only a successful /me gets here - a failed
                    // one is "unknown" and lands in the catch below.
                    purgeLabourCachesForFarm(userId, prev);
                    if (userId) SessionStore.clearCurrentFarmIdForUser(userId);
                    else SessionStore.clearCurrentFarmId();
                }
                if (valid) {
                    // Keyed to the signed-in farmer, not the ambient namespace
                    // (which switches a tick after the session does).
                    if (userId) SessionStore.setCurrentFarmIdForUser(userId, valid);
                    else SessionStore.setCurrentFarmId(valid);
                }
                return valid;
            });
        } catch {
            // silently keep stale data — UNCHANGED (Task 6e touched nothing
            // here but the flag): consumers that are happy with a stale farm
            // list must not be blanked by a failed refresh. The flag simply
            // stops the failure from being invisible to the ones that must
            // not mistake it for an answer.
            setLoadFailed(true);
        } finally {
            setIsLoading(false);
        }
    }, [isAuthenticated, userId]);

    // The remembered farm id belongs to ONE signed-in farmer. On logout, or when
    // a different farmer signs in, drop the previous one's id from memory and
    // re-read the pointer for the NEW farmer only (never invented: no pointer
    // for this farmer means no farm id until /me answers).
    const lastUserRef = useRef<string | null>(userId);
    useEffect(() => {
        if (!isAuthenticated) {
            lastUserRef.current = null;
            setCurrentFarmId(null);
            setMeContext(null);
            return;
        }
        if (lastUserRef.current !== userId) {
            lastUserRef.current = userId;
            // This farmer's own last server answer, or nothing: never the previous farmer's.
            const kept = readCachedFarmContext(userId);
            setMeContext(kept);
            setCurrentFarmId(userId ? rememberedFarmId(userId, kept) : null);
        }
    }, [isAuthenticated, userId]);

    useEffect(() => {
        if (isAuthenticated) {
            void refresh();
        } else {
            setMeContext(null);
            invalidateMeContext();
        }
    }, [isAuthenticated, hasRealToken, refresh]);

    // Repair FIX-1 round 1 (Bug 1): THE one switch of the open farm (the header's switcher goes through it too). Kept for
    // the SIGNED-IN farmer, as `refresh` keeps it: the ambient key (`setCurrentFarmId`) is the handset's active farmer,
    // who is switched a tick after the session, so a switch in that tick landed in the previous farmer's pointer.
    const switchFarm = useCallback((farmId: string) => {
        setCurrentFarmId(farmId);
        if (userId) SessionStore.setCurrentFarmIdForUser(userId, farmId);
        else SessionStore.setCurrentFarmId(farmId);
    }, [userId]);

    // Active seats only (see `refresh`): a pending request is not a farm to list or switch to.
    const farms = useMemo(() => (meContext?.farms ?? []).filter(isActiveSeat), [meContext]);
    const currentFarm = useMemo(
        () => farms.find(f => f.farmId === currentFarmId) ?? farms[0] ?? null,
        [farms, currentFarmId],
    );

    const value = useMemo<FarmContextValue>(() => ({
        meContext,
        isLoading,
        currentFarmId,
        currentFarm,
        farms,
        switchFarm,
        refresh: () => refresh(true),
        loadFailed,
    }), [meContext, isLoading, currentFarmId, currentFarm, farms, switchFarm, refresh, loadFailed]);

    return <FarmCtx.Provider value={value}>{children}</FarmCtx.Provider>;
};

export function useFarmContext(): FarmContextValue {
    const ctx = useContext(FarmCtx);
    if (!ctx) throw new Error('useFarmContext must be used inside FarmContextProvider');
    return ctx;
}

/**
 * The raw context object, exposed for consumers that need the non-throwing
 * accessor below (or their own `useContext(FarmContext)` call).
 */
export { FarmCtx as FarmContext };

/**
 * SAFE optional accessor — returns `null` instead of throwing when there is
 * no `FarmContextProvider` in the tree (e.g. a dev preview mounted directly
 * into `#root`, like `?preview=labour` → `LabourPreview`, which is rendered
 * BEFORE any provider — see App.tsx's `LABOUR_PREVIEW` branch). Use this from
 * any hook that must also work in an unprovisioned preview shell; use
 * `useFarmContext()` everywhere else in the real app.
 */
export function useOptionalFarmContext(): FarmContextValue | null {
    return useContext(FarmCtx);
}
