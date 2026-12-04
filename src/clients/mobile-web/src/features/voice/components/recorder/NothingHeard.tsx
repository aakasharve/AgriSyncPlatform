/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * S7 (founder test, 4 Dec 2026) — what he sees when nothing was heard in his recording: said plainly, with his own clip
 * to listen to, and the two things he can do: speak again, or send it anyway. It follows the "आवाज जतन झाला" card of a
 * recording with no work (`NothingUnderstood`), and like every player of his voice it obeys the playback switch. It
 * shows no words of his, no part and no number: nothing was heard, so there is nothing to show.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Mic, Send } from 'lucide-react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { SavedClip } from '../../../logs/components/voiceFlowV2/SavedClip';
import { PlaybackUnavailableNote, usePlaybackSwitch } from '../../../logs/components/voiceResult/playbackSwitch';
import type { UnheardRecording } from './heardCheck';
import { captureWords, nothingHeardWords } from './recorderWords';

const SANS = "'Noto Sans Devanagari', sans-serif";
const SERIF = "'Noto Serif Devanagari', serif";
const LATIN = "'DM Sans', sans-serif";

/** His recording, as it was kept (or, if it could not be written, as it is still in hand). */
const OwnSound: React.FC<{ recording: UnheardRecording }> = ({ recording }) => {
    const { audio } = recording;
    const [playing, setPlaying] = useState(false);
    const player = useRef<{ element: HTMLAudioElement; url: string } | null>(null);
    const switchOff = usePlaybackSwitch() === false;
    useEffect(() => {
        if (switchOff) { player.current?.element.pause(); setPlaying(false); }
    }, [switchOff]);
    useEffect(() => () => {
        if (!player.current) return;
        player.current.element.pause();
        URL.revokeObjectURL(player.current.url);
    }, []);
    if (switchOff) return <PlaybackUnavailableNote testId="nothing-heard-play-off" />;
    const toggle = () => {
        if (!player.current) {
            const url = URL.createObjectURL(audio.blob);
            const element = new Audio(url);
            element.onended = () => setPlaying(false);
            player.current = { element, url };
        }
        const { element } = player.current;
        if (playing) { element.pause(); setPlaying(false); return; }
        void element.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    };
    return (
        <SavedClip clipKey={audio.clipId ?? 'unheard'} durationSec={audio.durationMs ? Math.round(audio.durationMs / 1000) : null}
            playing={playing} big onToggle={toggle} testId="nothing-heard-play" />
    );
};

export const NothingHeard: React.FC<{
    recording: UnheardRecording;
    disabled?: boolean;
    onSpeakAgain: () => void;
    onSendAnyway: () => void;
}> = ({ recording, disabled, onSpeakAgain, onSendAnyway }) => {
    const language = useOptionalLanguage()?.language;
    const words = nothingHeardWords(language);
    const body = language === 'en' ? LATIN : SANS;
    const cut = recording.cut ? (recording.cut === 'certain' ? captureWords(language).sentCut : captureWords(language).sentMaybeCut) : null;
    return (
        <div className="mb-3 flex w-full flex-col gap-2.5" style={{ fontFamily: body }} data-testid="nothing-heard" data-kept={recording.kept ? 'yes' : 'no'}>
            <div role="status" className="rounded-2xl border-[1.5px] border-amber-300 bg-amber-50 px-3.5 py-3">
                <b className="block text-[20px] leading-[1.3] text-amber-900" style={{ fontFamily: language === 'en' ? LATIN : SERIF }}>{words.title}</b>
                <span className="mt-1 block text-[14.5px] font-bold leading-snug text-stone-900">{words.notSent}</span>
                <span className={`mt-0.5 block text-[14px] leading-snug ${recording.kept ? 'text-stone-700' : 'font-bold text-red-800'}`}>{recording.kept ? words.kept : words.notKept}</span>
                {cut && <span className="mt-1 block text-[14px] font-bold leading-snug text-red-800">{cut}</span>}
            </div>
            <OwnSound recording={recording} />
            <div className="flex w-full gap-2">
                <button type="button" onClick={onSpeakAgain} disabled={disabled} data-testid="nothing-heard-again"
                    className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-3 text-[16px] font-extrabold text-white active:scale-[0.98] disabled:opacity-50">
                    <Mic size={20} aria-hidden="true" />{words.again}
                </button>
                <button type="button" onClick={onSendAnyway} disabled={disabled} data-testid="nothing-heard-send"
                    className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl border-2 border-stone-300 bg-white px-3 text-[16px] font-extrabold text-stone-800 active:scale-[0.98] disabled:opacity-50">
                    <Send size={18} aria-hidden="true" />{words.send}
                </button>
            </div>
        </div>
    );
};

export default NothingHeard;
