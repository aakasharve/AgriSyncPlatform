/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * The corners as a plain drawing, for when Google's map cannot be shown: numbered corners joined in order, and the blue
 * dot with its accuracy ring where the phone is. North is up. It is a drawing from the phone's own readings, not a map.
 *
 * R18 W9.3 (D-245, frames 5a and 5b): drawn on a squared sheet with north marked, never a blank or broken map; a corner
 * the phone read less well has an amber ring, as on the map.
 */
import React from 'react';
import { EARTH_RADIUS_METRES, type LatLng } from '../../../domain/plotBoundary/boundaryGeometry';
import type { PositionReading } from '../../../domain/plotBoundary/cornerReadings';
import { boundaryFont, boundaryWords, countText, type BoundaryLanguage } from './boundaryWords';
import { CORNER_RING, cornerTone } from './draftCorners';

const WIDTH = 320;
const HEIGHT = 240;
const PAD = 28;
/** A lone corner or a few steps still get a drawing this wide, in metres. */
const LEAST_SPAN_METRES = 20;
/** A phone this much further from the field than the field is big is left out, so the field does not shrink to a dot. */
const FAR_METRES = 300;

const METRES_PER_DEGREE = (Math.PI * EARTH_RADIUS_METRES) / 180;

interface Flat { x: number; y: number }

/** The sheet's squares, in screen pixels, whatever the drawing's scale. */
const SQUARE_PX = 24;
const SHEET: React.CSSProperties = {
    backgroundColor: '#F8FAF5',
    backgroundImage: 'linear-gradient(#E3E8DC 1px, transparent 1px), linear-gradient(90deg, #E3E8DC 1px, transparent 1px)',
    backgroundSize: `${SQUARE_PX}px ${SQUARE_PX}px`,
};

export interface OutlineSketchProps {
    corners: readonly (LatLng & { accuracyMeters?: number | null })[];
    /** Corners walked (their accuracy colours them); otherwise all are drawn alike. */
    walked?: boolean;
    position: PositionReading | null;
    lang: BoundaryLanguage;
}

export const OutlineSketch: React.FC<OutlineSketchProps> = ({ corners, walked = false, position, lang }) => {
    const words = boundaryWords(lang);
    const font = boundaryFont(lang);
    const origin = corners[0] ?? position;
    const flat = (p: LatLng): Flat => ({
        x: (p.lng - origin!.lng) * METRES_PER_DEGREE * Math.cos((origin!.lat * Math.PI) / 180),
        y: (p.lat - origin!.lat) * METRES_PER_DEGREE,
    });

    const ring = origin ? corners.map(flat) : [];
    let here = origin && position ? flat(position) : null;
    if (here && ring.length > 0) {
        const xs = ring.map(p => p.x);
        const ys = ring.map(p => p.y);
        const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        const midX = (Math.max(...xs) + Math.min(...xs)) / 2;
        const midY = (Math.max(...ys) + Math.min(...ys)) / 2;
        if (Math.hypot(here.x - midX, here.y - midY) > Math.max(FAR_METRES, span * 3)) here = null;
    }

    const all = here ? [...ring, here] : ring;
    const minX = all.length ? Math.min(...all.map(p => p.x)) : 0;
    const maxX = all.length ? Math.max(...all.map(p => p.x)) : 0;
    const minY = all.length ? Math.min(...all.map(p => p.y)) : 0;
    const maxY = all.length ? Math.max(...all.map(p => p.y)) : 0;
    const scale = Math.min(
        (WIDTH - 2 * PAD) / Math.max(maxX - minX, LEAST_SPAN_METRES),
        (HEIGHT - 2 * PAD) / Math.max(maxY - minY, LEAST_SPAN_METRES),
    );
    const screen = (p: Flat) => ({
        x: WIDTH / 2 + (p.x - (minX + maxX) / 2) * scale,
        y: HEIGHT / 2 - (p.y - (minY + maxY) / 2) * scale,
    });
    const points = ring.map(screen);
    const line = points.map(p => `${p.x},${p.y}`).join(' ');
    const dot = here ? screen(here) : null;

    const ringOf = (i: number): string => {
        const accuracy = corners[i]?.accuracyMeters;
        return walked && typeof accuracy === 'number' ? CORNER_RING[cornerTone({ accuracyMeters: accuracy }, true)] : CORNER_RING.good;
    };

    return (
        <div data-testid="boundary-sketch" className="absolute inset-0 overflow-hidden border-b border-stone-200" style={{ ...SHEET, fontFamily: font }}>
            <svg
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                preserveAspectRatio="xMidYMid meet"
                role="img"
                aria-label={words.sketchLabel}
                className="absolute inset-0 h-full w-full"
            >
                {points.length >= 3 && <polygon points={line} fill="#10B981" fillOpacity={0.25} stroke="#047857" strokeWidth={3} strokeLinejoin="round" />}
                {points.length === 2 && <polyline points={line} fill="none" stroke="#047857" strokeWidth={3} />}
                {dot && position && (
                    <g data-testid="boundary-sketch-me">
                        <circle cx={dot.x} cy={dot.y} r={Math.min(position.accuracyMeters * scale, HEIGHT / 2)} fill="#2563eb" fillOpacity={0.12} stroke="#2563eb" strokeOpacity={0.4} />
                        <circle cx={dot.x} cy={dot.y} r={7} fill="#2563eb" stroke="#ffffff" strokeWidth={3} />
                    </g>
                )}
                {points.map((p, i) => (
                    <g key={`corner-${i}`} data-testid="boundary-sketch-corner">
                        <circle cx={p.x} cy={p.y} r={11} fill="#ffffff" stroke={ringOf(i)} strokeWidth={2.5} />
                        <text x={p.x} y={p.y} textAnchor="middle" dominantBaseline="central" fontSize={12} fontWeight={800} fill="#065f46" fontFamily={font}>
                            {countText(i + 1, lang)}
                        </text>
                    </g>
                ))}
            </svg>
            <span className="absolute right-3 top-2.5 flex flex-col items-center text-[11.5px] font-extrabold leading-tight text-stone-600">
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 L19 20 L12 16 L5 20 Z" fill="#57534E" /></svg>
                {words.north}
            </span>
            {/* Low on the sheet, so it never covers his dot (drawn in the middle while there is no corner). */}
            {points.length === 0 && (
                <span className="absolute bottom-3 left-1/2 w-[220px] max-w-[80%] -translate-x-1/2 rounded-[14px] border border-dashed border-stone-400 bg-white px-3 py-2 text-center text-[13.5px] font-extrabold leading-snug text-stone-600">
                    {words.sketchEmpty}
                </span>
            )}
        </div>
    );
};
