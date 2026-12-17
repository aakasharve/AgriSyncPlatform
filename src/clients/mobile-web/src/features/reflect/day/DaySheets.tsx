/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lanes RF, RF2 and its fix pass) — the two full-screen views of the
 * chosen day on आढावा, built from the same recording views and the same time chips (`RecordingTimes.tsx`):
 *
 *   - `PlotDayView` (the founder's screen 1, tap a plot card): ALL of that plot-day's work sorted into the result
 *     screen's buckets (`DayRow`, opened, each value with the time it was told), then the time chips; "आणखी सांगा"
 *     (today) asks THE ONE mic and lands back here with the new work highlighted;
 *   - `DayFeedSheet` (behind the "आज बोलून सांगितलेली कामे" card). R14 B10 (founder round 2, card 2; the 25 Oct picture): ONE card per
 *     voice note (`DayNoteCards`) and a switch that shows the same day by kind. It replaces the one-block-per-place screen, where a
 *     recording over two plots showed in both blocks. R16 P5 (founder 16 Dec): ONE picture on top (a row per crop, the plots told
 *     that day flagged, the whole farm), the notes under a band per crop · plot, a note's work in the saved screen's lines, his words
 *     folded; "प्रत्येक नोंद" / "कामाच्या प्रकारानुसार" with a hint. This sheet is the one place voice notes play.
 * No source-words panel and no quoted words on the plot's day (fix pass D4); in the day's work screen his words are one tap away
 * ("पूर्ण बोलणं वाचा", R16). Nothing summed across recordings (P4).
 *
 * spec: plr-d10-s4p-5dec (D-205, A6, A7): a plot's day says which of its work is ONE record over several plots - the
 * note under the count (with this plot's own row) and a mark beside each of its values and its time.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, LayoutGrid } from 'lucide-react';
import { Mic } from '../../../shared/components/ui/MicIcon';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { useFarmContext } from '../../../core/session/FarmContext';
import { emitClosureSummaryViewed } from '../../../core/telemetry/eventEmitters';
import type { CropProfile, DailyLog } from '../../../types';
import { PHONE_COLUMN } from '../../logs/components/phoneColumn';
import { BlockerRow, DayRow } from '../../logs/components/voiceResult/DayParts';
import { withoutQuotes } from '../../logs/components/voiceResult/partNames';
import { PARTS, type PartKey } from '../../logs/components/voiceResult/resultModel';
import { sharedPlotCountOf } from '../../../domain/logs/sharedRecord';
import type { SharedBlock } from '../overview/plotDayModel';
import { RowContext, SharedLine, SharedTag } from '../shared/SharedRecordParts';
import { DayKindView } from './DayKindView';
import { DayNoteCards } from './DayNoteCards';
import { DayPicture } from './DayPicture';
import { groupNotesByPlace } from './dayGroupModel';
import { dayPartsOf, type DayRecording } from './dayRecordings';
import { RecordingTimes, recId } from './RecordingTimes';
import { useReflectCopy } from './RecordingParts';
import type { DayListen } from './useDayListen';

export { recId };

const SANS = "'Noto Sans Devanagari', sans-serif";
const NO_IDS: ReadonlySet<string> = new Set();

/**
 * The frame of a full-screen view here: one big back, a head, a scrolling body.
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L2, "more room" option B, founder 17 Dec 2026): scrolled down, the big मागे bar becomes a
 * slim 48 px bar with ← and the title (`slimTitle`, and the date beside it), so the page keeps more room and मागे is still one tap away. Back at the
 * top the big bar returns. A sheet that gives no `slimTitle` keeps its big bar. Only one back button is ever on screen (same test id).
 */
export const Sheet: React.FC<{ testId: string; label: string; z: string; onBack: () => void; head?: React.ReactNode; slimTitle?: string; slimDate?: string; children: React.ReactNode }> = ({ testId, label, z, onBack, head, slimTitle, slimDate, children }) => {
    const copy = useReflectCopy();
    const [scrolled, setScrolled] = useState(false);
    const slim = scrolled && !!slimTitle;
    // two thresholds, so the bar changing height under the finger cannot make it flicker
    const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
        const top = e.currentTarget.scrollTop;
        setScrolled(was => (was ? top > 8 : top > 40));
    };
    return (
        <div className={`fixed inset-0 ${z} flex justify-center bg-stone-900/30`}>
            <div className={`flex h-full flex-col bg-stone-50 ${PHONE_COLUMN}`} role="dialog" aria-modal="true" aria-label={label} data-testid={testId} style={{ fontFamily: SANS }}>
                {slim ? (
                    <div data-testid={`${testId}-slimbar`} className="flex h-12 shrink-0 items-center gap-2 border-b border-stone-200 bg-white pl-1 pr-3 shadow-[0_6px_14px_-10px_rgba(0,0,0,0.35)]">
                        <button type="button" onClick={onBack} data-testid={`${testId}-back`} aria-label={copy.back}
                            className="grid min-h-[48px] min-w-[48px] shrink-0 place-items-center rounded-full text-stone-800 active:scale-95">
                            <span className="grid h-9 w-9 place-items-center rounded-full bg-stone-100"><ArrowLeft size={20} strokeWidth={2.8} aria-hidden="true" /></span>
                        </button>
                        <span className="min-w-0 flex-1 truncate text-[16px] font-extrabold text-stone-900">{slimTitle}</span>
                        {slimDate && <span className="shrink-0 text-[13px] font-bold text-stone-700">{slimDate}</span>}
                    </div>
                ) : (
                    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-stone-200 bg-white px-3 py-2.5">
                        <button type="button" onClick={onBack} data-testid={`${testId}-back`}
                            className="inline-flex min-h-[52px] items-center gap-2 rounded-full border border-stone-300 bg-white pl-2 pr-5 text-stone-800 shadow-sm active:scale-95">
                            <span className="grid h-9 w-9 place-items-center rounded-full bg-stone-100"><ArrowLeft size={22} strokeWidth={2.75} /></span>
                            <span className="text-[17px] font-extrabold">{copy.back}</span>
                        </button>
                        {head}
                    </div>
                )}
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-24 pt-3" data-testid={`${testId}-body`} onScroll={onScroll}>{children}</div>
            </div>
        </div>
    );
};

/**
 * The day by group: every recording's work in the result screen's rows (`DayRow`, opened, each value beside the time it was
 * told), then its stoppages. One block for the plot's day and for the day's work screen's "प्रकारानुसार" (R14 B10), never forked.
 */
const DayPartsBlock: React.FC<{ testId: string; recordings: readonly DayRecording[]; isToday: boolean; showWho: boolean; fresh?: ReadonlySet<string> }> = ({ testId, recordings, isToday, showWho, fresh = NO_IDS }) => {
    const copy = useReflectCopy();
    const { byPart, byLog } = dayPartsOf(recordings);
    const freshParts = useMemo(() => new Set<PartKey>(PARTS.map(p => p.key).filter(k => byPart[k].some(e => fresh.has(e.logId)))), [byPart, fresh]);
    const blockers = withoutQuotes(recordings.flatMap(r => r.view.blockers));
    // D-205 (A6): the values that came from a record over several plots are the whole record's, and say so.
    const sharedPlots = new Map(recordings.flatMap(r => r.logs).flatMap(log => {
        const plots = sharedPlotCountOf(log);
        return plots === null ? [] : [[log.id, plots] as const];
    }));
    const noteOf = sharedPlots.size === 0 ? undefined : (logId: string) => {
        const plots = sharedPlots.get(logId);
        return plots === undefined ? null : <SharedTag plots={plots} />;
    };
    return (
        <div data-testid={testId}>
            <p className="m-0 mb-2 text-[13px] font-semibold text-stone-600">{copy.dayViewHint(isToday)}</p>
            <div className="space-y-2">
                {PARTS.filter(m => byPart[m.key].length > 0).map(m => (
                    <DayRow key={m.key} part={m.key} entries={withoutQuotes(byPart[m.key])} byLog={byLog} touched={freshParts.has(m.key)} showWho={showWho} nowIds={fresh} defaultOpen noteOf={noteOf} />
                ))}
                {blockers.map(b => <BlockerRow key={b.id} entry={b} />)}
            </div>
        </div>
    );
};

/** A plot card's day (and the whole farm's, and a note's recording). */
export const PlotDayView: React.FC<{
    title: string;
    subtitle?: string;
    dayLabel: string;
    dateKey: string;
    isToday: boolean;
    recordings: readonly DayRecording[];
    listen: DayListen;
    /** Open on this recording (a note's link). */
    openKey?: string | null;
    /** Logs just told through the ONE mic from here: their parts and time chip are highlighted. */
    fresh?: ReadonlySet<string>;
    onEdit?: (log: DailyLog) => void;
    /** "आणखी सांगा" — today only (a recording is always today's, so another day offers no such button, P5). */
    onTellMore?: () => void;
    /** The plot's records over several plots that day, with this plot's own row for each (D-205). */
    shared?: readonly SharedBlock[];
    /** R14 B4: names on the lines only when two or more people recorded THAT DAY (all of it, not only this plot) - the parent decides. */
    showWho: boolean;
    onClose: () => void;
}> = ({ title, subtitle, dayLabel, dateKey, isToday, recordings, listen, openKey = null, fresh = NO_IDS, onEdit, onTellMore, shared, showWho, onClose }) => {
    const copy = useReflectCopy();
    const { currentFarmId } = useFarmContext();
    const logsCount = recordings.reduce((n, r) => n + r.logs.length, 0);
    // DWC v2 §2.8 #7 — closure_summary.viewed when the day opens (the old drawer's event, kept).
    useEffect(() => {
        if (currentFarmId) emitClosureSummaryViewed({ farmId: currentFarmId, dateKey, logsCount, source: 'drawer_open' });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const head = (
        <span className="min-w-0 flex-1">
            <span className="block truncate text-[17px] font-extrabold leading-tight text-stone-900" data-testid="rf-day-title">{title}</span>
            <span className="block truncate text-[13px] font-bold text-stone-600" data-testid="rf-day-date">{[dayLabel, subtitle].filter(Boolean).join(' · ')}</span>
        </span>
    );
    const tellMore = onTellMore && (
        <button type="button" onClick={() => { listen.stop(); onTellMore(); }} data-testid="rf-day-tell"
            className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-5 text-[17px] font-extrabold text-white active:scale-95">
            <Mic size={22} aria-hidden="true" /> {copy.tellMore}
        </button>
    );
    return (
        <Sheet testId="rf-day" label={title} z="z-50" onBack={() => { listen.stop(); onClose(); }} head={head} slimTitle={title} slimDate={[dayLabel, subtitle].filter(Boolean).join(' · ')}>
            {recordings.length === 0 ? (
                <div className="space-y-3 rounded-2xl border-2 border-dashed border-stone-200 bg-white p-6 text-center" data-testid="rf-day-empty">
                    <p className="m-0 text-[16px] font-bold text-stone-700">{copy.nothingTold(isToday)}</p>
                    {tellMore}
                </div>
            ) : (
                <>
                    <p className="m-0 text-[18px] font-extrabold text-stone-900" data-testid="rf-day-synopsis">{copy.timesTold(logsCount, isToday)}</p>
                    {shared?.map(block => (
                        <div key={block.key} data-testid={`rf-day-shared-${block.key}`} className="rounded-2xl bg-stone-100 px-3 py-2 ring-1 ring-stone-200">
                            <SharedLine plots={block.plots} />
                            <RowContext context={block.context} />
                        </div>
                    ))}
                    <DayPartsBlock testId="rf-day-parts" recordings={recordings} isToday={isToday} showWho={showWho} fresh={fresh} />
                    <div data-testid="rf-day-times">
                        <h3 className="m-0 mb-1.5 text-[13px] font-extrabold text-stone-700">{copy.timesTitle}</h3>
                        <RecordingTimes recordings={recordings} listen={listen} openKey={openKey} fresh={fresh} onEdit={onEdit} showWho={showWho} />
                    </div>
                    {tellMore}
                </>
            )}
        </Sheet>
    );
};

type FeedMode = 'talk' | 'kind';

/**
 * The day's work (behind the green "आज बोलून सांगितलेली कामे" card), R14 B10 and R16 P5: from the top, the whole-farm panel (`farmWide`), the ONE
 * picture (`DayPicture`: a row per crop, a chip per plot flagged where a note was told, "संपूर्ण शेत" flagged for whole-farm work; a tap scrolls to that
 * place's notes), two buttons ("प्रत्येक नोंद" / "कामाच्या प्रकारानुसार") with one hint line, then EITHER the notes grouped under a band per
 * crop · plot (each note once, `DayNoteCards`) OR the same day by kind of work, every line with its crop · plot tag and its time (`DayKindView`).
 * The switch starts on "प्रत्येक नोंद" every time the screen opens (it is not remembered). The sheet's body is the one scroll for the whole day.
 */
export const DayFeedSheet: React.FC<{
    /** The day's recordings the screen shows, each ONCE (a recording over two plots is one note). */
    notes: readonly DayRecording[];
    /** The farm's crops and plots (the picture's rows). */
    crops: readonly CropProfile[];
    isToday: boolean;
    dayLabel: string;
    listen: DayListen;
    onEdit?: (log: DailyLog) => void;
    /** R14 B4: names only when two or more people recorded that day (the parent decides, from all of the day's recordings). */
    showWho: boolean;
    /** R16 P4 (founder 16 Dec): the whole-farm panel ("संपूर्ण शेत · आजची N कामे") lives here, at the top of the sheet - drawn by the page (it holds the ledger). */
    farmWide?: React.ReactNode;
    /** R16 P6: open scrolled to this note (its recording key) and highlight it - from "आढाव्यात ऐका" on निरीक्षणं व नोंदी. */
    focusKey?: string | null;
    onClose: () => void;
}> = ({ notes, crops, isToday, dayLabel, listen, onEdit, showWho, farmWide, focusKey = null, onClose }) => {
    const copy = useReflectCopy();
    const language = useOptionalLanguage()?.language;
    const [mode, setMode] = useState<FeedMode>('talk');
    const groups = useMemo(() => groupNotesByPlace(notes, crops, language, copy.wholeFarm), [notes, crops, language, copy.wholeFarm]);
    const groupEls = useRef(new Map<string, HTMLElement>());
    const jump = (key: string) => groupEls.current.get(key)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    const pick = (next: FeedMode) => {
        if (next === mode) return;
        listen.stop();
        setMode(next);
    };
    return (
        <Sheet testId="rf-feed" label={copy.feedTitle(isToday)} z="z-[55]" onBack={() => { listen.stop(); onClose(); }} slimTitle={copy.feedTitle(isToday)} slimDate={dayLabel}>
            <div className="flex items-center justify-between gap-2 px-1">
                <h3 className="m-0 text-[20px] font-extrabold tracking-tight text-stone-900" data-testid="rf-feed-title">{copy.feedTitle(isToday)}</h3>
                <span className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[13px] font-bold text-stone-700 shadow-sm" data-testid="rf-feed-date">{dayLabel}</span>
            </div>
            {farmWide}
            {notes.length === 0
                ? <div className="rounded-2xl border-2 border-dashed border-stone-200 bg-stone-50 p-8 text-center text-[16px] font-semibold text-stone-600" data-testid="rf-feed-empty">{copy.feedEmpty(isToday)}</div>
                : (
                    <>
                        <DayPicture crops={crops} groups={groups} onJump={jump} />
                        <div>
                            <div className="grid grid-cols-2 gap-1 rounded-full bg-stone-200 p-1" role="group" aria-label={copy.feedTitle(isToday)} data-testid="rf-feed-switch">
                                {(['talk', 'kind'] as const).map(m => {
                                    const Icon = m === 'talk' ? Mic : LayoutGrid;
                                    return (
                                        <button key={m} type="button" onClick={() => pick(m)} aria-pressed={mode === m} data-testid={`rf-feed-by-${m}`}
                                            className={`inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-full px-2 text-[14px] font-extrabold leading-tight ${mode === m ? 'bg-white text-emerald-800 shadow-sm' : 'text-stone-600'}`}>
                                            <Icon size={18} aria-hidden="true" className="shrink-0" />
                                            <span>{m === 'talk' ? copy.byTalk : copy.byKind}</span>
                                        </button>
                                    );
                                })}
                            </div>
                            <p className="m-0 mt-1.5 px-1 text-[13px] font-semibold text-stone-600" data-testid="rf-feed-hint">{mode === 'talk' ? copy.feedHintTalk : copy.feedHintKind}</p>
                        </div>
                        {mode === 'talk'
                            ? (
                                <div className="space-y-4" data-testid="rf-notes">
                                    {groups.groups.map(g => (
                                        <section key={g.key} ref={el => { if (el) groupEls.current.set(g.key, el); else groupEls.current.delete(g.key); }}
                                            data-testid={`rf-group-${g.key}`} className="scroll-mt-2 space-y-2">
                                            <div data-testid="rf-group-band" className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-white ${g.color}`}>
                                                <span className="min-w-0 text-[16px] font-extrabold leading-tight">{g.label}</span>
                                                <small className="shrink-0 text-[12.5px] font-bold text-white/90">{copy.notesCount(g.recs.length)}</small>
                                            </div>
                                            <DayNoteCards notes={g.recs} listen={listen} showWho={showWho} focusKey={focusKey} onEdit={onEdit} />
                                        </section>
                                    ))}
                                </div>
                            )
                            : <DayKindView notes={notes} groups={groups} showWho={showWho} />}
                    </>
                )}
        </Sheet>
    );
};
