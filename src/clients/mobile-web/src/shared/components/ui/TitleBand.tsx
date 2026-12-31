/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (Task W2.2; the approved titles page, A0 "the header look", 31 Dec 2026) - the ONE header
 * of every inner page, full-screen step and sheet:
 *   - a soft clay band (#FBF5EC, the farm-name board's colour) with a thin line under it, 60 px tall;
 *   - the name in the app's Devanagari heading face (Noto Serif Devanagari), bold, 20 px, dark green, in the TRUE middle
 *     of the screen (English names in the app's English face), with a short gold line (32 x 3 px) under it;
 *   - an optional line under the name (a count, a date, a plot), 13.5 px, also in the middle;
 *   - side items stay where they are today; the name leaves the same gap on both sides (the wider side's), so it stays
 *     in the true middle and never runs under them;
 *   - a name that does not fit on one line drops to 17 px on two lines. It is never cut: if two lines do not hold it,
 *     the text-fit gate reports it and the screen's words are shortened (founder's text-fit rule, 31 Dec);
 *   - while the page is scrolled down the band is the slim 48 px bar;
 *   - a sheet (`variant="sheet"`) draws the band under its grab handle, with round top corners and no close cross.
 * Not used on home and its tabs, the first-run dawn steps, or while recording.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

const BAND_BG = '#FBF5EC';
const BAND_LINE = '#EAD9A8';
const NAME_GREEN = '#064E3B';
const GOLD = '#A8842F';
const HANDLE = '#D9C9A8';
const SERIF = "'Noto Serif Devanagari', 'Noto Sans Devanagari', serif";
const SANS = "'Noto Sans Devanagari', sans-serif";
const LATIN = "'DM Sans', sans-serif";
/** The side items' own inset from the screen edge, and the gap the name keeps from them. */
const SIDE_INSET_PX = 10;
const SIDE_GAP_PX = 4;
const PLAIN_PAD_PX = 16;
/** Slim while scrolled past this; full again only back near the top (no flicker on a short page). */
const SLIM_AFTER_PX = 24;
const FULL_BEFORE_PX = 4;

const DEVANAGARI = /[\u0900-\u097F]/;

/** The nearest scroll area above `el` (the app's one page scroll area), else the window. */
function scrollParentOf(el: HTMLElement | null): HTMLElement | Window | null {
    if (typeof window === 'undefined') return null;
    for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
        const overflowY = window.getComputedStyle(node).overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll') return node;
    }
    return window;
}

function useScrolledDown(ref: React.RefObject<HTMLElement | null>, active: boolean): boolean {
    const [scrolled, setScrolled] = useState(false);
    useEffect(() => {
        if (!active) { setScrolled(false); return undefined; }
        const parent = scrollParentOf(ref.current);
        if (!parent) return undefined;
        const top = () => (parent instanceof HTMLElement ? parent.scrollTop : window.scrollY);
        const check = () => setScrolled(was => (was ? top() > FULL_BEFORE_PX : top() > SLIM_AFTER_PX));
        check();
        parent.addEventListener('scroll', check, { passive: true });
        return () => parent.removeEventListener('scroll', check);
    }, [ref, active]);
    return scrolled;
}

/**
 * Does the name fit on one line at the full 20 px? Read on the name itself, set for a moment to one line at 20 px and
 * put back before the screen is drawn (no second copy of the words in the page).
 */
function fitsOneLine(name: HTMLElement): boolean {
    const { whiteSpace, fontSize, overflow } = name.style;
    name.style.whiteSpace = 'nowrap';
    name.style.fontSize = '20px';
    name.style.overflow = 'hidden';
    const fits = name.scrollWidth <= name.clientWidth + 0.5;
    name.style.whiteSpace = whiteSpace;
    name.style.fontSize = fontSize;
    name.style.overflow = overflow;
    return fits;
}

export const TitleBand: React.FC<{
    title: string;
    /** The line under the name: words, or (r18 W10.1) a screen's own small part, such as its state line with its colour. */
    sub?: React.ReactNode;
    left?: React.ReactNode;
    right?: React.ReactNode;
    variant?: 'page' | 'sheet';
    testId?: string;
    /**
     * r18 W10.1: a full-screen step whose band sits OVER its own scroll area (not inside it) says when that area is scrolled down, so
     * the band is still the slim 48 px bar then. Absent: the band reads the scroll area it sits in.
     */
    scrolled?: boolean;
}> = ({ title, sub, left, right, variant = 'page', testId = 'page-title', scrolled: scrolledGiven }) => {
    const bandRef = useRef<HTMLDivElement>(null);
    const boxRef = useRef<HTMLSpanElement>(null);
    const nameRef = useRef<HTMLHeadingElement>(null);
    const leftRef = useRef<HTMLSpanElement>(null);
    const rightRef = useRef<HTMLSpanElement>(null);
    const [side, setSide] = useState(0);
    const [twoLines, setTwoLines] = useState(false);
    const sheet = variant === 'sheet';
    const scrolledHere = useScrolledDown(bandRef, !sheet && scrolledGiven === undefined);
    const scrolled = scrolledGiven ?? scrolledHere;
    const latin = !DEVANAGARI.test(title);

    // The equal gap on both sides, and whether the name fits on one line at 20 px.
    const hasLeft = Boolean(left);
    const hasRight = Boolean(right);
    useLayoutEffect(() => {
        const measure = () => {
            setSide(Math.max(leftRef.current?.offsetWidth ?? 0, rightRef.current?.offsetWidth ?? 0));
            if (nameRef.current) setTwoLines(!fitsOneLine(nameRef.current));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        // Measured again on the next frame (a font that loads late, a side item that grows), never inside the
        // observer's own turn, so a new size never feeds back into the same observation.
        let frame = 0;
        const later = () => {
            if (typeof requestAnimationFrame === 'undefined') { measure(); return; }
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(measure);
        };
        const observer = new ResizeObserver(later);
        [boxRef.current, leftRef.current, rightRef.current, nameRef.current].forEach(el => { if (el) observer.observe(el); });
        return () => {
            observer.disconnect();
            if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(frame);
        };
    }, [title, hasLeft, hasRight]);

    const pad = side > 0 ? side + SIDE_INSET_PX + SIDE_GAP_PX : PLAIN_PAD_PX;
    const slim = scrolled && !sheet;
    const nameSize = twoLines ? 17 : slim ? 16.5 : 20;
    const nameFont = latin ? LATIN : SERIF;
    const nameWeight = latin ? 800 : 700;

    return (
        <div ref={bandRef} data-testid="title-band" data-variant={variant} data-scrolled={slim ? 'yes' : 'no'} data-lines={twoLines ? '2' : '1'}
            className={`relative flex items-center justify-center text-center transition-[min-height,padding] duration-150 ${sheet ? 'rounded-t-3xl' : ''}`}
            style={{
                minHeight: sheet ? 74 : slim ? 48 : 60,
                paddingTop: sheet ? 18 : slim ? 4 : 5,
                paddingBottom: slim ? 5 : 6,
                paddingLeft: pad,
                paddingRight: pad,
                background: BAND_BG,
                borderBottom: `1px solid ${BAND_LINE}`,
            }}>
            {sheet && <span aria-hidden="true" data-part="handle" className="absolute left-1/2 top-[7px] h-1 w-10 -translate-x-1/2 rounded" style={{ background: HANDLE }} />}
            {left && (
                <span ref={leftRef} data-part="left" className="absolute bottom-0 flex items-center gap-1.5"
                    style={{ left: SIDE_INSET_PX, top: sheet ? 12 : 0 }}>{left}</span>
            )}
            {right && (
                <span ref={rightRef} data-part="right" className="absolute bottom-0 flex items-center gap-1.5"
                    style={{ right: SIDE_INSET_PX, top: sheet ? 12 : 0 }}>{right}</span>
            )}
            <span ref={boxRef} className="relative block w-full min-w-0">
                <h1 ref={nameRef} data-testid={testId} className="m-0"
                    style={{ fontFamily: nameFont, fontWeight: nameWeight, fontSize: nameSize, lineHeight: twoLines ? 1.55 : 1.6, color: NAME_GREEN }}>
                    {title}
                </h1>
                <i aria-hidden="true" data-part="gold" className="mx-auto block rounded-[3px]"
                    style={{ width: slim ? 24 : 32, height: 3, marginTop: slim ? 2 : 4, background: GOLD }} />
                {sub && (
                    <span data-testid={`${testId}-sub`} className="block"
                        style={{ marginTop: slim ? 1 : 3, fontFamily: latin ? LATIN : SANS, fontWeight: 700, fontSize: slim ? 11.5 : 13.5, lineHeight: 1.35, color: '#57534E' }}>
                        {sub}
                    </span>
                )}
            </span>
        </div>
    );
};

export default TitleBand;
