/**
 * Sub-plan 04 Task 5 + T-IGH-04-CONFLICT-STATUS-DURABILITY — bridges
 * OfflineConflictPage to the mutation queue and the syncMachine.
 *
 * list()    — read REJECTED_USER_REVIEW rows. Transient FAILED rows are
 *             auto-retried by the worker and are NOT user-actionable, so
 *             they're excluded.
 * retry()   — flip REJECTED_USER_REVIEW → PENDING and trigger a fresh
 *             worker cycle. The categorization may re-fire on the next
 *             cycle (server may still reject permanently); that's OK —
 *             the row will land back in REJECTED_USER_REVIEW with an
 *             updated reason.
 * discard() — soft-delete: flip → REJECTED_DROPPED. The row is kept for
 *             audit / Sub-plan 05 E2E assertion but never returned by
 *             list() or getPending(). User has accepted the data loss.
 *
 * Both retry() and discard() emit CONFLICT_RESOLVED so the syncMachine
 * settles its state and the ConflictBadge updates immediately.
 */
import { mutationQueue } from '../../../infrastructure/sync/MutationQueue';
import { backgroundSyncWorker } from '../../../infrastructure/sync/BackgroundSyncWorker';
import { getRootStore } from '../../../app/state/RootStore';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { systemClock } from '../../../core/domain/services/Clock';
import { getEditSurface } from './EditSurfaceRegistry';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { ownScheduleRefusalWords } from '../../scheduler/ownSchedule/ownScheduleWords';
import { farmSetupWords } from '../../profile/farmSetup/farmSetupWords';
import { refusalKindOf } from '../../profile/farmSetup/refusalKind';
import { boundaryWords } from '../../mapping/boundary/boundaryWords';
import { refusalHintForRow, refusalReasonOf } from '../../logs/components/correction/refusedRevision';
import { applyPendingWithdrawals } from '../pull/reconcilers/withdrawnRecordsReconciler';
import { recordIdsOf, requestLogsRebuild } from '../pull/logsRebuildMarker';
import { CHANGE_NOT_TAKEN_CODE, wouldBeKeptBackAgain } from '../../../infrastructure/sync/decisionRests';
import { partnerOf } from '../../../infrastructure/sync/gesturePair';
import type { QueueRowWithFacts } from '../../../infrastructure/sync/queueRowFacts';
import { keptBackWords } from './decisionWords';
import { takeBackDiscardedEdit } from './takeBackDiscardedEdit';
import { getAuthSession } from '../../../infrastructure/storage/AuthTokenStore';
import {
    DEPENDENCY_PARENT_UNRESOLVED_CODE,
    DEPENDENCY_PLOT_UNRESOLVED_CODE,
} from '../../../infrastructure/sync/MutationDependency';

/** spec: pre-launch-repair L2b (R-1) — `ShramSafalErrors.CostEntryIdConflict`; normalises to CONFLICT (PERMANENT). */
export const COST_ENTRY_ID_CONFLICT_CODE = 'ShramSafal.CostEntry.Conflict';

/**
 * spec: plr-d10 lane L8b-2 (Review Focus 1) - `ShramSafalErrors.ScheduleAlreadyAdopted`: another phone of the farm chose this
 * plot's schedule first. Normalises to SCHEDULEALREADYADOPTED (PERMANENT, `RejectionPolicy`).
 */
export const SCHEDULE_ALREADY_ADOPTED_CODE = 'ShramSafal.ScheduleAlreadyAdopted';

/** B006: `ShramSafalErrors.ScheduleChangedElsewhere` - a switch from a choice another phone already changed. PERMANENT. */
export const SCHEDULE_CHANGED_ELSEWHERE_CODE = 'ShramSafal.ScheduleChangedElsewhere';

/** spec: plr-d10 lane L8b-1F - `ShramSafalErrors.ScheduleNotChecked`: an outside schedule ShramSafal has not checked yet. PERMANENT. */
export const SCHEDULE_NOT_CHECKED_CODE = 'ShramSafal.ScheduleNotChecked';

/** spec: plr-d10 lane L8b-1F - `ShramSafalErrors.OwnScheduleNotOpenYet`: following the farm's own schedule is not open yet. PERMANENT. */
export const OWN_SCHEDULE_NOT_OPEN_YET_CODE = 'ShramSafal.OwnScheduleNotOpenYet';

