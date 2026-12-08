/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03, B2) — the product flash card, as the final design draws it
 * (result-v12-final.html `openProd()`, `prodBody()`, `prodBlock()`, `closeProd()`).
 *
 * A tap on a library product's row grows this card out of that row to fill the phone; on the result screen it also comes out by
 * itself when he scrolls to the product (draft v13, founder 8 Dec 2026, `useAutoPopProduct`). It is ONE scrolling page, in this order
 * for the product, then the same for every other product of the same release ("याच टाकीत"), then the rest of this talk:
 *   1. the product: its name, type and company;
 *   2. what is in it, FIRST and big: नत्र / स्फुरद / पालाश for a fertiliser, else the ingredient and %, each sourced line under it,
 *      the form, how it is given (the group for a checker) — nothing of it is said again further down;
 *   3. what he gave: the amount as HE said it, the release, its water and tank count, and his own words (P8);
 *   4. what it is for: the library's sourced pests / diseases (`productFlash.targetGroupsOf`, named through `catalogTermNames`);
 *   5. how it works: the library's modes, once its source is checked by a person, else nothing;
 *   6. its other names;
 *   7. "तपासायची": when this row comes into view the check card (`CheckCard`) pops up by itself, unless it was answered or he closed
 *      it once this session; the row also opens it on a tap, and the card comes out of that row and goes back into it;
 *   8. where the facts come from, and that the expert's check is pending while it is.
 * The ×, the backdrop and the phone's back send the card back into its row. One MORE swipe (or wheel, or a tap on the last line)
 * once he is at the end does the same and tells the screen to carry on (`onClose(true)`). It never leaves by itself sooner than the inactivity
 * rule (voice repair round 2, founder 4 Dec 2026; the design's 950 ms snap closed it while he was still reading): only after he
 * reached the end ("सगळं पाहिलं") and then did nothing for `INACTIVITY_TIMEOUT_MS`; any touch or scroll starts that wait again.
 * A long pull down from the top of the page (finger, mouse or wheel) also sends it back. What he told Sathi it was for is marked
 * on it ("तुम्ही सांगितलं"). The design's buzz patterns on the grow and the way back (`resultFeel`); with reduced motion the card
 * simply appears and goes (no growing, no snapping).
 *
 * It reads the record and the library only. Products the library does not know keep the existing bottom card (`ProductCard`: its
 * photo and "did you mean" names) — the caller decides.
 */
import { ADDED_FROM_QUESTION, AddedMark } from '../productPurpose/AddedMark';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronUp, X } from 'lucide-react';
import { useBackDismiss } from '../../../../core/navigation/useBackDismiss';
import { targetName } from '../../../../domain/inputs/catalogTermNames';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { useProductPurposeAnswer } from '../../services/productPurposeStore';
import { purposeAnswerText } from '../productPurpose/productPurposeWords';
import { PartIcon } from '../voiceResult/HisWords';
import { companyLine, type ProductAnswerKit } from '../voiceResult/ProductCard';
import { answersOf, identityOf, typeKeyOfItem } from '../voiceResult/inputIdentityModel';
import { amountText, nameIsPhrase, productName, type ProductBox, type ProductItem } from '../voiceResult/productModel';
import { resultCopy } from '../voiceResult/resultCopy';
import { partMeta, type DayView, type Who } from '../voiceResult/resultModel';
import { finalResultWords } from './finalResultWords';
import { CheckCard, CheckRow, checkKeyOf, checkStateOf, isCheckable, wasCheckDismissed, type CheckState } from './ProductCheck';
import { compositionOf, howItWorksOf, otherNamesOf, targetGroupsOf, type PartTone } from './productFlash';
import { buzz, flashAt, prefersReducedMotion } from './resultFeel';
import { SourceMarks } from '../voiceResult/ProductCard';
import { SaidLine, SANS } from './savedBits';
import SavedPartsGrid from './SavedPartsGrid';
import { releaseWaterOf, type RowRect, type TankWords } from './SavedProducts';
import { useWhenInView } from './useWhenInView';
import { useIdleClose } from './useIdleClose';
import { INACTIVITY_TIMEOUT_MS } from '../../../voice/voiceTimeouts';

