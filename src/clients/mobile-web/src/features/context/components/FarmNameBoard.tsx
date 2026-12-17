/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * FarmNameBoard — the farmer's own nameboard, top of every screen.
 *
 * spec: founder ruling 2026-08-30 (design approved from
 * `G:\VALIDATION\HOome_Screen Redesign\variation-2.html`)
 *
 * WHAT THIS REPLACES, AND WHY
 * ---------------------------
 * Row 1 used to carry six things: the profile avatar, the operator's first
 * name, the farm chip with its plot count, the Shram Safal lockup, the weather
 * chip and the voice trigger. The founder read it as "messy", and the specific
 * defect he named was that the avatar's label rendered
 * `activeOperator.name.split(' ')[0]` — the FARMER's name — sitting 40px from
 * the FARM's name. The same word twice, meaning two different things.
 *
 * His ruling: the farm name becomes the hero, on a board he owns. The plot
 * count and the owner name are gone from this row entirely (both are still
 * reachable — plots in the farm switcher, the owner in the Setup Hub). The
 * avatar keeps its job but is now labelled `सेट-अप केंद्र`, the app's own name
 * for the surface it opens, instead of repeating the farmer at himself.
 *
 * WHY FOUR NESTED LAYERS
 * ----------------------
 * A CSS border cannot follow a clipped edge — it only follows a radius. The
 * approved shape is a CHAMFER (corners cut at 45deg), so the brass frame and
 * the inner rule are LAYERS, not strokes:
 *
 *   .board (brass)  →  .face (green)  →  .rule (brass 55%)  →  .inner (green)
 *
 * Each layer carries the same polygon on its own box, one pixel smaller than
 * the last. The corner is a fixed px value, never a percentage, so the
 * silhouette is identical at 320px and at 420px — the founder asked for that
 * explicitly and a percentage-based clip would have failed it silently.
 *
 * NOTHING ON THIS BOARD IS CLIPPED -- NAME OR SUBTITLE
 * ----------------------------------------------------
 * `useFitText` steps the type down from 25px until the name fits one line, and
 * WRAPS rather than truncating if it still will not. An ellipsis here would
 * hide part of who the farmer is, which is the opposite of what a nameboard is
 * for — the same reasoning `CanonicalStrip` uses for its own subtitle. A
 * 48-character formal name lands at ~12px on two lines; that is the honest
 * floor, and it is why the plot count and owner name had to leave this row.
 *
 * The same rule governs the subtitle row, and for a while it did not. That row
 * was built with its two gold rules marked `shrink-0` and its text marked
 * `truncate` -- the ornament protected, the words expendable -- so a short farm
 * name produced "Managed by Shram Saf...". Whatever must give way here, it is
 * never the text. State a rule in this header and it has to hold for every
 * element under it, or it is decoration too.
 *
 * R17 E - THE QUIET LINE (founder, 17 Dec 2026; spec r14-test-build-review-repair-plan-2026-12-14, lane L1)
 * ------------------------------------------------------------------------
 * The board itself is unchanged. Who he is on this farm left the board: R16's
 * colour line inside it and its gold "शेत बदला" pill are gone, and the role is
 * written ONCE, in one quiet line under the board - the role word in the farm's
 * colour, underlined in that colour, the plots beside it in grey, a small ⌄.
 * With a second farm the line is a button (48 px tall) and it, or the board,
 * opens the farms screen; with one farm it is plain text, for the same reason
 * the board is (`canSwitch`).
 */
import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { Language } from '../../../i18n/language';
import type { FarmColour } from './farmColour';
import { BOARD_SHADOW, BRASS, BRASS_FRAME, GREEN_FACE, chamfer } from './boardStyle';
import { splitHereLine, type HereLineParts } from './farmSwitchModel';
import { ROLE_LINE_TEST_ID } from './farmSwitchMoment';
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';

const DEVANAGARI_PATTERN = /[ऀ-ॿ]/;
const MARATHI_HEAD_FONT = { fontFamily: "'Noto Serif Devanagari', serif" } as const;
const MARATHI_BODY_FONT = { fontFamily: "'Noto Sans Devanagari', sans-serif" } as const;
const ENGLISH_FONT = { fontFamily: "'DM Sans', sans-serif" } as const;
/** R17 E: the ring a keyboard user sees on the board and the role line (the prototype's 3 px blue). */
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-blue-600 focus-visible:ring-offset-2';
/** The role line's ink before the farm's colour is known (stone-700). */
const NO_COLOUR_INK = '#44403C';