/**
 * spec: plr-d10 lane L8b-3 (founder D-74, "3 + 1") - a plot-season follows 3 outside schedules and 1 of his own at most. Two codes, not one
 * with a suffix: `RejectionPolicy.normalizeCode` keeps only the tail after the last dot, so a suffix could not say which limit. PERMANENT.
 */
export const SCHEDULE_LIMIT_REACHED_CODE = 'ShramSafal.ScheduleLimitReached';
export const OWN_SCHEDULE_LIMIT_REACHED_CODE = 'ShramSafal.OwnScheduleLimitReached';
/** spec: plr-d10 lane L8b-3 - the plot-season follows several schedules and the request named none. PERMANENT. */
export const SCHEDULE_CHOICE_NEEDED_CODE = 'ShramSafal.ScheduleChoiceNeeded';

/** spec: schedule mechanism slice 3 - the schedule mechanism is not switched on for this farm (an ownschedule.* change waited while it was turned off). PERMANENT. */
export const SCHEDULE_MECHANISM_OFF_CODE = 'ShramSafal.ScheduleMechanismOff';
/** spec: schedule mechanism slice 3 - an own-schedule change the server cannot apply as sent. PERMANENT. */
export const OWN_SCHEDULE_INVALID_CODE = 'ShramSafal.OwnScheduleInvalid';

/** register G60 (B007) - changes of a record the phone shows at once: discarding one asks for the record again. */
const RECORD_CHANGES: ReadonlySet<string> = new Set([
    SyncMutationName.ReviseLogContent, SyncMutationName.MoveDailyLog, SyncMutationName.CorrectLabourAssignment,
    SyncMutationName.AddLogTask,
]);

/** spec: repair D-9 - the farm-setup changes: refused ones say why in the farm-setup words. */
const FARM_SETUP_TYPES: ReadonlySet<string> = new Set([
    SyncMutationName.FarmsetupWaterSourceSave, SyncMutationName.FarmsetupWaterSourceRemove, SyncMutationName.FarmsetupPowerTimesSet,
    SyncMutationName.FarmsetupMachineSave, SyncMutationName.FarmsetupMachineRemove, SyncMutationName.FarmsetupPlotWaterSet,
]);

export interface RejectedMutationView {
    mutationId: string;
    mutationType: string;
    capturedAt: string;
    reason: string;
    hint?: string;
    payloadPreview: string;
    /**
     * lane PRV fix pass 1 (M6) — refused because the record's audience no longer includes him
     * (`ShramSafal.RecordAudience.Forbidden`): sending it again cannot succeed, so the page shows only the rule's
     * words (`hint`) and offers only "discard". Until he discards it, the record stays on his phone (P10).
     */
    closedByRule?: boolean;
}

const MAX_PAYLOAD_PREVIEW = 160;

/**
 * The records a refused change is about, for the request to read them again. register G71 (A6), fix round 2: a payload this cannot read must
 * never keep the change from being removed; the throw is logged and NO ids are named, which asks for the one full re-read instead (every record
 * that holds no unsent change of his is read again). Only this reading is guarded; the writes stay in the one transaction.
 */
function recordsOfSafely(row: QueueRowWithFacts): string[] {
    try {
        return recordIdsOf(row.payload);
    } catch (error) {
        console.warn('ConflictResolutionService.discard: the record of a removed change could not be named; every record is asked for again', error);
        return [];
    }
}

