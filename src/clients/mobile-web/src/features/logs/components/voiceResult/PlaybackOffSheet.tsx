/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B7; founder round 1, answer 5 = C, D-220) — "playback off" explained at
 * the moment he tries to play, never as a prompt on Home. Opened from the note that stands where ▶ would be (`playbackSwitch.tsx`).
 *
 * The approved picture (decisions page, Decision 5, option C): the words and two buttons.
 *   - "चालू करा" asks to turn keeping ON exactly as the switch does: it raises `turnOnRequest` on `VoiceRetainedConsentToggleView`
 *     (the pattern of `VoiceDiaryPage.tsx`), whose own first-grant confirmation opens. The write and that step stay in the switch;
 *     nothing is saved until he agrees there, so there is never a silent flip.
 *   - "नको" closes the sheet and changes nothing.
 * The consent is read only once the sheet is open (never on Home, never for a screen he only looks at).
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { useBackDismiss } from '../../../../core/navigation/useBackDismiss';
import { VoiceRetainedConsentToggleView } from '../../../consent/VoiceRetainedConsentToggle';
import { useFullHistoryJournalConsent } from '../../../voiceDiary/hooks/useFullHistoryJournalConsent';

const WORDS = {
    mr: {
        line: 'आवाज जपून ठेवणं बंद आहे. चालू केलं तर पुढच्या नोंदी ऐकता येतील.', // APPROVED (R14 decisions page, Decision 5 = C)
        on: 'चालू करा', // APPROVED
        no: 'नको', // APPROVED
    },
    en: {
        line: 'Keeping your voice is off. Turn it on to listen to your next recordings.', // PROPOSED (English twin)
        on: 'Turn on', // PROPOSED (English twin)
        no: 'Not now', // PROPOSED (English twin)
    },
} as const;

const SANS_MR = "'Noto Sans Devanagari', sans-serif";
const SANS_EN = "'DM Sans', sans-serif";

export interface PlaybackOffSheetProps {
    open: boolean;
    onClose: () => void;
}

export const PlaybackOffSheet: React.FC<PlaybackOffSheetProps> = ({ open, onClose }) => {
    if (!open || typeof document === 'undefined') return null;
    return createPortal(<OpenSheet onClose={onClose} />, document.body);
};

const OpenSheet: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const language = useOptionalLanguage()?.language === 'en' ? 'en' : 'mr';
    const w = WORDS[language];
    const consent = useFullHistoryJournalConsent();
    const [turnOnRequest, setTurnOnRequest] = useState(0);
    useBackDismiss(true, onClose);

    // Keeping is ON (he agreed in the switch's confirmation, or the server says it already was): nothing left to explain.
    const nowOn = consent.known && consent.granted;
    useEffect(() => {
        if (nowOn) onClose();
    }, [nowOn, onClose]);

    return (
        <>
            <div className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/40 sm:items-center" onClick={onClose}>
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="playback-off-words"
                    data-testid="playback-off-sheet"
                    className="w-full max-w-md rounded-t-3xl bg-white px-5 pb-6 pt-5 shadow-2xl sm:rounded-3xl"
                    style={{ fontFamily: language === 'en' ? SANS_EN : SANS_MR }}
                    onClick={e => e.stopPropagation()}
                >
                    <p id="playback-off-words" data-testid="playback-off-words" className="m-0 text-[17px] font-bold leading-snug text-stone-900">
                        {w.line}
                    </p>
                    <div className="mt-5 grid grid-cols-2 gap-2">
                        <button
                            type="button"
                            onClick={() => setTurnOnRequest(n => n + 1)}
                            disabled={!consent.loaded}
                            data-testid="playback-off-turn-on"
                            className="min-h-[48px] rounded-full bg-emerald-700 px-4 text-[16px] font-extrabold text-white disabled:opacity-60"
                        >
                            {w.on}
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            data-testid="playback-off-no"
                            className="min-h-[48px] rounded-full border border-stone-300 bg-white px-4 text-[16px] font-extrabold text-stone-800"
                        >
                            {w.no}
                        </button>
                    </div>
                </div>
            </div>
            {/* The switch's own confirmations only (not the switch): its first-grant step answers "चालू करा". */}
            <VoiceRetainedConsentToggleView
                locale={language === 'en' ? 'en-IN' : 'mr-IN'}
                consent={consent}
                turnOnRequest={turnOnRequest}
                showSwitch={false}
            />
        </>
    );
};

export default PlaybackOffSheet;
