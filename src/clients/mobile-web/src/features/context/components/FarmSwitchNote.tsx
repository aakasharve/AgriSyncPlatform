/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - repair R3, lane S1 (V3-D, approved by the founder on 27 Nov 2026).
 *
 * FarmSwitchNote - after a switch, "आता: ‹शेत›" in the NEW farm's colour, for about 1.8 s (the header owns the timer). It is drawn
 * on `document.body`: the header is sticky and blurred (`backdrop-filter`), which makes it the box a fixed child is placed in, so
 * a note drawn inside it would sit inside the header instead of above the bottom bar.
 * (The "तुम्ही इथे" card that lived beside it was removed on 7 Dec 2026: the role line is on the nameboard.)
 */
import React from 'react';
import { createPortal } from 'react-dom';
import type { FarmColour } from './farmColour';
import { relationshipCopy, toRelationshipLanguage } from '../../relationships/relationshipCopy';
import { BOTTOM_BAR_CLEARANCE } from '../../../shared/utils/bottomBar';

/** How long the "आता: ‹शेत›" note stays (the design's 1.8 s). */
export const FARM_SWITCH_NOTE_MS = 1800;

/** The project font rule: Marathi body text in Noto Sans Devanagari, English in DM Sans. */
const fontFor = (language: string | null | undefined): React.CSSProperties => (
    toRelationshipLanguage(language) === 'en'
        ? { fontFamily: "'DM Sans', sans-serif" }
        : { fontFamily: "'Noto Sans Devanagari', sans-serif" }
);

export interface FarmSwitchNoteProps {
    /** The farm just opened. */
    farmName: string;
    /** That farm's colour. */
    colour: FarmColour;
    language: string | null | undefined;
}

export const FarmSwitchNote: React.FC<FarmSwitchNoteProps> = ({ farmName, colour, language }) => {
    if (typeof document === 'undefined') return null;
    return createPortal(
        <div
            role="status"
            aria-live="polite"
            data-testid="farm-switch-note"
            className="pointer-events-none fixed left-1/2 z-[90] max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-full px-3.5 py-2 text-center text-[14px] font-bold shadow-[0_8px_20px_rgba(0,0,0,0.3)]"
            // FOOT-1: a floating layer sits at the bottom bar's room, never behind the bar or its raised centre button.
            style={{
                bottom: BOTTOM_BAR_CLEARANCE,
                background: colour.ink,
                color: '#FFFFFF',
                ...fontFor(language),
            }}
        >
            {relationshipCopy(language).here.now(farmName)}
        </div>,
        document.body,
    );
};