export class ConflictResolutionService {
    /**
     * Everything the farmer can actually act on.
     *
     * §P0.7 box 2d — THIS USED TO READ ONE OF THE TWO STUCK SETS.
     *
     * `getRejectedUserReview()` alone meant a `FAILED` row that had exhausted
     * its auto-retry cap never appeared here. That row is just as stuck —
     * `markFailedAsPending` will not touch it again — and the header chip has
     * always said so, rendering `NEEDS_FIX` and sending the farmer to a screen
     * that then told them everything was synced. A chip that promises a fix and
     * routes to an empty list is worse than no chip: it teaches the farmer that
     * the app's own alarms mean nothing (`P5`).
     *
     * Both remedies already work on these rows. `retry()` falls through to
     * `backgroundSyncWorker.retryFailed`, which ignores the cap by design, and
     * `discard()` soft-deletes any row. So this is a read widening, not a new
     * capability — which is exactly why the gap survived: nothing was missing
     * except the rows.
     */
    static async list(language?: string | null): Promise<RejectedMutationView[]> {
        const [rejected, capExhausted] = await Promise.all([
            mutationQueue.getRejectedUserReview(),
            mutationQueue.getCapExhaustedFailed(),
        ]);

        const rows = [...rejected, ...capExhausted].sort((left, right) => (left.id ?? 0) - (right.id ?? 0));
        // Lane OF-S fix pass 3 (R2-3) — a refused move's reason is read as it really stands on this phone (its money).
        const hints = await Promise.all(rows.map(r => refusalHintForRow(r, language)));
        // register G60, round 3 (F1) - a confirmation kept back says what to do first, as things stand now, and offers
        // "send again" only while that would not just keep it back again.
        const keptBack = await Promise.all(rows.map(async (r: QueueRowWithFacts) => (r.errorCode === CHANGE_NOT_TAKEN_CODE
            ? { words: await keptBackWords(r, language), onlyDiscard: await wouldBeKeptBackAgain(r) }
            : undefined)));
        return rows
            .map((r, index) => {
                const payloadJson = (() => {
                    try {
                        return JSON.stringify(r.payload);
                    } catch {
                        return '<unserializable>';
                    }
                })();
                return {
                    mutationId: r.clientRequestId,
                    mutationType: r.mutationType,
                    capturedAt: r.createdAt,
                    reason: r.lastError ?? 'UNKNOWN',
                    // Lane OF-S fix 1 (B011): a refused move / worker count / future-day create says why in plain
                    // words, in his language; every other row keeps the hints below.
                    hint: keptBack[index]?.words ?? hints[index] ?? this.hintFor(r.lastError, r.status === 'FAILED', r.errorCode, r.mutationType, language),
                    payloadPreview: payloadJson.slice(0, MAX_PAYLOAD_PREVIEW),
                    closedByRule: keptBack[index]?.onlyDiscard === true
                        || refusalReasonOf(r.errorCode) === 'recordClosed' || refusalReasonOf(r.errorCode) === 'plotClosed',
                };
            });
    }

    static async retry(mutationId: string): Promise<void> {
        const db = getDatabase();
        // Find the REJECTED_USER_REVIEW row by clientRequestId.
        const row = await db.mutationQueue
            .where('[deviceId+clientRequestId]')
            .equals([mutationQueue.getDeviceId(), mutationId])
            .first();

        // register G60, round 3 (F4) - the two rows of one tap are sent again together.
        const partner = row ? await partnerOf(row) : undefined;
        if (row && partner && partner.status !== 'APPLIED') {
            await mutationQueue.sendAgainTogether([row, partner]);
            await backgroundSyncWorker.triggerNow();
        } else if (row?.id !== undefined && row.status === 'REJECTED_USER_REVIEW') {
            // Flip back to PENDING so the next worker cycle picks it up.
            // markFailedAsPending only handles FAILED, so we do this
            // transition directly.
            const id = await mutationQueue.placeForSendingAgain(row);
            await db.mutationQueue.update(id, {
                status: 'PENDING',
                updatedAt: systemClock.nowISO(),
            });
            // §P0.7 box 2c — a tap means now; clear any earned backoff so
            // `triggerNow()` can actually pick this row up.
            await mutationQueue.clearBackoff(id);
            await backgroundSyncWorker.triggerNow();
        } else {
            // Fall back to the legacy path (for older FAILED rows that
            // pre-date the durability migration, until they drain).
            await backgroundSyncWorker.retryFailed(mutationId);
        }

        try {
            getRootStore().sync.send({ type: 'CONFLICT_RESOLVED', mutationId });
        } catch {
            // Actor not mounted — ignore.
        }
    }

