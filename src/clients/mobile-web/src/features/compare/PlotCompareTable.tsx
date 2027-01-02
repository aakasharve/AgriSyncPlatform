/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W8.2; approved picture group 6 "New पूर्ण तुलना"; P4, P10)
 *
 * The chosen plots side by side: one column per plot, each against that plot's OWN main schedule, the same rows for every plot (स्टेज, या
 * स्टेजचं काम, the four parts, अजून नोंद नाही:, पुढची स्टेज). Every number is the server's (`compare.plots`), picked out through
 * `compareFacts.ts`; nothing is counted here.
 *
 * P4: a plot whose answer holds not one record says "नोंद नाही" in words in every record cell and "या प्लॉटची अजून एकही नोंद नाही" once; a 0
 * is never drawn for it. Its stage and next stage stay: they are the schedule's facts, not records. A plot that cannot be compared (not in the
 * answer, no schedule, no stages, no main schedule, a stage not started, no numbers) says why in one cell and leaves the rest out.
 *
 * Three columns fit at 360 px; with more plots the columns scroll sideways while each row's name stays in place at the left.
 */
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { scheduleNameIn } from '../../shared/names/namesIn';
import type { PlotCompareDto } from './data/compareDtos';
import { PART_ORDER, compareWords, langOf, n, type CompareWords, type PartKey } from './compareWords';
import {
    countsAt, headlineOf, isOwnSchedule, itemsOfPart, mainScheduleOf, noRecordOf, openingStage, partTotals, plotHasNoRecord,
} from './compareFacts';
import { stageLabel } from './CompareSheets';

export interface TablePlot { plotId: string; name: string }

interface Props {
    plots: readonly TablePlot[];
    answer: readonly PlotCompareDto[];
    language: string | null | undefined;
    onFull: (plotId: string) => void;
    /** "आधी शेड्यूल निवडा" opens the schedule page (a plot that follows none). */
    onOpenSchedule?: () => void;
    /** The answer came from the server just now (not the copy kept on the phone). */
    fresh?: boolean;
}

type RowKey = 'stage' | 'stageWork' | PartKey | 'due' | 'next';
type Column = { head: { sub: string | null; none: boolean }; cells: Partial<Record<RowKey, React.ReactNode>>; full: boolean };

/** A part's cell: the same rule as the one-plot tile (`CompareView` Tile), in words only. */
function partLine(words: CompareWords, counts: NonNullable<ReturnType<typeof countsAt>>, part: PartKey, passed: boolean): string {
    const items = itemsOfPart(counts, part);
    const t = partTotals(items);
    const zero = passed ? words.didNotComeToRecord : words.noRecordYet;
    const none = t.stored ? noRecordOf(t.notYet, t.said) : 0;
    if (items.length === 0) return words.notInPlan;
    if (!t.stored) return t.came > 0 ? words.cameInRecord(t.came) : zero;
    if (t.done > 0) return words.outOfMatched(t.asked, t.done);
    return t.said === 0 ? zero : none === 0 ? words.saidNotDone : words.outOfMatched(t.asked, t.done);
}

