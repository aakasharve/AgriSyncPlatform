/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (part 03, A1; the founder's final design result-v12-final, 28 Nov) — the plot page
 * and the mic page are two pages, one swipe apart (the design's `.s1two`, `#s1plot` / `#s1mic`):
 *   - `MicPageBar`: on the plot page, once a place is chosen, the green bar "<place> — निवडले" / "वर सरका — बोलायला सुरुवात"; a tap
 *     opens the mic page. Inside the voice layer it is the layer's bottom bar (it never scrolls away), as the design pins it to the
 *     foot of the page.
 *   - `useSwipeUp`: one swipe up on the plot page opens the mic page too — only when the page has nothing more to scroll, so pushing
 *     a long plot list up never opens it by accident. A mouse drag does the same on a computer (not the wheel: scrolling is not asking
 *     for the mic). Voice repair round 2 (4 Dec): the swipe must be deliberate and clearly upward, so a tab swipe or a drift never
 *     opens the mic.
 *   - `MicPage`: the mic page's frame: "प्लॉट बदला" (back to the plot page; hidden while he speaks) above what the caller draws (the
 *     recorder, whose card runs the 3 s countdown).
 * Owns no audio and no timer. The words are the design's, from `voiceFlowWords`.
 *
 * Founder 4 Dec 2026 (test-build repair 02): the upward slide was not discoverable, and it did not work where it was asked for.
 * The swipe was heard only on the plot page's own content (the top third of the screen): a swipe on the green bar that says
 * "वर सरका", or in the empty middle, did nothing. Now the bar hears it too (and follows the finger up), the plot page fills the
 * screen (`LogEntryFlow`), and above the bar the direction is drawn and moving (`SlideUpGuide`: chevrons lighting upward, a
 * finger sliding up, the bar itself lifting). No new tap, button or confirmation.
 */
import React, { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Pointer } from 'lucide-react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { voiceFlowWords } from '../../../voice/flowV2/voiceFlowWords';
import { BackStrip, BACK_STRIP_CLEARANCE, useBackStripPlace } from '../../../../shared/components/ui/BackStrip';
import { useVoiceLayerBottom } from '../voiceFlowV2/VoiceLayer';

const SANS = "'Noto Sans Devanagari', sans-serif";
/** A finger must travel this far up (px): a deliberate swipe, not a drift (the design's 40 opened the mic on small moves). */
export const SWIPE_UP_PX = 80;
/** A mouse dragged up this far (px) opens it too. */
export const MOUSE_DRAG_PX = 80;
/** ...and the move must be clearly more up than sideways: at least this many times. */
export const SWIPE_DOMINANCE = 2;
/** Sideways this far (px) and more than up: it is a sideways swipe, and this touch can no longer open the mic. */
export const SIDEWAYS_CANCEL_PX = 24;

/** The design's `upin` (the bar comes up), `upbob` (its arrow nods up) and the mic page sliding up into place; repair 02 adds
 *  `vfLift` (the whole bar lifts and settles, as if being slid), `vfRun` (a chevron lights and travels up) and `vfFinger`. */
const PAGE_CSS = '@keyframes vfUpIn{0%{transform:translateY(40px);opacity:0}100%{transform:none;opacity:1}}'
    + '@keyframes vfUpBob{50%{transform:translateY(-6px)}}'
    + '@keyframes vfMicUp{0%{transform:translateY(64px);opacity:0}100%{transform:none;opacity:1}}'
    + '@keyframes vfLift{0%,45%,100%{transform:translateY(0)}66%{transform:translateY(-14px)}82%{transform:translateY(-2px)}}'
    + '@keyframes vfRun{0%{opacity:.12;transform:translateY(10px)}45%{opacity:1}100%{opacity:.12;transform:translateY(-10px)}}'
    + '@keyframes vfFinger{0%{opacity:0;transform:translateY(30px)}18%{opacity:1}72%{opacity:1;transform:translateY(-34px)}100%{opacity:0;transform:translateY(-42px)}}';
/** The three chevrons from the top: each lights after the one under it (and, standing still, fades downwards). */
const CHEVRONS = [{ delay: 0.36, still: 1 }, { delay: 0.18, still: 0.65 }, { delay: 0, still: 0.35 }] as const;

/** The design's up chevron. */
const UpChevron: React.FC<{ className?: string }> = ({ className }) => (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <path d="M6 15l6-6 6 6" />
    </svg>
);

/** The nearest ancestor that scrolls up and down, or null when nothing around the page scrolls. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
    for (let n = el.parentElement; n; n = n.parentElement) {
        const overflowY = window.getComputedStyle(n).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && n.scrollHeight > n.clientHeight) return n;
    }
    return null;
}

/** Nothing more to scroll to below: a swipe up here cannot be a scroll. */
export function atScrollEnd(el: HTMLElement): boolean {
    const s = scrollerOf(el);
    return !s || s.scrollTop + s.clientHeight >= s.scrollHeight - 2;
}

/**
 * One deliberate swipe up (or a mouse drag up) on `ref` calls `onSwipe` once, while `enabled`. `onDrag` hears how far up the
 * finger is while the swipe is still short of it (0 again when it ends), so what he holds can move with him.
 */
export function useSwipeUp(ref: RefObject<HTMLElement | null>, enabled: boolean, onSwipe: () => void, onDrag?: (px: number) => void): void {
    const latest = useRef(onSwipe);
    latest.current = onSwipe;
    const dragRef = useRef(onDrag);
    dragRef.current = onDrag;
    useEffect(() => {
        const el = ref.current;
        if (!el || !enabled) return undefined;
        let start: { x: number; y: number; atEnd: boolean } | null = null;
        let done = false;
        const fire = () => { if (done) return; done = true; start = null; dragRef.current?.(0); latest.current(); };
        const begin = (x: number, y: number) => { start = { x, y, atEnd: atScrollEnd(el) }; };
        const end = () => { start = null; dragRef.current?.(0); };
        const move = (x: number, y: number, px: number) => {
            if (!start?.atEnd) return;
            const up = start.y - y;
            const side = Math.abs(x - start.x) || 0;
            if (side > SIDEWAYS_CANCEL_PX && side > up) { end(); return; }
            const upward = up >= side * SWIPE_DOMINANCE;
            if (upward && up >= px) fire(); else dragRef.current?.(upward ? Math.max(0, up) : 0);
        };
        const touchStart = (e: TouchEvent) => { if (e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY); else end(); };
        const touchMove = (e: TouchEvent) => { if (e.touches.length === 1) move(e.touches[0].clientX, e.touches[0].clientY, SWIPE_UP_PX); };
        const pointerDown = (e: PointerEvent) => { if (e.pointerType === 'mouse') begin(e.clientX, e.clientY); };
        const pointerMove = (e: PointerEvent) => { if (e.pointerType === 'mouse' && (e.buttons & 1) === 1) move(e.clientX, e.clientY, MOUSE_DRAG_PX); };
        el.addEventListener('touchstart', touchStart, { passive: true });
        el.addEventListener('touchmove', touchMove, { passive: true });
        el.addEventListener('touchend', end, { passive: true });
        el.addEventListener('touchcancel', end, { passive: true });
        el.addEventListener('pointerdown', pointerDown);
        el.addEventListener('pointermove', pointerMove);
        el.addEventListener('pointerup', end);
        return () => {
            el.removeEventListener('touchstart', touchStart);
            el.removeEventListener('touchmove', touchMove);
            el.removeEventListener('touchend', end);
            el.removeEventListener('touchcancel', end);
            el.removeEventListener('pointerdown', pointerDown);
            el.removeEventListener('pointermove', pointerMove);
            el.removeEventListener('pointerup', end);
        };
    }, [ref, enabled]);
}

export interface MicPageBarProps {
    /** "द्राक्ष · प्लॉट १" — the place he chose, in the screen's language. */
    placeOf: (language: string | undefined) => string | undefined;
    onOpen: () => void;
}

/** Repair 02: the direction drawn, not only written. Decoration only: it takes no tap and adds no step. */
const SlideUpGuide: React.FC = () => (
    <div data-testid="flow-slide-guide" aria-hidden="true" className="pointer-events-none flex h-[104px] items-center justify-center gap-4 text-[#0F6B3A]">
        <span className="flex flex-col items-center">
            {CHEVRONS.map(c => (
                <span key={c.delay} data-testid="flow-slide-chevron" className="-my-[7px] block motion-safe:[animation:vfRun_1.4s_ease-in-out_infinite]"
                    style={{ opacity: c.still, animationDelay: `${c.delay}s` }}>
                    <UpChevron className="h-11 w-11" />
                </span>
            ))}
        </span>
        <span data-testid="flow-slide-finger" className="block motion-safe:[animation:vfFinger_1.4s_cubic-bezier(.4,0,.2,1)_infinite]">
            <Pointer className="h-12 w-12" strokeWidth={1.9} />
        </span>
    </div>
);

/** How far the bar follows his finger before the page itself moves. */
const FOLLOW_MAX_PX = SWIPE_UP_PX;

/** The plot page's green bar (the design's `.upbar`), with the upward guide over it. A swipe up on either opens the mic page. */
export const MicPageBar: React.FC<MicPageBarProps> = ({ placeOf, onOpen }) => {
    const language = useOptionalLanguage()?.language;
    const w = voiceFlowWords(language);
    const place = placeOf(language) ?? '';
    const slot = useVoiceLayerBottom();
    // The bar is drawn into the layer's bottom slot, outside the plot page's own element: it hears its own swipe.
    const room = useRef<HTMLDivElement | null>(null);
    const [mounted, setMounted] = useState(false);
    const attach = useCallback((el: HTMLDivElement | null) => { room.current = el; setMounted(el !== null); }, []);
    const [drag, setDrag] = useState(0);
    useSwipeUp(room, mounted, onOpen, setDrag);
    // R18 phone test (N-G/H): in the layer's bottom slot the bar sits on the screen's foot, where the plot page's मागे strip is
    // fixed. While a strip shows, the bar's room ends with the strip's height (which holds the safe area), so the bar stands above
    // it. Outside a layer the bar is in the page's flow and the strip's own spacer keeps it clear.
    const stripPlace = useBackStripPlace();
    const clearsBack = slot !== undefined && stripPlace !== null;
    const bar = (
        <div ref={attach} className="touch-none px-3.5 pt-1" data-testid="flow-mic-bar-room" data-clears-back={clearsBack ? 'yes' : 'no'}
            style={{ fontFamily: SANS, paddingBottom: clearsBack ? `calc(0.75rem + ${BACK_STRIP_CLEARANCE})` : 'calc(0.75rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))' }}>
            <style>{PAGE_CSS}</style>
            <SlideUpGuide />
            <div data-testid="flow-mic-bar-lift" className={drag > 0 ? undefined : 'motion-safe:[animation:vfLift_2.1s_ease-in-out_.6s_infinite]'}
                style={drag > 0 ? { transform: `translateY(-${Math.min(drag, FOLLOW_MAX_PX)}px)` } : undefined}>
                <button type="button" data-testid="flow-mic-bar" onClick={onOpen} aria-label={`${w.barChosen(place)}. ${w.barSwipe}`}
                    className="relative flex min-h-[82px] w-full items-center gap-3 rounded-[22px] border-0 bg-[#0F6B3A] px-3.5 pb-2.5 pt-4 text-left text-white shadow-[0_10px_24px_rgba(15,107,58,0.3)] active:scale-[0.99] motion-safe:[animation:vfUpIn_.4s_cubic-bezier(.3,1.4,.5,1)_both]">
                    {/* the grip of a panel that is pulled up */}
                    <span aria-hidden="true" data-testid="flow-mic-bar-grip" className="absolute left-1/2 top-[7px] h-[5px] w-14 -translate-x-1/2 rounded-full bg-white/70" />
                    <span className="grid h-[46px] w-[46px] flex-none place-items-center rounded-full bg-white/[0.18] motion-safe:[animation:vfUpBob_1.2s_ease-in-out_infinite]">
                        <UpChevron className="h-7 w-7" />
                    </span>
                    <span className="min-w-0">
                        <b className="block text-[15.5px] font-extrabold leading-[1.3]" data-testid="flow-mic-bar-place">{w.barChosen(place)}</b>
                        <small className="block text-[17px] font-extrabold leading-[1.35] text-[#D1FAE5]">{w.barSwipe}</small>
                    </span>
                </button>
            </div>
        </div>
    );
    if (slot === undefined) return bar;
    return slot ? createPortal(bar, slot) : null;
};

export interface MicPageProps {
    /** He is speaking: "प्लॉट बदला" steps away (the recording screen is his). */
    recording: boolean;
    onChangePlot: () => void;
    children: React.ReactNode;
}

/** The mic page (the design's `#s1mic`): "प्लॉट बदला", then the recorder. It opens at its top. */
export const MicPage: React.FC<MicPageProps> = ({ recording, onChangePlot, children }) => {
    const language = useOptionalLanguage()?.language;
    const top = useRef<HTMLDivElement>(null);
    useEffect(() => { top.current?.scrollIntoView?.({ block: 'start' }); }, []);
    return (
        <>
            <div ref={top} className="flex flex-col gap-2.5 pt-1 motion-safe:[animation:vfMicUp_.5s_cubic-bezier(.65,0,.25,1)_both]" style={{ fontFamily: SANS }} data-testid="flow-mic-page">
                <style>{PAGE_CSS}</style>
                {children}
            </div>
            {/* r18 W10.1 (approved back page): the "प्लॉट बदला" chip goes; मागे at the bottom goes back to the plot choice. Never while he speaks.
                R18 phone test: drawn OUTSIDE the sliding page - a fixed strip inside an element that moves is placed against that element. */}
            {!recording && <BackStrip onBack={onChangePlot} aboveTabs={false} testId="flow-change-plot" language={language} />}
        </>
    );
};
