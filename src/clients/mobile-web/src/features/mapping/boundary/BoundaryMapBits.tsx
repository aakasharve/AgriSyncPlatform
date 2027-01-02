/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (Task W9.1, D-245; the approved boundary page, frames 2 and 4) - the few things that sit
 * ON the map while drawing or fixing a corner: live's three tools in a fixed place at the top (the old draggable toolbar
 * is not brought back), live's area card in एकर and गुंठे, and a one-line note. Shown only while Google's map is shown.
 */
import React from 'react';
import { Hand, Map as MapIcon, Move, PenLine } from 'lucide-react';
import type { PlotMapTool } from '../../../infrastructure/mapping/GooglePlotMap';
import { boundaryWords, type BoundaryLanguage } from './boundaryWords';

export const MapTools: React.FC<{
    lang: BoundaryLanguage;
    tool: PlotMapTool;
    /** कोपरा सरकवा needs a shape to drag: off below 3 corners. */
    moveOff: boolean;
    onPick: (tool: PlotMapTool) => void;
}> = ({ lang, tool, moveOff, onPick }) => {
    const words = boundaryWords(lang);
    const items: Array<{ key: PlotMapTool; label: string; icon: React.ReactNode; off?: boolean }> = [
        { key: 'pan', label: words.toolPan, icon: <Hand size={20} aria-hidden="true" /> },
        { key: 'add', label: words.toolAdd, icon: <PenLine size={20} aria-hidden="true" /> },
        { key: 'move', label: words.toolMove, icon: <Move size={20} aria-hidden="true" />, off: moveOff },
    ];
    return (
        <div className="absolute left-1/2 top-2.5 z-10 flex -translate-x-1/2 gap-1 rounded-[20px] bg-white p-1 shadow-[0_10px_24px_-10px_rgba(0,0,0,0.55)]">
            {items.map(item => {
                const on = item.key === tool;
                return (
                    <button key={item.key} type="button" onClick={() => onPick(item.key)} disabled={item.off} aria-pressed={on}
                        data-testid={`boundary-tool-${item.key}`}
                        className={`flex min-h-[54px] w-[84px] flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 py-1 text-center text-[12px] font-extrabold leading-tight disabled:opacity-40 ${
                            on ? 'bg-emerald-700 text-white' : 'text-stone-700'}`}>
                        {item.icon}<span>{item.label}</span>
                    </button>
                );
            })}
        </div>
    );
};

/** Live's area card, on the map: changes with every corner. Only drawn once there is a shape (never a 0). */
export const MapAreaCard: React.FC<{ lang: BoundaryLanguage; acres: number }> = ({ lang, acres }) => {
    const words = boundaryWords(lang);
    return (
        <div data-testid="boundary-map-area" aria-live="polite"
            className="absolute bottom-2.5 right-2.5 z-10 flex items-center gap-2 rounded-2xl bg-white py-1.5 pl-2 pr-3 shadow-[0_8px_18px_-8px_rgba(0,0,0,0.6)]">
            <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[11px] bg-emerald-50 text-emerald-700"><MapIcon size={18} aria-hidden="true" /></span>
            <span className="leading-snug">
                <small className="block text-[11.5px] font-extrabold text-stone-500">{words.areaLabel}</small>
                <b className="block text-[17px] font-extrabold text-stone-900">{words.acresOnly(acres)}</b>
                <span className="block text-[12.5px] font-extrabold text-emerald-700">{words.gunthaOnly(acres)}</span>
            </span>
        </div>
    );
};

/** One short line on top of the map (fixing a walked corner: "कोपरा बोटाने धरून सरकवा"). */
export const MapLabel: React.FC<{ text: string }> = ({ text }) => (
    <span data-testid="boundary-map-label"
        className="absolute left-1/2 top-2.5 z-10 max-w-[90%] -translate-x-1/2 rounded-full bg-stone-900/85 px-3 py-1 text-center text-[12.5px] font-extrabold leading-snug text-white">
        {text}
    </span>
);
