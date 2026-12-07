/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * Google's map, drawing only what it is given: the corners (numbered), the shape, and where the phone is now (blue dot
 * with the accuracy circle). No words, no buttons, no measuring - the boundary screen owns those, so they never sit on top
 * of each other and they work without this map. Render it only once `usePlotMapStatus` says 'ready'.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Circle, GoogleMap, Marker, Polygon, Polyline } from '@react-google-maps/api';
import type { LatLng } from '../../domain/plotBoundary/boundaryGeometry';
import type { PositionReading } from '../../domain/plotBoundary/cornerReadings';
import { reportMapsRefused } from './mapAvailability';

export type PlotMapMode =
    /** Corners being taken or tapped: numbered, joined in order. */
    | 'corners'
    /** The shape can be dragged corner by corner. */
    | 'edit'
    /** A saved shape, to look at. */
    | 'view';

export interface GooglePlotMapProps {
    corners: readonly LatLng[];
    mode: PlotMapMode;
    position: PositionReading | null;
    /** Keep the dot in view (while walking). */
    follow: boolean;
    /** Show the whole shape when this turns on (the result step). */
    frameShape: boolean;
    /** Move to the dot each time this changes. */
    centreRequest: number;
    cornerLabel: (n: number) => string;
    labelFont: string;
    onTap?: (point: LatLng) => void;
    onEdited?: (ring: LatLng[]) => void;
}

/** Only until the phone says where it is, or a saved shape is shown. */
const FALLBACK_CENTRE = { lat: 18.5204, lng: 73.8567 };
const CONTAINER = { width: '100%', height: '100%' };
const NEAR_ZOOM = 19;
/** Room around a framed shape, so the numbered corner dots are not cut at the edge. */
const FRAME_PADDING = 32;
const OPTIONS: google.maps.MapOptions = {
    mapTypeId: 'hybrid',
    disableDefaultUI: true,
    zoomControl: true,
    tilt: 0,
    gestureHandling: 'greedy',
};
const SHAPE: google.maps.PolygonOptions = {
    fillColor: '#10B981', fillOpacity: 0.35, strokeColor: '#ffffff', strokeWeight: 4, clickable: false, zIndex: 8,
};

const toLatLng = (p: PositionReading) => ({ lat: p.lat, lng: p.lng });

const frame = (map: google.maps.Map, corners: readonly LatLng[]) => {
    if (corners.length < 2) return;
    const bounds = new window.google.maps.LatLngBounds();
    corners.forEach(p => bounds.extend(p));
    map.fitBounds(bounds, FRAME_PADDING);
};

/** The shape being dragged. Its path is set once: feeding edits back would cut the listeners off from the path. */
const EditableShape: React.FC<{ start: readonly LatLng[]; onEdited?: (ring: LatLng[]) => void }> = ({ start, onEdited }) => {
    const [path] = useState(() => start.map(p => ({ lat: p.lat, lng: p.lng })));
    const edited = useRef(onEdited);
    edited.current = onEdited;
    const [options] = useState<google.maps.PolygonOptions>(() => ({ ...SHAPE, editable: true, clickable: true, draggable: false }));
    const onLoad = useCallback((polygon: google.maps.Polygon) => {
        const live = polygon.getPath();
        const report = () => edited.current?.(live.getArray().map(p => ({ lat: p.lat(), lng: p.lng() })));
        ['set_at', 'insert_at', 'remove_at'].forEach(name => live.addListener(name, report));
    }, []);
    return <Polygon paths={path} options={options} onLoad={onLoad} />;
};

