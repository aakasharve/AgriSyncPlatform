// spec: farmer-experiments-fis-2026-11-30 (Task P4) - the deck's voice-first input (v3-app.js `vin`): answer tiles on top, one big glowing mic,
// the keyboard beside it. Voice first, never voice only (TAP-1): a mic that will not open drops to the keyboard instead of a dead button.
// Capture: the app's one mic opener (`acquireMicStream`), its live level (`useMicLevel`), one MediaRecorder making one audio/webm Blob, and the
// app's one length limit (`AUTO_STOP_SEC`). It never imports or changes AudioRecorderStreaming.tsx.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Square } from 'lucide-react';
import { Mic, MIC_ORB_IDLE, MIC_ORB_LIVE } from '../../../shared/components/ui/MicIcon';
import { BigButton, SANS, Tap } from '../../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { acquireMicStream } from '../../../infrastructure/voice/acquireMicStream';
import { useMicLevel } from '../../voice/hooks/useMicLevel';
import { AUTO_STOP_SEC } from '../../voice/components/recorder/recorderWords';
import type { AudioData } from '../../../domain/types/farm.types';
import { Tiles } from './DeckBits';
import { deckWords } from './deckWords';
import './fisDeck.css';

export interface DeckMicProps {
    /** Names this input (test ids, the textarea). */
    id: string;
    /** The mic's own words, e.g. "बोलून सांगा". */
    label: string;
    sub?: string;
    /** Answer tiles shown above the mic. */
    chips?: readonly string[];
    /** The tile already chosen, if any. */
    selected?: string | null;
    onAudio: (audio: AudioData) => void;
    onText: (text: string) => void;
    /** A tile was tapped. Without it a tile answers through `onText`. */
    onChip?: (chip: string) => void;
    disabled?: boolean;
    /** R14 B11: opens with the typing box already open ("लिहा"); the mic stays one "रद्द" away. Read when the input mounts. */
    typingFirst?: boolean;
}

type Mode = 'idle' | 'recording' | 'typing';

function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result ?? '').split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

