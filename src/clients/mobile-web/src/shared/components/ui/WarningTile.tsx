/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - top area look "D" (founder, 7 Dec 2026): one white button inside the
 * red box under the three big buttons — a big count, what it counts, and one small line. Words may wrap, never cut.
 */
import React from 'react';

export interface WarningTileProps {
    /** Already in the reader's digits. */
    count: string;
    title: string;
    hint: string;
    /** The count's deep colour. */
    ink: string;
    onClick: () => void;
    'data-testid'?: string;
}

export const WarningTile: React.FC<WarningTileProps> = ({ count, title, hint, ink, onClick, 'data-testid': testId }) => (
    <button type="button" onClick={onClick} data-testid={testId}
        className="flex min-h-[52px] min-w-0 flex-1 items-center justify-center gap-[9px] rounded-[9px] bg-white px-1.5 py-1 text-left">
        <span className="text-[30px] font-black leading-none" style={{ color: ink }}>{count}</span>
        <span className="flex min-w-0 flex-col leading-[1.35]">
            <span className="text-[13px] font-extrabold text-stone-900">{title}</span>
            <span className="text-[11px] font-bold text-stone-600">{hint}</span>
        </span>
    </button>
);
