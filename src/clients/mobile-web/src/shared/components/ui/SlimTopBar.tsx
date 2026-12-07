/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026): the "sliding bar". Once the top menu has slid
 * away, this thin bar keeps the open farm's name on the glass; a tap or a pull downwards brings the whole menu back.
 */
import React from 'react';
import { ChevronDown } from 'lucide-react';

const PULL_PX = 12;

export const SlimTopBar: React.FC<{
    visible: boolean;
    title: string;
    colour: string;
    menuWord: string;
    onShow: () => void;
}> = ({ visible, title, colour, menuWord, onShow }) => {
    const startY = React.useRef<number | null>(null);

    return (
        <button
            type="button"
            data-testid="slim-top-bar"
            aria-hidden={!visible}
            tabIndex={visible ? 0 : -1}
            onClick={onShow}
            onPointerDown={e => { startY.current = e.clientY; }}
            onPointerMove={e => {
                if (startY.current !== null && e.clientY - startY.current > PULL_PX) {
                    startY.current = null;
                    onShow();
                }
            }}
            onPointerUp={() => { startY.current = null; }}
            className={`absolute inset-x-0 top-0 z-[51] flex h-10 touch-none items-center gap-2 rounded-b-2xl bg-white/95 px-4 shadow-[0_6px_16px_-10px_rgba(28,25,23,0.45)] backdrop-blur transition-transform duration-200 ${visible ? 'translate-y-0' : 'pointer-events-none -translate-y-[120%]'}`}
        >
            <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colour }} />
            <span className="min-w-0 flex-1 truncate text-left text-[15px] font-extrabold text-stone-800">{title}</span>
            <span className="flex shrink-0 items-center gap-0.5 text-[13px] font-extrabold text-emerald-800">
                {menuWord}
                <ChevronDown size={16} aria-hidden="true" />
            </span>
            <span aria-hidden="true" className="absolute inset-x-0 bottom-1 mx-auto h-1 w-9 rounded-full bg-stone-300" />
        </button>
    );
};
