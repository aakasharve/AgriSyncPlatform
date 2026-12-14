// spec: R14 B11 + B11b (round 2 card 3 = A; merge-gate ruling 2, 14 Dec 2026) - an observation shows HIS WORDS first, in big letters (the
// `Stamp` size), the same on the experiment page's journey and on the observation deck's cards.
//   - Heard words, spoken: a small ▶ under them plays his own recording when this phone kept it (`observationClips.ts`: only while voice
//     keeping is on). Voice keeping known OFF: no ▶ - the founder's D-31 words stand there, and a tap explains it at that moment (D-220 C,
//     `PlaybackUnavailableNote` -> `PlaybackOffSheet`). No kept recording and not OFF: nothing (never a ▶ with nothing behind it).
//   - Typed words: the words only.
//   - Not heard (`said` null; his voice is kept): the approved line, then "परत सांगा" and "लिहा" when the caller gives them. No ▶ here.
// The player is the app's one clip player (`useClipPlayback`: the Blob through an object URL, revoked on stop or unmount, and the playback
// switch obeyed, as `ClipPlayer.tsx` does).
import React from 'react';
import { Pause, Play } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton } from '../../../shared/components/ui/placeUi';
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';
import type { VoiceClipCacheRecord } from '../../../infrastructure/storage/DexieDatabase';
import { mmss } from '../../logs/components/voiceResult/ClipPlayer';
import { PlaybackUnavailableNote, usePlaybackSwitch } from '../../logs/components/voiceResult/playbackSwitch';
import { useResultStr } from '../../logs/components/voiceResult/resultStrings';
import { clipSeconds, useClipPlayback } from '../../logs/components/voiceResult/useClipPlayback';
import { pageWords } from './pageWords';

export interface ObservationWordsProps {
    /** His words; null when they could not be heard (his voice is kept). */
    said: string | null;
    /** He said them aloud (a ▶ or the playback-off words may follow); false for typed words. */
    spoken?: boolean;
    /** His kept recording of these words on this phone, when there is one. */
    clip?: VoiceClipCacheRecord | null;
    /** A small heading over the words (the deck's "तुमचं बोलणं"); none on the journey, where others' words show too. */
    label?: string;
    onSayAgain?: () => void;
    onWrite?: () => void;
    testId: string;
}

/** The ▶ under heard words, or the playback-off words in its place. */
const ObservationClip: React.FC<{ clip: VoiceClipCacheRecord | null | undefined; testId: string }> = ({ clip, testId }) => {
    const mr = useOptionalLanguage()?.language !== 'en';
    const RS = useResultStr();
    const allowed = usePlaybackSwitch();
    const player = useClipPlayback();
    if (allowed === false) {
        return <PlaybackUnavailableNote testId={`${testId}-off`}
            className="mt-1 self-start rounded-2xl border border-stone-200 bg-white px-3 py-2 text-left text-[13px] font-bold text-stone-700" />;
    }
    if (!clip) return null;
    const playing = player.playingId === clip.id;
    const sec = clipSeconds(clip.id, clip, player.lengths);
    const clock = sec === null ? '—' : mr ? toDevanagariDigits(mmss(sec)) : mmss(sec);
    return (
        <button type="button" onClick={() => { void player.toggle(clip.id, clip); }} aria-label={playing ? RS.stop : RS.play}
            data-testid={`${testId}-play`} data-playing={playing ? 'yes' : 'no'}
            className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 self-start rounded-full bg-[#1448E6] px-3.5 text-[14px] font-extrabold tabular-nums text-white shadow-[0_6px_16px_rgba(20,72,230,0.3)] active:scale-95">
            {playing ? <Pause size={16} fill="currentColor" aria-hidden="true" /> : <Play size={16} fill="currentColor" aria-hidden="true" />}
            <span>{clock}</span>
        </button>
    );
};

export const ObservationWords: React.FC<ObservationWordsProps> = ({ said, spoken = false, clip, label, onSayAgain, onWrite, testId }) => {
    const W = pageWords(useOptionalLanguage()?.language);
    if (said === null) {
        return (
            <div data-testid={testId} data-heard="no" className="flex flex-col gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5">
                {label && <small className="text-[12px] font-black text-amber-900">{label}</small>}
                <p data-testid={`${testId}-line`} className="m-0 text-[15px] font-bold leading-snug text-amber-900">{W.obs.notHeard}</p>
                {(onSayAgain || onWrite) && (
                    <div className="grid grid-cols-2 gap-2">
                        {onSayAgain && <BigButton tone="white" onClick={onSayAgain} testId={`${testId}-say-again`}>{W.kept.sayAgain}</BigButton>}
                        {onWrite && <BigButton tone="white" onClick={onWrite} testId={`${testId}-write`}>{W.obs.write}</BigButton>}
                    </div>
                )}
            </div>
        );
    }
    return (
        <div data-testid={testId} data-heard="yes" className="flex flex-col gap-1 rounded-2xl border-2 border-emerald-300 bg-emerald-50 px-3.5 py-3">
            {label && <small className="text-[12px] font-black text-emerald-800">{label}</small>}
            <p data-testid={`${testId}-text`} className="m-0 text-[19px] font-extrabold leading-snug text-stone-900">{said}</p>
            {spoken && <ObservationClip clip={clip} testId={testId} />}
        </div>
    );
};

export default ObservationWords;
