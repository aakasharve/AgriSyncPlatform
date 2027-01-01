/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * ReviewSheet — THE ONE REVIEW SHEET. spec: plr-d10-redesign-real-integration-2026-10-25 (I28, lane L4b; founder D-3
 * "one approval path, same result from every entry point", D-40, D-44, D-46).
 *
 * It opens from every door — the strip, the waiting drawer, आढावा, the हजेरी page's तपासा, the dashboard's
 * तपासायचं, a job card's linked record — through `features/approval/openApprovalReview`, over the one farm-scoped
 * server list (`features/approval/approvalQueue`), and every मंजूर / शंका goes through the one write
 * (`reviewSend.ts`) to the server's one `VerifyLogHandler`. No other approve button exists.
 *
 * Kept from before (spec 2026-07-13-labour-attendance-approval-design, Task 3.2): मंजूर / शंका play a local confirm
 * animation, collapse the card, THEN wait out a 3 s "undo before send" window; पूर्ववत (मागे घ्या) cancels the send
 * entirely; closing the sheet or unmounting while a send is pending FLUSHES it (never silently dropped).
 *
 * New in L4b:
 *  - the payment line once (D-40 §5) and the empty line "मंजुरीसाठी नोंदी बाकी नाहीत" (D-40 §6), never an all-clear on
 *    a list that was not read;
 *  - शंका needs his reason, spoken or typed (D-40 §3) — the fixed sentence is gone;
 *  - bulk only over records he deliberately SELECTS, only eligible ones, the number shown before it goes (D-40 §4);
 *  - "this record changed" (D-46 §3): a मंजूर the server refused as a stale version shows the new version, the
 *    reason and what changed, and he approves THAT one — nothing parked silently;
 *  - every word in his language (Marathi / English twins, `approvalWords.ts`).
 *
 * Lane L4b fix round 1 (review H-2): a card is hidden only while ITS OWN decision is pending — in the undo window, being
 * sent, or still on this phone (`pendingDecisionIds`) — and comes back once a list read AFTER that send still carries
 * it (a "this record changed" after a conflict, a record re-opened by a correction after a शंका). It used to stay
 * hidden for the whole app session, so the changed record and its new version never showed in the same sheet.
 *
 * register G60, review fix round 3 (F2): a decision that did not go (kept back, refused, out of its tries - read live from
 * its queue row) hides nothing and claims nothing: no success toast, the card carries the reason, and an earlier "this
 * record changed" notice stays.
 *
 * spec: r18-build-plan-2026-12-31 (W6.2 / W6.3; the approved titles page, part C "तपासणी: clear, and much shorter") - two views of the one list:
 *  - the LIST (`ReviewList`): one short row per note, the मंजुरी line once, two small buttons (the help, and "अनेक एकदम मंजूर करा" in front
 *    of today's ticking of several notes);
 *  - ONE opened NOTE (`ReviewNote` + today's decisions, notices, मंजूर करा / शंका and नावे जोडा), "<n> पैकी <i>" under the title.
 *  The title band replaces the header and its ×; the back strip at the foot closes the sheet from the list and goes back to the list from a
 *  note. A note the door asked for (`focusLogId`), or the only note waiting, opens straight away. Every write, the undo window and the
 *  flush on close are as before.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, MessageSquare, Undo2 } from 'lucide-react';
import type { LabourData, ReviewItem, ReviewVerificationStatus } from '../labourMock';
import type { DailyLog } from '../../../types';
import { ReviewList, type ReviewRowStatus } from './ReviewList';
import { ReviewNote } from './ReviewNote';
import { BackStrip, BACK_STRIP_PX } from '../../../shared/components/ui/BackStrip';
import ReviewUnderstood, { reviewDayOf } from './ReviewUnderstood';
import { TitleBand } from '../../../shared/components/ui/TitleBand';
import { WorkAttributionPickers, useWorkAttribution } from './WorkAttribution';
import type { OwnerConfirmEvidence } from '../../../application/usecases/sync/VerifyLogCommand';
import { getSessionUserId } from '../../../infrastructure/storage/AuthTokenStore';
import { t as translate } from '../../../i18n/translations';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import type { Language } from '../../../i18n/language';
import { SYNC_HONESTY_I18N_KEYS } from '../../sync/status/syncHonestyState';
import { approvalActWords, approvalWords, type ApprovalWords } from '../../approval/approvalWords';
import { useOwnEntries } from '../../approval/ownEntry';
import { approvalReadTicket, rememberSeen, seenFactsOf, forgetSeen, type ApprovalConflict } from '../../approval/approvalQueue';
import { enqueueVerificationSteps, sendVerification, triggerSyncBestEffort } from './reviewSend';
import { readTakenDecisions, readUnsentDecisions, useUnsentDecisions } from '../../sync/conflict/unsentDecisions';
import { removedStillShownWords } from '../../sync/conflict/decisionWords';
import { BulkConfirmPanel, ChangedNotice, ConfirmOverlay, DisputeReasonPanel, reviewPersonIn, type ConfirmKind } from './ReviewCardParts';
// spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT5, Task 2b) - the card's "औषधं" block; checking is optional and never gates मंजूर.
import ReviewProducts from './ReviewProducts';
import ReviewDecisions from './ReviewDecisions';
import { productsLeftToCheck } from './reviewProductsModel';

export { sendVerification };

interface Props {
    open: boolean;
    data: LabourData;
    onClose: () => void;
    onToast: (m: string) => void;
    /** Fired once after a batch with at least one successful send: the one list is read again (every door's count). */
    onApproved?: () => void;
    /** The list could NOT be read fresh: an empty list then means "we cannot tell", never "nothing left". */
    reviewListUnknown?: boolean;
    /** The list is being (re)read: an empty list is not an answer yet. */
    reviewListLoading?: boolean;
    /** Labour V1 Task 13 — the farm whose engagements are attributed (no farm = no roster = no picker). */
    farmId?: string;
    /** Labour V1 Task 13 — the device's own logs, used only to map a card to its engagement ids. */
    history?: DailyLog[];
    /** L4b (D-46 §3) — this phone's confirmations the server refused because the record changed since he saw it. */
    conflicts?: readonly ApprovalConflict[];
    /** L4b — he acted on the new version of a changed record: its parked confirmation is settled. */
    onConflictSettled?: (rowId: number) => void;
    /** L4b — a door about one record (a job card) puts it first. */
    focusLogId?: string | null;
    /** L4b fix round 1 (H-2) — records whose मंजूर / शंका is still on this phone: hidden, never "nothing left". */
    pendingDecisionIds?: readonly string[];
    /**
     * L4b fix round 1 (H-2) — the read ticket of the facts behind this list (`approvalReadTicket` when that read started).
     * Fix round 2 (N-1): the host passes the ticket of its own refresh's facts, never a publish's.
     */
    listTicket?: number | null;
    /** Overrides the app language (tests, previews). */
    language?: Language;
    /** lane IT5 (Task 2b) - the phone holder's own name (his profile's): his check on a product reads by it, never "तुम्ही". */
    ownName?: string;
    /**
     * R18 (founder 31 Dec: "money must not appear anywhere on a phone unless the owner allowed it") - this seat's see-money answer
     * (`mayShowFarmMoney`, read by the host). Only `true` draws a stated cost; absent = none (fail closed).
     */
    maySeeMoney?: boolean;
}

// The confirm animation plays for CONFIRM_ANIM_MS, then the undo bar shows for UNDO_WINDOW_MS before anything is
// sent. Reduced motion collapses the animation to ~0; the undo WINDOW itself is untouched.
const CONFIRM_ANIM_MS = 380;
const UNDO_WINDOW_MS = 3000;

function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface PendingBatchItem { id: string; status: ReviewVerificationStatus | undefined; evidence?: OwnerConfirmEvidence; conflictRowId?: number }

interface PendingBatch {
    items: PendingBatchItem[];
    /** D-244: every record of the batch is his own, so its short words say पक्कं (someone else's keep मंजूर). Words only. */
    own: boolean;
    kind: ConfirmKind;
    finalStatus: 'verified' | 'disputed';
    reason?: string;
    /** Whichever timer is CURRENTLY scheduled: the anim-end timer, then the undo-elapse timer. */
    timer: ReturnType<typeof setTimeout> | null;
}

interface UndoEntry { batchId: string; kind: ConfirmKind; count: number; /** D-244: every record of it is his own (पक्कं words). */ own: boolean }

/**
 * Labour Phase 2 → Phase 1, Task T4 - the toast claims only what has happened. register G71 (fix round 1): "approved" only when the
 * SERVER has taken the decision (`queued` false); a decision still waiting on this phone says so and nothing more.
 */
function toastFor(kind: ConfirmKind, failedCount: number, queued: boolean, words: ApprovalWords, onPhone: string): string {
    if (kind === 'approveAll') {
        if (failedCount > 0) return words.failedMany(failedCount);
        return queued ? words.toastApprovedManyQueued : words.toastApprovedMany(onPhone);
    }
    if (kind === 'query') {
        if (failedCount > 0) return words.failedDispute;
        return queued ? words.toastDisputedQueued : words.toastDisputed(onPhone);
    }
    if (failedCount > 0) return words.failedOne;
    return queued ? words.toastApprovedQueued : words.toastApproved(onPhone);
}

/**
 * register G71 (A4, fix round 1) - a bulk मंजूर of which some did not go (`kept`), some could not even be kept (`failed`), some wait
 * on this phone (`queued`) and the rest the server took (`taken`).
 */
function keptBackToast(c: { kept: number; failed: number; queued: number; taken: number }, words: ApprovalWords, onPhone: string): string {
    return [
        c.failed > 0 ? words.failedMany(c.failed) : '',
        c.kept > 0 ? words.keptBackMany(c.kept) : '',
        c.queued > 0 ? words.restQueued(c.queued) : '',
        c.taken > 0 ? words.restApproved(c.taken, onPhone) : '',
    ].filter(Boolean).join(' · ');
}

/** A changed record whose new version is on screen (or whose version this list does not carry). */
function isChangedCard(item: ReviewItem, conflict: ApprovalConflict | undefined): boolean {
    if (!conflict) return false;
    if (typeof item.version !== 'number' || conflict.seenVersion === null) return true;
    return item.version > conflict.seenVersion;
}

/**
 * D-40 §4 — may this card be part of a bulk मंजूर? Only a record whose who / day / place / work are all stated, whose
 * exact version is known, and that has not just changed. Being complete is not being correct: it only makes the card
 * SELECTABLE; he still selects it himself.
 */
export function isBulkEligible(item: ReviewItem, changed: boolean): boolean {
    if (changed) return false;
    if (item.status !== 'Draft' && item.status !== 'Confirmed') return false;
    if (typeof item.version !== 'number' || item.version < 1) return false;
    const plotKnown = item.plotScope === 'Farm' || !!item.plot;
    return !!item.who && !!item.detail && plotKnown && !!item.points.task;
}

const ReviewSheet: React.FC<Props> = ({
    open, data, onClose, onToast, onApproved, farmId, history, reviewListUnknown, reviewListLoading,
    conflicts = [], onConflictSettled, focusLogId, language: languageOverride, pendingDecisionIds = [], listTicket = null, ownName, maySeeMoney,
}) => {
    const moneyShown = maySeeMoney === true;
    const appLanguage = useOptionalLanguage()?.language;
    const language: Language = languageOverride ?? (appLanguage === 'en' ? 'en' : 'mr');
    const words = approvalWords(language);
    const onPhone = translate(SYNC_HONESTY_I18N_KEYS.ON_PHONE, language);

    // H-2 — `inFlight`: his decision on this card is in the undo window or being sent. `sentMark`: it was sent when the
    // read ticket stood at this value; the card stays hidden until a list read after that (a higher ticket) arrives.
    const [inFlight, setInFlight] = useState<Record<string, boolean>>({});
    const [sentMark, setSentMark] = useState<Record<string, number>>({});
    const [confirming, setConfirming] = useState<Record<string, ConfirmKind>>({});
    const [undoQueue, setUndoQueue] = useState<UndoEntry[]>([]);
    const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
    const [bulkAsking, setBulkAsking] = useState(false);
    const [disputeFor, setDisputeFor] = useState<string | null>(null);
    const [heardIds, setHeardIds] = useState<ReadonlySet<string>>(() => new Set());
    // R18 W6.2 / W6.3 — the opened note: `undefined` = not chosen (the door's note, or the only one, opens by itself), `null` = he went back
    // to the list, an id = the note he opened. `bulkOn`: "अनेक एकदम मंजूर करा" is on (the rows can be ticked).
    const [noteId, setNoteId] = useState<string | null | undefined>(undefined);
    const [bulkOn, setBulkOn] = useState(false);
    const bodyRef = useRef<HTMLDivElement>(null);
    useEffect(() => { setNoteId(undefined); }, [open, focusLogId]);

    const batchesRef = useRef<Map<string, PendingBatch>>(new Map());
    const batchSeqRef = useRef(0);
    const mountedRef = useRef(true);

    // F2 — records whose latest decision from this phone did not go, and why.
    const unsent = useUnsentDecisions(data.review.map((i) => i.id), language);

    /** The whole server list, minus the cards whose own decision is still pending; a focused record first. */
    const hiddenForSend = (id: string): boolean =>
        !!inFlight[id]
        || (!unsent.has(id) && (pendingDecisionIds.includes(id)
            || (sentMark[id] !== undefined && (listTicket ?? 0) <= sentMark[id])));
    const visible = data.review.filter((i) => !hiddenForSend(i.id));
    const sendingCount = data.review.length - visible.length;
    const items = focusLogId
        ? [...visible.filter((i) => i.id === focusLogId), ...visible.filter((i) => i.id !== focusLogId)]
        : visible;
    const attribution = useWorkAttribution(history, data.ledger);
    const actionable = items.filter((i) => !confirming[i.id]);
    const conflictOf = (id: string) => conflicts.find((c) => c.logId === id);
    // PLR-D10 I27 (D-44): मंजूर / शंका only for whoever may give the owner's confirmation. Older server: the old flag.
    const mayApprove = data.canConfirm ?? data.canManageLabour !== false;
    const eligible = actionable.filter((i) => isBulkEligible(i, isChangedCard(i, conflictOf(i.id))));
    const selectedItems = eligible.filter((i) => selected.has(i.id));
    const offerBulk = mayApprove && eligible.length > 1;
    // R18 W6.1 (D-244) — his own record is "पक्कं करा" (he cross-checks it himself), someone else's "मंजूर करा". Words only: the same act is sent.
    const isOwn = useOwnEntries(data.review.map((i) => i.id), history, getSessionUserId());
    const autoNote = focusLogId && items.some((i) => i.id === focusLogId) ? focusLogId : items.length === 1 ? items[0].id : null;
    const openId = noteId === undefined ? autoNote : noteId;
    const opened = openId ? items.find((i) => i.id === openId) : undefined;
    useEffect(() => { bodyRef.current?.scrollTo?.({ top: 0 }); }, [opened?.id]);
    /** The row's one status word (W6.2), from what the note shows today. */
    const statusOf = (it: ReviewItem): ReviewRowStatus => {
        if (unsent.has(it.id)) return 'notSent';
        if (isChangedCard(it, conflictOf(it.id))) return 'changed';
        const plotKnown = it.plotScope === 'Farm' || !!it.plot;
        return !it.who || !it.detail || !plotKnown || !it.points.task ? 'incomplete' : 'toApprove';
    };

    /** The ONLY place that sends. Takes the batch out first, so a timer/flush race can never double-send. */
    const finalizeBatch = async (batchId: string) => {
        const batch = batchesRef.current.get(batchId);
        if (!batch) return;
        batchesRef.current.delete(batchId);
        if (batch.timer != null) clearTimeout(batch.timer);

        if (mountedRef.current) {
            setConfirming((c) => {
                const next = { ...c };
                batch.items.forEach((it) => { delete next[it.id]; });
                return next;
            });
            setInFlight((g) => {
                const next = { ...g };
                batch.items.forEach((it) => { next[it.id] = true; });
                return next;
            });
            setUndoQueue((q) => q.filter((e) => e.batchId !== batchId));
        }

        const failedIds = new Set<string>();
        if (batch.items.length > 1) {
            // Decision 4b: enqueue every item locally first, THEN one push for the whole batch.
            for (const it of batch.items) {
                try {
                    await enqueueVerificationSteps(it.id, it.status, batch.finalStatus, batch.reason, it.evidence);
                } catch {
                    failedIds.add(it.id);
                }
            }
            await triggerSyncBestEffort();
        } else {
            for (const it of batch.items) {
                try {
                    await sendVerification(it.id, it.status, batch.finalStatus, batch.reason, it.evidence);
                } catch {
                    failedIds.add(it.id);
                }
            }
        }

        // F2 — queued is not sent: a decision kept back at once, or refused by the push just made, did not happen.
        const notSent = await readUnsentDecisions(batch.items.filter((it) => !failedIds.has(it.id)).map((it) => it.id), language);
        const went = (id: string) => !failedIds.has(id) && !notSent.has(id);
        // register G71 (fix round 1) - and of those, which the server has TAKEN: the rest only wait on this phone.
        const taken = await readTakenDecisions(batch.items.filter((it) => went(it.id)).map((it) => it.id));
        const waiting = batch.items.filter((it) => went(it.id) && !taken.has(it.id)).length;

        // He acted on the NEW version of a changed record: its old, refused confirmation is settled (D-46 §3).
        batch.items.forEach((it) => {
            if (went(it.id) && it.conflictRowId !== undefined) onConflictSettled?.(it.conflictRowId);
            if (went(it.id) && batch.finalStatus === 'disputed') forgetSeen(it.id, farmId);
        });

        if (!mountedRef.current) return;

        // H-2 — its send is over: a sent card waits for a list read after now; a failed one is back at once.
        const mark = approvalReadTicket();
        setSentMark((m) => {
            const next = { ...m };
            batch.items.forEach((it) => { if (went(it.id)) next[it.id] = mark; });
            return next;
        });
        setInFlight((g) => {
            const next = { ...g };
            batch.items.forEach((it) => { delete next[it.id]; });
            return next;
        });
        // F2 — never a success toast over one that did not go: its card says why. A failure to queue is still said.
        // register G71 (A4) - a bulk मंजूर with some kept back says so: how many, and only the rest as approved.
        if (batch.kind === 'approveAll' && (notSent.size > 0 || (waiting > 0 && taken.size > 0))) {
            onToast(keptBackToast({ kept: notSent.size, failed: failedIds.size, queued: waiting, taken: taken.size }, approvalActWords(language, batch.own), onPhone));
        } else if (notSent.size === 0 || failedIds.size > 0) onToast(toastFor(batch.kind, failedIds.size, waiting > 0, approvalActWords(language, batch.own), onPhone));
        if (failedIds.size < batch.items.length) onApproved?.();
    };

    /** Sends every still-pending batch now — the guard for "sheet closed" / "unmounted" while a send waits. */
    const flushAllPending = () => {
        Array.from(batchesRef.current.keys()).forEach((batchId) => {
            const batch = batchesRef.current.get(batchId);
            if (batch?.timer != null) clearTimeout(batch.timer);
            void finalizeBatch(batchId);
        });
    };
    const flushAllPendingRef = useRef(flushAllPending);
    flushAllPendingRef.current = flushAllPending;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            flushAllPendingRef.current();
        };
    }, []);

    // The sheet stays mounted (open toggles a transform), so closing is a prop change: flush on true -> false.
    const wasOpenRef = useRef(open);
    useEffect(() => {
        if (wasOpenRef.current && !open) {
            flushAllPendingRef.current();
            setSelected(new Set());
            setBulkAsking(false);
            setDisputeFor(null);
        }
        wasOpenRef.current = open;
    }, [open]);

    const beginConfirm = (targets: ReviewItem[], kind: ConfirmKind, finalStatus: 'verified' | 'disputed', reason?: string) => {
        if (targets.length === 0) return;
        batchSeqRef.current += 1;
        const batchId = `rb-${batchSeqRef.current}`;
        const ids = targets.map((t) => t.id);
        const animMs = prefersReducedMotion() ? 0 : CONFIRM_ANIM_MS;
        const verifierUserId = getSessionUserId();

        const batch: PendingBatch = {
            own: targets.length > 0 && targets.every((t) => isOwn(t.id)),
            items: targets.map((t) => {
                const conflict = conflictOf(t.id);
                if (finalStatus === 'verified') rememberSeen(t, farmId);
                return {
                    id: t.id,
                    status: t.status,
                    ...(finalStatus === 'verified' && verifierUserId && {
                        evidence: { verifierUserId, reviewBasis: heardIds.has(t.id) ? 'heard' as const : 'read' as const, logVersion: t.version },
                    }),
                    ...(conflict && isChangedCard(t, conflict) && { conflictRowId: conflict.rowId }),
                };
            }),
            kind,
            finalStatus,
            reason,
            timer: null,
        };
        batchesRef.current.set(batchId, batch);

        setConfirming((c) => {
            const next = { ...c };
            ids.forEach((id) => { next[id] = kind; });
            return next;
        });
        setSelected((s) => {
            const next = new Set(s);
            ids.forEach((id) => next.delete(id));
            return next;
        });

        // After the card's animation: collapse it and start the REAL 3 s undo window. Nothing has been sent yet.
        batch.timer = setTimeout(() => {
            setConfirming((c) => {
                const next = { ...c };
                ids.forEach((id) => { delete next[id]; });
                return next;
            });
            setInFlight((g) => {
                const next = { ...g };
                ids.forEach((id) => { next[id] = true; });
                return next;
            });
            setUndoQueue((q) => [...q, { batchId, kind, count: ids.length, own: batch.own }]);
            batch.timer = setTimeout(() => { void finalizeBatch(batchId); }, UNDO_WINDOW_MS);
        }, animMs);
    };

    /** मागे घ्या — cancels the pending timer and restores the card(s). Nothing is ever enqueued for this batch. */
    const undo = (batchId: string) => {
        const batch = batchesRef.current.get(batchId);
        if (!batch) return;
        batchesRef.current.delete(batchId);
        if (batch.timer != null) clearTimeout(batch.timer);
        setUndoQueue((q) => q.filter((e) => e.batchId !== batchId));
        setInFlight((g) => {
            const next = { ...g };
            batch.items.forEach((it) => { delete next[it.id]; });
            return next;
        });
        setConfirming((c) => {
            const next = { ...c };
            batch.items.forEach((it) => { delete next[it.id]; });
            return next;
        });
    };

    const approve = (id: string) => {
        const item = data.review.find((i) => i.id === id);
        if (item) beginConfirm([item], 'approve', 'verified');
    };

    const sendDispute = (id: string, reason: string) => {
        const item = data.review.find((i) => i.id === id);
        setDisputeFor(null);
        if (item && reason.trim()) beginConfirm([item], 'query', 'disputed', reason.trim());
    };

    const toggleSelected = (id: string) => {
        setBulkAsking(false);
        setSelected((s) => {
            const next = new Set(s);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const approveSelected = () => {
        setBulkAsking(false);
        beginConfirm(selectedItems, 'approveAll', 'verified');
    };

    const topUndo = undoQueue.length ? undoQueue[undoQueue.length - 1] : null;
    // register G71 (A3) - while the undo window is open nothing has been sent.
    const undoLabel = topUndo == null
        ? ''
        : topUndo.kind === 'query'
            ? words.doubtingMark
            : topUndo.kind === 'approveAll'
                ? approvalActWords(language, topUndo.own).approvingMany(topUndo.count)
                : approvalActWords(language, topUndo.own).approvingMark;
    const listKnown = !reviewListLoading && !reviewListUnknown;

    const renderNote = (it: ReviewItem) => {
        const kind = confirming[it.id];
        const conflict = conflictOf(it.id);
        const changed = isChangedCard(it, conflict);
        // F2 — why his last decision did not go; the "record changed" notice already says it for its own row.
        const kept = unsent.get(it.id);
        const notSentLines = kept && !(changed && conflict?.rowId === kept.rowId) ? kept.lines : [];
        // F5 — a change he removed still shows in this record: no मंजूर / शंका of it is sent.
        const held = history?.find((l) => l.id === it.id);
        // R18 F3 - "यातून काय समजलं" from the record this phone holds; null (none here, or nothing understood) keeps the short rows.
        const understoodDay = reviewDayOf(held, language, moneyShown);
        const removedEdit = notSentLines.length === 0 && held?.discardedEditStillShown === true;
        // `shrink-0` is load-bearing: inside a flex column with overflow, a shrinking card clipped its own मंजूर / शंका buttons.
        return (
            <div key={it.id} data-testid={`review-card-${it.id}`} data-focused={it.id === focusLogId ? 'true' : undefined} className={`review-card-shell shrink-0 rounded-2xl ${kind ? 'is-collapsing' : ''}`}>
                <div className="relative rounded-2xl border border-stone-200 bg-white p-3.5 shadow-[0_6px_20px_-10px_rgba(20,40,30,0.28)] backdrop-blur-md">
                    {changed && <ChangedNotice item={it} seen={seenFactsOf(it.id, farmId)} words={words} language={language} maySeeMoney={moneyShown} />}
                    <ReviewNote item={it} words={words} language={language} farmId={farmId} mayPlay={mayApprove} maySeeMoney={moneyShown} onHeard={(id) => setHeardIds((h) => new Set(h).add(id))}
                        understood={understoodDay ? <ReviewUnderstood itemId={it.id} day={understoodDay} who={reviewPersonIn(it, words, language).who} words={words} language={language} maySeeMoney={moneyShown} productsElsewhere={it.products !== undefined} /> : undefined} />
                    {/* register G27 - who confirmed, approved or doubted it before; the recorder's own mark is never another's. */}
                    <ReviewDecisions item={it} words={words} language={language} />
                    {/* lane IT5 (Task 2b) - the products of this record, only when the server sent them to this reader. */}
                    <ReviewProducts item={reviewPersonIn(it, words, language)} words={words} language={language} history={history} farmId={farmId} canCheck={mayApprove} ownName={ownName} />
                    {removedEdit && (
                        <p data-testid={`review-removed-edit-${it.id}`} className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[15px] font-bold leading-snug text-amber-950">{removedStillShownWords(language)}</p>
                    )}
                    {notSentLines.length > 0 && !kind && (
                        <div data-testid={`review-not-sent-${it.id}`} role="status" className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[15px] font-bold leading-snug text-amber-950">
                            {notSentLines.map((line) => <p key={line}>{line}</p>)}
                        </div>
                    )}
                    {/* Labour V1 Task 13 — naming people sits BELOW मंजूर / शंका: never a step owed first (P9). */}
                    {farmId && <WorkAttributionPickers farmId={farmId} logId={it.id} attribution={attribution} onToast={onToast} />}
                    {kind && <ConfirmOverlay kind={kind} words={approvalActWords(language, isOwn(it.id))} />}
                </div>
            </div>
        );
    };

    /**
     * R18 F3 - the opened note's मंजूर करा / शंका (and the reason box after शंका) sit at the sheet's foot, outside the part that scrolls
     * and above the back strip: the note above them may be long ("यातून काय समजलं"), the buttons never scroll away.
     */
    const renderNoteActions = (it: ReviewItem) => {
        const kind = confirming[it.id];
        return (
            <div data-testid={`review-note-actions-${it.id}`} className="shrink-0 border-t border-stone-200 bg-white px-3.5 pb-2 pt-2.5">
                {disputeFor !== it.id && (
                    <div className="flex gap-3">
                        {mayApprove && <button type="button" data-testid={`review-approve-${it.id}`} disabled={!!kind} onClick={() => approve(it.id)} className="flex min-h-[60px] flex-1 items-center justify-center gap-2.5 rounded-xl bg-emerald-600 py-3.5 text-[19px] font-extrabold text-white active:scale-[0.98] disabled:opacity-60"><Check size={24} strokeWidth={2.6} /> {isOwn(it.id) ? words.confirmOwn : words.approve}</button>}
                        {mayApprove && <button type="button" data-testid={`review-query-${it.id}`} disabled={!!kind} onClick={() => setDisputeFor(it.id)} className="flex min-h-[60px] w-[112px] flex-shrink-0 items-center justify-center gap-2 rounded-xl border-2 border-stone-200 bg-white py-3.5 text-[19px] font-bold text-stone-600 active:scale-[0.98] disabled:opacity-60"><MessageSquare size={20} /> {words.dispute}</button>}
                    </div>
                )}
                {mayApprove && disputeFor !== it.id && productsLeftToCheck(it, history?.find((l) => l.id === it.id), { viewerUserId: getSessionUserId(), canCheck: mayApprove }) > 0 && (
                    <p data-testid={`review-approve-anyway-${it.id}`} className="mt-1.5 text-center text-[12.5px] font-bold text-stone-500">{words.approveWithoutChecking}</p>
                )}
                {mayApprove && disputeFor === it.id && !kind && (
                    <DisputeReasonPanel itemId={it.id} words={words} language={language} farmId={farmId} onSend={(reason) => sendDispute(it.id, reason)} onCancel={() => setDisputeFor(null)} />
                )}
            </div>
        );
    };

    const listSub = items.length ? words.listSub(items.length) : reviewListLoading ? '' : reviewListUnknown ? words.listUnknown : sendingCount > 0 ? words.listSending : words.empty;
    const bulkActions = offerBulk && bulkOn && selectedItems.length > 0 ? (
        bulkAsking
            ? <BulkConfirmPanel count={selectedItems.length} words={words} onYes={approveSelected} onNo={() => setBulkAsking(false)} />
            : <button type="button" data-testid="review-approve-selected" onClick={() => setBulkAsking(true)} className="flex min-h-[60px] w-full items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 py-4 text-[19px] font-bold text-white shadow-lg shadow-emerald-200 active:scale-[0.98]"><Check size={24} strokeWidth={2.5} /> {words.approveSelected(selectedItems.length)}</button>
    ) : null;

    return (
        <>
            <div onClick={onClose} className={`fixed inset-0 z-[60] bg-black/50 transition-opacity duration-200 ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />
            {/* PHONE-FRAME FIX (2026-08-10): the max-widths mirror AppShell's breakpoints, so the sheet tracks the app
                frame. z-[60]: above the bottom bar (z-50), which used to hide the last card's buttons. The sheet's own transform makes the back
                strip (fixed) sit on the sheet's foot. */}
            <div data-testid="review-sheet" data-view={opened ? 'note' : 'list'} aria-hidden={!open} className={`fixed inset-x-0 bottom-0 z-[60] mx-auto flex max-h-[88%] w-full max-w-[480px] flex-col rounded-t-3xl bg-white shadow-2xl transition-transform duration-300 md:max-w-[640px] xl:max-w-[720px] ${open ? 'translate-y-0' : 'translate-y-full'}`}>
                <TitleBand variant="sheet" title={words.title} testId="review-sheet-title"
                    sub={opened ? words.noteOf(items.indexOf(opened) + 1, items.length) : listSub || undefined} />
                <div ref={bodyRef} data-testid="review-sheet-body" className={`flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3.5 ${topUndo ? 'pb-44' : ''}`}>
                    {opened ? renderNote(opened) : (
                        <ReviewList items={items} statusOf={statusOf} onOpen={(id) => setNoteId(id)} language={language} words={words}
                            bulk={offerBulk ? {
                                on: bulkOn,
                                onToggle: () => { setBulkOn((o) => !o); setSelected(new Set()); setBulkAsking(false); },
                                canSelect: (it) => !confirming[it.id] && isBulkEligible(it, isChangedCard(it, conflictOf(it.id))),
                                isSelected: (id) => selected.has(id),
                                onSelect: toggleSelected,
                            } : null}
                            bulkActions={bulkActions} />
                    )}
                    {items.length === 0 && !reviewListLoading && reviewListUnknown && (
                        <div data-testid="review-list-unknown" className="py-8 text-center">
                            <p className="text-[20px] font-bold text-stone-800">{words.listUnknownTitle}</p>
                            <p className="mt-1.5 text-[17px] text-stone-500">{words.listUnknownHint}</p>
                        </div>
                    )}
                    {items.length === 0 && listKnown && sendingCount > 0 && (
                        <div data-testid="review-list-sending" className="py-8 text-center">
                            <p className="text-[20px] font-bold text-stone-800">{words.listSending}</p>
                        </div>
                    )}
                    {items.length === 0 && listKnown && sendingCount === 0 && (
                        <div data-testid="review-list-empty" className="py-8 text-center">
                            <p className="text-[20px] font-bold text-stone-800">{words.empty}</p>
                        </div>
                    )}
                </div>
                {opened && renderNoteActions(opened)}
                {topUndo && (
                    <div data-testid="review-undo-bar" className="absolute inset-x-3 z-[35] flex flex-col gap-1.5 rounded-2xl bg-slate-800 px-3.5 py-2.5 text-white shadow-xl" style={{ bottom: `calc(0.75rem + ${BACK_STRIP_PX}px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))` }}>
                        {/* The only chance to take back an irreversible send: a full-width 60px button, never a small pill. */}
                        <div className="flex flex-col gap-2.5">
                            <span className="text-[17px] font-bold">{undoLabel}</span>
                            <button type="button" data-testid="review-undo-button" onClick={() => undo(topUndo.batchId)} className="flex min-h-[60px] w-full items-center justify-center gap-2.5 rounded-xl bg-white/20 px-4 py-3.5 text-[19px] font-extrabold active:scale-95">
                                <Undo2 size={22} /> {words.undo}
                            </button>
                        </div>
                        <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
                            <div key={topUndo.batchId} className="review-undo-progress h-full w-full bg-emerald-400" />
                        </div>
                    </div>
                )}
                {/* R18 W6.2 — the one back control: from the list it closes the sheet, from a note it goes back to the list. */}
                <BackStrip aboveTabs={false} active={open} language={language} testId="review-sheet-back" onBack={opened ? () => { setNoteId(null); setDisputeFor(null); } : onClose} />
            </div>
        </>
    );
};

export default ReviewSheet;
