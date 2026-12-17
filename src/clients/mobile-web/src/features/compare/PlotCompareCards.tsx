/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L3; founder-approved `r17-compare-final`)
 *
 * तुलना for two or more plots: ONE card per plot, each against that plot's OWN main schedule, from the SERVER's answer only (`compare.plots`):
 * the plot's name, its stage and the days left, the schedule's name, how much of the stage's schedule is done (the same bar and numbers as the
 * one-plot primary card), the works with no record yet, and the next stage's name. There is no date here: the answer holds none. A plot that
 * follows no schedule, has no stages, or is not in the answer says so in the page's own plain words - no number is ever made up.
 * "पूर्ण तुलना" opens that plot's full one-plot comparison (the caller does that).
 */
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { scheduleNameIn } from '../../shared/names/namesIn';
import type { PlotCompareDto } from './data/compareDtos';
import { compareWords, langOf, n } from './compareWords';
import { countsAt, headlineOf, isOwnSchedule, mainScheduleOf, noRecordOf, openingStage } from './compareFacts';
import { stageLabel } from './CompareSheets';

export interface CardPlot { plotId: string; name: string }

interface Props {
    plots: readonly CardPlot[];
    answer: readonly PlotCompareDto[];
    language: string | null | undefined;
    onFull: (plotId: string) => void;
    onOpenSchedule?: () => void;
}

const Plain: React.FC<{ children: React.ReactNode; testId?: string }> = ({ children, testId }) => (
    <p className="m-0 mt-3 text-[16px] font-bold leading-snug text-stone-800" data-testid={testId}>{children}</p>
);

