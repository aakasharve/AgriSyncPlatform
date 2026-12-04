/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: register S10 d (TEST-APP-COMPLETION-2026-12-04); founder decision D-149 part 5, screen 3.2: "it means Owner / authorative person
 * has seen at and approved it need proper such buttons". PROPOSED - new to him, awaiting his approval. Pure.
 *
 * Only what the phone really holds about a record (the server's latest review mark, `logsReconciler`): who gave it
 * (`verification.verifiedByOperatorId`), when (`verifiedAtISO`) and, for a शंका, his reason (`notes`).
 *   - मंजूर is said only when ANOTHER person gave it, and only when every record in view has it: an owner's own record is marked at
 *     creation and nobody checked it (the HONESTY-1 rule, `isCheckedByAnotherPerson`).
 *   - A शंका on any record in view is said.
 *   - "Seen" without a decision is recorded nowhere, so nothing about it is said (P4, P5).
 */
import { LogVerificationStatus } from '../../domain/types/log.types';
import type { DailyLog } from '../../types';
import type { WhoDeps } from '../logs/components/voiceResult/resultModel';

export interface ApprovalStep {
    kind: 'approved' | 'doubt';
    /** The name of whoever gave it, as this phone knows him; the unknown word when it does not. */
    byName: string;
    atISO?: string;
    /** A शंका's reason, as he gave it. */
    reason?: string;
}

export interface ApprovalTrail {
    recordedByName: string;
    recordedAtISO?: string;
    steps: ApprovalStep[];
}

const APPROVED: ReadonlySet<string> = new Set([LogVerificationStatus.VERIFIED, LogVerificationStatus.APPROVED]);
const DOUBTED: ReadonlySet<string> = new Set([LogVerificationStatus.DISPUTED, LogVerificationStatus.REJECTED]);

const idOf = (value: string | undefined): string => (value ?? '').trim();

const nameIn = (id: string, deps: WhoDeps): string =>
    (id && deps.nameOf(id)?.trim()) || (id && deps.youIds.has(id) ? deps.ownName?.trim() : '') || deps.unknownLabel;

const stepOf = (log: DailyLog, kind: ApprovalStep['kind'], by: string, deps: WhoDeps): ApprovalStep => ({
    kind,
    byName: nameIn(by, deps),
    ...(log.verification?.verifiedAtISO ? { atISO: log.verification.verifiedAtISO } : {}),
    ...(kind === 'doubt' && log.verification?.notes?.trim() ? { reason: log.verification.notes.trim() } : {}),
});

/** One line per person and decision (a recording that became several records is marked once per person). */
const once = (steps: ApprovalStep[]): ApprovalStep[] =>
    [...new Map(steps.map(s => [`${s.kind}|${s.byName}|${s.reason ?? ''}`, s])).values()];

/** Who recorded these logs of one recording and who gave a decision on them; null when there is no decision of another person to show. */
export function approvalTrailOf(logs: readonly DailyLog[], deps: WhoDeps): ApprovalTrail | null {
    const doubts: ApprovalStep[] = [];
    const approvals: ApprovalStep[] = [];
    let everyOneApproved = logs.length > 0;
    for (const log of logs) {
        const status = log.verification?.status ?? '';
        const by = idOf(log.verification?.verifiedByOperatorId);
        const maker = idOf(log.meta?.createdByOperatorId);
        if (DOUBTED.has(status) && by) doubts.push(stepOf(log, 'doubt', by, deps));
        if (APPROVED.has(status) && by && maker && by !== maker) approvals.push(stepOf(log, 'approved', by, deps));
        else everyOneApproved = false;
    }
    const steps = once([...doubts, ...(everyOneApproved ? approvals : [])]);
    if (steps.length === 0) return null;
    const first = logs[0];
    return {
        recordedByName: nameIn(idOf(first.meta?.createdByOperatorId), deps),
        ...(first.meta?.createdAtISO ? { recordedAtISO: first.meta.createdAtISO } : {}),
        steps,
    };
}
