/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: voice-flow-v2-2026-11-23 (Task 11; amendments H2, H3, H7, M4; design-fidelity pass F3) — the ONE saved screen he sees
 * first after he speaks. Presentational: the container owns the audio, the sync read-out and the answers.
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03, Stream B: B1 + B3) — drawn as the founder's FINAL design draws the result
 * (result-v12-final.html, 28 Nov). No "मागे" bar (the layer's top row is dropped while this screen is on, its back control kept for
 * the phone's back button). Top to bottom:
 *   1. the red mix banner (the verdicts derived on read, as before);
 *   2. the top card (`ResultHead`): the crop's photo (the crop page's own picture), the crop, the plot selector, the day chip when
 *      offered, and "आज कोणी सांगितलं" with each speaker's count;
 *   3. the cream meter card: the dial (the SERVER's score only, `SavedMeterGauge`, P4) and the last 7 days (`StreakDots`, from the
 *      phone's own history, drawn only once it can be trusted);
 *   4. the talk he just made (`TalkBody` in the talk card): "आत्ताचं बोलणं" and its time, the honest sync badges (P10), the 24-hour
 *      line while the SERVER's window is open, his words, his voice with "तुम्ही तुमचा आवाज ऐकलात का?" once it played to its end,
 *      "यातून काय समजलं" (products first, his own words under each value and each product, the tank water and the tank count — the
 *      parse's, else his words', else none), "बदला — पुन्हा बोला" and "हे दिसतं";
 *   5. Sathi's question slot, the extras, "आजची बोलणी" (a tap opens the whole talk, `TalkView`), the 24-hour line, and the end button
 *      "झालं — पूर्ण शेतीचा आढावा बघा" (`SavedScreenLower`);
 *   6. the self-close (`IdleClose`, nothing on screen), held while a clip plays, the product card, the day sheet, a talk or Sathi's
 *      "heard?" question is open (the last two are overlays on the app's back stack). Founder 8 Dec 2026: no mic bar at the foot ("आणखी
 *      सांगा" removed); the end button is the last thing on the screen.
 * No "पक्कं आहे" here, no projected number, no save call.
 * spec plr-d10 (part 03, B6; merged into x1 29 Nov), changed by test-build repair 05 (founder 4 Dec 2026): the self-move waits
 * 120 s of real inactivity (`INACTIVITY_TIMEOUT_MS`; the 5-20 s reading time took the screen away while he was still reading)
 * and says "आजच्या शेतीचा आढावा बघा" (no toast); the self-move and the end button both go to पूर्ण शेतीचा आढावा (the caller's move).
 */
import { AddedFromMark } from '../voiceResult/AddedFromMark';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NoteWaitBand, useNoteWait } from '../../../approval/NoteWaitBand';
import { CalendarDays } from 'lucide-react';
import { FEATURE_FLAGS } from '../../../../app/featureFlags';
import { getDateKey } from '../../../../core/domain/services/DateKeyService';
import { openOverlayCount } from '../../../../core/navigation/backStack';
import { NotQueuedForServerBadge } from '../../../../core/navigation/mainViewComponents';
import { SHIPPABLE_RULES, type MixRule } from '../../../../domain/inputs/mixVerdict';
import { isOpenPlaceLog } from '../../../../domain/logs/openPlace';
import { unclearWordsOf } from '../../../../domain/logs/unclearSegments';
import { openPlaceWords } from '../openPlace/openPlaceWords';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import type { VoiceClipCacheRecord } from '../../../../infrastructure/storage/DexieDatabase';
import { BOTTOM_BAR_CLEARANCE } from '../../../../shared/utils/bottomBar';
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import type { CropProfile, DailyLog } from '../../../../types';
import { canMoveSavedEntry } from '../correction/correctionCapabilities';
import { dayRel, dayShort } from '../dayPick/dayWords';
import type { RingNodeData } from '../shramsathi/understandingRing';
import { dayLinesOf, lineKeyOfVerdict } from '../voiceResult/DaySummaryLines';
import { MixBanner, tankVerdictsOf, type TankVerdict } from '../voiceResult/MixBox';
import type { ProductAnswerKit } from '../voiceResult/ProductCard';
import { productBoxesOf, type ProductItem } from '../voiceResult/productModel';
import { answersOf, identityOf } from '../voiceResult/inputIdentityModel';
import { resultCopy } from '../voiceResult/resultCopy';
import { dayWhos, namesWorthShowing, type DayView, type PartKey, type RecordingView } from '../voiceResult/resultModel';
import { resultDayStr, useResultStr, type ResultStr } from '../voiceResult/resultStrings';
import { scrollBelowHeader } from '../voiceResult/scrollBelowHeader';
import type { LogSyncState } from '../voiceResult/useRecordingTrust';
import { talkWindowFor } from './editWindow';
import { correctionWords } from '../correction/correctionWords';
import { finalResultWords } from './finalResultWords';
import IdleClose from './IdleClose';
import OperationSuggestionCard, { type OperationSuggestion, type SuggestionAnswer } from './OperationSuggestionCard';
import ResultHead from './ResultHead';
import { Bd, LineGlyph, SANS } from './savedBits';
import { savedWords } from './savedCopy';
import { INACTIVITY_TIMEOUT_MS } from '../../../voice/voiceTimeouts';
import SavedMeterGauge from './SavedMeterGauge';
import SavedProductCard from './SavedProductCard';
import ProductFlashCard from './ProductFlashCard';
import { tankWordsOf } from './SavedGiven';
import type { OpenProduct, RowRect } from './SavedProducts';
import SavedScreenLower from './SavedScreenLower';
import StreakDots from './StreakDots';
import { useStreakWeek } from './streakWeek';
import { logsOfTalk, partsOfTalk, talkDayOf } from './talkDay';
import type { TalkRow } from './TalkList';
import { TalkBody, TalkView } from './TalkView';
import { HeardSheet } from './TalkVoice';
import { land, QUESTION_OPEN_EVENT } from './resultFeel';
import { markProductPopped, useAutoPopProduct } from './useAutoPopProduct';
import { useHideVoiceLayerTop, useVoiceLayerBottom } from './VoiceLayer';

/** The design's `.hstrip .chip` (the day chip). */
const CHIP = 'inline-flex items-center whitespace-nowrap rounded-full border border-[#DDE3DA] bg-white px-[11px] py-1 text-[13px] font-extrabold text-[#1C1917]';
/** The talk card's pills (`.lc .pills span`). */
const PILL = 'rounded-full bg-[#065F46] px-[11px] py-[3px] text-[12.5px] font-extrabold text-white';
/** "बदला — पुन्हा बोला" (`.rerec`). */
const REDO = 'flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-[#E7E5E4] bg-white px-3.5 text-[16px] font-extrabold text-[#292524] active:scale-[0.99]';

export interface SavedScreenProps {
    day: DayView;
    recordingKey: string;
    placeLabel: string | ((language: string | undefined) => string);
    farmId: string | null;
    nodes: RingNodeData[];
    unclear: readonly string[];
    clips: ReadonlyMap<string, VoiceClipCacheRecord>;
    playingId: string | null;
    progress: number;
    lengthOf: (logId: string) => number | null;
    onTogglePlay: (logId: string) => void;
    sync: LogSyncState;
    syncQueuedOf: (logId: string) => boolean | null | undefined;
    confirmed: boolean;
    /** register G60 (F2) - why a confirm of this talk did not go; empty or absent = none to say. */
    confirmNotSent?: readonly string[];
    onEdit: (logId: string) => void;
    onTellMore: (part: PartKey) => void;
    /** R14 B9 - the farm jobs Sathi could not place, asked above the talk body while this screen is open; absent = none. */
    suggestions?: readonly OperationSuggestion[];
    /** R14 B9 - his answer to one of them: the container saves "हो" (resolving whether it was saved) and opens the other two. */
    onSuggestion?: (s: OperationSuggestion, answer: SuggestionAnswer) => Promise<boolean> | void;
    /** R16 L3 (D-226 / D-227 / D-228) - the question cards about the talk he just made, drawn under the farm-job card; absent = none. */
    askCards?: React.ReactNode;
    /** The day chip opens the calendar (the container's existing move-day); absent = the day is shown, not offered. */
    onChangeDay?: () => void;
    /** The container's day sheet is open: the close clock is held. */
    pickingDay?: boolean;
    questionPanel?: React.ReactNode;
    extras?: React.ReactNode;
    /** spec: r18-build-plan-2026-12-31 (F9) - the server's "हे काम तुम्हाला दिलं होतं" card(s), above "यातून काय समजलं"; absent = none. */
    handedTask?: React.ReactNode;
    /** "ही नोंद कोण पाहू शकतो" (the holder's row): drawn at the end of the talk card, under "बदला". */
    audience?: React.ReactNode;
    answerKit?: ProductAnswerKit;
    mixRules?: readonly MixRule[];
    /** Repair R1-g 1b — the FIRST record's setup-hub offer, drawn right under the meter card; absent = not offered. */
    firstRecordOffer?: React.ReactNode;
    /** Why this screen must NOT close itself (the container's honesty rules); null = it moves after 120 s of inactivity. */
    autoCloseOff: string | null;
    /** Today's detail page. The final design has no button for it; a wrong mix the screen cannot show is opened there. */
    onOpenDetail: () => void;
    onAutoClose: () => void;
    /** The phone's log history: the meter card's last 7 days. Absent = the days are not drawn. */
    history?: readonly DailyLog[];
    /** The farm's crops (the top card's photo). */
    crops?: readonly CropProfile[];
    /** The clips that played to their END on this screen (the container's playback): Sathi then asks once whether he heard it. */
    heard?: ReadonlySet<string>;
    /** "झालं — पूर्ण शेतीचा आढावा बघा". Absent = the screen's close handler (`onAutoClose`). */
    onFinish?: () => void;
    /** The signed-in user (the 24-hour window binds only a talk's own speaker). Absent = no window is shown or applied. */
    viewerUserId?: string | null;
    /** He is the farm's primary owner (the closed-window line then does not point him to the owner). */
    viewerIsOwner?: boolean;
}

const overlayOpen = (): boolean => openOverlayCount() > 0;

/** The plots one log of this recording is about, as named on the farm (the result screen's own rule). */
const plotsOf = (r: RecordingView, RS: ResultStr, language: string | undefined): string => {
    if (isOpenPlaceLog(r.log)) return openPlaceWords(language).undecided; // D-204
    const names =(r.log.context?.selection ?? []).flatMap(s => s.selectedPlotNames ?? []).filter(Boolean);
    return names.length > 0 ? names.join(', ') : RS.wholeFarm;
};

const addTo = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => new Set([...set, id]);

/** The row a product page grows out of (it "lands" when the page goes back into it). */
const rowUnder = (from?: RowRect): HTMLElement | null => (
    from && typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(from.left + from.width / 2, from.top + from.height / 2)?.closest<HTMLElement>('button') ?? null
        : null
);

/** After the swipe-on at the end of a product page the result carries on under him (draft v13, approved 8 Dec 2026). */
const CARRY_ON_PX = 360;
const CARRY_ON_AFTER_MS = 380;
const scrollOn = (from: HTMLElement | null): void => {
    window.setTimeout(() => {
        let el = from?.parentElement ?? null;
        while (el && !(el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(window.getComputedStyle(el).overflowY))) el = el.parentElement;
        const move: ScrollToOptions = { top: CARRY_ON_PX, behavior: 'smooth' };
        if (el && typeof el.scrollBy === 'function') el.scrollBy(move);
        else window.scrollBy(move);
    }, CARRY_ON_AFTER_MS);
};

/** The first product of the talk he just made that the library knows: the one whose page comes out by itself. */
const firstLibraryProduct = (talk: DayView, kit: ProductAnswerKit | undefined, language: string | undefined): { item: ProductItem; logId: string } | null => {
    if (!kit) return null;
    for (const line of dayLinesOf(talk, language, 'now')) {
        const logId = line.boxEntry?.logId;
        if (!line.box || !logId) continue;
        const item = line.box.items.find(i => identityOf(i, answersOf(kit.logById.get(logId), i.ref)).state === 'found');
        if (item) return { item, logId };
    }
    return null;
};

export const SavedScreen: React.FC<SavedScreenProps> = (p) => {
    const { day } = p;
    const primary: RecordingView | undefined = day.current.find(r => !!r.transcript) ?? day.current[0];
    // R18 F5 - who is looking: the talk's mark (the green chip's words, or the amber band at its foot).
    const wait = useNoteWait();
    const [card, setCard] = useState<{ item: ProductItem; logId: string; from?: RowRect; row: HTMLElement | null } | null>(null);
    // A product page or Sathi's question takes the screen: whatever is playing stops (the design).
    const playing = useRef({ id: p.playingId, toggle: p.onTogglePlay });
    useEffect(() => { playing.current = { id: p.playingId, toggle: p.onTogglePlay }; });
    const stopPlayback = useCallback(() => { const { id, toggle } = playing.current; if (id) toggle(id); }, []);
    useEffect(() => {
        window.addEventListener(QUESTION_OPEN_EVENT, stopPlayback);
        return () => window.removeEventListener(QUESTION_OPEN_EVENT, stopPlayback);
    }, [stopPlayback]);
    const [openTalk, setOpenTalk] = useState<string | null>(null);
    // Sathi's "heard?" question: asked once per clip that played to its end; "हो, ऐकला" marks the clip.
    const [heardYes, setHeardYes] = useState<ReadonlySet<string>>(() => new Set());
    const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set());
    const root = useRef<HTMLDivElement>(null);
    // The final design has no "मागे" bar: the layer's top row goes while this screen draws its own top card.
    useHideVoiceLayerTop(!!primary);
    const kit = p.answerKit;
    const rules = p.mixRules ?? SHIPPABLE_RULES;
    // The day's tank verdicts, derived on read from the records on this screen (as `VoiceResultScreen` does); nothing is stored.
    const verdicts = useMemo(() => {
        if (!kit) return [];
        const ids = [...new Set([...day.current, ...day.earlier].flatMap(r => r.logIds))];
        return ids.flatMap(id => tankVerdictsOf(kit.logById.get(id), rules));
    }, [kit, day, rules]);
    const reds = useMemo(() => verdicts.filter(v => v.result.state === 'red'), [verdicts]);
    const language = useOptionalLanguage()?.language;
    const RS = useResultStr();
    const inLayer = useVoiceLayerBottom() !== undefined;
    const streak = useStreakWeek(p.history, p.farmId);
    const openProduct: OpenProduct = kit
        ? (item, logId, from) => {
            // Only the page with what is in it uses up the pop-out: the "which one?" card for an unknown name does not.
            if (identityOf(item, answersOf(kit.logById.get(logId), item.ref)).state === 'found') markProductPopped(p.recordingKey);
            stopPlayback(); setCard({ item, logId, from, row: rowUnder(from) });
        }
        : () => undefined;
    // Draft v13 (founder 8 Dec): when he scrolls to the product, its page comes out by itself, once for this recording.
    const popFirst = primary ? firstLibraryProduct(day, kit, language) : null;
    useAutoPopProduct({
        rootRef: root,
        rowTestId: popFirst ? `vr-prow-${popFirst.item.id}` : null,
        recordingKey: p.recordingKey,
        blocked: () => openOverlayCount() > 0 || !!p.pickingDay,
        onPop: row => {
            if (!popFirst) return;
            const r = row.getBoundingClientRect();
            openProduct(popFirst.item, popFirst.logId, r.width > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : undefined);
        },
    });
    if (!primary) return null;
    const copy = resultCopy(language);
    const DS = resultDayStr(language);
    const FW = finalResultWords(language);
    const SW = savedWords(language);
    const CW = correctionWords(language);
    const nd = (text: string): string => digitsFor(text, language);
    const onDay = primary.log.date && primary.log.date !== getDateKey() ? nd(dayShort(primary.log.date, language)) : null;
    const severalPlots = day.current.length > 1;
    const placeText = typeof p.placeLabel === 'function' ? p.placeLabel(language) : p.placeLabel;
    const nowLines = dayLinesOf(day, language, 'now');

    // The talk he just made, read as one talk; its logs as this phone holds them.
    const logById = (id: string): DailyLog | undefined => kit?.logById.get(id) ?? [...day.current, ...day.earlier].find(r => r.log.id === id)?.log;
    const verdictsOf = (logs: readonly DailyLog[]): TankVerdict[] => { const ids = new Set(logs.map(l => l.id)); return verdicts.filter(v => ids.has(v.logId)); };
    const nowLogs = logsOfTalk(day.current, logById);
    const nowTalk = talkDayOf(day.current, nowLogs, day.missing, day.stopped);
    // Register S6 (D12): what Sathi did not understand, as the record keeps it (so after a reload, a pull or on another phone
    // too), in the place that always listed it; the just-made talk's own list while it has one. Never with words withheld.
    const keptUnclear = (recs: readonly RecordingView[], logs: readonly DailyLog[]): string[] => (recs.some(r => r.wordsWithheld) ? [] : unclearWordsOf(logs));
    const nowUnclear = p.unclear.length > 0 ? p.unclear : keptUnclear(day.current, nowLogs);
    // Part 03 B5: the SERVER's window, for this viewer only — the line while it is open for the talk's own speaker; once it
    // passed, HIS edit doors on this talk close (the server would refuse them). Nobody else's doors, and never an answer or a check.
    const nowWindow = talkWindowFor(nowLogs, p.viewerUserId);
    const editableNow = nowWindow === 'open';
    const closedNow = nowWindow === 'closed';

    const redHint = (() => {
        const v = reds[0];
        const lines = dayLinesOf(day, language);
        const box = v ? lines.find(l => l.key === lineKeyOfVerdict(lines, v))?.box : undefined;
        const kind = box ? (box.kind === 'spray' ? copy.spray : box.kind === 'drip' ? copy.drip : copy.products) : '';
        return [kind, copy.mixBannerHint].filter(Boolean).join(' · ');
    })();
    // The banner brings this talk's tank into view; a wrong mix of an earlier talk opens THAT talk (its tank and box are in it).
    const openRed = (v: (typeof reds)[number]) => {
        const key = nowLines.find(l => l.key === `inputs:${v.hostEventId}`)?.key;
        const el = key ? root.current?.querySelector<HTMLElement>(`[data-testid="vr2-given-${key}"]`) : null;
        if (el) { scrollBelowHeader(el); return; }
        const earlier = day.earlier.find(r => r.logIds.includes(v.logId));
        if (earlier) setOpenTalk(earlier.id); else p.onOpenDetail();
    };
    const pauseReason = p.playingId ? 'clip' : card ? 'product' : p.pickingDay ? 'day' : null;
    const dayText = nd(dayRel(primary.log.date, getDateKey(), language));
    const dayChip = p.onChangeDay && !closedNow ? (
        <button type="button" onClick={p.onChangeDay} data-testid="vr2-day" className={`${CHIP} border-[#94A3B8]`}><CalendarDays size={14} className="mr-1 text-[#0F6B3A]" aria-hidden="true" />{dayText} ▾</button>
    ) : onDay ? (
        <span className={CHIP} data-testid="vr2-day"><CalendarDays size={14} className="mr-1 text-[#0F6B3A]" aria-hidden="true" />{dayText}</span>
    ) : null;

    const severalNote = severalPlots ? null : <NotQueuedForServerBadge syncQueued={p.syncQueuedOf(primary.id)} />;
    const addedEntries = day.current.flatMap(r => r.entries);
    const speakerDone = !!kit && !kit.canCheck && addedEntries.some(e => e.products?.items.some(i => !!i.ref));
    const showMeter = FEATURE_FLAGS.understandingMeter === true;
    // D-204: a talk whose place is not decided reads no plot's day.
    const plotIds = isOpenPlaceLog(primary.log) ? [] : [...new Set((primary.log.context?.selection ?? []).flatMap(s => s.selectedPlotIds ?? []).filter(Boolean))];

    // "आजची बोलणी": the talk he just made, then the day's earlier talks (newest first) — only what is on this phone.
    const lengthIf = (r: RecordingView): number | null => (!r.typed && p.clips.get(r.id) ? p.lengthOf(r.id) : null);
    const talks: TalkRow[] = [
        { rec: primary, now: true, parts: partsOfTalk(day.current), blocker: day.blockersNow.length > 0, lengthSec: lengthIf(primary) },
        ...day.earlier.map(r => ({ rec: r, now: false, parts: partsOfTalk([r]), blocker: r.blockers.length > 0, lengthSec: lengthIf(r) })),
    ];
    const opened = openTalk === primary.id
        ? { recs: day.current, rec: primary, now: true }
        : (() => { const r = day.earlier.find(x => x.id === openTalk); return r ? { recs: [r], rec: r, now: false } : null; })();
    const openedLogs = opened ? (opened.now ? nowLogs : logsOfTalk(opened.recs, logById)) : [];
    const asking = p.heard ? [...p.heard].map(id => (id === primary.id ? primary : day.earlier.find(r => r.id === id))).find(r => !!r && !asked.has(r.id)) : undefined;
    const answerHeard = (id: string, yes: boolean) => { setAsked(s => addTo(s, id)); if (yes) setHeardYes(s => addTo(s, id)); };
    // R14 B4 / B4b, one rule everywhere: a name stands only when two or more people recorded that day (form entries too) - the head's
    // "who spoke today" strip, "आजची बोलणी" and the opened talk alike.
    const showWho = namesWorthShowing(dayWhos(day));

    return (
        <div ref={root} className="space-y-3 pt-2" style={{ fontFamily: SANS }} data-testid="vr2-saved">
            <MixBanner reds={reds} hint={redHint} onOpen={openRed} />
            <ResultHead logs={nowLogs} crops={p.crops} placeLabel={placeText} speakers={day.speakers} whoLabel={onDay ? DS.who(onDay) : RS.todayWho} showWho={showWho}
                onChangePlot={!severalPlots && !closedNow && canMoveSavedEntry() ? () => p.onEdit(primary.id) : undefined} dayChip={dayChip} />

            {(showMeter || streak) && (
                <section className="flex flex-col items-center gap-1.5 rounded-[22px] border-[1.5px] border-[#F0DFA6] p-3" data-testid="vr2-saved-card"
                    style={{ background: 'linear-gradient(180deg,#FFFBEA,#FFF6D8)' }}>
                    {showMeter && (
                        <SavedMeterGauge farmId={p.farmId} dayDate={primary.log.date} plotId={plotIds.length === 1 ? plotIds[0] : null} savedLogId={primary.id}
                            missing={day.missing} />
                    )}
                    <StreakDots days={streak} />
                </section>
            )}
            {p.firstRecordOffer}
            {speakerDone && (
                <p className="m-0 rounded-[14px] border border-[#DDE3DA] bg-white px-3 py-[9px] text-[14px] font-bold text-[#44403C]" data-testid="vr2-speaker-done">{copy.speakerDone}</p>
            )}

            <section className={`flex flex-col gap-2.5 rounded-2xl border-2 p-3.5 ${primary.addedFrom ? 'border-dashed border-[#7C3AED] bg-[#F5F3FF]' : 'border-[#059669] bg-white'}`} data-testid="vr2-talk">
                <AddedFromMark rec={primary} testId="vr2-added" />
                <div className="flex flex-wrap items-center gap-1.5" data-testid="vr2-badges">
                    <span className={PILL}>{FW.nowTalk}</span>
                    {primary.timeLabel && <span className={PILL} data-testid="vr2-talk-time">{primary.timeLabel}</span>}
                    {primary.typed && <Bd tone="amber" testId="vr2-latest-typed">{copy.typedTag}</Bd>}
                    {/* P10: the phone's claim always, the server's only once it acknowledged the talk. */}
                    <Bd tone="green" testId="vr2-claim-phone">{RS.remembered}</Bd>
                    {p.sync === 'onServer' && <Bd tone="blue" testId="vr2-claim-server">{RS.onServer}</Bd>}
                    {p.sync === 'needsFix' && <Bd tone="amber" testId="vr2-needs-fix">{RS.needsFix}</Bd>}
                    {/* R18 F5 - checked: the chip (the speaker reads who approved it); unchecked: the amber band at the talk's foot. */}
                    {p.confirmed && <Bd tone="dark" testId="vr2-confirmed-badge">{wait.checkedWords(primary.who.you, primary.log.verification?.verifiedByOperatorId) ?? RS.confirmedBadge}</Bd>}
                </div>
                {!!p.confirmNotSent?.length && (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[14px] font-bold leading-snug text-amber-950" data-testid="vr2-confirm-not-sent" role="status">
                        {p.confirmNotSent.map(line => <p key={line} className="m-0">{line}</p>)}
                    </div>
                )}
                {severalNote && <div className="empty:hidden">{severalNote}</div>}
                {/* R14 B9 - asked only while this screen is open, and never on a talk he can no longer change (the server would refuse "हो"). */}
                {!closedNow && p.onSuggestion && p.suggestions?.map(s => <OperationSuggestionCard key={s.segmentId} suggestion={s} onAnswer={a => p.onSuggestion?.(s, a)} />)}
                {!closedNow && p.askCards}
                <TalkBody recs={day.current} primary={primary} talk={nowTalk} editable={editableNow} wordsTitle={FW.yourWords} unclear={nowUnclear}
                    clip={p.clips.get(primary.id)} durationSec={p.lengthOf(primary.id)} playing={p.playingId === primary.id}
                    onTogglePlay={() => p.onTogglePlay(primary.id)} heard={heardYes.has(primary.id)} kit={kit} verdicts={verdictsOf(nowLogs)}
                    onOpenProduct={openProduct} onTellMore={p.onTellMore} idPrefix="vr2" productsHint={popFirst ? FW.productsHint : undefined}
                    beforeUnderstood={p.handedTask} />
                {closedNow ? (
                    <p className="m-0 flex items-start gap-2 rounded-2xl border border-[#E7E5E4] bg-[#FAFAF9] p-3 text-[15px] font-bold leading-snug text-[#44403C]" data-testid="vr2-edit-closed">
                        <LineGlyph name="pen" size={16} className="mt-0.5 flex-none" />{p.viewerIsOwner ? CW.windowClosedOwner : CW.windowClosed}
                    </p>
                ) : severalPlots ? (
                    // He named several plots: one log each. Each can be fixed, and each says if it will not reach the server.
                    <div className="flex flex-col gap-1.5" data-testid="vr2-plots">
                        <div className="text-[13px] font-extrabold text-[#5F6B63]">{SW.plotsEach(digitsFor(day.current.length, language))}</div>
                        {day.current.map(r => (
                            <div key={r.id} data-testid={`vr2-plot-${r.id}`}>
                                <button type="button" onClick={() => p.onEdit(r.id)} data-testid={`vr2-edit-${r.id}`} className={`${REDO} justify-start text-left`}>
                                    <LineGlyph name="pen" size={16} className="flex-none" /><span className="truncate">{FW.redo} · {plotsOf(r, RS, language)}</span>
                                </button>
                                <NotQueuedForServerBadge syncQueued={p.syncQueuedOf(r.id)} />
                            </div>
                        ))}
                    </div>
                ) : (
                    <button type="button" onClick={() => p.onEdit(primary.id)} data-testid="vr2-edit" className={REDO}>
                        <LineGlyph name="pen" size={16} className="flex-none" />{FW.redo}
                    </button>
                )}
                {p.audience}
                {!p.confirmed && <NoteWaitBand viewer={wait.viewerOf(primary.who.you)} testId="vr2-wait" />}
            </section>

            <SavedScreenLower onDay={onDay} questionPanel={p.questionPanel} extras={p.extras} talks={talks} onOpenTalk={setOpenTalk}
                showWho={showWho} editable={editableNow} onFinish={p.onFinish ?? p.onAutoClose} />

            <IdleClose key={p.recordingKey} rootRef={root} waitMs={INACTIVITY_TIMEOUT_MS} pauseReason={pauseReason} overlayOpen={overlayOpen} offReason={p.autoCloseOff}
                onClose={p.onAutoClose} />
            {/* Room under the end button: the phone's own safe area inside the voice layer, the app's bottom bar outside it. */}
            <div aria-hidden="true" data-testid="vr2-end-room" style={{ height: inLayer ? 'calc(8px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))' : BOTTOM_BAR_CLEARANCE }} />
            {opened && (
                <TalkView recs={opened.recs} primary={opened.rec} now={opened.now} talk={opened.now ? nowTalk : talkDayOf(opened.recs, openedLogs)}
                    editable={talkWindowFor(openedLogs, p.viewerUserId) === 'open'} unclear={opened.now ? nowUnclear : keptUnclear(opened.recs, openedLogs)} clip={p.clips.get(opened.rec.id)}
                    durationSec={p.lengthOf(opened.rec.id)} playing={p.playingId === opened.rec.id} onTogglePlay={() => p.onTogglePlay(opened.rec.id)}
                    heard={heardYes.has(opened.rec.id)} kit={kit} verdicts={verdictsOf(openedLogs)} onOpenProduct={openProduct}
                    showWho={showWho} onClose={() => setOpenTalk(null)} />
            )}
            {card && kit && (() => {
                // Part 03 B2: a library product opens the flash card, grown out of its row; a product the library does not know keeps the
                // existing bottom card (its photo and "did you mean" names).
                const log = kit.logById.get(card.logId);
                const close = (carryOn?: boolean) => { setCard(null); land(card.row); if (carryOn) scrollOn(root.current); };
                if (identityOf(card.item, answersOf(log, card.item.ref)).state !== 'found') return <SavedProductCard item={card.item} logId={card.logId} kit={kit} onClose={() => close()} />;
                const box = log ? productBoxesOf(log).find(b => b.items.some(i => i.id === card.item.id)) : undefined;
                const rec = [...day.current, ...day.earlier].find(r => r.logIds.includes(card.logId));
                const now = !!rec && day.current.includes(rec);
                const talk = now ? nowTalk : rec ? talkDayOf([rec], logsOfTalk([rec], logById)) : undefined;
                return (
                    <ProductFlashCard item={card.item} logId={card.logId} kit={kit} box={box} words={box ? tankWordsOf(day, kit, card.logId, box) : undefined}
                        talk={talk} speaker={(now ? primary : rec)?.who} from={card.from} onClose={close} />
                );
            })()}
            {asking && (
                <HeardSheet mine={asking.who.you} onYes={() => answerHeard(asking.id, true)} onClose={() => answerHeard(asking.id, false)}
                    onAgain={() => { answerHeard(asking.id, false); p.onTogglePlay(asking.id); }} />
            )}
        </div>
    );
};

export default SavedScreen;