const PlotCard: React.FC<{ plot: CardPlot; data: PlotCompareDto | null; language: string | null | undefined; onFull: () => void; onOpenSchedule?: () => void }> = ({ plot, data, language, onFull, onOpenSchedule }) => {
    const lang = langOf(language);
    const words = compareWords(language);

    const stageIndex = data && data.stages.length > 0 ? openingStage(data.stages) : -1;
    const stage = data && stageIndex >= 0 ? data.stages[stageIndex] : null;
    const primary = data ? mainScheduleOf(data) : null;
    const counts = primary && stageIndex >= 0 ? countsAt(primary, stageIndex) : null;
    const passed = stage?.state === 'passed';
    const next = data && stageIndex >= 0 ? data.stages[stageIndex + 1] ?? null : null;

    let body: React.ReactNode;
    if (!data) {
        body = <Plain testId="compare-card-missing">{words.plotNotInAnswer}</Plain>;
    } else if (data.schedules.length === 0) {
        body = (
            <>
                <Plain testId="compare-card-choose">{words.chooseScheduleFirst}</Plain>
                {onOpenSchedule && (
                    <button type="button" onClick={onOpenSchedule} className="mt-2 inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-emerald-700 px-4 text-[16px] font-extrabold text-white">{words.chooseSchedule}</button>
                )}
            </>
        );
    } else if (!stage) {
        body = <Plain testId="compare-card-no-stages">{words.noStages}</Plain>;
    } else if (!primary) {
        body = <Plain testId="compare-card-no-main">{words.noFollowedSchedule}</Plain>;
    } else if (stage.state === 'ahead') {
        body = <Plain testId="compare-card-ahead">{words.stageNotStarted}</Plain>;
    } else if (!counts) {
        body = <Plain testId="compare-card-no-numbers">{words.stageNoNumbers}</Plain>;
    } else {
        const h = headlineOf(counts);
        const asked = counts.asked ?? 0;
        const done = counts.done ?? 0;
        const hasBar = counts.asked !== null && counts.done !== null && counts.notYet !== null && counts.asked > 0;
        const gap = hasBar ? noRecordOf(counts.notYet ?? 0, counts.saidNotDone) : 0;
        // the works the server counts as "no record yet" in this stage: asked, not done, and not said "not done" (the same sum the primary card uses)
        const due = counts.parts.flatMap(p => p.items).filter(i => i.asked !== null && noRecordOf(i.notYet ?? 0, i.saidNotDone) > 0);
        body = (
            <>
                <div className="mt-3" data-testid="compare-card-headline">
                    {h.kind === 'nothingAsked' && <p className="m-0 text-[18px] font-extrabold text-stone-900">{words.noWorkInStage}</p>}
                    {h.kind === 'zero' && <p className="m-0 text-[22px] font-extrabold text-stone-900">{passed ? words.didNotComeToRecord : words.noRecordYet}</p>}
                    {h.kind === 'matched' && <p className="m-0 text-[22px] font-extrabold text-emerald-800">{words.sameAsScheduleAll}</p>}
                    {h.kind === 'cameOnly' && <p className="m-0 text-[20px] font-extrabold text-emerald-800">{words.cameInRecord(h.came)}</p>}
                    {h.kind === 'noRecord' && (
                        <>
                            <p className="m-0 flex items-baseline gap-2"><b className="text-[32px] leading-none text-stone-900">{n(lang, h.count)}</b><span className="text-[17px] font-extrabold text-stone-900">{words.noRecordWork(h.count, passed)}</span></p>
                            {h.said > 0 && <p className="m-0 mt-1 text-[15px] font-bold text-stone-700">{words.andSaidNotDone(h.said)}</p>}
                        </>
                    )}
                    {h.kind === 'saidOnly' && <p className="m-0 flex items-baseline gap-2"><b className="text-[32px] leading-none text-stone-900">{n(lang, h.said)}</b><span className="text-[17px] font-extrabold text-stone-900">{words.saidNotDone}</span></p>}
                </div>
                {hasBar && (
                    <div className="mt-3" role="img" aria-label={words.storyLabel(asked, done)}>
                        <div className="flex h-3.5 gap-[2px] overflow-hidden rounded-full" aria-hidden="true">
                            {Array.from({ length: done }, (_, i) => <i key={`g${i}`} className="h-full flex-1 bg-emerald-600" />)}
                            {Array.from({ length: counts.saidNotDone }, (_, i) => <i key={`s${i}`} className="h-full flex-1 border-y-2 border-dashed border-stone-500 bg-white" />)}
                            {Array.from({ length: gap }, (_, i) => <i key={`r${i}`} className="h-full flex-1 bg-stone-300" />)}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 text-[14px] font-bold text-stone-800">
                            <span className="text-emerald-800">{words.storyDone} <b data-testid="compare-card-story-done">{n(lang, done)}</b></span>
                            <span>{words.storyAsked} <b data-testid="compare-card-story-asked">{n(lang, asked)}</b></span>
                            <span>{words.storyNoRecord(passed)} <b data-testid="compare-card-story-none">{n(lang, gap)}</b></span>
                        </div>
                    </div>
                )}
                {due.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5" data-testid="compare-card-due">
                        <b className="text-[14px] text-stone-800">{words.dueWorks}</b>
                        {due.map(i => <span key={i.activityId} className="rounded-full bg-stone-100 px-2.5 py-1 text-[14px] font-bold text-stone-900">{i.title}</span>)}
                    </div>
                )}
            </>
        );
    }

    return (
        <section className="rounded-3xl border-2 border-emerald-700 bg-white p-4 shadow-md" data-testid={`compare-plot-card-${plot.plotId}`}>
            <div className="flex items-start gap-2">
                <span className="shrink-0 rounded-xl bg-emerald-700 px-3 py-1.5 text-[17px] font-extrabold text-white">{plot.name}</span>
                <div className="min-w-0 flex-1">
                    {stage && (
                        <>
                            <b className="block truncate text-[16px] text-stone-900" data-testid="compare-card-stage">{stageLabel(stage.name, lang)}</b>
                            <small className="block text-[14px] font-bold text-stone-700" data-testid="compare-card-sub">
                                {stage.state === 'current' ? (stage.daysLeft !== null ? words.daysLeft(stage.daysLeft) : '') : stage.state === 'passed' ? words.stageEnded : words.stageNotStarted}
                            </small>
                        </>
                    )}
                </div>
                {data && (
                    <button type="button" onClick={onFull} data-testid={`compare-plot-full-${plot.plotId}`}
                        className="inline-flex min-h-[48px] shrink-0 items-center gap-1 rounded-xl border border-emerald-700 px-3 text-[15px] font-extrabold text-emerald-900">
                        {words.fullCompare}<ChevronRight size={16} aria-hidden="true" />
                    </button>
                )}
            </div>
            {primary && stage && (
                <span className="mt-2 inline-block rounded-full bg-emerald-100 px-3 py-1 text-[14px] font-extrabold text-emerald-900" data-testid="compare-card-tag">
                    {isOwnSchedule(primary) ? words.mainOwn : words.mainOf(scheduleNameIn(primary.name, lang))}
                </span>
            )}
            {body}
            {next && counts && stage?.state !== 'ahead' && <p className="m-0 mt-3 text-[15px] font-bold text-stone-800" data-testid="compare-card-next">{words.nextStageIs(stageLabel(next.name, lang))}</p>}
            {!next && stage && counts && stage.state !== 'ahead' && <p className="m-0 mt-3 text-[15px] font-bold text-stone-800" data-testid="compare-card-last">{words.lastStage}</p>}
        </section>
    );
};

export const PlotCompareCards: React.FC<Props> = ({ plots, answer, language, onFull, onOpenSchedule }) => (
    <div className="space-y-3" data-testid="compare-plot-cards">
        {plots.map(p => (
            <PlotCard key={p.plotId} plot={p} data={answer.find(a => a.plotId === p.plotId) ?? null} language={language}
                onFull={() => onFull(p.plotId)} onOpenSchedule={onOpenSchedule} />
        ))}
        <p className="m-0 px-1 text-[14px] font-bold text-stone-700">{compareWords(language).plainNoRecord}</p>
    </div>
);

export default PlotCompareCards;
