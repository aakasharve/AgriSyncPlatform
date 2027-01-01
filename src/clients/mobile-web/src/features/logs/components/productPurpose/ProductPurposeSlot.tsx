/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 final design, row B4; draft v13 approved 8 Dec 2026) — Sathi asks what a
 * product was for: "युथेन एम-45 कोणत्या रोगासाठी मारलं?".
 *
 *   - WHICH product: the server says (`GET …/product-purposes`): the card shows only when `mayAnswer` is true, and asks about the
 *     FIRST item whose `ask` is true — one question on this screen. While a product question holds the slot, the day's other
 *     question waits (`children(holdOtherQuestion)`), so Sathi never asks two things at once.
 *   - WHERE: a slot in the page (`data-slot="sathi-question"`). When it scrolls into view the card opens full screen and the page
 *     stops scrolling under it. It never opens on top of another card (a product page, the name check): it waits for that to close.
 *   - HOW he answers: VOICE FIRST — the mic on the card (tap to start, tap to stop; `answerVoice`, in the browser and the app), or
 *     a chip (the library's targets for that product, in Marathi). Either way he sees it with its mark and says "हो, बरोबर" before it
 *     is sent. No mic is drawn on a phone that cannot record (P5).
 *   - SPEAKING AGAIN: the answered slot keeps "पुन्हा बोला"; the new answer is sent as a correction of the stored one (P3: the
 *     server keeps both).
 *   - LETTING GO: "नाही, आठवत नाही", "आत्ता नको, नंतर सांगतो", four tries to scroll past it, or the phone's back. None of them is
 *     ever sent: the product stays askable, and the slot keeps "आता सांगतो".
 *   - AFTER A REAL ANSWER (200): the meter refetches (`notifyDfesAnswered`, the score moves only on the server), the read is redone,
 *     the card says thank you and goes back into the slot, and the answer shows on that product (`productPurposeStore`) — said once.
 *     409: the answer already stored is shown there, and a line says so; no thank-you. 400: read again; a product no longer in the
 *     record is not asked.
 *     403 / 404: no card at all.
 * Nothing here invents a number or a promise of one (P4): the score is the meter's own.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { Mic } from '../../../../shared/components/ui/MicIcon';
import { openOverlayCount } from '../../../../core/navigation/backStack';
import { formatFarmerLogTime } from '../../../../core/navigation/helpers';
import { useBackDismiss } from '../../../../core/navigation/useBackDismiss';
import { getProduct, type CatalogProduct } from '../../../../domain/inputs/inputCatalog';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { AtNoteRoom } from '../../../../shared/components/ui/BackStrip';
import { hapticFeedback } from '../../../../shared/utils/haptics';
import { toDevanagariDigits } from '../../../../shared/utils/marathiDigits';
import type { DailyLog } from '../../../../types';
import { canRecordAnswer, sendAnswerWords, startAnswerRecording, type AnswerRecording } from '../../services/answerVoice';
import { notifyDfesAnswered } from '../../services/dfesAnswerSignal';
import { fetchProductPurposes, postProductPurposeAnswer, type ProductPurposeItem } from '../../services/productPurposeApi';
import { publishProductPurposes } from '../../services/productPurposeStore';
import { answersOf, identityOf } from '../voiceResult/inputIdentityModel';
import { productBoxesOf, productName } from '../voiceResult/productModel';
import { resultCopy } from '../voiceResult/resultCopy';
import type { AnswerStatus } from '../voiceResult/SathiQuestionCard';
import { isLogCreateWaiting, useLogSyncState } from '../voiceResult/useRecordingTrust';
import { buzz, flyInto, land, QUESTION_OPEN_EVENT } from '../voiceFlowV2/resultFeel';
import { ADDED_FROM_QUESTION, addedLabel } from './AddedMark';
import { ProductPurposeCard, type Draft, type Face } from './ProductPurposeCard';
import { PRODUCT_PURPOSE_MR as W, purposeChips, purposeQuestion, type PurposeChip } from './productPurposeWords';

const SANS = "'Noto Sans Devanagari', sans-serif";
const SERIF = "'Noto Serif Devanagari', 'Noto Sans Devanagari', serif";

/** The design: four tries to scroll past without answering and it lets him go. */
export const LET_GO_AFTER_TRIES = 4;
/** One gesture is one try: moves closer together than this are the same try. */
export const TRY_GAP_MS = 650;
/** How much of the slot must be on screen before the card opens (the design's 0.55). */
export const OPEN_AT = 0.55;
/** Another card is on the screen: look again this much later. */
const WAIT_FOR_OTHERS_MS = 400;
/** The card finishes turning in before the phone buzzes (the design's timing). */
const ARRIVED_MS = 760;
/** How long the thank-you stays before the card goes back (the design's 2.6 s). */
export const THANKS_MS = 2600;
const TOAST_MS = 2600;

type Read = { state: 'loading' } | { state: 'none' } | { state: 'ok'; mayAnswer: boolean; items: readonly ProductPurposeItem[] };
/** 'later' = he put it off; 'no' = he said he does not remember. Neither is sent. */
type Phase = 'waiting' | 'open' | 'later' | 'no' | 'done';
type Ref = { inputEventId: string; mixIndex: number };

const same = (a: Ref, b: Ref): boolean => a.inputEventId === b.inputEventId && a.mixIndex === b.mixIndex;
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The nearest scrolling ancestor (the voice layer's body), else the page. */
const scrollParentOf = (el: HTMLElement | null): HTMLElement => {
    for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
        const oy = typeof getComputedStyle === 'function' ? getComputedStyle(n).overflowY : '';
        if (oy === 'auto' || oy === 'scroll') return n;
    }
    return document.body;
};

export interface ProductPurposeSlotProps {
    /** The question engine is on (the same switch as the day's question). */
    enabled: boolean;
    farmId: string | null;
    /** The record the question is about. */
    log: DailyLog | undefined;
    /** The rest of the question area; told whether a product question holds the one slot. */
    children?: (holdOtherQuestion: boolean) => React.ReactNode;
}

/** Off (or no farm / record), the rest of the area is drawn exactly as before, with nothing new run. */
export const ProductPurposeSlot: React.FC<ProductPurposeSlotProps> = ({ enabled, farmId, log, children }) => (
    enabled && farmId && log ? <InMarathi farmId={farmId} log={log}>{children}</InMarathi> : <>{children?.(false)}</>
);

/** Marathi mode only: the card's words are Marathi only. */
const InMarathi: React.FC<{ farmId: string; log: DailyLog; children?: ProductPurposeSlotProps['children'] }> = ({ farmId, log, children }) => {
    const language = useOptionalLanguage()?.language;
    if (language === 'en') return <>{children?.(false)}</>;
    return <Asker key={log.id} farmId={farmId} log={log}>{children}</Asker>;
};

const Asker: React.FC<{ farmId: string; log: DailyLog; children?: ProductPurposeSlotProps['children'] }> = ({ farmId, log, children }) => {
    const sync = useLogSyncState([log.id]);
    const [read, setRead] = useState<Read>({ state: 'loading' });
    const [asked, setAsked] = useState<Ref | null>(null);
    const [phase, setPhase] = useState<Phase>('waiting');
    const [face, setFace] = useState<Face>({ kind: 'ask' });
    const [status, setStatus] = useState<AnswerStatus | null>(null);
    /** The id of the answer this phone last had stored (speaking again names it, even before a read comes back). */
    const [keptId, setKeptId] = useState<string | null>(null);
    /** He opened the card again to change a stored answer. */
    const [again, setAgain] = useState(false);
    const recording = useRef<AnswerRecording | null>(null);
    const [nudging, setNudging] = useState(false);
    const [toast, setToast] = useState<string | null>(null);
    const [leaving, setLeaving] = useState(false);
    const [landing, setLanding] = useState(0);
    const cardRef = useRef<HTMLDivElement>(null);
    const alive = useRef(true);
    const busy = useRef(false);
    const tries = useRef(0);
    const lastTry = useRef(0);
    const slotRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        alive.current = true;
        return () => { alive.current = false; void recording.current?.stop(); }; // leaving the screen closes the microphone
    }, []);

    /** One read of the server; the store is told every time, so the rows show what the server last said. */
    const load = useCallback(async (): Promise<readonly ProductPurposeItem[] | null> => {
        const r = await fetchProductPurposes(farmId, log.id);
        if (!alive.current) return null;
        if (r.kind === 'refused') {
            publishProductPurposes(log.id, []);
            setRead({ state: 'none' });
            setAsked(null);
            return null;
        }
        if (r.kind === 'failed') {
            setRead(prev => (prev.state === 'ok' ? prev : { state: 'none' }));
            return null;
        }
        publishProductPurposes(log.id, r.data.items);
        setRead({ state: 'ok', mayAnswer: r.data.mayAnswer, items: r.data.items });
        // ONE product per screen: the first the server asks about, fixed once chosen.
        const first = r.data.mayAnswer ? r.data.items.find(i => i.ask) : undefined;
        setAsked(prev => prev ?? (first ? { inputEventId: first.inputEventId, mixIndex: first.mixIndex } : null));
        return r.data.items;
    }, [farmId, log.id]);

    // In-app test 30 Nov (item 3): just after the save the record is not on the server yet, and asking then is only refused (a 404).
    // The first read waits while this log's create is still waiting on this phone; it is made when the record GETS there (below).
    const firstRead = useRef(false);
    useEffect(() => {
        let off = false;
        void isLogCreateWaiting(log.id).then(waiting => {
            if (off || waiting || firstRead.current) return;
            firstRead.current = true;
            void load();
        });
        return () => { off = true; };
    }, [load, log.id]);
    const reachedServer = useRef(sync === 'onServer');
    useEffect(() => {
        if (sync !== 'onServer' || (reachedServer.current && firstRead.current)) return;
        const first = !firstRead.current;
        reachedServer.current = true;
        firstRead.current = true;
        if (first || !asked) void load();
    }, [sync, asked, load]);

    const item = read.state === 'ok' && asked ? read.items.find(i => same(i, asked)) ?? null : null;
    const itemKey = item ? `${item.inputEventId}:${item.mixIndex}` : null;

    // What the product is: the phone's own row (his word for it), the library entry the server named, else the phone's own match.
    const phoneItem = useMemo(
        () => (asked ? productBoxesOf(log).flatMap(b => b.items).find(i => !!i.ref && same({ inputEventId: i.ref.eventId, mixIndex: i.ref.mixIndex }, asked)) : undefined),
        [log, asked],
    );
    const product: CatalogProduct | undefined = useMemo(() => {
        const byId = item?.catalogProductId ? getProduct(item.catalogProductId) : undefined;
        if (byId || !phoneItem) return byId;
        const identity = identityOf(phoneItem, answersOf(log, phoneItem.ref));
        return identity.state === 'found' ? identity.product : undefined;
    }, [item?.catalogProductId, phoneItem, log]);
    const brandMr = item ? product?.brands.find(b => b.mr && b.en && squash(b.en) === squash(item.productName))?.mr ?? undefined : undefined;
    const name = (phoneItem ? productName(phoneItem, 'mr') : '') || brandMr || phoneItem?.matchName || item?.productName || '';
    const question = purposeQuestion(name, product?.category);
    const chips = useMemo(() => purposeChips(product?.targets), [product]);
    const canSpeak = canRecordAnswer();
    const open = phase === 'open';

    const openCard = useCallback((change: boolean) => {
        setAgain(change);
        tries.current = 0;
        lastTry.current = 0;
        setFace({ kind: 'ask' });
        setStatus(null);
        setNudging(false);
        setToast(null);
        setLeaving(false);
        setPhase('open');
        window.dispatchEvent(new Event(QUESTION_OPEN_EVENT)); // anything playing stops
    }, []);

    useEffect(() => {
        if (!open) return;
        const t = setTimeout(() => buzz('question'), ARRIVED_MS);
        return () => clearTimeout(t);
    }, [open]);

    /** The card goes back into its slot; the slot lands. */
    const goBack = useCallback((next: 'later' | 'no' | 'done', words: string | null) => {
        setLeaving(true);
        flyInto(cardRef.current, slotRef.current, () => {
            if (!alive.current) return;
            setPhase(next);
            setFace({ kind: 'ask' });
            setNudging(false);
            setLeaving(false);
            setToast(words);
            setLanding(n => n + 1);
        });
    }, []);
    useEffect(() => {
        if (!landing) return;
        buzz('landed');
        land(slotRef.current);
        if (phase === 'done') slotRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }, [landing]); // eslint-disable-line react-hooks/exhaustive-deps -- once per return, with the phase of that return

    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), TOAST_MS);
        return () => clearTimeout(t);
    }, [toast]);

    /** He goes on without answering. Nothing is sent (the server would refuse it, and the product must stay askable). */
    const letGo = useCallback(() => {
        if (busy.current) return; // never while the mic listens or an answer is being kept
        if (again) goBack('done', null); // what is stored stays
        else goBack('later', W.skipToast);
    }, [again, goBack]);
    const forgot = useCallback(() => {
        if (busy.current) return;
        goBack('no', W.noToast);
    }, [goBack]);
    /** Back (the phone's) closes: after the thank-you it is already answered. */
    const dismiss = useCallback(() => {
        if (face.kind === 'thanks') goBack('done', null);
        else letGo();
    }, [face.kind, goBack, letGo]);
    useBackDismiss(open, dismiss);

    const thanking = open && face.kind === 'thanks';
    useEffect(() => {
        if (!thanking) return;
        const t = setTimeout(() => goBack('done', null), THANKS_MS);
        return () => clearTimeout(t);
    }, [thanking, goBack]);

    const nudge = useCallback(() => {
        if (thanking) return;
        const now = Date.now();
        if (now - lastTry.current < TRY_GAP_MS) return;
        lastTry.current = now;
        tries.current += 1;
        if (tries.current >= LET_GO_AFTER_TRIES && !busy.current) { letGo(); return; }
        buzz('nudge');
        setNudging(true);
        const card = cardRef.current;
        if (card) {
            card.classList.remove('plr-qflip', 'plr-qbuzz');
            void card.offsetWidth;
            card.classList.add('plr-qbuzz');
        }
    }, [letGo, thanking]);
    useEffect(() => {
        if (!nudging) return;
        const t = setTimeout(() => setNudging(false), 1800);
        return () => clearTimeout(t);
    }, [nudging]);

    // The page under the card does not scroll while it is open.
    useEffect(() => {
        if (!open) return;
        const els = [scrollParentOf(slotRef.current), document.body];
        const before = els.map(el => el.style.overflowY);
        els.forEach(el => { el.style.overflowY = 'hidden'; });
        return () => { els.forEach((el, i) => { el.style.overflowY = before[i]; }); };
    }, [open]);

    // A try to scroll past the card: it does not move the page; it counts, and it says why.
    useEffect(() => {
        const el = overlayRef.current;
        if (!open || !el) return;
        // A move inside the card's own scrolling middle, while it has more to show, is reading — not a try to get past.
        const reading = (e: Event) => {
            const box = (e.target as Element | null)?.closest?.('[data-pq-scroll]');
            return !!box && box.scrollHeight > box.clientHeight + 1;
        };
        const block = (e: Event) => { if (reading(e)) return; e.preventDefault(); nudge(); };
        let y0: number | null = null;
        const down = (e: PointerEvent) => { y0 = reading(e) ? null : e.clientY; };
        const move = (e: PointerEvent) => { if (y0 !== null && Math.abs(e.clientY - y0) > 18) { y0 = null; nudge(); } };
        const up = () => { y0 = null; };
        el.addEventListener('wheel', block, { passive: false });
        el.addEventListener('touchmove', block, { passive: false });
        el.addEventListener('pointerdown', down);
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        return () => {
            el.removeEventListener('wheel', block);
            el.removeEventListener('touchmove', block);
            el.removeEventListener('pointerdown', down);
            el.removeEventListener('pointermove', move);
            el.removeEventListener('pointerup', up);
        };
    }, [open, nudge]);

    // The card opens when the slot scrolls into view — once; after a let-go only his own "आता सांगतो" opens it again. While another
    // card is on the screen (a product page, the name check) it waits for that to close.
    const canObserve = typeof IntersectionObserver !== 'undefined';
    useEffect(() => {
        const el = slotRef.current;
        if (phase !== 'waiting' || !itemKey || !el || !canObserve) return;
        let inView = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const attempt = () => {
            clearTimeout(timer);
            if (!inView) return;
            if (openOverlayCount() > 0) { timer = setTimeout(attempt, WAIT_FOR_OTHERS_MS); return; }
            openCard(false);
        };
        const io = new IntersectionObserver(entries => {
            inView = entries.some(e => e.isIntersecting && e.intersectionRatio >= OPEN_AT);
            attempt();
        }, { threshold: OPEN_AT });
        io.observe(el);
        return () => { clearTimeout(timer); io.disconnect(); };
    }, [phase, itemKey, canObserve, openCard]);

    const send = async (draft: Draft) => {
        if (!item || busy.current) return;
        busy.current = true;
        setStatus('saving');
        const standing = again ? keptId ?? item.answer?.questionEventId : undefined;
        const result = await postProductPurposeAnswer({
            farmId, dailyLogId: log.id, inputEventId: item.inputEventId, mixIndex: item.mixIndex, promptText: question,
            ...(standing ? { correctsAnswerId: standing } : {}), ...draft,
        });
        busy.current = false;
        if (!alive.current) return;
        switch (result.kind) {
            case 'stored':
                buzz('question');
                setStatus('kept');
                setKeptId(result.id);
                setFace({ kind: 'thanks' }); // the thank-you stays a moment, then the card goes back into its slot
                notifyDfesAnswered(); // the meter reads its score again: it moves only if the server moved it
                await load();
                return;
            case 'conflict':
                // A different answer was already kept: show THAT one (read back), never his new one as if kept, and say so.
                setKeptId(null);
                await load();
                if (!alive.current) return;
                setPhase('done');
                setToast(W.alreadyKept);
                return;
            case 'notInRecord': {
                const items = await load();
                if (!alive.current) return;
                const now = items?.find(i => same(i, item));
                if (now?.ask) { setStatus('failed'); return; }
                if (now?.answer) { setPhase('done'); return; }
                setAsked(null); // no longer in the record: not asked
                setPhase('waiting');
                return;
            }
            case 'refused':
                publishProductPurposes(log.id, []);
                setRead({ state: 'none' });
                setAsked(null);
                setPhase('waiting');
                return;
            default:
                hapticFeedback.error();
                setStatus('failed');
        }
    };

    /** He sees what will be kept, with where it came from, before it is sent. */
    const confirm = (draft: Draft) => {
        setStatus(null);
        setNudging(false);
        setFace({ kind: 'heard', draft, mark: addedLabel(ADDED_FROM_QUESTION, draft.mode, new Date().toISOString()) });
    };
    const pick = (chip: PurposeChip) => { if (!busy.current) confirm({ mode: 'chip', code: chip.code, words: chip.label }); };

    const listen = async () => {
        if (busy.current || !canSpeak) return;
        busy.current = true; // from here until the words are back: no letting go, no second recording
        buzz('mic');
        setStatus(null);
        setFace({ kind: 'listening', hearing: false });
        try {
            const started = await startAnswerRecording(() => { void stopListening(); });
            if (!alive.current) { void started.stop(); return; }
            recording.current = started;
        } catch {
            busy.current = false;
            if (alive.current) setFace({ kind: 'notHeard', why: 'mic' });
        }
    };

    /** His second tap on the mic, or the most the server hears. */
    const stopListening = async () => {
        const mine = recording.current;
        if (!mine) return;
        recording.current = null;
        buzz('mic');
        setFace({ kind: 'listening', hearing: true });
        const wav = await mine.stop().catch(() => null);
        const heard = wav ? await sendAnswerWords(wav, farmId) : { kind: 'failed' as const };
        busy.current = false;
        if (!alive.current) return;
        if (heard.kind === 'words' && heard.text) confirm({ mode: 'voice', words: heard.text });
        else setFace({ kind: 'notHeard', why: heard.kind === 'words' ? 'silent' : 'send' });
    };

    const hold = read.state === 'loading' || !!item;
    // The same four places either way (slot, the rest, card, the little line), so the rest is never remounted when the slot comes or goes.
    if (!item) return <>{null}{children?.(hold)}{null}{null}</>;

    const copy = resultCopy('mr');
    const typeName = product ? copy.typeNames[product.category] : null;
    const box = asked ? productBoxesOf(log).find(b => b.items.some(i => !!i.ref && same({ inputEventId: i.ref.eventId, mixIndex: i.ref.mixIndex }, asked))) : undefined;
    const time = formatFarmerLogTime(log.meta?.createdAtISO);
    const where = [box?.kind === 'spray' ? W.inSpray : box?.kind === 'drip' ? W.inDrip : W.inRecord, time ? toDevanagariDigits(time) : ''].filter(Boolean).join(' · ');
    const done = phase === 'done';
    const putOff = phase === 'later' || phase === 'no';

    const slot = (
        <div ref={slotRef} data-slot="sathi-question" data-testid="pq-slot" data-state={phase} style={{ fontFamily: SANS }}
            className={`rounded-[22px] border-2 p-3.5 ${done ? 'border-[#86EFAC] bg-[#F0FDF4]' : putOff ? 'border-dashed border-[#F3D27A] bg-white' : 'border-[#F3D27A] bg-white shadow-[0_10px_24px_rgba(120,80,0,0.12)]'}`}>
            {done ? (
                <>
                    <div className="flex items-center gap-2.5">
                        <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-[#1E9E5A] text-white"><Check size={22} strokeWidth={3} aria-hidden="true" /></span>
                        <span className="min-w-0">
                            <small className="block text-[12.5px] font-bold text-[#3F5A48]">{W.answered}</small>
                            <b className="block text-[17px] font-extrabold leading-[1.3] text-[#1C1917]" data-testid="pq-slot-answer">{W.answerAbove}</b>
                        </span>
                    </div>
                    {(keptId || item.answer) && (
                        <button type="button" onClick={() => openCard(true)} data-testid="pq-speak-again"
                            className="mt-2.5 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F6B3A] text-[17px] font-extrabold text-white active:scale-[0.98]">
                            <Mic size={20} aria-hidden="true" />{W.sayAgain}
                        </button>
                    )}
                </>
            ) : (
                <>
                    <p className="m-0 flex items-center gap-2 text-[13px] font-extrabold text-[#8A6400]">
                        <img alt="" src="/images/sathi/sathi-bright.webp" className="h-8 w-8 rounded-full bg-[rgb(255,246,198)] object-cover" />{W.head}
                    </p>
                    <p className="m-0 mt-2 text-[22px] font-bold leading-[1.3] text-[#1C1917]" style={{ fontFamily: SERIF }} data-testid="pq-slot-question">{question}</p>
                    {putOff && <p className="m-0 mt-2 text-[13.5px] font-bold text-[#57534E]" data-testid="pq-slot-later">{phase === 'no' ? W.saidNo : W.later}</p>}
                    {(putOff || (phase === 'waiting' && !canObserve)) && (
                        <button type="button" onClick={() => openCard(false)} data-testid="pq-tell-now"
                            className="mt-2.5 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F6B3A] text-[17px] font-extrabold text-white active:scale-[0.98]">
                            <Mic size={20} aria-hidden="true" />{W.tellNow}
                        </button>
                    )}
                </>
            )}
        </div>
    );

    const card = open && typeof document !== 'undefined' ? createPortal(
        <div ref={overlayRef} role="dialog" aria-modal="true" aria-labelledby="pq-question" data-testid="pq-overlay"
            className={`fixed inset-0 z-[60] flex items-stretch justify-center p-2.5 backdrop-blur-[3px] transition-colors duration-300 ${leaving ? 'bg-transparent' : 'bg-[rgba(6,40,24,0.55)]'}`}
            style={{ touchAction: 'none', fontFamily: SANS, paddingTop: 'calc(0.875rem + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))', paddingBottom: 'calc(0.875rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))' }}>
            <div ref={cardRef} data-testid="pq-card" className="plr-qflip flex w-full max-w-md flex-col overflow-hidden rounded-[28px] border-[2.5px] border-[#F3D27A] bg-[#FFFDF6] px-4 pb-3 pt-4 shadow-[0_24px_50px_rgba(0,0,0,0.35)]">
                <ProductPurposeCard
                    face={face} name={name} typeName={typeName} where={where} question={question} chips={chips} canSpeak={canSpeak} again={again} status={status} nudging={nudging}
                    onChip={pick}
                    onMic={() => { void listen(); }}
                    onStop={() => { void stopListening(); }}
                    onHeardYes={draft => { void send(draft); }}
                    onBackToChoices={() => { setStatus(null); setFace({ kind: 'ask' }); }}
                    onNo={forgot}
                    onSkip={letGo}
                />
            </div>
        </div>,
        document.body,
    ) : null;

    // The toast's height: the bar's room, or above मागे while it rides on the tabs (R18 phone test).
    const line = toast && typeof document !== 'undefined' ? createPortal(
        <AtNoteRoom>{noteBottom => (
            <p role="status" data-testid="pq-toast" style={{ fontFamily: SANS, bottom: noteBottom }}
                className="plr-toast fixed inset-x-3 z-[60] m-0 mx-auto max-w-md rounded-[14px] bg-[#1C1917] px-3 py-2.5 text-[14px] font-bold text-white shadow-[0_8px_22px_rgba(0,0,0,0.25)]">
                {toast}
            </p>
        )}</AtNoteRoom>,
        document.body,
    ) : null;

    return (
        <>
            {slot}
            {children?.(hold)}
            {card}
            {line}
        </>
    );
};

export default ProductPurposeSlot;
