/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F9 "the work given to him, marked done from his note") — the saved screen's two parts about the
 * work given to the speaker, drawn ONLY from what the server said in its answer to this note's save (`handedTaskAnswers`):
 *   - `HandedTaskCards` (above "यातून काय समजलं"): the server marked a task done from this note. "हे काम तुम्हाला दिलं होतं", the
 *     task and its plots, where it came from and when it was due, and the one button "नाही, हे काम अजून बाकी आहे", which UNDOES it
 *     through the server (`plannedwork.reopen`). While the undo waits for the server the card says the phone has it
 *     ("लक्षात ठेवलं"); once the server answered, it says plainly the work is pending again.
 *   - `HandedTaskAskSlot` (with the other questions): the server was not sure (several tasks, or words it does not know), so it marked
 *     nothing. The existing "हे काम पूर्ण झालं का?" asks about the first one; होय closes it through the server with this note
 *     (`plannedwork.complete`), नाही changes nothing.
 * A note kept on the phone shows nothing until the server has answered (after it syncs). Old phones never see the field.
 */
import React from 'react';
import { getDateKey } from '../../../../core/domain/services/DateKeyService';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { logger } from '../../../../infrastructure/observability/Logger';
import {
    markHandedTaskAsked, markHandedTaskUndoSent, useHandedTaskAnswers,
    type HandedTaskView, type KeptHandedTaskAnswer,
} from '../../../plannedWork/data/handedTaskAnswers';
import { PlannedWorkCommands } from '../../../plannedWork/data/plannedWorkCommands';
import TaskCloseConfirm from './TaskCloseConfirm';
import { handedTaskWords } from './handedTaskWords';

/** Whole days from `dueDate` to `todayKey` (both YYYY-MM-DD): 0 = today, 1 = yesterday, -1 = tomorrow. */
export const daysAgoOf = (dueDate: string, todayKey: string): number => {
    const day = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
    return Math.round((day(todayKey) - day(dueDate)) / 86_400_000);
};

/** "फवारणी · थॉम्पसन १": the task's own words, then its plots as he named them (none known = the words alone). */
export const taskLineOf = (task: HandedTaskView, plotNameOf: (plotId: string) => string | undefined): string => {
    const plots = task.plotIds.map(plotNameOf).filter((n): n is string => !!n);
    return plots.length > 0 ? `${task.title} · ${plots.join(', ')}` : task.title;
};

const PILL = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[12.5px] font-extrabold';

export interface HandedTaskCardProps {
    task: HandedTaskView;
    taskLine: string;
    /** Today's date key (a test seam). */
    todayKey: string;
    undo: KeptHandedTaskAnswer['undo'];
    onUndo: () => void;
}

/** One task the server marked done from this note. Presentational. */
export const HandedTaskCard: React.FC<HandedTaskCardProps> = ({ task, taskLine, todayKey, undo, onUndo }) => {
    const W = handedTaskWords(useOptionalLanguage()?.language);
    return (
        <section className="flex flex-col gap-1.5 rounded-2xl border-2 border-[#059669] bg-[#ECFDF5] p-3.5" data-testid="handed-task-card"
            data-undo={undo}>
            <p className="m-0 text-[16px] font-extrabold leading-snug text-[#064E3B]" data-testid="handed-task-title">{W.title}</p>
            <p className="m-0 text-[13.5px] font-semibold leading-snug text-[#3F5D52]" data-testid="handed-task-sub">{W.sub}</p>
            <p className="m-0 mt-1 text-[15px] font-extrabold text-[#1C1917]" data-testid="handed-task-line">{taskLine}</p>
            <div className="flex flex-wrap gap-1.5">
                {task.source && <span className={`${PILL} bg-white text-[#065F46]`} data-testid="handed-task-source">{W.source[task.source]}</span>}
                <span className={`${PILL} bg-white text-[#065F46]`} data-testid="handed-task-due">{W.due(daysAgoOf(task.dueDate, todayKey))}</span>
            </div>
            {undo === 'done' ? (
                <p className="m-0 mt-1 text-[14px] font-bold leading-snug text-[#92400E]" data-testid="handed-task-pending-again">{W.pendingAgain}</p>
            ) : undo === 'sent' ? (
                <div className="mt-1 flex flex-wrap items-center gap-2" data-testid="handed-task-undo-waiting">
                    <span className={`${PILL} bg-stone-200 text-stone-700`} data-testid="handed-task-remembered">{W.remembered}</span>
                    <span className="text-[13.5px] font-semibold text-stone-700">{W.undoWaiting}</span>
                </div>
            ) : (
                <>
                    <p className="m-0 mt-1 text-[14px] font-bold leading-snug text-[#065F46]" data-testid="handed-task-marked">{W.marked}</p>
                    <button type="button" onClick={onUndo} data-testid="handed-task-undo"
                        className="mt-1 min-h-[44px] rounded-xl border-2 border-[#B45309] bg-white px-3 py-2 text-[14.5px] font-extrabold text-[#92400E]">
                        {W.undo}
                    </button>
                </>
            )}
        </section>
    );
};

