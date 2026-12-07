/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2) - what a plot card
 * says about its boundary: how it was made (and the walked area), and plainly when the server does not have it.
 */
import React from 'react';
import { MapPin } from 'lucide-react';
import type { PlotGeoData } from '../../../domain/types/farm.types';
import { boundaryWords, type BoundaryLanguage } from '../../mapping/boundary/boundaryWords';
import type { BoundarySendState } from '../../sync/plots/usePlotBoundarySendStates';

export const PlotBoundaryChip: React.FC<{ geoData: PlotGeoData; lang: BoundaryLanguage }> = ({ geoData, lang }) => {
    const words = boundaryWords(lang);
    return (
        <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[12px] font-extrabold text-emerald-800" data-testid="plot-boundary-chip">
            <MapPin size={12} aria-hidden="true" />
            {geoData.source === 'gps_walk' ? words.cardWalked(geoData.calculatedAreaAcres) : words.cardDrawn}
        </span>
    );
};

export const PlotBoundaryStatus: React.FC<{ geoData?: PlotGeoData; state?: BoundarySendState; lang: BoundaryLanguage }> = ({ geoData, state, lang }) => {
    const words = boundaryWords(lang);
    // A shape with neither a server version nor a queued save never left this phone.
    const onlyHere = !!geoData && geoData.serverVersion === undefined && !geoData.clientRequestId;
    const line = state === 'waiting' ? words.cardWaiting
        : state === 'refused' ? words.cardRefused
            : state === 'gaveUp' ? words.cardGaveUp
                : onlyHere ? words.cardLocalOnly : null;
    return line ? <p className="m-0 text-[12.5px] font-bold leading-snug text-amber-800" data-testid="plot-boundary-status">{line}</p> : null;
};
