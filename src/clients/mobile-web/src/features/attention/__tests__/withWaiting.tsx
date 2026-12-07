/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - test helper (one place for warnings, 7 Dec 2026): the home line fed
 * by the REAL one number, so a test of the strip still goes from the approval store to what the farmer reads.
 */
import React from 'react';
import { useWaitingSummary } from '../hooks/useWaitingSummary';
import type { AttentionModelState } from '../hooks/useAttentionModel';
import type { NeedsYou, WaitingSummary } from '../waitingSummary';

/** The attention board read, with nothing on it. */
export const NOTHING_ON_THE_BOARD = {
    counts: { firstAlerts: 0, lateSteps: 0, lateReminders: 0, todaySteps: 0, todayReminders: 0, decisions: 0 },
    board: { hasLoaded: true, loadFailed: false },
} as unknown as Pick<AttentionModelState, 'counts' | 'board'>;

export const NOTHING_STUCK: NeedsYou = { failed: 0, unsendable: 0 };

export const WithWaiting: React.FC<{ farmId: string; needsYou?: NeedsYou; children: (waiting: WaitingSummary) => React.ReactElement }> = ({
    farmId, needsYou = NOTHING_STUCK, children,
}) => children(useWaitingSummary(NOTHING_ON_THE_BOARD, farmId, needsYou));
