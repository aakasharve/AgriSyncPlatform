/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (founder 4 Dec 2026): said on the recording screen at
 * once when sound stops reaching us (or may have). What was captured is kept; he chooses: send only this (the same stop as the red
 * button), or cancel it and say it again (his choice, so his words may go). Nothing here stops anything by itself.
 *
 * No live region: if the microphone comes back, a screen reader talking over him would be recorded.
 */
import React, { useEffect } from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { hapticFeedback } from '../../../../shared/utils/haptics';
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import type { CaptureState } from './captureWatch';
import { captureWords, formatClock } from './recorderWords';

const SANS = "'Noto Sans Devanagari', sans-serif";

/** Which of the three things happened; null = nothing to say. */
export const captureKind = (c: CaptureState | undefined): 'lost' | 'cut' | 'maybe' | null =>
    (!c ? null : c.lost ? 'lost' : c.cut ? 'cut' : c.maybeCut ? 'maybe' : null);

export const CaptureWarning: React.FC<{ capture: CaptureState | undefined; seconds: number; onSend: () => void; onAgain?: () => void }> = ({ capture, seconds, onSend, onAgain }) => {
    const language = useOptionalLanguage()?.language;
    const words = captureWords(language);
    const kind = captureKind(capture);
    useEffect(() => { if (kind) hapticFeedback.warning(); }, [kind]);
    if (!capture || !kind) return null;
    const title = kind === 'lost' ? words.lostTitle : kind === 'cut' ? words.cutTitle : words.hiddenTitle;
    const body = kind === 'lost' ? (capture.dead ? words.deadBody : words.lostBody) : kind === 'cut' ? words.cutBody : words.hiddenBody;
    return (
        <div data-testid="mic-capture-warning" data-kind={kind} data-mic-safe
            className="pointer-events-auto relative mb-2 w-full rounded-2xl border-2 border-red-500 bg-red-50 px-3 py-2.5 text-center shadow-[0_10px_26px_rgba(190,18,60,0.22)]" style={{ fontFamily: SANS }}>
            <p className="m-0 text-[20px] font-extrabold leading-snug text-red-800" data-testid="mic-capture-title">{title}</p>
            <p className="m-0 text-[14.5px] font-bold leading-snug text-stone-900">{body}</p>
            <p className="m-0 text-[13px] font-bold leading-snug text-stone-700" data-testid="mic-capture-kept">
                {words.kept(digitsFor(formatClock(seconds), language))}{kind === 'lost' ? ` ${words.clockStopped}.` : ''}
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <button type="button" onClick={onSend} data-testid="mic-capture-send"
                    className="min-h-[48px] rounded-full bg-red-600 px-4 text-[15px] font-extrabold text-white active:scale-95">{words.send}</button>
                {onAgain && (
                    <button type="button" onClick={onAgain} data-testid="mic-capture-again"
                        className="min-h-[48px] rounded-full border-2 border-stone-400 bg-white px-4 text-[15px] font-extrabold text-stone-800 active:scale-95">{words.again}</button>
                )}
            </div>
        </div>
    );
};

export default CaptureWarning;