/** Headings take the serif, body text the sans — the project font rule. */
function headFontFor(text: string): React.CSSProperties {
    return DEVANAGARI_PATTERN.test(text) ? MARATHI_HEAD_FONT : ENGLISH_FONT;
}
function bodyFontFor(text: string): React.CSSProperties {
    return DEVANAGARI_PATTERN.test(text) ? MARATHI_BODY_FONT : ENGLISH_FONT;
}

/** Approved corner: chamfer, 11px. One number drives all four layers (the shape itself lives in boardStyle.ts). */
const CORNER = 11;

const MAX_NAME_PX = 25;
const MIN_NAME_PX = 12;

/**
 * Steps the font size down until the text fits on one line, then allows a wrap
 * as the last resort.
 *
 * MEASURES THE ROW, NOT A SLOT. The name used to live in a `flex-1` slot and
 * centre itself inside it, which left a short name floating a long way from the
 * shield — the founder read "Arve Farm" and said the mark felt disconnected from
 * it. The mark and the name are now ONE centred group, so the group's width
 * follows the name and the gap between them never grows.
 *
 * That makes the available width a computed quantity rather than a measurable
 * one: the group no longer fills the row, so the row is what has to be measured
 * and the mark's own width subtracted from it.
 *
 * Re-runs when the name, the row width or the webfonts change — Devanagari
 * metrics shift once Noto loads, and a fit measured against the fallback face
 * would be wrong by several pixels.
 */
function useFitText(
    rowRef: React.RefObject<HTMLElement | null>,
    markRef: React.RefObject<HTMLElement | null>,
    textRef: React.RefObject<HTMLElement | null>,
    text: string,
): void {
    React.useLayoutEffect(() => {
        const row = rowRef.current;
        const el = textRef.current;
        if (!row || !el) return;

        const fit = () => {
            const style = window.getComputedStyle(row);
            const padding = parseFloat(style.paddingLeft || '0') + parseFloat(style.paddingRight || '0');
            const gap = parseFloat(style.columnGap || style.gap || '0') || 0;
            const mark = markRef.current?.offsetWidth ?? 0;
            const available = row.clientWidth - padding - mark - gap - 2;
            if (available <= 0) return;
            el.style.whiteSpace = 'nowrap';
            el.style.display = 'inline-block';
            let size = MAX_NAME_PX;
            el.style.fontSize = `${size}px`;
            while (size > MIN_NAME_PX && el.scrollWidth > available) {
                size -= 0.5;
                el.style.fontSize = `${size}px`;
            }
            if (el.scrollWidth > available) {
                el.style.whiteSpace = 'normal';
                el.style.display = 'block';
            }
        };

        fit();

        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
        ro?.observe(row);
        // Devanagari metrics change when Noto lands; refit rather than ship a
        // size measured against the fallback face.
        const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
        void fonts?.ready.then(fit);
        return () => ro?.disconnect();
    }, [rowRef, markRef, textRef, text]);
}

export interface FarmNameBoardProps {
    /** The farm's own name — the only identity on this board. */
    farmName: string;
    /** Opens the farm switcher. The WHOLE board is the control: the founder
     *  removed the chevron, so there is no separate affordance to miss.
     *  R17 E: the role line under the board opens it too. */
    onOpenFarmSwitcher: () => void;
    /** Reserved for future per-language copy; the subtitle below is a proper
     *  noun plus one English verb and does not vary by language today. */
    language?: Language;
    /** Set false to drop the subtitle line (founder may still rule on it). */
    showSubtitle?: boolean;
    disabled?: boolean;
    /** TRUE only when the account actually holds more than one farm.
     *
     *  Task 12 established that a single-farm account renders NO farm-switcher
     *  control — offering to switch between one thing is a control that cannot
     *  do anything. The nameboard made that easy to lose, because the founder
     *  removed the chevron and made the WHOLE board the target: without this
     *  flag every farmer would get a tappable board opening a sheet with one
     *  row in it. So the board renders as plain, non-interactive identity when
     *  this is false, and only becomes a button when there is a second farm to
     *  reach. */
    canSwitch?: boolean;
    /** "मालक · सर्व प्लॉट": who he is on this farm (founder, 7 Dec 2026: it moved here from the card under the three buttons). R17 E: it is
     *  drawn as the quiet line UNDER the board - the role word big in the farm's colour, the plots small in grey. Absent = no line. */
    hereLine?: string | null;
    /** The open farm's own colour (`farmColour.ts`, the one the header's edge, the farms screen and the seal carry): the role word and its
     *  underline take it, for one farm as well as many, so after a switch the colour and the role change with the farm. Absent (no farm
     *  list yet) = a plain dark ink. */
    colour?: Pick<FarmColour, 'name' | 'ink'> | null;
}