export const DeckMic: React.FC<DeckMicProps> = ({ id, label, sub, chips, selected, onAudio, onText, onChip, disabled, typingFirst }) => {
    const w = deckWords(useOptionalLanguage()?.language);
    const [mode, setMode] = useState<Mode>(typingFirst ? 'typing' : 'idle');
    const [text, setText] = useState('');
    const [needText, setNeedText] = useState(false);
    const [stream, setStream] = useState<MediaStream | null>(null);
    const level = useMicLevel(stream);

    const recorderRef = useRef<MediaRecorder | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const startedAtRef = useRef(0);
    const cancelledRef = useRef(false);
    const onAudioRef = useRef(onAudio);
    onAudioRef.current = onAudio;
    const textRef = useRef<HTMLTextAreaElement | null>(null);

    const releaseMic = useCallback(() => {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        streamRef.current?.getTracks().forEach(t => t.stop());
        streamRef.current = null;
        setStream(null);
    }, []);

    const stop = useCallback(() => {
        const rec = recorderRef.current;
        if (rec && rec.state !== 'inactive') rec.stop();
        else releaseMic();
        setMode('idle');
    }, [releaseMic]);

    // Leaving the card mid-recording drops the recording; nothing is sent.
    useEffect(() => () => {
        cancelledRef.current = true;
        const rec = recorderRef.current;
        if (rec && rec.state !== 'inactive') rec.stop();
        releaseMic();
    }, [releaseMic]);

    const start = useCallback(async () => {
        if (disabled || mode !== 'idle') return;
        setNeedText(false);
        let s: MediaStream;
        try {
            if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('no mic');
            s = await acquireMicStream({ audio: true });
        } catch {
            setMode('typing');
            return;
        }
        streamRef.current = s;
        setStream(s);
        chunksRef.current = [];
        cancelledRef.current = false;
        const rec = new MediaRecorder(s);
        recorderRef.current = rec;
        rec.ondataavailable = e => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
        rec.onstop = () => {
            const chunks = chunksRef.current;
            chunksRef.current = [];
            recorderRef.current = null;
            releaseMic();
            if (cancelledRef.current || chunks.length === 0) return;
            const durationMs = Date.now() - startedAtRef.current;
            const recordedAtUtc = new Date().toISOString();
            const blob = new Blob(chunks, { type: 'audio/webm' });
            void blobToBase64(blob).then(base64 => {
                if (cancelledRef.current) return;
                onAudioRef.current({ blob, base64, mimeType: 'audio/webm', recordedAtUtc, encodedLive: true, durationMs });
            }).catch(() => { /* an unreadable recording sends nothing; the farmer can speak again or type */ });
        };
        startedAtRef.current = Date.now();
        rec.start();
        setMode('recording');
        timerRef.current = setTimeout(() => { if (recorderRef.current?.state === 'recording') recorderRef.current.stop(); setMode('idle'); }, AUTO_STOP_SEC * 1000);
    }, [disabled, mode, releaseMic]);

    useEffect(() => { if (mode === 'typing') textRef.current?.focus({ preventScroll: true }); }, [mode]);

    const keep = () => {
        const t = text.trim();
        if (!t) { setNeedText(true); return; }
        setNeedText(false);
        setText('');
        setMode('idle');
        onText(t);
    };

    const pickChip = (c: string) => { if (onChip) onChip(c); else onText(c); };
    const recording = mode === 'recording';
    const bars = 7;

    return (
        <div className="fis-motion flex flex-col gap-3" data-testid={`${id}-vin`} style={{ fontFamily: SANS }}>
            {chips && chips.length > 0 && mode !== 'typing' && (
                <Tiles options={chips} selected={selected} onPick={pickChip} disabled={disabled || recording} testId={`${id}-chips`} />
            )}
            {mode === 'typing' ? (
                <div className="flex flex-col gap-2">
                    <textarea ref={textRef} rows={3} value={text} onChange={e => { setText(e.target.value); if (needText) setNeedText(false); }}
                        placeholder={w.placeholder} aria-label={w.typeAria} data-testid={`${id}-kb-text`}
                        className="w-full resize-y rounded-2xl border-[2.5px] border-emerald-300 bg-white px-3.5 py-3 text-[18px] font-semibold leading-relaxed text-stone-900 outline-none focus:border-emerald-600" />
                    {needText && <p role="alert" className="m-0 rounded-2xl bg-amber-50 px-3 py-2 text-[14px] font-bold text-amber-900">{w.writeFirst}</p>}
                    <div className="grid grid-cols-2 gap-2">
                        <BigButton tone="white" onClick={() => { setText(''); setNeedText(false); setMode('idle'); }} testId={`${id}-kb-cancel`}>{w.cancel}</BigButton>
                        <BigButton onClick={keep} testId={`${id}-kb-keep`}>{w.keep}</BigButton>
                    </div>
                </div>
            ) : (
                <div data-testid={`${id}-mic`} data-recording={recording ? 'true' : 'false'}
                    className={`flex items-center gap-3.5 rounded-3xl border-2 p-3 ${recording ? 'border-rose-300 bg-gradient-to-br from-rose-50 to-white' : 'border-emerald-200 bg-gradient-to-br from-emerald-50 to-white'}`}>
                    <Tap onClick={recording ? stop : () => { void start(); }} disabled={disabled} aria-label={recording ? w.stop : label} data-testid={`${id}-mic-btn`}
                        rippleColor="rgba(255,255,255,0.35)"
                        className={`grid h-[88px] w-[88px] shrink-0 place-items-center rounded-full text-white disabled:opacity-50 ${recording ? `${MIC_ORB_LIVE} !overflow-visible` : `fis-glow ${MIC_ORB_IDLE}`}`}>
                        {recording && <><span className="fis-ring" /><span className="fis-ring r2" /></>}
                        {recording ? <Square size={30} fill="currentColor" aria-hidden="true" /> : <Mic size={38} strokeWidth={2.2} aria-hidden="true" />}
                    </Tap>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                        {recording ? (
                            <>
                                <div className="fis-wave" aria-hidden="true">
                                    {Array.from({ length: bars }, (_, i) => <i key={i} style={level === undefined ? undefined : { height: `${8 + Math.round(level * 18 * (0.6 + ((i * 37) % 10) / 25))}px`, animation: 'none' }} />)}
                                </div>
                                <b className="text-[19px] font-black leading-tight text-stone-900">{w.listening}</b>
                            </>
                        ) : (
                            <>
                                <b className="text-[19px] font-black leading-tight text-stone-900">{label}</b>
                                {sub && <small className="text-[13px] font-bold text-stone-500">{sub}</small>}
                            </>
                        )}
                    </div>
                    {!recording && (
                        <Tap onClick={() => { setNeedText(false); setMode('typing'); }} disabled={disabled} aria-label={w.typeAria} data-testid={`${id}-kb-open`}
                            className="flex min-h-[58px] w-[58px] shrink-0 flex-col items-center justify-center gap-px rounded-2xl border-2 border-stone-200 bg-white text-[11.5px] font-extrabold text-stone-800 disabled:opacity-50">
                            <Keyboard size={22} aria-hidden="true" /><span aria-hidden="true">{w.typeShort}</span>
                        </Tap>
                    )}
                </div>
            )}
        </div>
    );
};

export default DeckMic;