function columnOf(data: PlotCompareDto | null, words: CompareWords, lang: 'mr' | 'en', onOpenSchedule?: () => void): Column {
    if (!data) return { head: { sub: null, none: true }, cells: { stageWork: words.plotNotInAnswer }, full: false };

    const stageIndex = data.stages.length > 0 ? openingStage(data.stages) : -1;
    const stage = stageIndex >= 0 ? data.stages[stageIndex] : null;
    const primary = mainScheduleOf(data);
    const next = stageIndex >= 0 ? data.stages[stageIndex + 1] ?? null : null;
    const cells: Column['cells'] = {};
    if (stage) {
        const sub = stage.state === 'current' ? (stage.daysLeft !== null ? words.daysLeftShort(stage.daysLeft) : null)
            : stage.state === 'passed' ? words.stageEnded : words.stageNotStarted;
        cells.stage = <><b className="block text-[14.5px] font-extrabold leading-snug">{stageLabel(stage.name, lang)}</b>{sub && <small className="block text-[11.5px] font-bold text-stone-600">{sub}</small>}</>;
        cells.next = next ? stageLabel(next.name, lang) : words.lastStage;
    }
    const sub = primary ? (isOwnSchedule(primary) ? words.ownPlan : scheduleNameIn(primary.name, lang)) : null;

    if (data.schedules.length === 0) {
        const choose = onOpenSchedule
            ? <button type="button" onClick={onOpenSchedule} className="min-h-[48px] w-full rounded-xl bg-emerald-700 px-2 text-[13px] font-extrabold text-white">{words.chooseScheduleFirst}</button>
            : words.chooseScheduleFirst;
        return { head: { sub: null, none: true }, cells: { stageWork: choose }, full: true };
    }
    if (!stage) return { head: { sub, none: false }, cells: { stageWork: words.noStages }, full: true };
    if (!primary) return { head: { sub: null, none: false }, cells: { ...cells, stageWork: words.noFollowedSchedule }, full: true };

    if (plotHasNoRecord(data)) {
        const counts = countsAt(primary, stageIndex);
        const due = counts ? counts.parts.flatMap(p => p.items).filter(i => i.asked !== null && i.asked > 0) : [];
        for (const part of PART_ORDER) cells[part] = words.noRecord;
        return {
            head: { sub: words.noRecord, none: true },
            cells: { ...cells, stageWork: words.plotNoRecordAtAll, due: due.length > 0 ? words.allStageWorks : words.noRecord },
            full: true,
        };
    }

    if (stage.state === 'ahead') return { head: { sub, none: false }, cells: { ...cells, stageWork: words.stageNotStarted }, full: true };
    const counts = countsAt(primary, stageIndex);
    if (!counts) return { head: { sub, none: false }, cells: { ...cells, stageWork: words.stageNoNumbers }, full: true };

    const passed = stage.state === 'passed';
    const h = headlineOf(counts);
    const hasBar = counts.asked !== null && counts.done !== null && counts.notYet !== null && counts.asked > 0;
    if (hasBar) {
        const done = counts.done ?? 0;
        const gap = noRecordOf(counts.notYet ?? 0, counts.saidNotDone);
        cells.stageWork = (
            <>
                <span className="mb-1 mt-0.5 flex h-2.5 gap-[2px] overflow-hidden rounded-full" aria-hidden="true" data-testid="compare-cell-bar">
                    {Array.from({ length: done }, (_, i) => <i key={`g${i}`} className="h-full flex-1 bg-emerald-600" />)}
                    {Array.from({ length: counts.saidNotDone }, (_, i) => <i key={`s${i}`} className="h-full flex-1 border-y-2 border-dashed border-stone-500 bg-white" />)}
                    {Array.from({ length: gap }, (_, i) => <i key={`r${i}`} className="h-full flex-1 bg-stone-300" />)}
                </span>
                <span className="block">{words.storyAsked} {n(lang, counts.asked ?? 0)}</span>
                <span className="block">{words.storyDone} {n(lang, done)}</span>
            </>
        );
    } else {
        cells.stageWork = h.kind === 'nothingAsked' ? words.noWorkInStage
            : h.kind === 'cameOnly' ? words.cameInRecord(h.came)
                : (passed ? words.didNotComeToRecord : words.noRecordYet);
    }
    for (const part of PART_ORDER) cells[part] = partLine(words, counts, part, passed);
    // the works the server counts as "no record yet": asked, not done, and not said "not done" (the same sum the primary card uses)
    const due = counts.parts.flatMap(p => p.items).filter(i => i.asked !== null && noRecordOf(i.notYet ?? 0, i.saidNotDone) > 0);
    if (due.length > 0) {
        cells.due = (
            <span className="flex flex-wrap gap-1">
                {due.map(i => <span key={i.activityId} className="rounded-full bg-stone-100 px-2 py-0.5 text-[12.5px] font-bold text-stone-900">{i.title}</span>)}
            </span>
        );
    }
    return { head: { sub, none: false }, cells, full: true };
}

