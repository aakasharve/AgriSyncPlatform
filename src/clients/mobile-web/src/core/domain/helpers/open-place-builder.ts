/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3; founder decision D-204, the phone half;
 * doctrine P1, P4, P7, P9) - which records a voice answer for chosen plots becomes.
 *
 * `partitionSelectionByFarmerEvidence` splits a save by the plots he chose. Before it, the lines he said about ANOTHER
 * place (the server's reading, `domain/logs/openPlace.ts`) come out into records of their own, one per place he named,
 * each saved on the chosen plots with its place not decided. Every line goes into exactly one record: nothing is copied
 * and nothing is divided. An answer with no such line takes the old path unchanged.
 */
import type { ActivityExpenseEvent, AgriLogResponse, DailyLog, IrrigationEvent } from '../../../types';
import { PLACE_BUCKETS, placeMarksOf, splitByOpenPlace, type PlaceGroup } from '../../../domain/logs/openPlace';
import { partitionSelectionByFarmerEvidence, type LogPartition, type ResolvedLogPlot } from './log-factory-helpers';

/** One record the save will build: what it is built from, how its events are picked, and what is put right after. */
export interface VoiceRecordPlan {
    response: AgriLogResponse;
    completedIrrigation: IrrigationEvent[] | undefined;
    expenses: ActivityExpenseEvent[];
    partition: LogPartition;
    finish: (log: DailyLog) => DailyLog;
}

type Targeted = ReadonlyArray<{ targetPlotName?: string }> | undefined;

const unchanged = (log: DailyLog): DailyLog => log;

function byChosenPlots(
    response: AgriLogResponse,
    completedIrrigation: IrrigationEvent[] | undefined,
    expenses: ActivityExpenseEvent[],
    resolved: ResolvedLogPlot[],
): VoiceRecordPlan[] {
    const groups: Targeted[] = [
        response.cropActivities,
        completedIrrigation,
        response.labour,
        response.inputs,
        response.machinery,
        expenses as ReadonlyArray<{ targetPlotName?: string }>,
    ];
    const hasDayFacts = Boolean(
        response.disturbance || response.fullTranscript || response.observations?.length || response.plannedTasks?.length,
    );
    return partitionSelectionByFarmerEvidence(resolved, groups, hasDayFacts)
        .map(partition => ({ response, completedIrrigation, expenses, partition, finish: unchanged }));
}

/** The record of one other place: the chosen plots as its anchor, and no claim that any of them was the place. */
function openRecord(response: AgriLogResponse, group: PlaceGroup, resolved: ResolvedLogPlot[], carriesTheNote: boolean): VoiceRecordPlan {
    const own = {
        ...response,
        ...group,
        disturbance: undefined,
        fullTranscript: carriesTheNote ? response.fullTranscript : undefined,
        // A disturbance he told is the placed record's; this one holds the lines about the other place.
        dayOutcome: response.dayOutcome === 'DISTURBANCE_RECORDED' ? 'WORK_RECORDED' : response.dayOutcome,
    } as unknown as AgriLogResponse;
    return {
        response: own,
        completedIrrigation: group.irrigation as IrrigationEvent[],
        expenses: group.activityExpenses as ActivityExpenseEvent[],
        partition: { plot: null, plots: resolved, eventScope: 'sharedOnly', carriesDayFacts: true, savePlotNames: [] },
        finish: log => ({
            ...log,
            // No crop is claimed for a line whose place is not decided.
            observations: (log.observations ?? []).map(o => ({ ...o, cropId: undefined })),
            // The builder writes a planned task afresh (one per spoken task, in order), so its place marks are put back.
            plannedTasks: (log.plannedTasks ?? []).map((task, i) => ({ ...task, ...placeMarksOf(group.plannedTasks[i]), cropId: undefined })),
        }),
    };
}

export function planVoiceRecords(
    response: AgriLogResponse,
    completedIrrigation: IrrigationEvent[] | undefined,
    expenses: ActivityExpenseEvent[],
    resolved: ResolvedLogPlot[],
): VoiceRecordPlan[] {
    const { placed, open } = splitByOpenPlace(
        { ...response, irrigation: completedIrrigation, activityExpenses: expenses },
        resolved.map(r => r.plotId),
    );
    if (resolved.length === 0 || open.length === 0) {
        return byChosenPlots(response, completedIrrigation, expenses, resolved);
    }
    const hasPlaced = Boolean(response.disturbance) || PLACE_BUCKETS.some(b => placed[b].length > 0);
    const rest = hasPlaced
        ? byChosenPlots(
            { ...response, ...placed } as unknown as AgriLogResponse,
            placed.irrigation as IrrigationEvent[],
            placed.activityExpenses as ActivityExpenseEvent[],
            resolved,
        )
        : [];
    // His whole note rides one record: the chosen plots' when there is one, else the first open one.
    return [...rest, ...open.map((group, i) => openRecord(response, group, resolved, !hasPlaced && i === 0))];
}
