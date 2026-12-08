/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (part 03, B6; the founder's final design, 28 Nov) — the saved screen's self-move:
 *   - it waits `waitMs` of real inactivity: 120 s since test-build repair 05 (founder 4 Dec 2026, `voiceTimeouts`), which replaced
 *     the 5-20 s reading time that moved the screen while he was still reading it;
 *   - the wait is not drawn on the phone;
 *   - when the wait runs out, a short note "आजच्या शेतीचा आढावा बघा" stays 2.4 s over the screen (the design's `.idlepop`), then
 *     `onClose` (the caller moves to पूर्ण शेतीचा आढावा).
 * Founder 8 Dec 2026: the bottom bar with its mic ("आणखी सांगा") is removed, so this draws nothing on the screen but that note.
 * The clock lives in THIS leaf (`useIdleClose`), so the screen above is never re-rendered by it. Its state is on a hidden mark's
 * `data-state` (running / paused / moving / off). When the caller turns the move off (`offReason`), there is no move at all.
 */
import React, { useEffect, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { logger } from '../../../../infrastructure/observability/Logger';
import { voiceFlowWords } from '../../../voice/flowV2/voiceFlowWords';
import { MOVE_NOTE_MS } from '../../../voice/voiceTimeouts';
import { SANS } from './savedBits';
import { useIdleClose } from './useIdleClose';

const SERIF = "'Noto Serif Devanagari', serif";
const SATHI = '/images/sathi/sathi-points-down-both.png';
/** The design's `fade` and `spop` for the note. */
const NOTE_CSS = '@keyframes vfNoteFade{0%{opacity:0}100%{opacity:1}}@keyframes vfNotePop{0%{transform:scale(.7);opacity:0}100%{transform:none;opacity:1}}';

export interface IdleCloseProps {
    rootRef: RefObject<HTMLElement | null>;
    /** How long the screen waits without any activity from him before it moves (`INACTIVITY_TIMEOUT_MS`). */
    waitMs: number;
    /** Why the clock is held now ('clip', 'product', 'day'); null = not held by the screen. */
    pauseReason: string | null;
    /** Polled: an overlay is open (the app's back stack). */
    overlayOpen?: () => boolean;
    /** Why there is no self-move at all; null = it moves by itself. */
    offReason: string | null;
    onClose: () => void;
}

/** The design's `.idlepop`: Sathi and "आजच्या शेतीचा आढावा बघा", over the whole screen, just before the move. */
const MoveNote: React.FC = () => {
    const W = voiceFlowWords(useOptionalLanguage()?.language);
    if (typeof document === 'undefined') return null;
    return createPortal(
        <>
            <style>{NOTE_CSS}</style>
            <div data-testid="vr2-move-note" role="status" className="fixed inset-0 z-[60] grid place-items-center bg-[rgba(250,250,247,0.78)] motion-safe:[animation:vfNoteFade_.25s_ease_both]"
                style={{ fontFamily: SANS }}>
                <div className="flex w-[280px] max-w-[86vw] flex-col items-center gap-2.5 rounded-[22px] border-2 border-[#9FD9B5] bg-white px-4 py-[18px] text-center shadow-[0_14px_34px_rgba(15,107,58,0.2)] motion-safe:[animation:vfNotePop_.4s_cubic-bezier(.3,1.6,.5,1)_both]">
                    <img src={SATHI} alt="" width={64} height={64} aria-hidden="true" className="h-16 w-16 rounded-full object-cover object-top" style={{ background: 'rgb(255,246,198)' }} />
                    <b className="text-[20px] font-bold leading-[1.35] text-[#1C1917]" style={{ fontFamily: SERIF }}>{W.movingToReview}</b>
                </div>
            </div>
        </>,
        document.body,
    );
};

export const IdleClose: React.FC<IdleCloseProps> = ({ rootRef, waitMs, pauseReason, overlayOpen, offReason, onClose }) => {
    const off = offReason !== null;
    const { paused, noting } = useIdleClose({ totalMs: waitMs, noteMs: MOVE_NOTE_MS, pauseReason, overlayOpen, disabled: off, onClose, rootRef });
    useEffect(() => {
        if (offReason) logger.info('voice_v2.saved.auto_close_off', { component: 'SavedScreen', action: 'idle_close_off', reason: offReason });
    }, [offReason]);
    return (
        <>
            {noting && !off && <MoveNote />}
            <span hidden data-testid="vr2-idle-clock" data-state={off ? 'off' : noting ? 'moving' : paused ? 'paused' : 'running'}
                data-wait-ms={off ? undefined : waitMs} />
        </>
    );
};

export default IdleClose;
