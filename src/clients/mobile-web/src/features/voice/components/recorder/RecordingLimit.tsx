/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — test-build repair 03 (founder 4 Dec 2026): the one hard length limit of a
 * recording (`AUTO_STOP_SEC`) is never a silent stop. For its whole last minute a clear card stands by the red stop with the seconds
 * left, with one buzz when it appears and one at the last ten seconds; and when the limit is what ended the recording, the screen
 * after stop says so (`recordingLimitJustEnded`).
 *
 * No live region: a screen reader talking over an open microphone would be recorded (the silence help's own rule).
 */
import React, { useEffect } from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { hapticFeedback } from '../../../../shared/utils/haptics';
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import { logger } from '../../../../infrastructure/observability/Logger';
import { AUTO_STOP_SEC, AUTO_STOP_WARN_SEC, autoStoppingIn, limitWords } from './recorderWords';

const SANS = "'Noto Sans Devanagari', sans-serif";
/** The second buzz: this many seconds before the end. */
const LAST_CALL_SEC = 10;

export const RecordingLimitWarning: React.FC<{ seconds: number }> = ({ seconds }) => {
    const language = useOptionalLanguage()?.language;
    const words = limitWords(language);
    const near = seconds >= AUTO_STOP_WARN_SEC;
    const lastCall = seconds >= AUTO_STOP_SEC - LAST_CALL_SEC;
    useEffect(() => {
        if (!near) return;
        hapticFeedback.medium();
        logger.info('voice_v2.mic.limit_warning', { limitSec: AUTO_STOP_SEC });
    }, [near]);
    useEffect(() => { if (lastCall) hapticFeedback.medium(); }, [lastCall]);
    if (!near) return null;
    return (
        <div data-testid="mic-limit-warning" className="mb-2 w-full rounded-2xl border-2 border-amber-400 bg-amber-50 px-3 py-2 text-center" style={{ fontFamily: SANS }}>
            <p className="m-0 text-[14px] font-extrabold leading-snug text-amber-900">{words.near}</p>
            <p className="m-0 text-[19px] font-extrabold leading-snug text-amber-800" data-testid="mic-auto-stop">{digitsFor(autoStoppingIn(Math.max(0, AUTO_STOP_SEC - seconds), language), language)}</p>
            <p className="m-0 text-[13px] font-bold leading-snug text-amber-900">{words.sayRest}</p>
        </div>
    );
};

let endedByLimitAt = 0;
/** The limit (not he) is ending this recording. */
export const noteRecordingLimitEnded = (now: number = Date.now()): void => {
    endedByLimitAt = now;
    hapticFeedback.warning();
    logger.info('voice_v2.mic.limit_stop', { limitSec: AUTO_STOP_SEC });
};
/** A new recording begins: the last one's ending is no longer news. */
export const forgetRecordingLimitEnd = (): void => { endedByLimitAt = 0; };
/** True when the limit ended a recording within the last `withinMs`: the screen after stop says so. */
export const recordingLimitJustEnded = (withinMs = 15_000, now: number = Date.now()): boolean => endedByLimitAt > 0 && now - endedByLimitAt <= withinMs;