const SERIF = "'Noto Serif Devanagari', serif";
const INPUTS_TINT = partMeta('inputs').tint;
const GROW_MS = 460;
const SNAP_MS = 300;
/** A pull down from the top this long (the design's 90 px; the wheel's 150) closes the page. */
const PULL_CLOSE_PX = 90;
const WHEEL_CLOSE = 150;
/** The swipe up that carries on, once he is at the end; and how long after arriving there the wheel is still the same scroll. */
const SWIPE_ON_PX = 60;
const END_SETTLE_MS = 400;
/** The composition tiles' colours (draft v13): नत्र, स्फुरद, पालाश, and by product type for a single ingredient. */
const TONE_INK: Record<Exclude<PartTone, 'one'>, [string, string]> = { n: ['#166534', '#DCFCE7'], p: ['#9A3412', '#FFEDD5'], k: ['#5B21B6', '#EDE9FE'] };
const TYPE_INK: Record<string, [string, string]> = { insecticide: ['#9D174D', '#FCE7F3'], fungicide: ['#075985', '#E0F2FE'], fertilizer: ['#92400E', '#FEF3C7'] };
const OTHER_INK: [string, string] = ['#065F46', '#DCFCE7'];
const HIT_INK = 'bg-[#DCFCE7] text-[#14532D] shadow-[inset_0_0_0_2px_#1E9E5A]';

/** The phone column the card fills (the voice layer's column; the window when there is none), inset as the design insets it. */
const fullRect = (): RowRect => {
    const col = typeof document !== 'undefined' ? document.querySelector('[data-testid="voice-layer"] > div')?.getBoundingClientRect() : undefined;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 360;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 760;
    const left = col && col.width > 0 ? col.left : 0;
    const width = col && col.width > 0 ? col.width : vw;
    return { left: left + 8, top: 10, width: Math.max(0, width - 16), height: Math.max(0, vh - 20) };
};

const PILL_INK: Record<string, string> = { insecticide: 'text-[#9D174D] bg-[#FCE7F3]', fungicide: 'text-[#075985] bg-[#E0F2FE]', fertilizer: 'text-[#92400E] bg-[#FEF3C7]', herbicide: 'text-orange-800 bg-orange-50', pgr: 'text-emerald-800 bg-emerald-50' };
const CHIP_INK: Record<string, string> = { pest: 'bg-[#FCE7F3] text-[#9D174D]', disease: 'bg-[#E0F2FE] text-[#075985]', weed: 'bg-orange-50 text-orange-900', crop: 'bg-[#DCFCE7] text-[#14532D]' };

const Block: React.FC<{ title: string; testId: string; children: React.ReactNode }> = ({ title, testId, children }) => (
    <section className="flex flex-col gap-2 rounded-[18px] border-[1.5px] border-[#E7E5E4] bg-white p-3" data-testid={testId}>
        <h4 className="m-0 text-[16.5px] font-extrabold text-[#1C1917]">{title}</h4>
        {children}
    </section>
);

interface ProductBlockProps {
    item: ProductItem;
    logId: string;
    kit: ProductAnswerKit;
    box: ProductBox | undefined;
    words: TankWords | undefined;
    speaker: Who | undefined;
    scrollRef: React.RefObject<HTMLDivElement | null>;
    /** The card is fully open (the check may pop only then) and no check card is up. */
    canPop: boolean;
    checkStates: Readonly<Record<string, CheckState>>;
    onOpenCheck: (item: ProductItem, row: HTMLElement | null) => void;
    testId: string;
}

