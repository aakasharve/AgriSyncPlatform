/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — the approved drawing's small "जतन झालं ✓" in the top right
 * (result-v12-final, screen 4, `.svpill`). Shown ONLY once the thing is really written on this phone: on the waiting
 * screen (`RingWaitScreen`), and on the mic page when what he said or typed was kept for later instead of understood.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { voiceFlowWords } from '../../../voice/flowV2/voiceFlowWords';
import { useVoiceLayerTopRight } from './VoiceLayer';

const SANS = "'Noto Sans Devanagari', sans-serif";
const PILL_CSS = '@keyframes rwPill{0%{transform:scale(.4);opacity:0}100%{transform:none;opacity:1}}';

/** The design's `.svpill`. */
export const SavedMark: React.FC<{ title: string; testId?: string }> = ({ title, testId = 'ring-wait-saved' }) => (
    <>
        <style>{PILL_CSS}</style>
        <span className="inline-flex items-center gap-[5px] whitespace-nowrap rounded-full border-[1.5px] border-[#9FD9B5] bg-[#E9F8EE] px-2.5 py-1 text-[12.5px] font-extrabold text-[#0F6B3A] motion-safe:[animation:rwPill_.45s_cubic-bezier(.3,1.6,.5,1)_both]"
            data-testid={testId} style={{ fontFamily: SANS }}>
            <i className="grid h-4 w-4 place-items-center rounded-full bg-[#1E9E5A]" aria-hidden="true">
                <svg viewBox="0 0 16 16" width="10" height="10">
                    <path d="M3.5 8.4l3 3L12.5 5" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            </i>
            {title}
        </span>
    </>
);

/**
 * The same mark on the mic page, beside the calm "kept" note: in the voice layer's top row (where the drawing has it);
 * with no such row, at the right above the note. PROPOSED: the drawing shows it on the waiting screen only.
 */
export const KeptSavedMark: React.FC = () => {
    const language = useOptionalLanguage()?.language;
    const topRight = useVoiceLayerTopRight();
    const mark = <SavedMark title={`${voiceFlowWords(language).savedTitle} ✓`} testId="mic-kept-saved" />;
    if (topRight === undefined) return <div className="mt-3 flex w-full justify-end">{mark}</div>;
    return topRight ? createPortal(mark, topRight) : null;
};
