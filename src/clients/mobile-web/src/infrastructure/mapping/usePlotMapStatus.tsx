/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * One answer for the boundary screen: is Google's map ready, still coming, or not available here (no key, no network, key
 * refused, script failed, or too slow to wait for)? The script is only asked for when it can work.
 */
import React, { useEffect, useState } from 'react';
import { useJsApiLoader } from '@react-google-maps/api';
import { getGoogleMapsApiKey, GOOGLE_MAPS_LIBRARIES, GOOGLE_MAPS_SCRIPT_ID } from './googleMapsConfig';
import { useMapsRefused, useOnline, watchMapsAuthFailure } from './mapAvailability';

export type PlotMapStatus = 'loading' | 'ready' | 'unavailable';
type ScriptState = 'loading' | 'ready' | 'failed';

/** In a field with one bar of signal the script may never arrive: after this the screen stops waiting aloud. */
export const MAP_WAIT_MS = 12_000;

const GoogleMapsScript: React.FC<{ apiKey: string; onState: (state: ScriptState) => void }> = ({ apiKey, onState }) => {
    watchMapsAuthFailure();
    const { isLoaded, loadError } = useJsApiLoader({
        id: GOOGLE_MAPS_SCRIPT_ID,
        googleMapsApiKey: apiKey,
        libraries: GOOGLE_MAPS_LIBRARIES,
    });
    useEffect(() => {
        onState(loadError ? 'failed' : isLoaded ? 'ready' : 'loading');
    }, [isLoaded, loadError, onState]);
    return null;
};

/** `loader` must be rendered by the caller: it is what asks Google for the script. */
export function usePlotMapStatus(): { status: PlotMapStatus; loader: React.ReactNode } {
    const apiKey = getGoogleMapsApiKey();
    const online = useOnline();
    const refused = useMapsRefused();
    const wanted = apiKey !== '' && online && !refused;
    const [script, setScript] = useState<ScriptState>('loading');
    const [tooSlow, setTooSlow] = useState(false);

    useEffect(() => {
        if (!wanted || script !== 'loading') return;
        const timer = window.setTimeout(() => setTooSlow(true), MAP_WAIT_MS);
        return () => window.clearTimeout(timer);
    }, [wanted, script]);

    const status: PlotMapStatus = !wanted || script === 'failed' || (script === 'loading' && tooSlow)
        ? 'unavailable'
        : script === 'ready' ? 'ready' : 'loading';

    return { status, loader: wanted ? <GoogleMapsScript apiKey={apiKey} onState={setScript} /> : null };
}
