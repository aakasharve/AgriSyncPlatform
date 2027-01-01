/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (founder R18: a reason is SAID first, typing is the fallback) - every reason box of a money fix and of
 * an approval fix: first ONE big mic button "कारण बोलून सांगा"; what he says is heard (the answer-words route Sathi's questions use,
 * `answerVoice`) and put INTO the box, where he may change it; under it "किंवा लिहा" and the box itself. The saved reason is the words in
 * the box - whatever the sheet already does with them (still required where it was required).
 *
 * No internet, a phone that cannot record here, or no farm to send it for: no mic, ONE line saying so, and the box works as before.
 * Heard nothing / could not send: one line, the box stays as it was, the mic may be tried again. The microphone is always let go when
 * the box goes away.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useOptionalFarmContext } from '../../core/session/FarmContext';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { Mic } from '../../shared/components/ui/MicIcon';
import { useOnline } from '../compare/useOnline';
import { canRecordAnswer, sendAnswerWords, startAnswerRecording, type AnswerRecording } from '../logs/services/answerVoice';

interface SpokenReasonWords {
    speak: string;
    orWrite: string;
    listening: string;
    writing: string;
    offline: string;
    noMic: string;
    notHeard: string;
}

const MR: SpokenReasonWords = {
    speak: 'कारण बोलून सांगा', // FOUNDER R18
    orWrite: 'किंवा लिहा', // FOUNDER R18
    listening: 'ऐकत आहे… झालं की पुन्हा दाबा', // PROPOSED (Marathi)
    writing: 'ऐकलेलं लिहित आहे…', // PROPOSED (Marathi)
    offline: 'इंटरनेट नाही — कारण खाली लिहा', // PROPOSED (Marathi)
    noMic: 'इथे बोलून सांगता येत नाही — कारण खाली लिहा', // PROPOSED (Marathi)
    notHeard: 'बोलणं ऐकता आलं नाही — लिहून सांगा', // REUSED (approvalWords.reasonNoMic)
};

const EN: SpokenReasonWords = {
    speak: 'Say the reason', // PROPOSED (English)
    orWrite: 'or write it', // PROPOSED (English)
    listening: 'Listening… tap again when done', // PROPOSED (English)
    writing: 'Writing what was heard…', // PROPOSED (English)
    offline: 'No internet — write the reason below', // PROPOSED (English)
    noMic: 'Speaking is not possible here — write the reason below', // PROPOSED (English)
    notHeard: 'Could not hear it — please write it', // PROPOSED (English)
};

export const spokenReasonWords = (language: string | null | undefined): SpokenReasonWords => (language === 'en' ? EN : MR);

type Phase = 'idle' | 'listening' | 'writing' | 'notHeard';

export const SpokenReasonBox: React.FC<{
    value: string;
    onChange: (next: string) => void;
    /** The box's own test id (kept from the box it replaces); the mic is `<testId>-mic`, the lines `<testId>-voice-*`. */
    testId: string;
    /** The farm the words are heard for; absent = the farm this phone is on. */
    farmId?: string | null;
    language?: string | null;
    placeholder?: string;
    rows?: number;
    maxLength?: number;
    /** The box's own look (each sheet keeps its own). */
    boxClassName?: string;
    id?: string;
}> = ({ value, onChange, testId, farmId, language: languageOverride, placeholder, rows = 2, maxLength, boxClassName, id }) => {
    const appLanguage = useOptionalLanguage()?.language;
    const W = spokenReasonWords(languageOverride ?? appLanguage);
    const contextFarmId = useOptionalFarmContext()?.currentFarmId ?? null;
    const farm = farmId ?? contextFarmId;
    const online = useOnline();
    const [phase, setPhase] = useState<Phase>('idle');
    const recording = useRef<AnswerRecording | null>(null);
    const alive = useRef(true);
    const latest = useRef(value);
    latest.current = value;

    useEffect(() => () => {
        alive.current = false;
        void recording.current?.stop().catch(() => undefined); // never leave the microphone open
        recording.current = null;
    }, []);

    const mayRecord = canRecordAnswer() && !!farm;

    const stopListening = async () => {
        const mine = recording.current;
        if (!mine || !farm) return;
        recording.current = null;
        setPhase('writing');
        const wav = await mine.stop().catch(() => null);
        const heard = wav ? await sendAnswerWords(wav, farm) : { kind: 'failed' as const };
        if (!alive.current) return;
        if (heard.kind === 'words' && heard.text) {
            const before = latest.current.trim();
            onChange(before ? `${before} ${heard.text}` : heard.text);
            setPhase('idle');
        } else {
            setPhase('notHeard');
        }
    };

    const listen = async () => {
        if (phase === 'listening') { void stopListening(); return; }
        if (phase === 'writing' || !mayRecord) return;
        setPhase('listening');
        try {
            const started = await startAnswerRecording(() => { void stopListening(); });
            if (!alive.current) { void started.stop(); return; }
            recording.current = started;
        } catch {
            if (alive.current) setPhase('notHeard');
        }
    };

    const voiceLine = !online ? W.offline : !mayRecord ? W.noMic : phase === 'notHeard' ? W.notHeard : null;
    return (
        <div className="flex flex-col gap-2" data-testid={`${testId}-spoken`}>
            {online && mayRecord && (
                <button type="button" data-testid={`${testId}-mic`} data-phase={phase} disabled={phase === 'writing'}
                    onClick={() => { void listen(); }} aria-pressed={phase === 'listening'}
                    className={`flex min-h-[60px] w-full items-center justify-center gap-2.5 rounded-xl px-4 text-[18px] font-extrabold text-white active:scale-[0.98] disabled:opacity-70 ${phase === 'listening' ? 'bg-red-600' : 'bg-emerald-700'}`}>
                    <Mic size={24} aria-hidden="true" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{phase === 'listening' ? W.listening : phase === 'writing' ? W.writing : W.speak}</span>
                </button>
            )}
            {voiceLine && (
                <p data-testid={`${testId}-voice-line`} role="status" className="m-0 text-[14px] font-bold leading-snug text-amber-800">{voiceLine}</p>
            )}
            <label htmlFor={id ?? `${testId}-box`} data-testid={`${testId}-or-write`} className="block text-[14px] font-bold text-stone-600">{W.orWrite}</label>
            <textarea id={id ?? `${testId}-box`} data-testid={testId} value={value} rows={rows} maxLength={maxLength} placeholder={placeholder}
                onChange={(e) => onChange(e.target.value)}
                className={boxClassName ?? 'w-full resize-none rounded-xl border border-stone-300 bg-white p-2.5 text-[16px] text-stone-900 outline-none focus:border-emerald-500'} />
        </div>
    );
};

export default SpokenReasonBox;