/**
 * The subtitle names the tool, it does not award a credential. An earlier
 * draft read "Shram Safal Registered Farm"; there is no farm-registration
 * feature anywhere in this codebase, so that sentence would have asserted a
 * status the product does not issue. "Managed by" is true of the records and
 * claims nothing the app cannot back.
 */
const SUBTITLE = 'Managed by Shram Safal';

const FarmNameBoard: React.FC<FarmNameBoardProps> = ({
    farmName,
    onOpenFarmSwitcher,
    showSubtitle = true,
    disabled = false,
    canSwitch = false,
    hereLine = null,
    colour = null,
    language,
}) => {
    const rowRef = React.useRef<HTMLSpanElement>(null);
    const markRef = React.useRef<HTMLSpanElement>(null);
    const nameRef = React.useRef<HTMLSpanElement>(null);
    useFitText(rowRef, markRef, nameRef, farmName);

    // See `canSwitch`. A one-farm account gets identity, not a control — and
    // it must not be a `<button>` either, or a screen reader announces a
    // control that does nothing when activated.
    const Tag = (canSwitch ? 'button' : 'div') as 'button' | 'div';
    const controlProps = canSwitch
        ? { type: 'button' as const, onClick: onOpenFarmSwitcher, disabled, 'aria-label': hereLine ? `${farmName} · ${hereLine}` : farmName }
        : {};
    // R17 E: who he is on this farm is no longer written inside the board; it is the one quiet line under it.
    const role = splitHereLine(hereLine);

    const board = (
        <Tag
            {...controlProps}
            data-testid="farm-nameboard"
            data-can-switch={canSwitch ? 'true' : 'false'}
            // Alone, the board takes the header row's middle (flex-1); with the line under it, the column does, and the board fills it.
            className={`relative min-w-0 text-left ${role ? 'w-full self-stretch' : 'flex-1'} ${canSwitch ? FOCUS_RING : ''}`}
            // The board's shadow lives HERE, as a drop-shadow on the unclipped parent. It used to be a box-shadow on the clipped brass layer,
            // and a clip-path cuts away its own element's box-shadow, so the board never had the shadow it was given.
            style={{ filter: BOARD_SHADOW }}
        >
            {/* layer 1 — the brass frame */}
            <span
                className="relative block p-[2.5px]"
                style={{
                    // brushed brass: light on the top-left edge, darker toward the bottom-right, like a real metal frame
                    background: BRASS_FRAME,
                    clipPath: chamfer(CORNER),
                }}
            >
                {/* Four nails, each at its own angle. Aligned nails read as
                    manufactured hardware; the founder rejected that once
                    already when the brass rivets went. 5.5px on his note. */}
                {[
                    { k: 'tl', s: { top: 9, left: 10, transform: 'rotate(-12deg)' } },
                    { k: 'tr', s: { top: 10, right: 9, transform: 'rotate(8deg)' } },
                    { k: 'bl', s: { bottom: 10, left: 9, transform: 'rotate(6deg)' } },
                    { k: 'br', s: { bottom: 9, right: 10, transform: 'rotate(-10deg)' } },
                ].map(({ k, s }) => (
                    <span
                        key={k}
                        aria-hidden="true"
                        className="absolute z-[3] rounded-full"
                        style={{
                            width: 5.5,
                            height: 5.5,
                            background: `radial-gradient(circle at 34% 28%, #F0DCA4, ${BRASS} 50%, #A8842F)`,
                            boxShadow: '0 1px 1.5px rgba(0,0,0,.5)',
                            ...s,
                        }}
                    />
                ))}

                {/* layer 2 — green, then layer 3 — the inner brass rule */}
                <span
                    className="block p-[2.5px]"
                    style={{
                        background: GREEN_FACE,
                        clipPath: chamfer(CORNER - 1),
                    }}
                >
                    <span
                        className="block p-px"
                        style={{ background: 'rgba(217,180,91,.55)', clipPath: chamfer(CORNER - 2) }}
                    >
                        {/* layer 4 — the face the content sits on */}
                        <span
                            ref={rowRef}
                            // justify-CENTER, not a flex-1 name slot: the mark and
                            // the name travel together as one group, so the space
                            // between them is fixed by `gap` and cannot open up
                            // when the name is short.
                            className="relative flex items-center justify-center gap-2 px-3 py-[7px]"
                            style={{
                                background: GREEN_FACE,
                                clipPath: chamfer(CORNER - 3),
                            }}
                        >
                            {/* A soft lacquer sheen on the top half of the face: the board reads as a finished, polished plaque rather than flat paint. */}
                            <span
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-x-0 top-0 h-1/2"
                                style={{ background: 'linear-gradient(180deg,rgba(255,255,255,.10),rgba(255,255,255,0))' }}
                            />
                            {/* THE SHIELD NEEDS ITS OWN GROUND.
                                `logo-mark.webp` is a GREEN shield with a dark
                                green outline. Placed straight onto this board
                                it was green-on-green: the outline vanished into
                                the gradient and the farmer saw a smudge where
                                the mark should be. The founder caught it on the
                                built screen.
                                So the mark sits on a cream disc with a brass
                                ring — the same treatment the reference image
                                used, and the same two colours already framing
                                the board, so nothing new enters the palette.
                                The disc is what makes the logo legible; it is
                                not decoration and must not be dropped. */}
                            <span
                                ref={markRef}
                                className="relative flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full"
                                style={{
                                    background: '#FBF5EC',
                                    boxShadow: `0 0 0 1.5px ${BRASS}, 0 1px 3px rgba(4,24,12,.45)`,
                                }}
                            >
                                <img
                                    src="/brand/logo-mark.webp"
                                    alt=""
                                    aria-hidden="true"
                                    width={25}
                                    height={25}
                                    loading="eager"
                                    className="h-[25px] w-[25px] object-contain"
                                />
                            </span>
                            <span className="flex min-w-0 flex-col items-center justify-center">
                                <span className="flex items-center justify-center">
                                    <span
                                        ref={nameRef}
                                        data-testid="farm-nameboard-name"
                                        className="relative inline-block whitespace-nowrap text-center font-extrabold leading-[1.14] tracking-[0.005em]"
                                        style={{
                                            color: '#F7EEDA',
                                            textShadow: '0 1px 0 rgba(4,24,12,.6), 0 0 10px rgba(217,180,91,.18)',
                                            ...headFontFor(farmName),
                                        }}
                                    >
                                        {farmName}
                                    </span>
                                </span>
                                {showSubtitle && (
                                    /* The ornaments yield, the words never do. Previously this was
                                     * exactly inverted: the two rules were `shrink-0` and the text
                                     * carried `truncate`, so a short farm name made the column
                                     * narrow and the SUBTITLE was what gave way -- rendering
                                     * "Managed by Shram Saf...". `max-w-full` capped this row at the
                                     * name's width, and `truncate` sets min-content to zero, so the
                                     * column never even asked to be wide enough for the subtitle.
                                     *
                                     * SUBTITLE is a constant, not user data: its width is known and
                                     * small, so there is nothing here that truncation could protect
                                     * against. It is the same rule the file header states for the
                                     * name -- an ellipsis hides meaning that the board exists to
                                     * show -- simply applied one element down, where it had been
                                     * written and then not followed. */
                                    /* FEEL-1 (register F313) - THE NARROW-BOARD CLAUSE. At 320px the column beside the shield is only
                                     * ~87px (the name is fitted to it), but "Managed by Shram Safal" is ~120px on one line, so the
                                     * nowrap text overflowed the column and the chamfer clipped both ends ("anaged by Shram Safa").
                                     * The row is now `w-full max-w-full`, so it can never be wider than its column, and BELOW 400px the
                                     * text may WRAP (never truncate, never clip: "Managed by" / "Shram Safal"). From 400px up the column
                                     * always has room, so the text is exactly what it was: one unshrinkable line, with the gold rules
                                     * (`min-[400px]:block`; below 400px they would only squeeze the text, and a flex row that shrinks it
                                     * by even a fraction of a pixel wraps it). So: 320px = two lines, 360px = one line, 420px = one line.
                                     * Checked in a browser at 320, 360, 380 and 420px, with a one-letter farm name too. */
                                    <span className="relative mt-[3px] flex w-full max-w-full items-center justify-center gap-1.5">
                                        <i
                                            aria-hidden="true"
                                            className="hidden h-px min-w-0 flex-1 basis-4 min-[400px]:block"
                                            style={{
                                                maxWidth: '1.25rem',
                                                background: `linear-gradient(90deg,rgba(217,180,91,0),${BRASS})`,
                                            }}
                                        />
                                        <span
                                            data-testid="farm-nameboard-subtitle"
                                            className="min-w-0 text-balance text-center text-[9px] font-semibold tracking-[0.06em] min-[400px]:shrink-0 min-[400px]:whitespace-nowrap"
                                            style={{ color: '#EAD9A8', ...bodyFontFor(SUBTITLE) }}
                                        >
                                            {SUBTITLE}
                                        </span>
                                        <i
                                            aria-hidden="true"
                                            className="hidden h-px min-w-0 flex-1 basis-4 min-[400px]:block"
                                            style={{
                                                maxWidth: '1.25rem',
                                                background: `linear-gradient(90deg,${BRASS},rgba(217,180,91,0))`,
                                            }}
                                        />
                                    </span>
                                )}
                            </span>
                        </span>
                    </span>
                </span>
            </span>
        </Tag>
    );

    if (!role) return board;
    return (
        // E: the board, and under it the one quiet line. The column takes the board's place in the header's row.
        <div data-testid="farm-nameboard-column" className="flex min-w-0 flex-1 flex-col items-center">
            {board}
            <RoleLine role={role} canSwitch={canSwitch} disabled={disabled} colour={colour} language={language} onOpen={onOpenFarmSwitcher} />
        </div>
    );
};

