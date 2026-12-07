/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * The corners as a plain drawing, for when Google's map cannot be shown: numbered corners joined in order, and the blue
 * dot with its accuracy ring where the phone is. North is up. It is a drawing from the phone's own readings, not a map.
 */
import React from 'react';
import { EARTH_RADIUS_METRES, type LatLng } from '../../../domain/plotBoundary/boundaryGeometry';
import type { PositionReading } from '../../../domain/plotBoundary/cornerReadings';
import { boundaryFont, boundaryWords, countText, type BoundaryLanguage } from './boundaryWords';

const WIDTH = 320;
const HEIGHT = 240;
const PAD = 28;
/** A lone corner or a few steps still get a drawing this wide, in metres. */
const LEAST_SPAN_METRES = 20;
/** A phone this much further from the field than the field is big is left out, so the field does not shrink to a dot. */
const FAR_METRES = 300;

const METRES_PER_DEGREE = (Math.PI * EARTH_RADIUS_METRES) / 180;

interface Flat { x: number; y: number }

export interface OutlineSketchProps {
    corners: readonly LatLng[];
    position: PositionReading | null;
    lang: BoundaryLanguage;
}

export const OutlineSketch: React.FC<OutlineSketchProps> = ({ corners, position, lang }) => {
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

    return (
        <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label={words.sketchLabel}
            data-testid="boundary-sketch"
            className="absolute inset-0 h-full w-full bg-emerald-50"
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
                    <circle cx={p.x} cy={p.y} r={11} fill="#ffffff" stroke="#047857" strokeWidth={2.5} />
                    <text x={p.x} y={p.y} textAnchor="middle" dominantBaseline="central" fontSize={12} fontWeight={800} fill="#065f46" fontFamily={font}>
                        {countText(i + 1, lang)}
                    </text>
                </g>
            ))}
            {points.length === 0 && (
                <text x={WIDTH / 2} y={HEIGHT - 22} textAnchor="middle" fontSize={13} fontWeight={700} fill="#57534e" fontFamily={font}>
                    {words.sketchEmpty}
                </text>
            )}
            <g fill="#57534e" fontFamily={font} fontSize={11} fontWeight={800}>
                <path d="M 18 24 L 23 12 L 28 24 Z" />
                <text x={23} y={38} textAnchor="middle">{words.north}</text>
            </g>
        </svg>
    );
};