/** One product of the release, in the design's order. */
const ProductBlock: React.FC<ProductBlockProps> = ({ item, logId, kit, box, words, speaker, scrollRef, canPop, checkStates, onOpenCheck, testId }) => {
    const language = useOptionalLanguage()?.language;
    const F = finalResultWords(language).flash;
    const FW = finalResultWords(language);
    const copy = resultCopy(language);
    const rowRef = useRef<HTMLButtonElement>(null);
    const answers = answersOf(kit.logById.get(logId), item.ref);
    const identity = identityOf(item, answers);
    const key = checkKeyOf(logId, item.id);
    const state = checkStates[key] ?? checkStateOf(answers, key);
    const checkable = isCheckable(item, logId, kit);
    useWhenInView(rowRef, scrollRef, {
        threshold: 0.85, delayMs: 450, enabled: canPop && checkable && !state && !wasCheckDismissed(key), onFire: () => onOpenCheck(item, rowRef.current),
    });
    const typeKey = typeKeyOfItem(item, identity);
    const name = productName(item, language) || (item.matchName ?? '');
    const amount = nameIsPhrase(item, language) ? '' : amountText(item.amount, language, true);
    const kind = box ? (box.kind === 'spray' ? copy.spray : box.kind === 'drip' ? copy.drip : '') : '';
    const waterLine = box ? releaseWaterOf(box, language) : '';
    // Review round 3 (N4): when the water line itself holds the tanks ("२ टाक्या · ४०० लि प्रत्येकी") the count is not said a second time.
    const tanksOnWaterLine = !!box && box.water.some(w => w.tanks !== undefined);
    const release = [kind, waterLine ? `${copy.water}: ${waterLine}` : '', words && words.tanks !== null && !tanksOnWaterLine ? FW.tanks(words.tanks) : ''].filter(Boolean);
    const said = words?.saidOf(item) ?? [];
    const found = identity.state === 'found' ? identity.product : null;
    const groups = found ? targetGroupsOf(found, language) : [];
    const modes = (found ? howItWorksOf(found, language)?.modes : undefined) ?? [];
    const comp = found ? compositionOf(found, language, { showGroup: kit.canCheck }) : null;
    const inkOf = (tone: PartTone): [string, string] => (tone === 'one' ? TYPE_INK[typeKey] ?? OTHER_INK : TONE_INK[tone]);
    const threeTiles = !!comp && comp.parts.length > 1 && comp.parts[0].tone !== 'one';
    const others = found ? otherNamesOf(found, name, language) : [];
    const company = found ? companyLine({ state: 'found', product: found }, language) : '';
    const groupTitle: Record<string, string> = { pest: F.forPests, disease: F.forDiseases, weed: F.forWeeds, crop: F.forCrop };
    // What he told Sathi it was for (the server's last read): that name is lit, and said back under it.
    const purpose = useProductPurposeAnswer(logId, item.ref);
    const toldWords = purpose ? purposeAnswerText(purpose) : null;
    const hit = purpose?.answerMode === 'chip' && purpose.answerCode ? targetName(purpose.answerCode, language) : '';
    const hitKind = hit ? groups.find(g => g.names.includes(hit))?.kind : undefined;
    const told = toldWords && (
        // founder 8 Dec — marked as added by the question, apart from what he told by himself.
        <div className="flex flex-col gap-1">
            <AddedMark label={language === 'en' ? 'Added after a question' : `${ADDED_FROM_QUESTION} जोडलं`} testId={`${testId}-added`} />
            <p className="m-0 text-[15.5px] font-extrabold text-[#14532D]" data-testid={`${testId}-you-told`}>
                {speaker && !speaker.you ? F.told(toldWords) : F.youTold(toldWords)}
            </p>
        </div>
    );
    return (
        <div className="flex flex-col gap-3" data-testid={testId} data-item={item.id}>
            <div className="flex items-center gap-3">
                <span className="grid h-[60px] w-[60px] flex-none place-items-center rounded-[18px]" style={{ background: INPUTS_TINT }}><PartIcon part="inputs" size={38} /></span>
                <span className="flex min-w-0 flex-col gap-1">
                    <b className="text-[30px] font-bold leading-[1.15] [overflow-wrap:anywhere]" style={{ fontFamily: SERIF }} data-testid={`${testId}-name`}>{name}</b>
                    <span className="flex flex-wrap items-center gap-2">
                        {typeKey !== 'unknown' && <em className={`rounded-full px-2.5 py-px text-[13px] font-extrabold not-italic shadow-[inset_0_0_0_1px_currentColor] ${PILL_INK[typeKey] ?? ''}`}>{copy.typeNames[typeKey]}</em>}
                        {company && <small className="text-[14px] font-bold text-[#57534E]">{company}</small>}
                    </span>
                </span>
            </div>

            {comp && (
                <section className="flex flex-col gap-2.5 rounded-[20px] border-2 border-[#C4B5FD] bg-[#FBFAFF] p-3" data-testid={`${testId}-comp`}>
                    <h4 className="m-0 text-[19px] font-extrabold text-[#3B0764]">{F.inside}</h4>
                    {comp.parts.length > 0 && (
                        <div className={threeTiles ? 'grid grid-cols-3 gap-2' : 'flex flex-col gap-2'}>
                            {comp.parts.map(x => {
                                const [ink, bg] = inkOf(x.tone);
                                return threeTiles ? (
                                    <div key={x.key} className="rounded-2xl px-1 py-2.5 text-center" style={{ color: ink, background: bg }} data-testid={`${testId}-comp-part`}>
                                        <b className="block text-[31px] font-extrabold leading-[1.05]">{x.pct}</b>
                                        <span className="block text-[14.5px] font-extrabold">{x.name}</span>
                                    </div>
                                ) : (
                                    <div key={x.key} className="flex items-center justify-between gap-2.5 rounded-2xl p-3" style={{ color: ink, background: bg }} data-testid={`${testId}-comp-part`}>
                                        <span className="min-w-0 text-[23px] font-bold leading-[1.2] [overflow-wrap:anywhere]" style={{ fontFamily: SERIF }}>{x.name}</span>
                                        <b className={`flex-none font-extrabold leading-none ${x.pct.length > 7 ? 'text-[22px]' : 'text-[38px]'}`}>{x.pct}</b>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {comp.lines.map(l => {
                        const [ink] = inkOf(l.tone);
                        return (
                            <p key={l.key} className="m-0 border-l-[5px] pl-2.5 text-[15.5px] font-semibold leading-[1.5] text-[#292524]" style={{ borderColor: ink }} data-testid={`${testId}-comp-line`}>
                                {comp.parts.length > 1 && <b className="block text-[13px]" style={{ color: ink }}>{l.label}</b>}
                                {l.does}<SourceMarks keys={l.sources} lang={language === 'en' ? 'en' : 'mr'} />
                            </p>
                        );
                    })}
                    {comp.chips.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                            {comp.chips.map(c => <span key={`${c.key}-${c.value}`} className="rounded-full border-[1.5px] border-[#E7E5E4] bg-white px-2.5 py-px text-[12.5px] font-extrabold text-[#44403C]" data-testid={`${testId}-comp-${c.key}`}>{c.value}</span>)}
                        </div>
                    )}
                </section>
            )}

            <section className="flex flex-col gap-1.5 rounded-[18px] border-2 border-[#DDD6FE] bg-[#F5F3FF] p-3" data-testid={`${testId}-gave`}>
                <span className="text-[13px] font-extrabold text-[#5B21B6]">{speaker && !speaker.you ? F.gaveBy(speaker.name) : F.gaveYou}</span>
                {amount && <b className="text-[40px] font-extrabold leading-[1.05] text-[#1C1917]" data-testid={`${testId}-amount`}>{amount}</b>}
                {release.length > 0 && <span className="text-[15px] font-bold text-[#44403C]" data-testid={`${testId}-release`}>{release.join(' · ')}</span>}
                <SaidLine quotes={said} tint={INPUTS_TINT} testId={`${testId}-said`} />
            </section>

            {!found && <p className="m-0 rounded-2xl border-2 border-dashed border-stone-400 bg-stone-50 p-3 text-[15px] font-bold text-stone-700" data-testid={`${testId}-unknown`}>{F.notInLibrary}</p>}

            {groups.map(g => (
                <Block key={g.kind} title={groupTitle[g.kind]} testId={`${testId}-for-${g.kind}`}>
                    <div className="flex flex-wrap gap-1.5">
                        {g.names.map(n => <span key={n} data-hit={n === hit ? 'yes' : undefined} className={`rounded-xl px-2.5 py-1 text-[15.5px] font-extrabold ${n === hit ? HIT_INK : CHIP_INK[g.kind]}`}>{n}</span>)}
                    </div>
                    {g.kind === hitKind && told}
                </Block>
            ))}
            {!hitKind && told}

            {modes.length > 0 && (
                <Block title={F.howItWorks} testId={`${testId}-how`}>
                    {modes.map(m => (
                        <div key={m.name} className="flex flex-col gap-1">
                            <span className="self-start rounded-full border-[1.5px] border-[#6EE7B7] bg-[#ECFDF5] px-3 py-0.5 text-[15px] font-extrabold text-[#065F46]">{m.name}</span>
                            {m.say && <p className="m-0 text-[15.5px] font-semibold leading-[1.5] text-[#292524]">{m.say}</p>}
                        </div>
                    ))}
                </Block>
            )}

            {others.length > 0 && (
                <Block title={F.otherNames(typeKey === 'fertilizer' ? F.kindFertiliser : F.kindMedicine)} testId={`${testId}-others`}>
                    <div className="flex flex-wrap gap-1.5">
                        {others.map(n => <span key={n} className="rounded-xl bg-[#F5F5F4] px-2.5 py-1 text-[15.5px] font-extrabold text-[#292524]">{n}</span>)}
                    </div>
                </Block>
            )}

            {checkable && <CheckRow ref={rowRef} state={state} onOpen={() => onOpenCheck(item, rowRef.current)} testId={`${testId}-check`} />}

            {found && (
                <p className="m-0 text-center text-[12.5px] font-semibold text-[#78716C]" data-testid={`${testId}-source`}>
                    {F.fromLibrary}
                </p>
            )}
        </div>
    );
};

export interface ProductFlashCardProps {
    item: ProductItem;
    logId: string;
    kit: ProductAnswerKit;
    /** The release the product was given in (its other products follow, "याच टाकीत"). */
    box: ProductBox | undefined;
    /** The release's tank count and his words (`SavedGiven.tankWordsOf`). */
    words: TankWords | undefined;
    /** The talk it was told in (its other parts close the page); absent = none drawn. */
    talk: DayView | undefined;
    speaker: Who | undefined;
    /** The row it grows out of and snaps back into; absent = it simply opens. */
    from?: RowRect;
    /** `carryOn`: he swiped on past the end, so the screen under it moves on. */
    onClose: (carryOn?: boolean) => void;
}

export const ProductFlashCard: React.FC<ProductFlashCardProps> = ({ item, logId, kit, box, words, talk, speaker, from, onClose }) => {
    const language = useOptionalLanguage()?.language;
    const F = finalResultWords(language).flash;
    const reduce = useRef(prefersReducedMotion()).current;
    const animated = !!from && !reduce;
    const [phase, setPhase] = useState<'from' | 'open' | 'closing'>(animated ? 'from' : 'open');
    const [target] = useState<RowRect>(fullRect);
    const [checking, setChecking] = useState<{ item: ProductItem; row: HTMLElement | null } | null>(null);
    const [checkStates, setCheckStates] = useState<Record<string, CheckState>>({});
    const [scrolled, setScrolled] = useState(false);
    const scrollRef = useRef<HTMLDivElement>(null);
    const endRef = useRef<HTMLButtonElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const closing = useRef(false);

    useEffect(() => {
        const t = window.setTimeout(() => buzz('settled'), GROW_MS);
        return () => window.clearTimeout(t);
    }, []);

    useLayoutEffect(() => {
        buzz('grow');
        if (phase !== 'from') return undefined;
        const id = requestAnimationFrame(() => setPhase('open'));
        return () => cancelAnimationFrame(id);
        // The grow runs once, from the row it was opened on.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const leave = useCallback((carryOn: boolean) => {
        if (closing.current) return;
        closing.current = true;
        if (dialogRef.current) dialogRef.current.style.transform = '';
        if (!animated) { buzz('landed'); onClose(carryOn); return; }
        buzz('leave');
        setPhase('closing');
        window.setTimeout(() => { buzz('landed'); onClose(carryOn); }, SNAP_MS);
    }, [animated, onClose]);
    const snapBack = useCallback(() => leave(false), [leave]);
    useBackDismiss(!checking, snapBack);

    // One more swipe up once he is at the end: the page goes back and the result carries on. A swipe that only brought him to
    // the end does not count, and nothing moves while the name check is up.
    useEffect(() => {
        const el = scrollRef.current;
        if (!el || checking || phase !== 'open') return undefined;
        const atEnd = () => el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
        let endAt = 0;
        let over = 0;
        let overAt = 0;
        let touchY: number | null = null;
        let mouseY: number | null = null;
        const onScroll = () => { if (!atEnd()) endAt = 0; else if (!endAt) endAt = Date.now(); };
        const wheel = (e: WheelEvent) => {
            if (e.deltaY <= 0 || !atEnd()) { over = 0; return; }
            const now = Date.now();
            if (endAt && now - endAt < END_SETTLE_MS) return;
            if (now - overAt > 600) over = 0;
            overAt = now;
            over += e.deltaY;
            if (over > WHEEL_CLOSE) { over = 0; leave(true); }
        };
        const touchStart = (e: TouchEvent) => { const t = e.touches?.[0]; touchY = t && atEnd() ? t.clientY : null; };
        const touchMove = (e: TouchEvent) => { const t = e.touches?.[0]; if (t && touchY !== null && touchY - t.clientY > SWIPE_ON_PX) { touchY = null; leave(true); } };
        const mouseDown = (e: MouseEvent) => { mouseY = e.button === 0 && atEnd() ? e.clientY : null; };
        const mouseMove = (e: MouseEvent) => { if (mouseY !== null && (e.buttons & 1) === 1 && mouseY - e.clientY > SWIPE_ON_PX) { mouseY = null; leave(true); } };
        el.addEventListener('scroll', onScroll, { passive: true });
        el.addEventListener('wheel', wheel, { passive: true });
        el.addEventListener('touchstart', touchStart, { passive: true });
        el.addEventListener('touchmove', touchMove, { passive: true });
        el.addEventListener('mousedown', mouseDown);
        el.addEventListener('mousemove', mouseMove);
        return () => {
            el.removeEventListener('scroll', onScroll);
            el.removeEventListener('wheel', wheel);
            el.removeEventListener('touchstart', touchStart);
            el.removeEventListener('touchmove', touchMove);
            el.removeEventListener('mousedown', mouseDown);
            el.removeEventListener('mousemove', mouseMove);
        };
    }, [checking, phase, leave]);

    // Pull down from the top of the page to put it away: it follows the finger, springs back from a short pull.
    useEffect(() => {
        const el = scrollRef.current;
        const box = dialogRef.current;
        if (!el || !box || checking) return undefined;
        let y0: number | null = null;
        let pulled = 0;
        let wheeled = 0;
        let wheelTimer: number | undefined;
        const start = (y: number) => { y0 = el.scrollTop <= 0 ? y : null; pulled = 0; };
        const move = (y: number, e: Event) => {
            if (y0 === null) return;
            pulled = y - y0;
            if (pulled <= 0) { box.style.transform = ''; return; }
            if (e.cancelable) e.preventDefault();
            box.style.transform = `translateY(${pulled * 0.55}px) scale(${1 - Math.min(pulled, 240) / 2600})`;
        };
        const end = () => {
            if (y0 === null) return;
            y0 = null;
            if (pulled > PULL_CLOSE_PX) { snapBack(); return; }
            const at = box.style.transform;
            box.style.transform = '';
            if (at && !reduce && typeof box.animate === 'function') box.animate([{ transform: at }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2,1.25,.4,1)' });
        };
        const touchStart = (e: TouchEvent) => { const t = e.touches?.[0]; if (t) start(t.clientY); };
        const touchMove = (e: TouchEvent) => { const t = e.touches?.[0]; if (t) move(t.clientY, e); };
        const mouseDown = (e: MouseEvent) => { if (e.button === 0) start(e.clientY); };
        const mouseMove = (e: MouseEvent) => move(e.clientY, e);
        const wheel = (e: WheelEvent) => {
            if (el.scrollTop > 0 || e.deltaY >= 0) { wheeled = 0; return; }
            wheeled -= e.deltaY;
            window.clearTimeout(wheelTimer);
            wheelTimer = window.setTimeout(() => { wheeled = 0; }, 300);
            if (wheeled > WHEEL_CLOSE) { wheeled = 0; snapBack(); }
        };
        el.addEventListener('touchstart', touchStart, { passive: true });
        el.addEventListener('touchmove', touchMove, { passive: false });
        el.addEventListener('touchend', end);
        el.addEventListener('touchcancel', end);
        el.addEventListener('mousedown', mouseDown);
        el.addEventListener('wheel', wheel, { passive: true });
        window.addEventListener('mousemove', mouseMove);
        window.addEventListener('mouseup', end);
        return () => {
            window.clearTimeout(wheelTimer);
            el.removeEventListener('touchstart', touchStart);
            el.removeEventListener('touchmove', touchMove);
            el.removeEventListener('touchend', end);
            el.removeEventListener('touchcancel', end);
            el.removeEventListener('mousedown', mouseDown);
            el.removeEventListener('wheel', wheel);
            window.removeEventListener('mousemove', mouseMove);
            window.removeEventListener('mouseup', end);
        };
    }, [checking, reduce, snapBack]);

    // The end of the page: once he scrolled to it and it stayed in view a moment, the card may go back by itself - after the
    // inactivity wait, never sooner.
    const [endSeen, setEndSeen] = useState(false);
    useWhenInView(endRef, scrollRef, { threshold: 0.95, delayMs: 950, enabled: phase === 'open' && scrolled && !checking && !endSeen, onFire: () => setEndSeen(true) });
    const card = useRef<HTMLDivElement>(null);
    useIdleClose({ totalMs: INACTIVITY_TIMEOUT_MS, disabled: !endSeen || phase !== 'open', pauseReason: checking ? 'check' : null, onClose: snapBack, rootRef: card });
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return undefined;
        const onScroll = () => { if (el.scrollTop > 30) setScrolled(true); };
        el.addEventListener('scroll', onScroll, { passive: true });
        return () => el.removeEventListener('scroll', onScroll);
    }, []);

    const items = box?.items.length ? [item, ...box.items.filter(i => i.id !== item.id)] : [item];
    const rect = phase === 'open' || !from ? target : from;
    const style: React.CSSProperties = {
        left: rect.left, top: rect.top, width: rect.width, height: rect.height,
        borderRadius: phase === 'open' ? 28 : 12,
        transition: animated ? `left ${phase === 'closing' ? SNAP_MS : GROW_MS}ms cubic-bezier(.2,1.1,.35,1), top ${phase === 'closing' ? SNAP_MS : GROW_MS}ms cubic-bezier(.2,1.1,.35,1), width ${phase === 'closing' ? SNAP_MS : GROW_MS}ms cubic-bezier(.2,1.1,.35,1), height ${phase === 'closing' ? SNAP_MS : GROW_MS}ms cubic-bezier(.2,1.1,.35,1), border-radius ${GROW_MS}ms` : 'none',
    };
    const openCheck = (it: ProductItem, row: HTMLElement | null) => { if (!checking) { buzz('grow'); flashAt(row); setChecking({ item: it, row }); } };

    return (
        <div ref={card} className="fixed inset-0 z-[55]" data-testid="vr2-product-flash" data-item={item.id} data-phase={phase} style={{ fontFamily: SANS }}>
            <button type="button" aria-hidden="true" tabIndex={-1} onClick={snapBack} data-testid="vr2-flash-backdrop"
                className={`absolute inset-0 bg-[rgba(30,16,60,0.45)] ${animated ? 'transition-opacity duration-300' : ''} ${phase === 'open' ? 'opacity-100' : 'opacity-0'}`} />
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={productName(item, language) || item.matchName || F.checkRow}
                className="absolute flex flex-col overflow-hidden border-2 border-[#C4B5FD] bg-white shadow-[0_24px_50px_rgba(30,16,60,0.35)]" style={style}>
                <div className="relative flex h-[46px] flex-none items-center justify-center">
                    <span className="h-[5px] w-[46px] rounded-[3px] bg-[#C4B5FD]" aria-hidden="true" />
                    <button type="button" onClick={snapBack} aria-label={F.close} data-testid="vr2-flash-close"
                        className="absolute right-2.5 top-1.5 grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-[#E5E7E1] bg-white text-[#44403C]"><X size={18} aria-hidden="true" /></button>
                </div>
                <div ref={scrollRef} data-testid="vr2-flash-scroll"
                    className={`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3.5 pb-5 pt-1.5 ${animated ? 'transition-opacity duration-200' : ''} ${phase === 'open' ? 'opacity-100' : 'opacity-0'}`}>
                    {items.map((it, i) => (
                        <React.Fragment key={it.id}>
                            {i > 0 && <div className="mt-2 flex items-center gap-2 text-[13.5px] font-extrabold text-[#5B21B6] before:h-[1.5px] before:flex-1 before:bg-[#DDD6FE] after:h-[1.5px] after:flex-1 after:bg-[#DDD6FE]" data-testid="vr2-flash-same-tank">{F.sameTank}</div>}
                            <ProductBlock item={it} logId={logId} kit={kit} box={box} words={words} speaker={speaker} scrollRef={scrollRef}
                                canPop={phase === 'open' && !checking} checkStates={checkStates} onOpenCheck={openCheck} testId={`vr2-pf-${it.id}`} />
                        </React.Fragment>
                    ))}
                    {talk && (
                        <>
                            <div className="mt-2 flex items-center gap-2 text-[13.5px] font-extrabold text-[#5B21B6] before:h-[1.5px] before:flex-1 before:bg-[#DDD6FE] after:h-[1.5px] after:flex-1 after:bg-[#DDD6FE]">{F.restOfTalk}</div>
                            <div data-testid="vr2-flash-rest"><SavedPartsGrid day={talk} look="rows" skip={['inputs']} /></div>
                        </>
                    )}
                    <div className="flex justify-center">
                        <button ref={endRef} type="button" onClick={() => { if (!checking) leave(true); }} data-testid="vr2-flash-end"
                            className="flex items-center justify-center gap-3 px-2.5 pb-2 pt-4 text-left text-[#5B21B6]">
                            <span className="grid h-[46px] w-[46px] flex-none place-items-center rounded-full bg-[#EDE9FE] motion-safe:animate-bounce" aria-hidden="true"><ChevronUp size={24} /></span>
                            <span className="text-[17px] font-extrabold leading-[1.3]">{F.endTitle}<small className="block text-[13px] font-bold text-[#57534E]">{F.endSub}</small></span>
                        </button>
                    </div>
                </div>
            </div>
            {checking && (
                <CheckCard item={checking.item} logId={logId} kit={kit} heard={words?.saidOf(checking.item) ?? []} row={checking.row}
                    onDismiss={() => setChecking(null)}
                    onDone={s => { setCheckStates(c => ({ ...c, [checkKeyOf(logId, checking.item.id)]: s })); setChecking(null); }} />
            )}
        </div>
    );
};

export default ProductFlashCard;
