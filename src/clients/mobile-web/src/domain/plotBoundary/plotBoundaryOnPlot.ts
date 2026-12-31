/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * A plot's measured edge written onto the plot the phone shows: the shape (`geoData`) and the place weather is asked for
 * (`geo`, marked `measured_boundary` so nothing replaces it with the farm's centre). The plot's recorded AREA is not
 * touched here: the measured area becomes the plot's area only when the person chose that. Pure.
 */
import type { Plot, PlotBoundarySource, PlotGeo } from '../types/farm.types';
import type { LatLng } from './boundaryGeometry';

/** The mark on `plot.geo` that says this place is the plot's own measured centre. */
export const MEASURED_PLOT_PLACE = 'measured_boundary' as const;

/** A corner as it arrives: the server's rows and the queued save carry each corner's accuracy (`null` = placed on the map). */
export type ArrivingCorner = LatLng & { accuracyMeters?: number | null };

/**
 * The corners of a WALKED ring that were placed on the map instead (fixed by hand after walking): those that say they have
 * no accuracy. A drawn ring marks none (every corner of it was placed), and a corner with no accuracy key at all is not
 * guessed to be one.
 */
export function cornersPlacedOnMap(source: PlotBoundarySource, corners: readonly ArrivingCorner[]): number[] {
    if (source !== 'gps_walk') return [];
    return corners.flatMap((corner, index) => (corner.accuracyMeters === null ? [index] : []));
}

export interface MeasuredBoundary {
    boundary: readonly ArrivingCorner[];
    centre: LatLng;
    areaAcres: number;
    source: PlotBoundarySource;
    measuredAtUtc: string;
    /** The worst corner the phone read (GPS walk); `null` for a boundary drawn on the map. */
    accuracyMeters: number | null;
    /** The server's row version, once the server holds it. Absent: this phone's own, not yet answered. */
    serverVersion?: number;
    /** The outbox request that carries it, while the server has not answered. */
    clientRequestId?: string;
    /** It cannot be sent (the plot or the farm has no server id): it stays on this phone, and the screen says so. */
    localOnly?: boolean;
}

export function withMeasuredBoundary(plot: Plot, b: MeasuredBoundary): Plot {
    const moved = cornersPlacedOnMap(b.source, b.boundary);
    return {
        ...plot,
        geoData: {
            boundary: b.boundary.map(p => ({ lat: p.lat, lng: p.lng })),
            center: { lat: b.centre.lat, lng: b.centre.lng },
            calculatedAreaAcres: b.areaAcres,
            drawnAt: b.measuredAtUtc,
            source: b.source,
            ...(b.accuracyMeters !== null ? { accuracyMeters: b.accuracyMeters } : {}),
            ...(b.serverVersion !== undefined ? { serverVersion: b.serverVersion } : {}),
            ...(b.clientRequestId ? { clientRequestId: b.clientRequestId } : {}),
            ...(b.localOnly ? { localOnly: true } : {}),
            ...(moved.length > 0 ? { cornersMovedOnMap: moved } : {}),
        },
        geo: {
            lat: b.centre.lat,
            lon: b.centre.lng,
            source: MEASURED_PLOT_PLACE,
            ...(b.accuracyMeters !== null ? { accuracyMeters: b.accuracyMeters } : {}),
            updatedAt: b.measuredAtUtc,
            centroidLat: b.centre.lat,
            centroidLon: b.centre.lng,
        },
    };
}

/** The plot with no boundary: one the server never took and the person then removed. */
export function withoutBoundary(plot: Plot): Plot {
    const rest = { ...plot };
    delete rest.geoData;
    if (rest.geo?.source === MEASURED_PLOT_PLACE) delete rest.geo;
    return rest;
}

export const isMeasuredPlotPlace = (geo: PlotGeo | null | undefined): geo is PlotGeo =>
    !!geo && geo.source === MEASURED_PLOT_PLACE && Number.isFinite(geo.lat) && Number.isFinite(geo.lon) && !(geo.lat === 0 && geo.lon === 0);

/** The plot whose measured centre speaks for the farm when the farm has none: the open plot, else the first measured one. */
export function measuredPlotFor(plots: readonly Plot[], activePlotId: string | null | undefined): (Plot & { geo: PlotGeo }) | null {
    const measured = plots.filter((p): p is Plot & { geo: PlotGeo } => isMeasuredPlotPlace(p.geo));
    return measured.find(p => p.id === activePlotId) ?? measured[0] ?? null;
}
