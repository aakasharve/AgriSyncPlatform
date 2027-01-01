/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (Task W2.1; the approved back page, 31 Dec 2026) - the ONE back control of every inner
 * page, step and sheet: its own white strip ("lane") with a thin top line, holding one big grey-and-white button, the
 * arrow in a grey circle and मागे in large bold (English "Back"). Never green, so it is never taken for जतन करा or any
 * button that does something. Nothing else is ever put in this strip.
 *
 * Where it sits - always the last strip of the screen:
 *   - on top of the bottom tabs while the tabs are shown (with room under the button, so the raised शेड्यूल button never
 *     touches it);
 *   - on the screen's bottom edge, inside the phone's safe area, when the tabs are not shown (a full-screen step or a
 *     sheet passes `aboveTabs={false}`; a page whose tabs stepped away for an overlay follows them down too);
 *   - while he types it steps away, as the tabs do, and comes back when the keyboard closes.
 * The strip is never counted as an overlay by the bar's FOOT-1 rule (`shared/utils/bottomBar.ts`): its full-width
 * layer lets taps through (`pointer-events-none`) and only the lane itself takes them, so the bar never steps away
 * for it and nothing of it sits behind the bar.
 *
 * Room: a page's last line is never under the strip. By default an in-flow spacer is drawn where the strip is placed
 * (the end of a page or sheet). A strip drawn from the TOP of a page (`PageBar`) asks the app's scroll area for the
 * room at its end instead (`room="frame"`, drawn by `BackStripRoom`).
 *
 * R18 phone test (note on N-G/H, "the back navigation is overlapped"): nothing fixed is drawn over the strip either. While a
 * strip is really on screen it says where (`useBackStripPlace`: on the tabs, or on the screen's edge). A floating note (a toast,
 * the "+" button, a sticky save row) sits at the note room `useNoteBottom()`: the bar's room, or, while the strip rides on the
 * tabs (where the bar's room is under the strip), just above the strip. A bar in the voice layer's bottom slot (`MicPageBar`)
 * ends with the strip's height while one shows.
 */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft } from 'lucide-react';
import { t } from '../../../i18n/translations';
import { registerPageBack } from '../../../core/navigation/backStack';
import { BOTTOM_BAR_CLEARANCE, BOTTOM_BAR_RAISE_PX, BOTTOM_BAR_ROW_PX } from '../../utils/bottomBar';

/** The strip's own height: the 56 px button and 6 px above and below it. */
export const BACK_STRIP_PX = 68;
/** The room a fixed footer leaves for the back strip under it (FOOT-1 sweep: one named room, like BOTTOM_BAR_CLEARANCE). */
export const BACK_STRIP_CLEARANCE = `calc(${BACK_STRIP_PX}px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))`;
const BUTTON_PX = 56;
const LANE_PAD_PX = (BACK_STRIP_PX - BUTTON_PX) / 2;
/** Room under the button on top of the tabs: the raised शेड्यूल button stands this far above the bar, plus a gap. */
const OVER_TABS_PAD_PX = BOTTOM_BAR_RAISE_PX + 4;
/** The lane's thin top line. */
const LANE_LINE_PX = 1;
/** Between a floating note and the top of the strip under it. */
const NOTE_GAP_PX = 8;
/**
 * The room a floating note leaves under it while the strip rides on the tabs: the bar's row, the whole lane on it (its line,
 * the padding over and under the button, the button) and a small gap, plus the phone's safe area.
 */
export const BACK_STRIP_ON_TABS_CLEARANCE = `calc(${BOTTOM_BAR_ROW_PX + LANE_LINE_PX + LANE_PAD_PX + BUTTON_PX + OVER_TABS_PAD_PX + NOTE_GAP_PX}px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))`;
const SAFE_AREA_BOTTOM = 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))';

