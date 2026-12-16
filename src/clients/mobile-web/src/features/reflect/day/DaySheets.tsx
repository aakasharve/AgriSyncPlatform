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
 *   - `DayFeedSheet` (behind the "आजचा आढावा" button). R14 B10 (founder round 2, card 2; the 25 Oct picture): ONE card per
 *     voice note (`DayNoteCards`), each with his words, and a "बोलण्यानुसार / प्रकारानुसार" switch that shows the same day by
 *     group exactly as the plot's day does. It replaces the one-block-per-place screen, where a recording over two plots
 *     showed in both blocks.
 * No source-words panel and no quoted words on the plot's day (fix pass D4); the day's work screen's cards carry his words
 * (B10 reverses D4 for that screen only). Nothing summed across recordings (P4).
 *
 * spec: plr-d10-s4p-5dec (D-205, A6, A7): a plot's day says which of its work is ONE record over several plots - the
 * note under the count (with this plot's own row) and a mark beside each of its values and its time.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Mic } from '../../../shared/components/ui/MicIcon';
import { useFarmContext } from '../../../core/session/FarmContext';
import { emitClosureSummaryViewed } from '../../../core/telemetry/eventEmitters';
import type { DailyLog } from '../../../types';
import { PHONE_COLUMN } from '../../logs/components/phoneColumn';
import { BlockerRow, DayRow } from '../../logs/components/voiceResult/DayParts';
import { withoutQuotes } from '../../logs/components/voiceResult/partNames';
import { PARTS, type PartKey } from '../../logs/components/voiceResult/resultModel';
import { sharedPlotCountOf } from '../../../domain/logs/sharedRecord';
import type { SharedBlock } from '../overview/plotDayModel';
import { RowContext, SharedLine, SharedTag } from '../shared/SharedRecordParts';
import { DayNoteCards } from './DayNoteCards';
import { dayPartsOf, type DayRecording } from './dayRecordings';
import { RecordingTimes, recId } from './RecordingTimes';
import { useReflectCopy } from './RecordingParts';
import type { DayListen } from './useDayListen';

export { recId };

const SANS = "'Noto Sans Devanagari', sans-serif";
const NO_IDS: ReadonlySet<string> = new Set();

/** The frame of a full-screen view here: one big back, a head, a scrolling body. */
export const Sheet: React.FC<{ testId: string; label: string; z: string; onBack: () => void; head?: React.ReactNode; children: React.ReactNode }> = ({ testId, label, z, onBack, head, children }) => {
    const copy = useReflectCopy();
    return (
        <div className={`fixed inset-0 ${z} flex justify-center bg-stone-900/30`}>
            <div className={`flex h-full flex-col bg-stone-50 ${PHONE_COLUMN}`} role="dialog" aria-modal="true" aria-label={label} data-testid={testId} style={{ fontFamily: SANS }}>
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-stone-200 bg-white px-3 py-2.5">
                    <button type="button" onClick={onBack} data-testid={`${testId}-back`}
                        className="inline-flex min-h-[52px] items-center gap-2 rounded-full border border-stone-300 bg-white pl-2 pr-5 text-stone-800 shadow-sm active:scale-95">
                        <span className="grid h-9 w-9 place-items-center rounded-full bg-stone-100"><ArrowLeft size={22} strokeWidth={2.75} /></span>
                        <span className="text-[17px] font-extrabold">{copy.back}</span>
                    </button>
                    {head}
                </div>
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-24 pt-3" data-testid={`${testId}-body`}>{children}</div>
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
        <Sheet testId="rf-day" label={title} z="z-50" onBack={() => { listen.stop(); onClose(); }} head={head}>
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
 * The day's work (behind the "आजचा आढावा" button), R14 B10: ONE card per voice note in time order (`DayNoteCards`), or, with the
 * switch, the same day by group (`DayPartsBlock`, as the plot's day draws it). The switch starts on "बोलण्यानुसार" every time the
 * screen opens (it is not remembered). The sheet's body is the one scroll for the whole day.
 */
export const DayFeedSheet: React.FC<{
    /** The day's recordings the screen shows, each ONCE (a recording over two plots is one note). */
    notes: readonly DayRecording[];
    isToday: boolean;
    dayLabel: string;
    listen: DayListen;
    onEdit?: (log: DailyLog) => void;
    /** R14 B4: names only when two or more people recorded that day (the parent decides, from all of the day's recordings). */
    showWho: boolean;
    /** R16 P4 (founder 16 Dec): the whole-farm panel ("संपूर्ण शेत · आजची N कामे") lives here, at the top of the sheet - drawn by the page (it holds the ledger). */
    farmWide?: React.ReactNode;
    onClose: () => void;
}> = ({ notes, isToday, dayLabel, listen, onEdit, showWho, farmWide, onClose }) => {
    const copy = useReflectCopy();
    const [mode, setMode] = useState<FeedMode>('talk');
    const pick = (next: FeedMode) => {
        if (next === mode) return;
        listen.stop();
        setMode(next);
    };
    return (
        <Sheet testId="rf-feed" label={copy.feedTitle(isToday)} z="z-[55]" onBack={() => { listen.stop(); onClose(); }}>
            <div className="flex items-center justify-between gap-2 px-1">
                <h3 className="m-0 text-[20px] font-extrabold tracking-tight text-stone-900" data-testid="rf-feed-title">{copy.feedTitle(isToday)}</h3>
                <span className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[13px] font-bold text-stone-700 shadow-sm" data-testid="rf-feed-date">{dayLabel}</span>
            </div>
            {farmWide}
            {notes.length === 0
                ? <div className="rounded-2xl border-2 border-dashed border-stone-200 bg-stone-50 p-8 text-center text-[16px] font-semibold text-stone-600" data-testid="rf-feed-empty">{copy.feedEmpty(isToday)}</div>
                : (
                    <>
                        <div className="grid grid-cols-2 gap-1 rounded-full bg-stone-200 p-1" role="group" aria-label={copy.feedTitle(isToday)} data-testid="rf-feed-switch">
                            {(['talk', 'kind'] as const).map(m => (
                                <button key={m} type="button" onClick={() => pick(m)} aria-pressed={mode === m} data-testid={`rf-feed-by-${m}`}
                                    className={`min-h-[44px] rounded-full px-3 text-[15px] font-extrabold ${mode === m ? 'bg-white text-emerald-800 shadow-sm' : 'text-stone-600'}`}>
                                    {m === 'talk' ? copy.byTalk : copy.byKind}
                                </button>
                            ))}
                        </div>
                        {mode === 'talk'
                            ? <DayNoteCards notes={notes} listen={listen} showWho={showWho} onEdit={onEdit} />
                            : <DayPartsBlock testId="rf-feed-kinds" recordings={notes} isToday={isToday} showWho={showWho} />}
                    </>
                )}
        </Sheet>
    );
};