export const PlotCompareTable: React.FC<Props> = ({ plots, answer, language, onFull, onOpenSchedule, fresh = false }) => {
    const lang = langOf(language);
    const words = compareWords(language);
    const columns = plots.map(p => ({ plot: p, col: columnOf(answer.find(a => a.plotId === p.plotId) ?? null, words, lang, onOpenSchedule) }));
    const rows: { key: RowKey; label: string }[] = [
        { key: 'stage', label: words.rowStage },
        { key: 'stageWork', label: words.rowStageWork },
        ...PART_ORDER.map(part => ({ key: part as RowKey, label: words.partName[part] })),
        { key: 'due', label: words.dueWorks },
        { key: 'next', label: words.rowNext },
    ];

    return (
        <div data-testid="compare-table">
            <p className="m-0 mb-2 px-3 text-[13px] font-bold text-stone-600" data-testid="compare-table-title">
                {words.tableTitle(plots.length)}{fresh ? ` · ${words.freshNow}` : ''}
            </p>
            <div className="overflow-x-auto pb-1">
                <div className="grid gap-1.5 px-3" data-testid="compare-table-grid"
                    style={{ gridTemplateColumns: `repeat(${plots.length}, minmax(100px, 1fr))` }}>
                    {columns.map(({ plot, col }) => (
                        <div key={plot.plotId} data-testid={`compare-col-head-${plot.plotId}`}
                            className={`rounded-xl px-1 py-1.5 text-center text-white ${col.head.none ? 'bg-stone-600' : 'bg-emerald-700'}`}>
                            <b className="block break-words text-[15px] font-extrabold leading-tight">{plot.name}</b>
                            {col.head.sub && <small className="block break-words text-[11px] font-bold leading-tight text-emerald-50">{col.head.sub}</small>}
                            {col.full && (
                                <button type="button" onClick={() => onFull(plot.plotId)} data-testid={`compare-plot-full-${plot.plotId}`}
                                    className="mt-1 inline-flex min-h-[48px] w-full items-center justify-center gap-0.5 rounded-lg bg-white px-1 text-[13px] font-extrabold text-emerald-900">
                                    {words.fullCompare}<ChevronRight size={14} aria-hidden="true" className="shrink-0" />
                                </button>
                            )}
                        </div>
                    ))}
                    {rows.map(row => (
                        <React.Fragment key={row.key}>
                            <div style={{ gridColumn: '1 / -1' }} className="mt-1.5 border-t border-stone-200 pt-1.5">
                                <span className="sticky left-3 text-[13px] font-extrabold text-stone-700">{row.label}</span>
                            </div>
                            {columns.map(({ plot, col }) => {
                                const content = col.cells[row.key];
                                const none = col.head.none;
                                return (
                                    <div key={plot.plotId} data-testid={`compare-cell-${row.key}-${plot.plotId}`}
                                        className={`min-w-0 break-words rounded-xl border px-1.5 py-1.5 text-[13px] font-bold leading-snug ${none ? 'border-dashed border-stone-300 bg-stone-100 text-stone-600' : 'border-stone-200 bg-white text-stone-900'}`}>
                                        {content ?? null}
                                    </div>
                                );
                            })}
                        </React.Fragment>
                    ))}
                </div>
            </div>
            <p className="m-0 mt-3 px-3 text-[13.5px] font-bold leading-normal text-stone-700" data-testid="compare-table-foot">
                {words.plainNoRecord}<br />{words.footerCount}
            </p>
        </div>
    );
};

export default PlotCompareTable;
