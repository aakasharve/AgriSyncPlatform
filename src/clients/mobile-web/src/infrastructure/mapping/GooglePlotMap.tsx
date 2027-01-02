/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * Google's map, drawing only what it is given: the corners (numbered), the shape, and where the phone is now (blue dot
 * with the accuracy circle). No buttons and no measuring - the boundary screen owns those, so they never sit on top of
 * each other and they work without this map. Render it only once `usePlotMapStatus` says 'ready'.
 *
 * R18 W9 (D-245): the drawing tool in hand (`tool`): 'pan' = the map only moves; 'add' = a tap drops a corner; 'move' = the
 * shape's corners can be dragged (and one added in the middle of a side). A walked corner fixed on the map keeps its old
 * place as a dashed ring with the one word the screen gives it ("आधी इथे होता").
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Circle, GoogleMap, Marker, OverlayViewF, Polygon, Polyline } from '@react-google-maps/api';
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

/** The drawing tool in hand. Without one the map works as `mode` says (today's behaviour). */
export type PlotMapTool = 'pan' | 'add' | 'move';

/** A walked corner moved on the map: where the phone had put it, where it is now, and its number. */
export interface MovedCornerMark {
    from: LatLng;
    to: LatLng;
    label: string;
}

export interface GooglePlotMapProps {
    corners: readonly LatLng[];
    mode: PlotMapMode;
    tool?: PlotMapTool;
    /** The ring colour of each numbered corner (default green). */
    cornerColour?: (index: number) => string;
    /** Old places of corners moved on the map, drawn as dashed rings with `oldPlaceLabel` beside them. */
    movedCorners?: readonly MovedCornerMark[];
    oldPlaceLabel?: string;
    /** A new value redraws the draggable shape from `corners` (after its corners were put back). */
    editKey?: number;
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
const CORNER_GREEN = '#047857';
/** Dashes along a line: Google draws no dashed stroke, so a short mark is repeated along an invisible one. */
const DASHED_LINE: google.maps.PolylineOptions = {
    strokeOpacity: 0,
    clickable: false,
    zIndex: 9,
    icons: [{ icon: { path: 'M 0,-1 0,1', strokeColor: '#ffffff', strokeOpacity: 1, scale: 2 }, offset: '0', repeat: '8px' }],
};
const RING_PX = 26;
const ringOffset = () => ({ x: -RING_PX / 2, y: -RING_PX / 2 });

/** Where a moved corner was: a dashed white ring with its number, and the word beside it. */
const OldPlace: React.FC<{ mark: MovedCornerMark; word: string; font: string }> = ({ mark, word, font }) => (
    <OverlayViewF position={mark.from} mapPaneName="overlayLayer" getPixelPositionOffset={ringOffset}>
        <div className="pointer-events-none relative" style={{ width: RING_PX, height: RING_PX, fontFamily: font }}>
            <span className="grid h-full w-full place-items-center rounded-full border-[2.5px] border-dashed border-white text-[12px] font-extrabold text-white">
                {mark.label}
            </span>
            {word && (
                <span className="absolute right-full top-1/2 mr-1.5 -translate-y-1/2 whitespace-nowrap rounded-full bg-stone-900/85 px-2.5 py-0.5 text-[12px] font-extrabold leading-snug text-white">
                    {word}
                </span>
            )}
        </div>
    </OverlayViewF>
);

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
    corners, mode, tool, cornerColour, movedCorners = [], oldPlaceLabel = '', editKey = 0,
    position, follow, frameShape, centreRequest, cornerLabel, labelFont, onTap, onEdited,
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
    const editing = tool ? tool === 'move' : mode === 'edit';
    const tapping = !tool || tool === 'add';

    return (
        <div ref={box} className="absolute inset-0">
            <GoogleMap
                mapContainerStyle={CONTAINER}
                center={firstCentre}
                zoom={NEAR_ZOOM}
                options={OPTIONS}
                onLoad={onLoad}
                onUnmount={onUnmount}
                onClick={event => { if (tapping && onTap && event.latLng) onTap({ lat: event.latLng.lat(), lng: event.latLng.lng() }); }}
            >
                {editing && <EditableShape key={editKey} start={corners} onEdited={onEdited} />}
                {!editing && ring.length >= 3 && <Polygon paths={ring} options={SHAPE} />}
                {!editing && mode === 'corners' && ring.length === 2 && (
                    <Polyline path={ring} options={{ strokeColor: '#ffffff', strokeWeight: 4, clickable: false, zIndex: 8 }} />
                )}
                {movedCorners.map(mark => (
                    <React.Fragment key={`moved-${mark.label}`}>
                        <Polyline path={[mark.from, mark.to]} options={DASHED_LINE} />
                        <OldPlace mark={mark} word={oldPlaceLabel} font={labelFont} />
                    </React.Fragment>
                ))}
                {!editing && mode === 'corners' && ring.map((point, i) => (
                    <Marker
                        key={`corner-${i}`}
                        position={point}
                        clickable={false}
                        zIndex={12}
                        label={{ text: cornerLabel(i + 1), color: '#065f46', fontFamily: labelFont, fontSize: '13px', fontWeight: '800' }}
                        icon={{ path: circle, scale: 12, fillColor: '#ffffff', fillOpacity: 1, strokeColor: cornerColour?.(i) ?? CORNER_GREEN, strokeWeight: 3 }}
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
