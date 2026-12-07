/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * Where the phone is, LIVE, while one screen is open and in front. The privacy notice says the phone is not tracked
 * continuously, so the watch exists only while the screen that asked for it is mounted AND the app is on top: it is
 * cleared when the screen closes and while the app is in the background. Nothing is stored and nothing is sent from here.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PositionReading } from '../../domain/plotBoundary/cornerReadings';

export type LivePositionStatus =
    /** Asked, nothing yet (also while the phone's permission question is on screen). */
    | 'searching'
    | 'live'
    /** The phone (or the farmer through it) said no. */
    | 'denied'
    /** No GPS here, or no fix. */
    | 'unavailable';

export interface LivePosition {
    status: LivePositionStatus;
    reading: PositionReading | null;
    /** The readings that arrive in the next `durationMs`: what a corner is made from. */
    gather: (durationMs: number) => Promise<PositionReading[]>;
    /** Ask again (after the person allowed location in the phone's settings). */
    retry: () => void;
}

const WATCH_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 };
/** When the phone sends nothing new while he stands still, the last reading still counts if it is this fresh. */
const FRESH_MS = 5_000;
const PERMISSION_DENIED = 1;

const geolocation = (): Geolocation | null =>
    (typeof navigator !== 'undefined' && navigator.geolocation ? navigator.geolocation : null);

const toReading = (p: GeolocationPosition): PositionReading => ({
    lat: p.coords.latitude,
    lng: p.coords.longitude,
    accuracyMeters: p.coords.accuracy,
    timestampMs: p.timestamp,
});

export function useLivePosition(enabled: boolean): LivePosition {
    const [status, setStatus] = useState<LivePositionStatus>('searching');
    const [reading, setReading] = useState<PositionReading | null>(null);
    const [attempt, setAttempt] = useState(0);
    const listeners = useRef(new Set<(r: PositionReading) => void>());
    const latest = useRef<{ reading: PositionReading; receivedAtMs: number } | null>(null);

    useEffect(() => {
        if (!enabled) return;
        const geo = geolocation();
        if (!geo) {
            setStatus('unavailable');
            return;
        }
        let watchId: number | null = null;
        let alive = true;

        const start = () => {
            if (watchId !== null) return;
            watchId = geo.watchPosition(
                position => {
                    if (!alive) return;
                    const next = toReading(position);
                    latest.current = { reading: next, receivedAtMs: Date.now() };
                    setReading(next);
                    setStatus('live');
                    listeners.current.forEach(listener => listener(next));
                },
                error => {
                    if (!alive) return;
                    if (error.code === PERMISSION_DENIED) {
                        latest.current = null;
                        setReading(null);
                        setStatus('denied');
                    } else if (!latest.current) {
                        setStatus('unavailable');
                    }
                },
                WATCH_OPTIONS,
            );
        };
        const stop = () => {
            if (watchId === null) return;
            geo.clearWatch(watchId);
            watchId = null;
        };
        const onVisibility = () => (document.visibilityState === 'hidden' ? stop() : start());

        setStatus(latest.current ? 'live' : 'searching');
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') start();
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
        return () => {
            alive = false;
            stop();
            if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [enabled, attempt]);

    const gather = useCallback((durationMs: number) => new Promise<PositionReading[]>(resolve => {
        const collected: PositionReading[] = [];
        const listener = (r: PositionReading) => collected.push(r);
        listeners.current.add(listener);
        // A watch may stay quiet while he stands still: ask once for a new fix as well.
        geolocation()?.getCurrentPosition(
            p => collected.push(toReading(p)),
            () => undefined,
            { enableHighAccuracy: true, maximumAge: 0, timeout: durationMs },
        );
        window.setTimeout(() => {
            listeners.current.delete(listener);
            const last = latest.current;
            if (collected.length === 0 && last && Date.now() - last.receivedAtMs <= FRESH_MS) collected.push(last.reading);
            resolve([...collected]);
        }, durationMs);
    }), []);

    const retry = useCallback(() => {
        setStatus('searching');
        setAttempt(n => n + 1);
    }, []);

    return { status, reading, gather, retry };
}
