/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - repair R3, lane S1 (V3-D, approved by the founder on 27 Nov 2026); changed by
 * spec r14-test-build-review-repair-plan-2026-12-14 - R17 lane L1, the founder's farm switch "E" (17 Dec 2026).
 *
 * FarmSwitchNote - THE SEAL. After a switch, a round seal in the NEW farm's colour, like a stamp: "तुम्ही इथे", his role there in big
 * letters, the farm's name (the prototype's E seal). It replaces the 1.8 s "आता: ‹शेत›" note.
 *  - It stays 2.4 s when his role changed and 1.6 s when it did not (`farmSwitchMoment.ts`: the farms screen notes the role and whether
 *    it changed). The header still owns the mount and keeps it at most FARM_SWITCH_NOTE_MS = 2.4 s, so this component ends the shorter
 *    time itself. (Its timer is set before the header's, so at 2.4 s it goes first and gives the focus back.)
 *  - A tap anywhere (or Escape) puts it away sooner.
 *  - When it goes, the focus is back on the role line under the board.
 *  - Under "reduce motion" nothing moves (`farmSwitch.css`).
 *  - A farm the farms screen left no note for: "तुम्ही इथे" and the farm only, for 1.6 s; never a guessed role.
 * It is drawn on `document.body`: the header is sticky and blurred (`backdrop-filter`), which makes it the box a fixed child is placed
 * in, so a layer drawn inside it would sit inside the header instead of over the screen.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import type { FarmColour } from './farmColour';
import { relationshipCopy, toRelationshipLanguage } from '../../relationships/relationshipCopy';
import { focusRoleLine, lastSwitchMoment, sealMs, SEAL_MS_ROLE_CHANGED } from './farmSwitchMoment';
import './farmSwitch.css';

/** The longest the seal may stay (2.4 s, when the role changed); the header unmounts it after this. */
export const FARM_SWITCH_NOTE_MS = SEAL_MS_ROLE_CHANGED;

const DEVANAGARI = /[ऀ-ॿ]/;
/** The project font rule: Marathi body text in Noto Sans Devanagari, English in DM Sans; a Marathi name (a heading) in the serif. */
const bodyFont = (language: string | null | undefined): React.CSSProperties => (
    toRelationshipLanguage(language) === 'en'
        ? { fontFamily: "'DM Sans', sans-serif" }
        : { fontFamily: "'Noto Sans Devanagari', sans-serif" }
);
const nameFont = (name: string): React.CSSProperties => (
    DEVANAGARI.test(name) ? { fontFamily: "'Noto Serif Devanagari', serif" } : { fontFamily: "'DM Sans', sans-serif" }
);

export interface FarmSwitchNoteProps {
    /** The farm just opened. */
    farmName: string;
    /** That farm's colour. */
    colour: FarmColour;
    language: string | null | undefined;
}

export const FarmSwitchNote: React.FC<FarmSwitchNoteProps> = ({ farmName, colour, language }) => {
    const moment = lastSwitchMoment();
    const known = moment && moment.name === farmName ? moment : null;
    const role = known?.role ?? null;
    const ms = sealMs(!!known?.roleChanged);
    // A new switch (a new farm, or a new note for the same farm) shows the seal again, with its own time.
    const showKey = `${farmName}\u0000${known?.seq ?? 0}`;
    const [goneKey, setGoneKey] = React.useState<string | null>(null);
    const gone = goneKey === showKey;

    const putAway = React.useCallback(() => {
        setGoneKey(showKey);
        focusRoleLine();
    }, [showKey]);

    React.useEffect(() => {
        if (gone) return undefined;
        const id = window.setTimeout(putAway, ms);
        const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') putAway(); };
        window.addEventListener('keydown', onKey);
        return () => { window.clearTimeout(id); window.removeEventListener('keydown', onKey); };
    }, [gone, putAway, ms]);

    if (gone || typeof document === 'undefined') return null;
    const copy = relationshipCopy(language);
    return createPortal(
        <div
            role="status"
            aria-live="polite"
            data-testid="farm-switch-seal"
            onClick={putAway}
            className="farm-seal-veil fixed inset-0 z-[90] grid place-items-center px-6"
            style={{ background: 'rgba(250,250,249,.8)', '--seal-ms': `${ms}ms` } as React.CSSProperties}
        >
            <div
                data-testid="farm-switch-seal-disc"
                className="farm-seal flex h-[236px] w-[236px] flex-col items-center justify-center gap-1 rounded-full px-6 text-center"
                style={{
                    background: colour.ink,
                    color: '#FFFFFF',
                    // a white ring, then the board's brass ring, then a soft drop shadow: the prototype's stamp
                    boxShadow: '0 0 0 6px #FFFFFF, 0 0 0 9px #D9B45B, 0 24px 40px -16px rgba(0,0,0,.5)',
                    ...bodyFont(language),
                }}
            >
                <span className="text-[15px] font-bold leading-[1.3] opacity-[.92]">{copy.here.label}</span>
                {role && (
                    <span data-testid="farm-switch-seal-role" className="text-[40px] font-black leading-[1.1]">{role}</span>
                )}
                <span
                    data-testid="farm-switch-seal-farm"
                    className="max-w-[180px] text-balance text-[15px] font-bold leading-[1.3] opacity-95 [overflow-wrap:anywhere]"
                    style={nameFont(farmName)}
                >
                    {farmName}
                </span>
            </div>
        </div>,
        document.body,
    );
};
