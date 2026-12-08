/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026) — THE mic: the log screen's own drawing, used by every screen
 * (`MicIcon.oneDrawing.test` fails a screen that brings in or draws another). It takes the same props the old icon set took, so a
 * place only changes where it imports from.
 */
import React from 'react';

/** The log screen's mic circle: green while it waits, red while it listens. Every round "press and speak" button wears it. */
export const MIC_ORB_IDLE = 'bg-[radial-gradient(circle_at_35%_30%,#3ccf78,#0F6B3A)] shadow-[0_10px_24px_rgba(15,107,58,0.4)]';
export const MIC_ORB_LIVE = 'bg-[radial-gradient(circle_at_35%_30%,#ff6b6b,#c81e1e)] shadow-[0_10px_24px_rgba(200,30,30,0.35)]';

export interface MicIconProps extends Omit<React.SVGProps<SVGSVGElement>, 'ref'> {
    size?: number | string;
}

export const Mic: React.FC<MicIconProps> = ({ size = 24, strokeWidth = 2, ...rest }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
);

export default Mic;
