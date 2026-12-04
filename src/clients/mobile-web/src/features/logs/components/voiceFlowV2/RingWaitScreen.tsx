/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (part 03, A4; founder 28 Nov: "No old approved your new suggestion") — the log tab's
 * screen after he stops (voice repair round 2, 4 Dec 2026: after every mic door, in place of the step list):
 *   1. "जतन झालं ✓" pops once his recording is really kept on this phone (the save path's own 'kept' event, `voiceJourneySignal`), with
 *      one success buzz and the short soft sound (`softChime`), then steps aside by itself;
 *   2. the app's own brain animation (`BrainWaiting`: `brain.ts` + `cinematicEngine`) laid out as the approved screen 4:
 *      "थोडं थांबा… / पुन्हा बोलायची गरज नाही" over it, "समजलं" in its core with the count empty (no number until the answer),
 *      and "श्रमसाथी समजून घेत आहे" with the dots at the foot (the name as that drawing writes it). The brain alone, then above the ring of the parts, thinking,
 *      while a quiet light goes round the parts. Founder 4 Dec 2026
 *      (test-build repair 04): the final design's screen 4 (28 Nov) is this brain; the first build of A4 drew Sathi's face ring here
 *      and the brain was missing.
 * It stays exactly as long as the app is waiting for the real answer: it has NO timer that ends it (the founder: "brain screen should
 * remain unless and until the auto bucketing part is being done"). The router replaces it when the answer comes (the result screen then
 * lights the parts he told, `RingReveal`), or when the existing failure / offline paths take over. It never lights a part by itself.
 *
 * Register S8 (4 Dec 2026), to the approved drawing (result-v12-final, screen 4): its panel edge to edge, its sizes, the pale brain, and
 * after the pop a small "जतन झालं ✓" in the top right. Both are shown ONLY on a voice 'kept', which the save path sends once the clip's
 * write on this phone has finished; typed words (their 'kept' comes before any write) show neither.
 *
 * The pop's sub-line in the final design ("छान! आजचं काम जतन झालं") is left out: at this moment only his voice is kept; the work is not yet
 * understood or written (P10). A journey that began before this screen (an earlier recording) is ignored.
 */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useVoiceLayerBottom, useVoiceLayerTopRight } from './VoiceLayer';
import { readVoiceJourney, subscribeVoiceJourney } from '../../../../infrastructure/voice/voiceJourneySignal';
import { logger } from '../../../../infrastructure/observability/Logger';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { hapticFeedback } from '../../../../shared/utils/haptics';
import { playSoftChime } from '../../../../shared/utils/softChime';
import { voiceFlowWords } from '../../../voice/flowV2/voiceFlowWords';
import { liveJourney } from './journeyModel';
import { BrainWaiting, CATEGORY_META, type RingNodeData } from '../shramsathi/understandingRing';
import { RING_V2_ORDER } from '../voiceResult/resultModel';
import { AfterStopNotice } from '../../../voice/components/recorder/AfterStopNotice';

const SANS = "'Noto Sans Devanagari', sans-serif";
const SERIF = "'Noto Serif Devanagari', serif";
const SAFE_TOP = 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))';
const SAFE_BOTTOM = 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))';
/** The approved screen 4's panel (`.bz`). */
const PANEL = 'radial-gradient(120% 80% at 50% 40%, #FFFFFF 0%, #F4FAF4 58%, #E9F3EA 100%)';
/** How long "जतन झालं ✓" stays before it steps aside (the design: about two seconds). */
export const SAVED_POP_MS = 1800;

const POP_CSS = '@keyframes rwPop{0%{transform:scale(.7);opacity:0}100%{transform:none;opacity:1}}'
    + '@keyframes rwFade{0%{opacity:0}100%{opacity:1}}'
    + '@keyframes rwDraw{to{stroke-dashoffset:0}}'
    + '@keyframes rwPill{0%{transform:scale(.4);opacity:0}100%{transform:none;opacity:1}}'
    + '@keyframes rwDot{0%,100%{opacity:.25;transform:translateY(0)}50%{opacity:1;transform:translateY(-2px)}}';

