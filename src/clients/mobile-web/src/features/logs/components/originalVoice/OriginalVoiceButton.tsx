/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I27) — founder D-31 / D-44 / D-40.
 *
 * "मूळ आवाज ऐका" for ONE record a reviewer is looking at. The server decides whether he may hear it (the speaker, the
 * primary owner or a member holding the owner's grant; the speaker's "मूळ आवाज ऐकू देणे" ON under the current words);
 * this control only asks, then plays or says honestly why not:
 *   - nothing he may play -> "मूळ आवाज उपलब्ध नाही." (the record's words stay on screen; the control goes away);
 *   - not on the server yet (the speaker's phone may still be sending it) -> says so, and the button stays for a retry;
 *   - could not reach / open it this time -> "आत्ता ऐकता आलं नाही — पुन्हा दाबा", and the button stays for a retry.
 * Played to the END counts as heard (the same rule as the result screen's clip): `onHeard` tells the review whether
 * his confirmation was "heard" or "read" (D-44). Nothing is kept on the phone.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { fetchLogOriginalVoice, type OriginalVoiceOutcome } from '../../../../infrastructure/voice/logOriginalVoice';
import { originalVoiceCopy } from './originalVoiceCopy';
import MoneyWordsWithheldCard from './MoneyWordsWithheldCard';

type State = 'idle' | 'loading' | 'playing' | 'unavailable' | 'moneyWithheld' | 'pending' | 'failed';

export interface OriginalVoiceButtonProps {
    dailyLogId: string;
    farmId: string;
    /** Called once he has listened to the recording to the end. */
    onHeard?: (dailyLogId: string) => void;
    /** Lane REM-1: the words on the play button where the screen has its own ("ऐका" on a reminder card); default: the record's own words. */
    playLabel?: string;
    /**
     * R14 B10b: a small round ▶ (आजचा आढावा's closed card, beside his words), the same asking and the same honest answers. Its
     * answer lines are flex items marked `order-last basis-full`: inside the card's wrapping row they fall on their own line
     * under it. "Nothing he may play" takes the ▶ away and says so, as the full button does.
     */
    compact?: boolean;
    /**
     * R17 (sound wave C, founder 17 Dec): with `compact`, the screen draws the control itself (आजचा आढावा's sound-wave pill). The asking, the
     * playing and the honest answer lines stay here; `progress` (0-1) and `duration` (seconds) are read from the player only, null until it knows.
     */
    renderCompact?: (p: CompactPlay) => React.ReactNode;
    /** Test seams. */
    fetchVoice?: (dailyLogId: string, farmId: string) => Promise<OriginalVoiceOutcome>;
    createAudio?: (url: string) => HTMLAudioElement;
}

const defaultAudio = (url: string): HTMLAudioElement => new Audio(url);

/**
 * R17: the phone's recorder writes webm, whose length the player reports only once it has read to the end. Before playing, ask the player for it
 * the usual way (a jump to the far end, then back to the start). Waits at most 1.5 s and never invents a length: if the player cannot say, it stays
 * unknown and the pill shows —.
 */
const learnLength = (player: HTMLAudioElement): Promise<void> => new Promise(resolve => {
    const known = () => Number.isFinite(player.duration) && player.duration > 0;
    if (known() || typeof player.addEventListener !== 'function') { resolve(); return; }
    let jumped = false;
    const check = () => { if (known()) done(); };
    const start = () => {
        if (known()) { done(); return; }
        jumped = true;
        try { player.currentTime = 1e101; } catch { done(); }
    };
    // set before anything can call done(): the listeners and the jump below come after it
    const timer = setTimeout(done, 1500);
    function done() {
        clearTimeout(timer);
        player.removeEventListener('durationchange', check);
        player.removeEventListener('loadedmetadata', start);
        if (jumped) { try { player.currentTime = 0; } catch { /* the player refused: it plays from where it is */ } }
        resolve();
    }
    player.addEventListener('durationchange', check);
    if (player.readyState >= 1) start(); else player.addEventListener('loadedmetadata', start);
});

/** What a screen-drawn compact control needs (`renderCompact`). */
export interface CompactPlay {
    playing: boolean;
    loading: boolean;
    progress: number;
    duration: number | null;
    label: string;
    testId: string;
    onTap: () => void;
}

export const OriginalVoiceButton: React.FC<OriginalVoiceButtonProps> = ({
    dailyLogId, farmId, onHeard, playLabel, compact = false, renderCompact, fetchVoice = fetchLogOriginalVoice, createAudio = defaultAudio,
}) => {
    // No provider (a screen mounted on its own) reads Marathi, the app's default language.
    const language = useOptionalLanguage()?.language;
    const copy = originalVoiceCopy(language);
    const [state, setState] = useState<State>('idle');
    const [progress, setProgress] = useState(0);
    const [duration, setDuration] = useState<number | null>(null);
    const audio = useRef<HTMLAudioElement | null>(null);
    const url = useRef<string | null>(null);
    const mounted = useRef(true);

    const release = () => {
        audio.current?.pause();
        audio.current = null;
        if (url.current) URL.revokeObjectURL(url.current);
        url.current = null;
    };
    useEffect(() => () => {
        mounted.current = false;
        audio.current?.pause();
        if (url.current) URL.revokeObjectURL(url.current);
    }, []);

    const onTap = async () => {
        if (state === 'playing') { release(); setProgress(0); setState('idle'); return; }
        if (state === 'loading') return;
        setState('loading');
        const outcome = await fetchVoice(dailyLogId, farmId).catch((): OriginalVoiceOutcome => ({ kind: 'failed' }));
        if (!mounted.current) return;
        if (outcome.kind !== 'audio') { setState(outcome.kind); return; }
        try {
            release();
            url.current = URL.createObjectURL(outcome.blob);
            const player = createAudio(url.current);
            audio.current = player;
            // a player already stopped or replaced says nothing more (its last events must not end or move the new one)
            player.onended = () => { if (audio.current !== player) return; release(); onHeard?.(dailyLogId); if (mounted.current) { setProgress(0); setState('idle'); } };
            if (renderCompact) {
                // the pill's clock: only what the player itself reports, never a guess
                await learnLength(player);
                if (!mounted.current || audio.current !== player) return;
                if (Number.isFinite(player.duration) && player.duration > 0) setDuration(player.duration);
                setProgress(0);
                player.ontimeupdate = () => {
                    if (!mounted.current || audio.current !== player || !Number.isFinite(player.duration) || player.duration <= 0) return;
                    setDuration(player.duration);
                    setProgress(Math.min(1, player.currentTime / player.duration));
                };
            }
            await player.play();
            if (mounted.current) setState('playing');
        } catch {
            release();
            if (mounted.current) setState('failed');
        }
    };

    const label = state === 'playing' ? copy.stop : state === 'loading' ? copy.loading : playLabel ?? copy.play;
    if (compact) {
        const line = (testId: string, text: string, tone: string) => (
            <p className={`m-0 order-last basis-full text-[13px] font-bold ${tone}`} data-testid={`${testId}-${dailyLogId}`}>{text}</p>
        );
        if (state === 'moneyWithheld') return <div className="order-last basis-full"><MoneyWordsWithheldCard testId={`ov-mini-money-withheld-${dailyLogId}`} /></div>;
        if (state === 'unavailable') return line('ov-mini-unavailable', copy.unavailable, 'text-stone-600');
        return (
            <>
                {renderCompact
                    ? renderCompact({
                        playing: state === 'playing', loading: state === 'loading', progress, duration, label,
                        testId: `ov-mini-play-${dailyLogId}`, onTap: () => { void onTap(); },
                    })
                    : (
                        <button type="button" onClick={() => { void onTap(); }} disabled={state === 'loading'} aria-busy={state === 'loading'} aria-label={label}
                            data-testid={`ov-mini-play-${dailyLogId}`} data-state={state}
                            className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-emerald-800 text-white shadow-[0_6px_14px_rgba(6,78,59,0.35)] active:scale-95 disabled:opacity-60">
                            {state === 'playing' ? <Pause size={24} fill="currentColor" aria-hidden="true" /> : <Play size={24} fill="currentColor" className="ml-1" aria-hidden="true" />}
                        </button>
                    )}
                {state === 'failed' && line('ov-mini-failed', copy.failed, 'text-amber-800')}
                {state === 'pending' && line('ov-mini-pending', copy.pending, 'text-amber-800')}
            </>
        );
    }
    if (state === 'moneyWithheld') return <MoneyWordsWithheldCard testId={`ov-money-withheld-${dailyLogId}`} />;
    if (state === 'unavailable') {
        return <p className="m-0 mt-2 text-[13px] font-bold text-stone-600" data-testid={`ov-unavailable-${dailyLogId}`}>{copy.unavailable}</p>;
    }
    return (
        <div className="mt-2">
            <button type="button" onClick={() => { void onTap(); }} disabled={state === 'loading'} aria-busy={state === 'loading'}
                data-testid={`ov-play-${dailyLogId}`} data-state={state}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border-2 border-emerald-600 bg-white text-[16px] font-extrabold text-emerald-800 disabled:opacity-60">
                {state === 'playing' ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />} {label}
            </button>
            {state === 'failed' && <p className="m-0 mt-1 text-[13px] font-bold text-amber-800" data-testid={`ov-failed-${dailyLogId}`}>{copy.failed}</p>}
            {state === 'pending' && <p className="m-0 mt-1 text-[13px] font-bold text-amber-800" data-testid={`ov-pending-${dailyLogId}`}>{copy.pending}</p>}
        </div>
    );
};

export default OriginalVoiceButton;
