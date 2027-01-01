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
 *   - R18 (founder 31 Dec: a worker's phone showed "मंजूर केलं: अज्ञात"): a name this phone does not hold is left out, never the unknown
 *     word and never an id. When the one who decided is the farm's owner (`WhoDeps.farmOwnerId`, the pulled farm row's `ownerUserId`)
 *     the line says so: "मालकाने मंजूर केलं"; anyone else reads "मंजूर केलं", with no name.
 */
import { LogVerificationStatus } from '../../domain/types/log.types';
import type { DailyLog } from '../../types';
import type { WhoDeps } from '../logs/components/voiceResult/resultModel';
import type { ApprovalWords } from './approvalWords';

export interface ApprovalStep {
    kind: 'approved' | 'doubt';
    /** The name of whoever gave it, as this phone knows him; absent when it does not (never the unknown word, never an id). */
    byName?: string;
    /** R18 - the name is not held and he is the farm's owner: "मालकाने मंजूर केलं". */
    byOwner?: true;
    atISO?: string;
    /** A शंका's reason, as he gave it. */
    reason?: string;
}

export interface ApprovalTrail {
    /** Who recorded it, as this phone knows him; absent when it does not. */
    recordedByName?: string;
    recordedAtISO?: string;
    steps: ApprovalStep[];
}

const APPROVED: ReadonlySet<string> = new Set([LogVerificationStatus.VERIFIED, LogVerificationStatus.APPROVED]);
const DOUBTED: ReadonlySet<string> = new Set([LogVerificationStatus.DISPUTED, LogVerificationStatus.REJECTED]);

const idOf = (value: string | undefined): string => (value ?? '').trim();

/** The name this phone holds for him; '' when none (the caller leaves it out). */
const nameIn = (id: string, deps: WhoDeps): string =>
    (id && deps.nameOf(id)?.trim()) || (id && deps.youIds.has(id) ? deps.ownName?.trim() : '') || '';

const isFarmOwner = (id: string, deps: WhoDeps): boolean => !!id && !!deps.farmOwnerId && idOf(deps.farmOwnerId).toLowerCase() === id.toLowerCase();

const stepOf = (log: DailyLog, kind: ApprovalStep['kind'], by: string, deps: WhoDeps): ApprovalStep => ({
    kind,
    ...(nameIn(by, deps) ? { byName: nameIn(by, deps) } : isFarmOwner(by, deps) ? { byOwner: true as const } : {}),
    ...(log.verification?.verifiedAtISO ? { atISO: log.verification.verifiedAtISO } : {}),
    ...(kind === 'doubt' && log.verification?.notes?.trim() ? { reason: log.verification.notes.trim() } : {}),
});

/** One line per person and decision (a recording that became several records is marked once per person). */
const once = (steps: ApprovalStep[]): ApprovalStep[] =>
    [...new Map(steps.map(s => [`${s.kind}|${s.byName ?? (s.byOwner ? 'owner' : '')}|${s.reason ?? ''}`, s])).values()];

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
    const recorder = nameIn(idOf(first.meta?.createdByOperatorId), deps);
    return {
        ...(recorder ? { recordedByName: recorder } : {}),
        ...(first.meta?.createdAtISO ? { recordedAtISO: first.meta.createdAtISO } : {}),
        steps,
    };
}

/** R18 - one step in words: with his name when this phone holds it; else "the owner" when it was the owner; else no name at all. */
export function stepLineOf(step: Pick<ApprovalStep, 'kind' | 'byName' | 'byOwner'>, words: ApprovalWords): string {
    if (step.byName) return step.kind === 'approved' ? words.trailApprovedBy(step.byName) : words.trailDoubtBy(step.byName);
    if (step.byOwner) return step.kind === 'approved' ? words.trailApprovedByOwner : words.trailDoubtByOwner;
    return step.kind === 'approved' ? words.trailApproved : words.trailDoubt;
}

/** R18 - who recorded it, in words: his name when this phone holds it, else the line alone (never the unknown word). */
export const recordedLineOf = (trail: Pick<ApprovalTrail, 'recordedByName'>, words: ApprovalWords): string =>
    (trail.recordedByName ? words.trailRecordedBy(trail.recordedByName) : words.trailRecorded);