/** The design's `.svpill`: what stays in the top right once the pop has stepped aside. */
const SavedMark: React.FC<{ title: string }> = ({ title }) => (
    <span className="inline-flex items-center gap-[5px] whitespace-nowrap rounded-full border-[1.5px] border-[#9FD9B5] bg-[#E9F8EE] px-2.5 py-1 text-[12.5px] font-extrabold text-[#0F6B3A] motion-safe:[animation:rwPill_.45s_cubic-bezier(.3,1.6,.5,1)_both]"
        data-testid="ring-wait-saved" style={{ fontFamily: SANS }}>
        <i className="grid h-4 w-4 place-items-center rounded-full bg-[#1E9E5A]" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="10" height="10">
                <path d="M3.5 8.4l3 3L12.5 5" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        </i>
        {title}
    </span>
);

/** A line led by the app's name in brand green. */
export const BrandLine: React.FC<{ brand: string; rest: string; testId: string }> = ({ brand, rest, testId }) => (
    <p className="m-0 w-full whitespace-nowrap text-center font-semibold leading-[1.4] tracking-[.1px] text-[#292524]" style={{ fontSize: 'clamp(15px, 5.4vw, 20px)', fontFamily: SANS }}
        data-testid={testId}>
        <span className="text-[#0F6B3A]">{brand}</span> {rest}
    </p>
);

/** The design's `.svov` / `.svcard`: a green tick and "जतन झालं ✓" over the screen. */
const SavedPop: React.FC<{ title: string; onDone: () => void }> = ({ title, onDone }) => (
    <div className="fixed inset-0 z-[55] grid place-items-center bg-[rgba(250,250,247,0.86)] motion-safe:[animation:rwFade_.25s_ease_both]"
        data-testid="saved-pop" role="status" onClick={onDone} style={{ fontFamily: SANS }}>
        <div className="flex w-[268px] max-w-[86vw] flex-col items-center gap-1.5 rounded-[26px] border-2 border-[#9FD9B5] bg-white px-4 pb-4 pt-5 text-center shadow-[0_16px_40px_rgba(15,107,58,0.22)] motion-safe:[animation:rwPop_.5s_cubic-bezier(.3,1.6,.5,1)_both]">
            <span className="grid h-[76px] w-[76px] place-items-center rounded-full bg-[#1E9E5A] shadow-[0_0_0_8px_#E3F5EA]" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="42" height="42">
                    <path d="M5 12.5l4.5 4.5L19 7.5" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round"
                        strokeDasharray="24" className="motion-safe:[stroke-dashoffset:24] motion-safe:[animation:rwDraw_.45s_.25s_ease_forwards]" />
                </svg>
            </span>
            <b className="mt-1.5 text-[30px] font-bold leading-[1.2] text-[#0F6B3A]" style={{ fontFamily: SERIF }} data-testid="saved-pop-title">{title}</b>
        </div>
    </div>
);

/** The foot's name as the approved screen 4 writes it, one word. This screen only; every other screen keeps its own. */
const DRAWN_BRAND_MR = 'श्रमसाथी';

/**
 * The parts round the brain while it waits: the ring's own order and names, none told yet; अडथळा is drawn only when told.
 * A two-part name ("पाणी / सिंचन") breaks after the stroke onto two lines, as the approved screen 4 draws it.
 */
const waitingNodes = (labels: Readonly<Record<string, string>>): RingNodeData[] => RING_V2_ORDER
    .filter(id => id !== 'blockers')
    .map(id => ({ ...CATEGORY_META[id], label: (labels[id] ?? CATEGORY_META[id].label).replace(' / ', ' /<br>'), state: 'neutral' as const }));