export interface HandedTaskSlotProps {
    /** The note's log ids (one per plot when he named several). */
    logIds: readonly string[];
    /** His plots' names as he wrote them. */
    plotNameOf: (plotId: string) => string | undefined;
    /** Test seam. */
    todayKey?: string;
}

/** The server's closes from this note (usually one), above "यातून काय समजलं". Nothing until the server has answered. */
export const HandedTaskCards: React.FC<HandedTaskSlotProps> = ({ logIds, plotNameOf, todayKey }) => {
    const language = useOptionalLanguage()?.language;
    const closed = useHandedTaskAnswers(logIds).filter(a => a.outcome === 'closed');
    if (closed.length === 0) return null;
    const undo = (answer: KeptHandedTaskAnswer) => {
        const task = answer.tasks[0];
        if (!answer.farmId || answer.undo !== 'none') return;
        void (async () => {
            await PlannedWorkCommands.reopen(task.plannedWorkId, answer.farmId!, handedTaskWords(language).undo);
            await markHandedTaskUndoSent(answer.dailyLogId);
            logger.info('handed_task.undo_sent', { component: 'HandedTaskCard', action: 'undo_sent', plannedWorkId: task.plannedWorkId });
        })().catch((error: unknown) => {
            console.error('HandedTaskCard: the undo could not be kept on this phone', error);
        });
    };
    return (
        <div className="flex flex-col gap-2" data-testid="handed-task-cards">
            {closed.map(answer => (
                <HandedTaskCard key={answer.dailyLogId} task={answer.tasks[0]} taskLine={taskLineOf(answer.tasks[0], plotNameOf)}
                    todayKey={todayKey ?? getDateKey()} undo={answer.undo} onUndo={() => undo(answer)} />
            ))}
        </div>
    );
};

/** The server's "ask" about this note (the first task of the first such answer), with the existing question card. */
export const HandedTaskAskSlot: React.FC<HandedTaskSlotProps> = ({ logIds, plotNameOf }) => {
    const answer = useHandedTaskAnswers(logIds).find(a => a.outcome === 'ask' && a.asked === 'none');
    if (!answer || !answer.farmId) return null;
    const task = answer.tasks[0];
    const yes = () => {
        void (async () => {
            await PlannedWorkCommands.complete({
                plannedWorkId: task.plannedWorkId, farmId: answer.farmId!, plotIds: task.plotIds, dailyLogIds: [answer.dailyLogId], somethingLeft: false,
            });
            await markHandedTaskAsked(answer.dailyLogId, 'yes');
            logger.info('task_close.confirmed', { component: 'TaskCloseConfirm', action: 'task_close_confirmed', taskId: task.plannedWorkId, handedOut: true });
        })().catch((error: unknown) => {
            console.error('HandedTaskAskSlot: "होय" could not be kept on this phone', error);
        });
    };
    const no = () => {
        void markHandedTaskAsked(answer.dailyLogId, 'no').catch((error: unknown) => {
            console.error('HandedTaskAskSlot: "नाही" could not be kept on this phone', error);
        });
    };
    return <TaskCloseConfirm key={`${answer.dailyLogId}:${task.plannedWorkId}`} title={taskLineOf(task, plotNameOf)} onConfirm={yes} onDismiss={no} />;
};