// ── Where a strip is on screen right now (R18 phone test: nothing is drawn over it) ─────────────────────────────
export type BackStripPlace = 'tabs' | 'edge';
const shownStrips = new Map<symbol, BackStripPlace>();
const placeListeners = new Set<() => void>();
const subscribePlace = (listener: () => void) => { placeListeners.add(listener); return () => { placeListeners.delete(listener); }; };
/** On the tabs wins: that strip stands highest, so a note clears every strip when it clears that one. */
const readPlace = (): BackStripPlace | null => {
    let place: BackStripPlace | null = null;
    for (const p of shownStrips.values()) { if (p === 'tabs') return 'tabs'; place = 'edge'; }
    return place;
};
const readNoPlace = (): BackStripPlace | null => null;
const tellPlace = () => placeListeners.forEach(l => l());
function showStrip(place: BackStripPlace): () => void {
    const key = Symbol('back-strip');
    shownStrips.set(key, place);
    tellPlace();
    return () => { shownStrips.delete(key); tellPlace(); };
}

/** Where a back strip is on screen now: riding on the tabs, on the screen's edge, or none shown (a closed sheet's, or one away while he types). */
export function useBackStripPlace(): BackStripPlace | null {
    return useSyncExternalStore(subscribePlace, readPlace, readNoPlace);
}

/** The `bottom` of a floating note: the bar's room, or just above the strip while it rides on the tabs (the bar's room is under it there). */
export function useNoteBottom(): string {
    return useBackStripPlace() === 'tabs' ? BACK_STRIP_ON_TABS_CLEARANCE : BOTTOM_BAR_CLEARANCE;
}

/**
 * The note room for a note drawn inside a big page: `<AtNoteRoom>{noteBottom => <div … style={{ bottom: noteBottom }} />}</AtNoteRoom>`.
 * Only the note reads the room, so the page around it is not drawn again each time a strip comes or goes.
 */
export const AtNoteRoom: React.FC<{ children: (noteBottom: string) => React.ReactElement }> = ({ children }) => children(useNoteBottom());
const DEVANAGARI_FONT = "'Noto Sans Devanagari', sans-serif";
const LATIN_FONT = "'DM Sans', sans-serif";

/** Is the app's bottom bar on screen right now? Read from the bar itself (`BottomNavigation`'s `data-hidden`). */
function barShown(): boolean {
    if (typeof document === 'undefined') return false;
    const bar = document.querySelector('[data-testid="bottom-nav"]');
    return !!bar && bar.getAttribute('data-hidden') !== 'yes';
}

function useBarShown(follow: boolean): boolean {
    const [shown, setShown] = useState(() => follow && barShown());
    useEffect(() => {
        if (!follow || typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
            setShown(false);
            return undefined;
        }
        const check = () => setShown(barShown());
        const observer = new MutationObserver(check);
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-hidden'] });
        check();
        return () => observer.disconnect();
    }, [follow]);
    return shown;
}

/** Text is being typed (a field has the focus), so the phone's keyboard is up: the strip steps away like the tabs. */
const isTyping = (el: Element | null): boolean => {
    if (!el) return false;
    if ((el as HTMLElement).isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image', 'hidden'].includes(type);
};

function useTyping(): boolean {
    const [typing, setTyping] = useState(() => typeof document !== 'undefined' && isTyping(document.activeElement));
    useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const check = () => setTyping(isTyping(document.activeElement));
        // focusout fires before the next field takes the focus: read the settled focus one turn later.
        const later = () => { setTimeout(check, 0); };
        document.addEventListener('focusin', check);
        document.addEventListener('focusout', later);
        return () => {
            document.removeEventListener('focusin', check);
            document.removeEventListener('focusout', later);
        };
    }, []);
    return typing;
}

// ── The room a top-drawn strip asks of the app's scroll area (PageBar) ──────────────────────────────────────────
let frameAsks = 0;
const roomListeners = new Set<() => void>();
const subscribeRoom = (listener: () => void) => { roomListeners.add(listener); return () => { roomListeners.delete(listener); }; };
const readRoom = () => frameAsks;
const readNoRoom = () => 0;

/** Drawn once, at the end of the app's scroll area: the strip's room while a page drawn from its top shows one. */
export const BackStripRoom: React.FC = () => {
    const asks = useSyncExternalStore(subscribeRoom, readRoom, readNoRoom);
    return asks > 0 ? <div aria-hidden="true" data-testid="back-strip-room" style={{ height: BACK_STRIP_PX }} /> : null;
};

