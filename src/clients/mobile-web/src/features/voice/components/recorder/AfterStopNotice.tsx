/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair rounds 1-2 (founder 4 Dec 2026): on the screens after Stop,
 * what he must know about the recording just handed on: the length limit ended it, and / or sound was missing from it. Drawn only
 * when true (`recordingEndings`); nothing otherwise.
 */
import React from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { ENDING_FRESH_MS, useRecordingEnding, type CutKind } from './recordingEndings';
import { captureWords, limitWords } from './recorderWords';

const SANS = "'Noto Sans Devanagari', sans-serif";

const Notice: React.FC<{ byLimit: boolean; cut: CutKind | null; className: string }> = ({ byLimit, cut, className }) => {
    const language = useOptionalLanguage()?.language;
    const words = captureWords(language);
    return (
        <div data-testid="after-stop-notice" className={`flex w-full flex-col gap-2 ${className}`} style={{ fontFamily: SANS }}>
            {byLimit && (
                <p className="m-0 w-full rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2 text-center text-[14px] font-bold leading-snug text-amber-900" data-testid="ring-wait-limit">
                    {limitWords(language).reached}
                </p>
            )}
            {cut && (
                <p role="status" className="m-0 w-full rounded-2xl border-2 border-red-400 bg-red-50 px-3 py-2 text-center text-[14.5px] font-extrabold leading-snug text-red-900" data-testid="after-stop-cut" data-cut={cut}>
                    {cut === 'certain' ? words.sentCut : words.sentMaybeCut}
                </p>
            )}
        </div>
    );
};

export const AfterStopNotice: React.FC<{ className?: string }> = ({ className = '' }) => {
    const ending = useRecordingEnding();
    const now = Date.now();
    const byLimit = ending.limitAt > 0 && now - ending.limitAt <= ENDING_FRESH_MS;
    const cut = ending.cut !== null && now - ending.cutAt <= ENDING_FRESH_MS ? ending.cut : null;
    return byLimit || cut ? <Notice byLimit={byLimit} cut={cut} className={className} /> : null;
};

export default AfterStopNotice;