export const GooglePlotMap: React.FC<GooglePlotMapProps> = ({
    corners, mode, position, follow, frameShape, centreRequest, cornerLabel, labelFont, onTap, onEdited,
}) => {
    const [map, setMap] = useState<google.maps.Map | null>(null);
    const [firstCentre] = useState(() => corners[0] ?? (position ? toLatLng(position) : FALLBACK_CENTRE));
    const placed = useRef(corners.length > 0);
    const box = useRef<HTMLDivElement>(null);

    // Google's own English error box is not always announced: if it is drawn, take the map away.
    useEffect(() => {
        const element = box.current;
        if (!element || typeof MutationObserver === 'undefined') return;
        const check = () => { if (element.querySelector('.gm-err-container')) reportMapsRefused(); };
        const observer = new MutationObserver(check);
        observer.observe(element, { childList: true, subtree: true });
        check();
        return () => observer.disconnect();
    }, []);

    const onLoad = useCallback((loaded: google.maps.Map) => {
        setMap(loaded);
        frame(loaded, corners);
        // Only the shape present when the map opened is fitted; later corners do not move the map under his finger.
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const onUnmount = useCallback(() => setMap(null), []);

    useEffect(() => {
        if (map && frameShape) frame(map, corners);
        // On arriving at the result only, so the farmer can still move the map afterwards.
    }, [map, frameShape]); // eslint-disable-line react-hooks/exhaustive-deps

    // The first fix centres a map that has nothing else to show; walking, the map follows him out of view.
    useEffect(() => {
        if (!map || !position) return;
        const here = toLatLng(position);
        if (!placed.current) {
            placed.current = true;
            map.setCenter(here);
            map.setZoom(NEAR_ZOOM);
        } else if (follow && map.getBounds() && !map.getBounds()!.contains(here)) {
            map.panTo(here);
        }
    }, [map, position, follow]);

    useEffect(() => {
        if (!map || centreRequest === 0 || !position) return;
        map.panTo(toLatLng(position));
        map.setZoom(NEAR_ZOOM);
        // Only a new request moves the map, not every new fix.
    }, [map, centreRequest]); // eslint-disable-line react-hooks/exhaustive-deps

    const circle = window.google.maps.SymbolPath.CIRCLE;
    const ring = corners.map(p => ({ lat: p.lat, lng: p.lng }));

    return (
        <div ref={box} className="absolute inset-0">
            <GoogleMap
                mapContainerStyle={CONTAINER}
                center={firstCentre}
                zoom={NEAR_ZOOM}
                options={OPTIONS}
                onLoad={onLoad}
                onUnmount={onUnmount}
                onClick={event => { if (onTap && event.latLng) onTap({ lat: event.latLng.lat(), lng: event.latLng.lng() }); }}
            >
                {mode === 'edit' && <EditableShape start={corners} onEdited={onEdited} />}
                {mode !== 'edit' && ring.length >= 3 && <Polygon paths={ring} options={SHAPE} />}
                {mode === 'corners' && ring.length === 2 && (
                    <Polyline path={ring} options={{ strokeColor: '#ffffff', strokeWeight: 4, clickable: false, zIndex: 8 }} />
                )}
                {mode === 'corners' && ring.map((point, i) => (
                    <Marker
                        key={`corner-${i}`}
                        position={point}
                        clickable={false}
                        zIndex={12}
                        label={{ text: cornerLabel(i + 1), color: '#065f46', fontFamily: labelFont, fontSize: '13px', fontWeight: '800' }}
                        icon={{ path: circle, scale: 12, fillColor: '#ffffff', fillOpacity: 1, strokeColor: '#047857', strokeWeight: 3 }}
                    />
                ))}
                {position && (
                    <>
                        <Circle
                            center={toLatLng(position)}
                            radius={position.accuracyMeters}
                            options={{ fillColor: '#2563eb', fillOpacity: 0.12, strokeColor: '#2563eb', strokeOpacity: 0.5, strokeWeight: 1, clickable: false, zIndex: 5 }}
                        />
                        <Marker
                            position={toLatLng(position)}
                            clickable={false}
                            zIndex={20}
                            icon={{ path: circle, scale: 8, fillColor: '#2563eb', fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 3 }}
                        />
                    </>
                )}
            </GoogleMap>
        </div>
    );
};