export const BackStrip: React.FC<{
    onBack: () => void;
    /** `false` for a full-screen step or a sheet: the strip stays on the screen's edge. Otherwise it rides on the tabs while they show. */
    aboveTabs?: boolean;
    testId?: string;
    /** The screen's language (one language per screen): English reads "Back". */
    language?: string | null;
    /** A screen's own word for it, when it already has one (`PageBar`'s `backLabel`). */
    label?: string;
    /** Where the page's room for the strip is drawn: here, in the flow (default), or at the end of the app's scroll area. */
    room?: 'here' | 'frame';
    /**
     * Is the strip on screen? A sheet that stays mounted while closed (slid away) passes its `open`, so the phone's back
     * never runs a closed sheet's back. Default true.
     */
    active?: boolean;
    /** While the page is busy (a save in flight) the back waits: the button is off and the phone's back does nothing either. */
    disabled?: boolean;
}> = ({ onBack, aboveTabs, testId = 'page-back', language, label, room = 'here', active = true, disabled = false }) => {
    const english = language === 'en';
    const word = label ?? t('common.back', english ? 'en' : 'mr');
    const overTabs = useBarShown(aboveTabs !== false);
    const typing = useTyping();

    // spec: r18-build-plan-2026-12-31 (Task W10.3) - the phone's back (swipe or button) does exactly what this strip does:
    // while the strip is shown, its back is the newest page back the phone's back takes (`useAndroidBackButton`).
    const latestBack = useRef(onBack);
    latestBack.current = disabled ? () => undefined : onBack;
    useEffect(() => {
        if (!active) return undefined;
        return registerPageBack(() => latestBack.current());
    }, [active]);

    // R18 phone test: while it is on screen it says where, so nothing fixed is drawn over it (before paint: nothing jumps after).
    const place: BackStripPlace = overTabs ? 'tabs' : 'edge';
    useLayoutEffect(() => {
        if (!active || typing) return undefined;
        return showStrip(place);
    }, [active, typing, place]);

    useEffect(() => {
        if (room !== 'frame') return undefined;
        frameAsks += 1;
        roomListeners.forEach(l => l());
        return () => {
            frameAsks -= 1;
            roomListeners.forEach(l => l());
        };
    }, [room]);

    return (
        <>
            {room === 'here' && (
                <div aria-hidden="true" data-testid={`${testId}-room`}
                    style={{ height: overTabs ? BACK_STRIP_PX : `calc(${BACK_STRIP_PX}px + ${SAFE_AREA_BOTTOM})` }} />
            )}
            <div data-testid="back-strip" data-place={overTabs ? 'tabs' : 'edge'} data-away={typing ? 'yes' : 'no'}
                className={`pointer-events-none fixed inset-x-0 bottom-0 z-30 transition-transform duration-200 ${typing ? 'invisible translate-y-full' : 'translate-y-0'}`}
                style={{ paddingBottom: overTabs ? `calc(${BOTTOM_BAR_ROW_PX}px + ${SAFE_AREA_BOTTOM})` : '0px' }}>
                <div data-part="lane"
                    className="pointer-events-auto border-t border-stone-200 bg-white px-3 shadow-[0_-8px_16px_-12px_rgba(28,25,23,0.45)]"
                    style={{
                        paddingTop: LANE_PAD_PX,
                        paddingBottom: overTabs ? OVER_TABS_PAD_PX : `calc(${LANE_PAD_PX}px + ${SAFE_AREA_BOTTOM})`,
                    }}>
                    {/* data-mic-exit: a way out, drawn faint while a recorder holds the mic (index.css, recordingPathBusy). */}
                    <button type="button" onClick={onBack} data-testid={testId} aria-label={word} data-mic-exit disabled={disabled}
                        className="flex min-h-[56px] w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-stone-400 bg-stone-50 text-[19px] font-extrabold text-stone-900 transition-transform duration-150 active:scale-[0.98] active:bg-stone-100 disabled:opacity-50"
                        style={{ height: BUTTON_PX, fontFamily: english ? LATIN_FONT : DEVANAGARI_FONT }}>
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-stone-200" aria-hidden="true">
                            <ArrowLeft size={20} strokeWidth={2.4} />
                        </span>
                        {word}
                    </button>
                </div>
            </div>
        </>
    );
};

export default BackStrip;