/**
 * R17 E - the quiet line under the board: the role word in the farm's colour (18 px, black weight), the plots beside it in grey
 * (13 px), a 3 px line under both in the farm's colour, and a small ⌄. With a second farm it is a button, at least 48 px tall, that
 * opens the farms (as the board does); with one farm it is plain text - a control that can do nothing is not drawn as one.
 */
const RoleLine: React.FC<{
    role: HereLineParts;
    canSwitch: boolean;
    disabled: boolean;
    colour: Pick<FarmColour, 'name' | 'ink'> | null;
    language?: Language;
    onOpen: () => void;
}> = ({ role, canSwitch, disabled, colour, language, onOpen }) => {
    const ink = colour?.ink ?? NO_COLOUR_INK;
    // Marathi mode prints its numbers in Devanagari digits ("३ प्लॉट"), as the approved picture does (D-123b).
    const scope = role.scope ? (language === 'en' ? role.scope : toDevanagariDigits(role.scope)) : null;
    const content = (
        <>
            <span
                data-testid="farm-role-line-word"
                className="whitespace-nowrap text-[18px] font-black leading-[1.45] transition-colors duration-200 motion-reduce:transition-none"
                style={{ color: ink }}
            >
                {role.role}
            </span>
            {scope && (
                <span data-testid="farm-role-line-scope" className="min-w-0 text-balance text-[13px] font-bold leading-[1.25]" style={{ color: '#57534E' }}>
                    {scope}
                </span>
            )}
            {canSwitch && (
                <ChevronDown data-testid="farm-role-line-chevron" size={15} strokeWidth={3} className="shrink-0" style={{ color: ink }} aria-hidden="true" />
            )}
            {/* the underline: the prototype's 3 px rule, 7 px above the bottom, as wide as the words (10 px in from each side) */}
            <span
                aria-hidden="true"
                data-testid="farm-role-line-underline"
                className="pointer-events-none absolute inset-x-2.5 bottom-[7px] h-[3px] rounded-full transition-colors duration-200 motion-reduce:transition-none"
                style={{ background: ink }}
            />
        </>
    );
    const shared = {
        'data-testid': ROLE_LINE_TEST_ID,
        'data-farm-colour': colour?.name,
        style: bodyFontFor(`${role.role}${role.scope ?? ''}`),
    };
    // The prototype's .rb-e: 6 px under the board, 48 px tall, 10 px at the sides, the words centred on the height.
    const look = 'relative mt-1.5 inline-flex min-h-[48px] max-w-full items-center justify-center gap-1.5 self-center px-2.5';
    if (!canSwitch) return <div {...shared} className={look}>{content}</div>;
    return (
        <button
            {...shared}
            type="button"
            onClick={onOpen}
            disabled={disabled}
            aria-haspopup="dialog"
            className={`${look} rounded-xl text-left ${FOCUS_RING}`}
        >
            {content}
        </button>
    );
};

export default FarmNameBoard;
