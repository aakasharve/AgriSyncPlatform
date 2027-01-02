/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.5, founder D-240 = B; approved R18 picture group 1) — right after Stop with no internet: one
 * calm full screen. A kept-safe mark, when and where he spoke (and how long, ONLY when the stored job holds it - never guessed, P4),
 * three short lines (it is safe; understanding it needs the internet; it will be understood and saved by itself), "don't worry", and
 * one big button home. No mic and no back strip on it. Plus the home line under the tabs: "<n> नोंद इंटरनेटची वाट पाहत आहे", which
 * opens आवाज नोंदी.
 *
 * R18 phone test (T11, "it still shows the mic and old UI, only one line at the top"): the phone often says it is online when it is not
 * (Wi-Fi with no internet, flight mode with Wi-Fi left on); the send then fails and the note is kept with the ONLINE code
 * (`ONLINE_KEPT_MESSAGE`). Either kept code now shows this screen. It is mounted ONCE for the whole app (`KeptSafeHost` in the
 * router), so a recording from the one mic (`SpeakHost`) shows it too; drawn above that mic's full screen, and never twice.
 */
import React, { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, Home, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react';
import type { CropProfile } from '../../../types';
import { Tap } from '../../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { OFFLINE_SAVED_MESSAGE } from '../../../infrastructure/ai/offlineVoiceQueue';
import { isKeptMessage } from '../../../infrastructure/voice/keptForLater';
import { waitingCounts, type WaitingVoiceNote } from '../../../infrastructure/sync/waitingVoiceNotes';
import type { UnreviewedAiResult } from '../../../infrastructure/sync/PendingAiResultsReader';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { placeLabel } from '../../logs/components/checkSave/checkSaveModel';
import { resultStr } from '../../logs/components/voiceResult/resultStrings';
import { enterVoiceLayer } from '../../logs/components/voiceFlowV2/voiceLayerSignal';
import { useWaitingVoiceNotes } from '../../voiceDiary/waiting/useWaitingVoiceNotes';
import { scopeOfJob } from '../../voiceDiary/waiting/voiceNoteDraft';
import { formatFarmerLogTime } from '../../../core/navigation/helpers';
import { formatDisplayTime } from '../../../shared/utils/displayTime';
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';
import { formatClock } from './recorder/recorderWords';
import { useKeptNote, type KeptInput } from '../keptInput';

const SANS = "'Noto Sans Devanagari', sans-serif";

interface KeptSafeWords {
    noNet: string;
    title: string;
    length: (clock: string) => string;
    safe: string;
    needsNet: string;
    byItself: string;
    calm: string;
    where: string;
    home: string;
    waiting: (n: number) => string;
    waitingSmall: string;
}

const mr: KeptSafeWords = {
    noNet: 'इंटरनेट नाही', // drawing (group 1)
    title: 'तुमचा आवाज फोनमध्ये जपून ठेवला आहे', // drawing
    length: clock => `${toDevanagariDigits(clock)} चा आवाज`, // drawing (Marathi digits)
    safe: 'आवाज सुरक्षित आहे. काही हरवलं नाही.', // drawing
    needsNet: 'हा आवाज समजून घ्यायला इंटरनेट लागतं.', // drawing
    byItself: 'इंटरनेट आलं की नोंद आपोआप समजून जतन होईल.', // drawing
    calm: 'काळजी करू नका. पुन्हा बोलायची गरज नाही.', // drawing
    where: 'तोपर्यंत ही नोंद सेट-अप केंद्र › आवाज नोंदी मध्ये दिसेल.', // drawing
    home: 'मुख्य पानावर जा', // drawing
    waiting: n => (n === 1 ? '१ नोंद इंटरनेटची वाट पाहत आहे' : `${toDevanagariDigits(n)} नोंदी इंटरनेटची वाट पाहत आहेत`), // drawing (home line, Marathi digits)
    waitingSmall: 'आवाज फोनमध्ये सुरक्षित · बघा', // drawing
};

const en: KeptSafeWords = {
    noNet: 'No internet',
    title: 'Your voice is kept safe on this phone',
    length: clock => `${clock} of voice`,
    safe: 'Your voice is safe. Nothing is lost.',
    needsNet: 'Understanding this voice needs the internet.',
    byItself: 'Once the internet is back, the note will be understood and saved by itself.',
    calm: 'Do not worry. No need to say it again.',
    where: 'Until then this note shows in Setup › Voice notes.',
    home: 'Go to the main page',
    waiting: n => (n === 1 ? '1 note is waiting for the internet' : `${n} notes are waiting for the internet`),
    waitingSmall: 'Voice safe on this phone · Look',
};

export const keptSafeWords = (language: string | null | undefined): KeptSafeWords => (language === 'en' ? en : mr);

const subscribeOnline = (l: () => void): (() => void) => {
    window.addEventListener('online', l);
    window.addEventListener('offline', l);
    return () => { window.removeEventListener('online', l); window.removeEventListener('offline', l); };
};
/** "इंटरनेट नाही" only while it is true. */
const useOffline = (): boolean => useSyncExternalStore(subscribeOnline, () => typeof navigator !== 'undefined' && navigator.onLine === false, () => false);

export interface KeptSafeScreenProps {
    spokenAtUtc: string | null;
    /** The recording's length; null when the stored job does not hold it (then it is left out). */
    seconds: number | null;
    placeLabel: string | null;
    onHome: () => void;
}

const Line: React.FC<{ tone: string; icon: React.ReactNode; text: string }> = ({ tone, icon, text }) => (
    <div className="flex items-center gap-2.5 border-b border-stone-100 py-2.5 text-[15.5px] font-bold leading-[1.4] text-stone-900 last:border-b-0">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tone}`} aria-hidden="true">{icon}</span>{text}
    </div>
);

export const KeptSafeScreen: React.FC<KeptSafeScreenProps> = ({ spokenAtUtc, seconds, placeLabel: place, onHome }) => {
    const language = useOptionalLanguage()?.language;
    const w = keptSafeWords(language);
    const offline = useOffline();
    // The app's own chrome steps away, as for the voice journey's full-screen layer (the drawing has no header, tabs or bar).
    useLayoutEffect(() => enterVoiceLayer(), []);
    useBackDismiss(true, onHome);
    const time = spokenAtUtc ? (language === 'en' ? formatDisplayTime(spokenAtUtc) : toDevanagariDigits(formatFarmerLogTime(spokenAtUtc))) : '';
    const length = seconds !== null && Number.isFinite(seconds) && seconds > 0 ? w.length(formatClock(Math.round(seconds))) : '';
    const meta = [time, length, place ?? ''].filter(p => p.length > 0).join(' · ');
    const screen = (
        // z-85: over the voice layer (45) and over the one mic's full screen (SpeakScreen, 80); under the pickers and sheets (88 and up).
        <div className="fixed inset-0 z-[85] flex justify-center bg-stone-100" data-testid="kept-safe-screen" role="dialog" aria-modal="true" aria-labelledby="kept-safe-title" style={{ fontFamily: SANS }}>
            <div className="flex h-full w-full max-w-[480px] flex-col bg-stone-50">
                <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4" style={{ paddingTop: 'calc(1rem + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))' }}>
                    <div className="flex flex-col items-center text-center">
                        {offline && (
                            <span className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-amber-300 bg-amber-50 px-3.5 py-1.5 text-[14px] font-extrabold text-amber-800" data-testid="kept-safe-no-net">
                                <WifiOff size={16} aria-hidden="true" />{w.noNet}
                            </span>
                        )}
                        <div className="mx-auto mb-3.5 mt-5 grid h-[136px] w-[136px] place-items-center rounded-full bg-emerald-100 shadow-[0_0_0_10px_#ECFDF5]" aria-hidden="true">
                            <span className="grid h-24 w-24 place-items-center rounded-full bg-gradient-to-b from-emerald-500 to-emerald-700 text-white shadow-[0_12px_24px_-10px_rgba(4,120,87,0.8)]">
                                <ShieldCheck size={60} strokeWidth={1.8} />
                            </span>
                        </div>
                        <h2 id="kept-safe-title" className="m-0 text-[25px] font-bold leading-[1.35] text-stone-900" style={{ fontFamily: language === 'en' ? SANS : "'Noto Serif Devanagari', serif" }}>{w.title}</h2>
                        {meta && <p className="m-0 mt-1.5 text-[13.5px] font-bold text-stone-600" data-testid="kept-safe-meta">{meta}</p>}
                        <div className="mt-[18px] w-full rounded-[20px] border border-stone-200 bg-white px-3 py-1.5 text-left">
                            <Line tone="bg-emerald-100 text-emerald-800" icon={<Check size={22} strokeWidth={3} />} text={w.safe} />
                            <Line tone="bg-amber-100 text-amber-800" icon={<WifiOff size={22} />} text={w.needsNet} />
                            <Line tone="bg-blue-100 text-blue-800" icon={<RefreshCw size={22} />} text={w.byItself} />
                        </div>
                        <p className="m-0 mt-4 text-[18px] font-extrabold leading-[1.4] text-emerald-800">{w.calm}</p>
                        <p className="m-0 mt-2 text-[13px] font-bold text-stone-600">{w.where}</p>
                    </div>
                </div>
                <div className="shrink-0 px-[18px] pt-3" style={{ paddingBottom: 'max(1.625rem, var(--safe-area-inset-bottom, env(safe-area-inset-bottom)))' }}>
                    <Tap onClick={onHome} data-testid="kept-safe-home"
                        className="flex min-h-[60px] w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500 px-[18px] text-[18px] font-extrabold text-white shadow-[0_12px_28px_-10px_rgba(4,120,87,0.6)]">
                        <Home size={22} aria-hidden="true" />{w.home}
                    </Tap>
                </div>
            </div>
        </div>
    );
    return typeof document === 'undefined' ? screen : createPortal(screen, document.body);
};

/**
 * Is the calm screen due for this note? A SPOKEN input really written on this phone and kept to be understood later: offline
 * (`OFFLINE_SAVED_MESSAGE`), or online when the send failed (`ONLINE_KEPT_MESSAGE`). A typed note never (its sheet says so).
 */
export const keptSafeDue = (kept: KeptInput | null): boolean =>
    !!kept && kept.saved && !kept.typed && (kept.message === OFFLINE_SAVED_MESSAGE || isKeptMessage(kept.message));

/** The newest note not yet understood: waiting for the internet, or already being sent (online the queue picks it up at once). */
export const newestWaitingNote = (notes: readonly WaitingVoiceNote[]): WaitingVoiceNote | undefined =>
    notes.filter(n => n.state === 'pending' || n.state === 'working').sort((a, b) => b.spokenAtUtc.localeCompare(a.spokenAtUtc))[0];

/** A part drawn only while the calm screen is NOT due (the older reassurance card must never show beneath it). */
export const HiddenUnderKeptSafe: React.FC<{ children: React.ReactNode }> = ({ children }) => (keptSafeDue(useKeptNote()) ? null : <>{children}</>);

// ── One calm screen for the whole app: the first mounted layer draws it, any other stays empty ───────────────────────
const layers: symbol[] = [];
const layerListeners = new Set<() => void>();
const subscribeLayers = (l: () => void) => { layerListeners.add(l); return () => { layerListeners.delete(l); }; };
const firstLayer = (): symbol | null => layers[0] ?? null;
const noLayer = (): symbol | null => null;
function useIsFirstLayer(): boolean {
    const [me] = useState(() => Symbol('kept-safe-layer'));
    useLayoutEffect(() => {
        layers.push(me);
        layerListeners.forEach(l => l());
        return () => {
            const at = layers.indexOf(me);
            if (at >= 0) layers.splice(at, 1);
            layerListeners.forEach(l => l());
        };
    }, [me]);
    return useSyncExternalStore(subscribeLayers, firstLayer, noLayer) === me;
}

/**
 * Over whatever he spoke from, while the last input was a SPOKEN one really written on this phone and kept for later (`keptSafeDue`).
 * `hidden` while the waiting screen plays. Its details come from the newest not-yet-understood note; its length only when that job holds it.
 */
export const KeptSafeLayer: React.FC<{ crops: CropProfile[]; onHome: () => void; hidden?: boolean }> = ({ crops, onHome, hidden = false }) => {
    const due = keptSafeDue(useKeptNote());
    const first = useIsFirstLayer();
    if (hidden || !due || !first) return null;
    return <KeptSafeOfNewest crops={crops} onHome={onHome} />;
};

const KeptSafeOfNewest: React.FC<{ crops: CropProfile[]; onHome: () => void }> = ({ crops, onHome }) => {
    const { notes } = useWaitingVoiceNotes();
    const language = useOptionalLanguage()?.language;
    const newest = newestWaitingNote(notes);
    const ms = newest?.job.context.inputRawDurationMs;
    const scope = newest ? scopeOfJob(newest.job as UnreviewedAiResult, crops) : null;
    return (
        <KeptSafeScreen
            spokenAtUtc={newest?.spokenAtUtc ?? null}
            seconds={typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms / 1000 : null}
            placeLabel={scope ? placeLabel(scope, crops, language, resultStr(language).wholeFarm) || null : null}
            onHome={onHome}
        />
    );
};

/** Home, under the tabs: how many notes wait to be understood. Drawn only when one does; a tap opens आवाज नोंदी. */
export const WaitingHomeLine: React.FC<{ onOpen: () => void }> = ({ onOpen }) => {
    const { notes } = useWaitingVoiceNotes();
    const w = keptSafeWords(useOptionalLanguage()?.language);
    const n = waitingCounts(notes).notYet;
    if (n === 0) return null;
    return (
        <Tap onClick={onOpen} data-testid="waiting-home-line" data-count={n}
            className="mt-2.5 flex w-full items-center gap-2.5 rounded-2xl border-[1.5px] border-amber-300 bg-amber-50 px-2.5 py-2 text-left text-amber-900" style={{ fontFamily: SANS }}>
            <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-amber-100" aria-hidden="true"><WifiOff size={18} /></span>
            <span className="min-w-0 flex-1">
                <b className="block text-[14.5px] font-extrabold leading-[1.3]">{w.waiting(n)}</b>
                <small className="block text-[12.5px] font-bold text-amber-800">{w.waitingSmall}</small>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
        </Tap>
    );
};

export default KeptSafeScreen;