export const RingWaitScreen: React.FC = () => {
    const language = useOptionalLanguage()?.language;
    const W = voiceFlowWords(language);
    const nodes = useMemo(() => waitingNodes(voiceFlowWords(language).ringLabels), [language]);
    const [mountedAt] = useState(() => Date.now());
    const snapshot = useSyncExternalStore(subscribeVoiceJourney, readVoiceJourney, readVoiceJourney);
    const journey = liveJourney(snapshot, mountedAt);
    // Only a VOICE 'kept' says the recording is on this phone (it is sent after the clip's write has finished). The typed words'
    // 'kept' is sent before anything is written, so it claims nothing here.
    const kept = journey?.input === 'audio' && journey.keptAt !== undefined;
    const [pop, setPop] = useState<'none' | 'open' | 'closed'>('none');
    const popped = useRef(false);

    useEffect(() => { logger.info('voice_v2.ring.shown'); }, []);
    // The recording is really kept on this phone: the pop, one success buzz, the soft sound — once.
    useEffect(() => {
        if (!kept || popped.current) return;
        popped.current = true;
        setPop('open');
        hapticFeedback.success();
        playSoftChime();
        logger.info('voice_v2.ring.saved_pop');
    }, [kept]);
    // The pop steps aside by itself (a tap also closes it); the ring stays, and the small mark stays in the top right.
    useEffect(() => {
        if (pop !== 'open') return undefined;
        const id = window.setTimeout(() => setPop('closed'), SAVED_POP_MS);
        return () => window.clearTimeout(id);
    }, [pop]);

    // Where the mark goes: the right end of the voice layer's top row; with no such row (the ONE mic's own screen), a row of its own.
    const topRight = useVoiceLayerTopRight();
    const inLayer = useVoiceLayerBottom() !== undefined;
    // The mark stands only while it is true: the recording is kept on this phone (and the pop has stepped aside).
    const mark = kept && pop === 'closed' ? <SavedMark title={`${W.savedTitle} ✓`} /> : null;

    return (
        // the approved screen 4's panel (`.bz`), edge to edge
        <section className="flex min-h-full w-full flex-col items-center" style={{ fontFamily: SANS, background: PANEL }}
            data-testid="ring-wait" data-understood={journey?.understoodAt !== undefined ? 'yes' : 'no'} aria-busy="true">
            <style>{POP_CSS}</style>
            {topRight === undefined && (
                <div className="flex w-full shrink-0 items-center justify-end px-3 pb-1.5 pt-2.5" data-testid="ring-wait-top"
                    style={{ minHeight: inLayer ? 52 : `calc(52px + ${SAFE_TOP})`, paddingTop: inLayer ? undefined : `calc(10px + ${SAFE_TOP})` }}>
                    {mark}
                </div>
            )}
            {topRight && mark && createPortal(mark, topRight)}
            {/* the approved screen 4's head (`.bz-head`) */}
            <div className="min-h-[50px] w-full px-4 pt-1 text-center" data-testid="ring-wait-head">
                <b className="block text-[19px] font-bold leading-[1.3] text-[#14532D]" style={{ fontFamily: SERIF }}>{W.waitTitle}</b>
                <span className="block text-[12.5px] font-bold text-[#5F6B63]">{W.waitSub}</span>
            </div>
            {/* The length limit ended it, or sound is missing from it: said here, never silently. */}
            <div className="w-full px-4 pt-2 empty:hidden"><AfterStopNotice /></div>
            {/* the view (`.bz-view`): as wide as the screen; on a short phone it gives way so the foot stays in sight */}
            <div className="w-full" style={{ maxWidth: 'min(440px, calc((100dvh - 178px) * 440 / 589))' }} data-testid="ring-wait-brain" aria-hidden="true">
                <BrainWaiting nodes={nodes} coreWord={language === 'en' ? 'Understood' : undefined} />
            </div>
            {/* the approved screen 4's foot (`.bz-foot`): the dots, then who is at work */}
            <p className="m-0 mt-auto flex w-full items-center justify-center gap-2 pt-2 text-center text-[13.5px] font-extrabold text-[#3F5A48]" style={{ paddingBottom: `calc(14px + ${SAFE_BOTTOM})` }} role="status" data-testid="ring-wait-line">
                <span className="inline-flex gap-[3px]" aria-hidden="true" data-testid="ring-wait-dots">
                    {[0, 1, 2].map(i => (
                        <i key={i} className="h-1.5 w-1.5 rounded-full bg-[#1E9E5A] motion-safe:[animation:rwDot_1.2s_ease-in-out_infinite]" style={{ animationDelay: `${i * 0.15}s` }} />
                    ))}
                </span>
                <span>{`${language === 'en' ? W.brand : DRAWN_BRAND_MR} ${W.understandingRest}`}</span>
            </p>
            {pop === 'open' && <SavedPop title={`${W.savedTitle} ✓`} onDone={() => setPop('closed')} />}
        </section>
    );
};

export default RingWaitScreen;