    /**
     * T-IGH-04-CONFLICT-EDIT: route a rejected mutation to its registered
     * edit surface so the user can correct the payload and retry.
     *
     * Looks up the row by mutationId (= clientRequestId), then looks up the
     * EditSurfaceRegistry for that mutationType and invokes the handler with
     * the current payload. Types without a registered surface fall through to
     * the `escalateToOwner` sentinel (Marathi dialog + escalate event).
     *
     * No-op if the row does not exist.
     */
    static async edit(mutationId: string): Promise<void> {
        const db = getDatabase();
        const row = await db.mutationQueue
            .where('[deviceId+clientRequestId]')
            .equals([mutationQueue.getDeviceId(), mutationId])
            .first();

        if (!row) return;

        const handler = getEditSurface(row.mutationType);
        if (!handler) return;

        handler({
            mutationId,
            mutationType: row.mutationType,
            payload: row.payload,
        });
    }

    static async discard(mutationId: string): Promise<void> {
        const db = getDatabase();
        const row = await db.mutationQueue
            .where('[deviceId+clientRequestId]')
            .equals([mutationQueue.getDeviceId(), mutationId])
            .first();

        if (row?.id !== undefined) {
            if (await this.removeAsOneWrite(row) && typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('agrisync:sync-reconciled'));
            }
            // lane PRV fix pass 1 (M6) — the change no longer holds its record: a withdrawal it held back applies now.
            try {
                const outcome = await applyPendingWithdrawals(db, getAuthSession()?.userId ?? null, systemClock.nowISO());
                if (outcome.removedLogs + outcome.removedMoney > 0 && typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('agrisync:sync-reconciled'));
                }
                // G-MONEY second review (finding 4) - the money cache follows only its own announcement.
                if (outcome.removedMoney > 0 && typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('agrisync:finance-records-withdrawn'));
                }
            } catch (error) {
                console.warn('ConflictResolutionService.discard: the held withdrawals could not be applied now; the next sync applies them', error);
            }
        }

        try {
            getRootStore().sync.send({ type: 'CONFLICT_RESOLVED', mutationId });
        } catch {
            // Actor not mounted — ignore.
        }
    }

    /**
     * register G71 (A6) - removing is ONE write: the row (and the other row of its tap), what is taken back off the
     * record and the request for the server's copy are all kept, or none of them is. An app closed half way leaves the
     * row on the "not sent" page, to be removed again. Answers whether a record on this phone was changed.
     */
    private static async removeAsOneWrite(row: QueueRowWithFacts): Promise<boolean> {
        const db = getDatabase();
        const actorId = getAuthSession()?.userId ?? 'unknown';
        return db.transaction('rw', [db.mutationQueue, db.logs, db.auditEvents, db.appMeta, db.scheduleSubscriptions], async () => {
            // Soft-delete: keep the row for audit + E2E assertion.
            // Never returned by list() or getPending().
            await mutationQueue.markRejectedDropped(row.id as number);
            // register G60, round 3 (F4) - the other row of the same tap goes with it.
            const partner = await partnerOf(row);
            if (partner?.id !== undefined && partner.status !== 'APPLIED') await mutationQueue.markRejectedDropped(partner.id);
            // register G60, round 3 (F5) - a discarded edit is taken back off this phone's record: the server's copy may
            // state no details to put in its place.
            const changed = row.mutationType === SyncMutationName.ReviseLogContent
                && await takeBackDiscardedEdit(db, row, actorId);
            // register G60 (B007) - a discarded change of a record: the phone may still show it, and holds no verdict for
            // it, so the record is read from the server again.
            if (RECORD_CHANGES.has(row.mutationType)) await requestLogsRebuild(db, recordsOfSafely(row));
            // lane L8b-2 fix round 1 (B001) - a discarded schedule choice gives the plot back to the server's choice: the
            // phone's own unanswered row for it goes (the server's row was never touched).
            if (row.mutationType === SyncMutationName.AdoptSchedule || row.mutationType === SyncMutationName.MigrateSchedule) {
                const payload = row.payload as { subscriptionId?: string; newSubscriptionId?: string } | null;
                const subscriptionId = payload?.subscriptionId ?? payload?.newSubscriptionId;
                if (subscriptionId) {
                    const held = await db.scheduleSubscriptions.get(subscriptionId);
                    if (held?.pending === true) await db.scheduleSubscriptions.delete(subscriptionId);
                }
            }
            return changed;
        });
    }

    private static hintFor(reason: string | undefined, autoRetriesExhausted = false, errorCode?: string, mutationType?: string, language?: string | null): string | undefined {
        const lang = language === 'en' ? 'en' : 'mr';
        // spec: repair D-9 (P11) - a refused farm-setup change, in its own words (contract §5.4), by the code's kind. PROPOSED (Marathi / English)
        if (mutationType && FARM_SETUP_TYPES.has(mutationType)) {
            return farmSetupWords(lang).refused[refusalKindOf(errorCode ?? reason)];
        }
        // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - a refused day 1, in words. PROPOSED (Marathi / English)
        if (mutationType === SyncMutationName.CropcycleDayOneSet) {
            const kind = refusalKindOf(errorCode ?? reason);
            if (kind === 'stale') return lang === 'en' ? 'A different day 1 is already recorded for this crop.' : 'या पिकाचा दिवस १ आधीच वेगळा नोंदलेला आहे.';
            if (kind === 'forbidden') return lang === 'en' ? 'You may not change this plot.' : 'हा प्लॉट बदलण्याची परवानगी नाही.';
            return lang === 'en' ? 'This day 1 cannot be used: it is before the preparation day or after today.' : 'हा दिवस १ चालत नाही: तो तयारीच्या आधीचा किंवा आजनंतरचा आहे.';
        }
        // spec: plr-d10 (plot boundary measured in the field) - a refused boundary, in words. PROPOSED (Marathi / English)
        if (mutationType === SyncMutationName.SetPlotBoundary) {
            const words = boundaryWords(lang);
            return refusalKindOf(errorCode ?? reason) === 'forbidden' ? words.refusedForbidden : words.refusedInvalid;
        }
        // spec: pre-launch-repair L2b (R-1) — the server holds this money entry's id on ANOTHER farm or for
        // another person, so it refused the entry instead of saving it twice. Re-sending cannot change that.
        // PROPOSED (Marathi)
        if (errorCode === COST_ENTRY_ID_CONFLICT_CODE) {
            return 'हीच खर्चाची नोंद दुसऱ्या शेतावर किंवा दुसऱ्या व्यक्तीच्या नावाने आधीच आहे. ती पुन्हा पाठवली जाणार नाही — श्रम सफलच्या नंबरला कॉल करा.';
        }
        // spec: plr-d10 lane G-MONEY review fix B006 (founder D-39) - the two refusals of a split, in words. PROPOSED (Marathi / English)
        if (mutationType === SyncMutationName.AllocateGlobalExpense && errorCode && /(^|\.)SplitAlreadyStands(\.|$)/.test(errorCode)) {
            return lang === 'en'
                ? 'This expense is already split, so this new split was not taken.'
                : 'या खर्चाची वाटणी आधीच झाली आहे, म्हणून ही नवी वाटणी घेतली नाही.';
        }
        // The server sends this one with its kind after it (`ShramSafal.SplitPlotNotInRecord.InvalidCommand`).
        if (mutationType === SyncMutationName.AllocateGlobalExpense && errorCode && /(^|\.)SplitPlotNotInRecord(\.|$)/.test(errorCode)) {
            return lang === 'en'
                ? 'The split named a plot that is not in this record, so the server did not take it.'
                : 'वाटणीत या नोंदीत नसलेला प्लॉट होता, म्हणून सर्व्हरने ती घेतली नाही.';
        }
        // register G60 (D-204) - money of an entry whose plot is not answered yet is not split. PROPOSED (Marathi / English)
        if (mutationType === SyncMutationName.AllocateGlobalExpense && errorCode && /(^|\.)SplitPlotNotDecided(\.|$)/.test(errorCode)) {
            return lang === 'en'
                ? 'The plot of this entry was not decided, so the server did not take the split. First say which plot, then split it.'
                : 'या नोंदीचा प्लॉट ठरलेला नव्हता, म्हणून सर्व्हरने वाटणी घेतली नाही. आधी कोणता प्लॉट ते सांगा, मग खर्च वाटा.';
        }
        // The same lane: a split, or a correction naming a second entry, whose expense never reached the server. PROPOSED (Marathi / English)
        if ((mutationType === SyncMutationName.AllocateGlobalExpense || mutationType === SyncMutationName.CorrectCostEntry)
            && reason?.toUpperCase().includes(DEPENDENCY_PARENT_UNRESOLVED_CODE)) {
            return lang === 'en'
                ? 'The expense this split or correction belongs to did not reach the server. Check that expense first.'
                : 'ही वाटणी किंवा दुरुस्ती ज्या खर्चाची आहे तो खर्च सर्व्हरवर पोहोचला नाही. आधी तो खर्च तपासा.';
        }
        // Second review (finding 11) - the same for an approval, whose expense never reached the server. PROPOSED (Marathi / English)
        if (mutationType === SyncMutationName.ApproveCostEntry && reason?.toUpperCase().includes(DEPENDENCY_PARENT_UNRESOLVED_CODE)) {
            return lang === 'en'
                ? 'The expense this approval belongs to did not reach the server. Check that expense first.'
                : 'ही मंजुरी ज्या खर्चाची आहे तो खर्च सर्व्हरवर पोहोचला नाही. आधी तो खर्च तपासा.';
        }
        // spec: plr-d10 lane L8b-2 (Review Focus 1) - two phones chose the same plot's schedule offline. Lane L8b-3 (3 + 1): a DIFFERENT
        // schedule is now kept as well (up to 3 outside), so this answer means the SAME schedule is already followed on the plot.
        // PROPOSED (Marathi)
        if (errorCode === SCHEDULE_ALREADY_ADOPTED_CODE) {
            return 'हे शेड्यूल या प्लॉटवर आधीच पाळताय';
        }
        // spec: plr-d10 lane L8b-3 - the 3 + 1 limits and the "which one" answer. PROPOSED (Marathi)
        if (errorCode === SCHEDULE_LIMIT_REACHED_CODE) {
            return 'बाहेरची 3 शेड्यूल आधीच पाळताय';
        }
        if (errorCode === OWN_SCHEDULE_LIMIT_REACHED_CODE) {
            return 'तुमचं स्वतःचं 1 शेड्यूल आधीच पाळताय';
        }
        if (errorCode === SCHEDULE_CHOICE_NEEDED_CODE) {
            return 'कोणतं शेड्यूल ते निवडा';
        }
        // spec: schedule mechanism slice 3 - the switch was turned off for this farm while the change waited / the work cannot be saved as it is. PROPOSED (Marathi)
        if (errorCode === SCHEDULE_MECHANISM_OFF_CODE) {
            return lang === 'en'
                ? 'Your own schedule is not switched on for this farm yet. This change was not sent.'
                : 'या शेतासाठी स्वतःचं शेड्यूल अजून सुरू झालेलं नाही. हा बदल पाठवला गेला नाही.';
        }
        if (errorCode === OWN_SCHEDULE_INVALID_CODE) {
            return lang === 'en'
                ? 'This work could not be saved as it is. Open it and fill it again.'
                : 'हे काम असं जतन होऊ शकलं नाही. काम उघडून पुन्हा भरा.';
        }
        // B006 - another phone switched this plot's schedule first. PROPOSED (Marathi)
        if (errorCode === SCHEDULE_CHANGED_ELSEWHERE_CODE) {
            return 'दुसऱ्या फोनवरून आधीच शेड्यूल बदललं आहे. आता सर्व फोनवर सर्व्हरचं शेड्यूल दिसेल.';
        }
        // spec: plr-d10 lane L8b-1F - the schedule is not yet checked by ShramSafal / the farm's own schedule is not open yet. PROPOSED (Marathi)
        if (errorCode === SCHEDULE_NOT_CHECKED_CODE) {
            return 'हे शेड्यूल श्रमसफलने अजून तपासलेलं नाही';
        }
        if (errorCode === OWN_SCHEDULE_NOT_OPEN_YET_CODE) {
            return 'तुमचं स्वतःचं शेड्यूल अजून सुरू झालेलं नाही';
        }
        // spec: plr-d10 lane SCH-OWN-b - the refusals of making / changing his own schedule (schedule.create / .clone / .edit), in words. PROPOSED (Marathi)
        if (mutationType === SyncMutationName.ScheduleCreate || mutationType === SyncMutationName.ScheduleClone || mutationType === SyncMutationName.ScheduleEdit) {
            // fix round 1 (P009): in his language, never the other. A stuck row keeps only the server's last message: its code is read from there.
            const own = ownScheduleRefusalWords(errorCode ?? reason, lang);
            if (own) return own;
        }
        // fix round 1 (P006): a follow of his own schedule the server "could not find" - most often a schedule of ANOTHER owner than the farm's. Said plainly
        // (the code is NOT permanent, so the row reaches this page only once the retries are used up, with the server's message and no code).
        if ((mutationType === SyncMutationName.AdoptSchedule || mutationType === SyncMutationName.MigrateSchedule)
            && ((errorCode && /ScheduleTemplateNotFound$/i.test(errorCode)) || (reason && /schedule template was not found/i.test(reason)))) {
            return lang === 'en'
                ? "The server could not find this schedule for this farm. It may be another owner's schedule."
                : 'सर्व्हरला हे शेड्यूल या शेतासाठी सापडलं नाही. ते दुसऱ्या मालकाचं असू शकतं.'; // PROPOSED (Marathi)
        }
        // B015 - a refusal of a SCHEDULE choice for want of authority (`ShramSafal.Forbidden`: L8b-1's gate): read from its CODE,
        // for these two mutations only (the server's message names no authority word); every other mutation keeps its words. PROPOSED (Marathi)
        if (errorCode && /(^|\.)(FORBIDDEN|UNAUTHORIZED)$/i.test(errorCode.trim())
            && (mutationType === SyncMutationName.AdoptSchedule || mutationType === SyncMutationName.MigrateSchedule)) {
            return 'मालक तुम्हाला "कामाचं नियोजन करणे" देऊ शकतात.';
        }
        if (!reason) {
            // §P0.7 box 2d — a cap-exhausted row can reach this screen with no
            // `lastError` at all (a batch that omitted it never produced one).
            // Say the one true thing there is to say rather than nothing: the
            // app has stopped trying and the farmer's tap is what restarts it.
            return autoRetriesExhausted
                ? 'अॅपने पुन्हा पाठवणे थांबवले आहे. तपासा आणि पुन्हा प्रयत्न करा.'
                : undefined;
        }
        const upper = reason.toUpperCase();
        if (upper.includes(DEPENDENCY_PARENT_UNRESOLVED_CODE)) {
            // §P0.7 box 2a — the parent log is named in `reason` itself; this
            // says what to do about it.
            return 'ही नोंद ज्या दैनंदिन नोंदीशी जोडली आहे ती सर्व्हरवर पोहोचली नाही. आधी ती नोंद तपासा.';
        }
        if (upper.includes(DEPENDENCY_PLOT_UNRESOLVED_CODE)) {
            // spec: plr-d10-redesign-real-integration (I9 — X3) — the plot made on this
            // phone that the log is on was refused; the plot is named in `reason`.
            return 'ही नोंद ज्या नवीन प्लॉटवर आहे तो प्लॉट सर्व्हरवर पोहोचला नाही. आधी तो प्लॉट तपासा.';
        }
        if (upper.includes('CLIENT_TOO_OLD') || upper.includes('CLIENT_OUTDATED')) {
            return 'अॅप अपडेट करा आणि पुन्हा सिंक करा.';
        }
        if (upper.includes('MUTATION_TYPE_UNKNOWN')) {
            return 'या नोंदीचा प्रकार सर्व्हरला माहित नाही. आकाशला सांगा.';
        }
        if (upper.includes('MUTATION_TYPE_UNIMPLEMENTED')) {
            return 'सर्व्हरवर हा प्रकार अद्याप तयार नाही. नंतर पुन्हा प्रयत्न करा.';
        }
        if (upper.includes('FORBIDDEN') || upper.includes('UNAUTHORIZED')) {
            return 'या कामासाठी आपली परवानगी नाही. श्रम सफलच्या नंबरला कॉल करा.';
        }
        if (upper.includes('VALIDATION') || upper.includes('INVALID_COMMAND') || upper.includes('INVALID_PAYLOAD')) {
            return 'माहिती तपासा. नंतर बदल करून पुन्हा प्रयत्न करा.';
        }
        if (autoRetriesExhausted) {
            return 'अॅपने पुन्हा पाठवणे थांबवले आहे. तपासा आणि पुन्हा प्रयत्न करा.';
        }
        return undefined;
    }
}
