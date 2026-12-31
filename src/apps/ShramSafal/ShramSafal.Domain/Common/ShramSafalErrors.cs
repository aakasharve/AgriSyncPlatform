using AgriSync.BuildingBlocks.Results;

namespace ShramSafal.Domain.Common;

/// <summary>
/// Canonical static <see cref="Error"/> instances surfaced by ShramSafal
/// application handlers. Each error is tagged with an
/// <see cref="ErrorKind"/> so endpoint adapters can map it to the
/// canonical RFC 7807 status code via <c>ProblemDetailsMapper</c>.
///
/// Heuristic used during the Sub-plan 03 Task 2 audit:
/// <list type="bullet">
/// <item><c>NotFound</c> — message contains "not found".</item>
/// <item><c>Conflict</c> — message describes a state precondition or
/// duplication ("already X", "overlap", "is not in a valid state").</item>
/// <item><c>Forbidden</c> — message refers to role/ownership/allowed.</item>
/// <item><c>Validation</c> — message describes bad caller input
/// ("required", "invalid", "must be", "does not match").</item>
/// <item><c>Internal</c> — server-side fault (AI/provider failure,
/// missing config). Default for everything else.</item>
/// </list>
/// </summary>
public static class ShramSafalErrors
{
    // --- NotFound ---------------------------------------------------------------------------
    public static readonly Error FarmNotFound = Error.NotFound("ShramSafal.FarmNotFound", "Farm was not found.");
    public static readonly Error PlotNotFound = Error.NotFound("ShramSafal.PlotNotFound", "Plot was not found.");
    public static readonly Error CropCycleNotFound = Error.NotFound("ShramSafal.CropCycleNotFound", "Crop cycle was not found.");
    public static readonly Error DailyLogNotFound = Error.NotFound("ShramSafal.DailyLogNotFound", "Daily log was not found.");
    public static readonly Error PlannedActivityNotFound = Error.NotFound("ShramSafal.PlannedActivityNotFound", "Planned activity was not found.");
    public static readonly Error CostEntryNotFound = Error.NotFound("ShramSafal.CostEntryNotFound", "Cost entry was not found.");
    public static readonly Error DayLedgerNotFound = Error.NotFound("ShramSafal.DayLedgerNotFound", "Day ledger was not found.");
    public static readonly Error AttachmentNotFound = Error.NotFound("ShramSafal.AttachmentNotFound", "Attachment was not found.");
    public static readonly Error ScheduleTemplateNotFound = Error.NotFound("ShramSafal.ScheduleTemplateNotFound", "Schedule template was not found.");
    public static readonly Error ScheduleSubscriptionNotFound = Error.NotFound("ShramSafal.ScheduleSubscriptionNotFound", "Schedule subscription was not found.");

    // --- spec: plr-d10 lane L8c-1 (founder D-24 / D-24c) — planned work and reminders -------------------------------
    // Not found: a made-up id, another farm's task, and a task this person cannot see all answer the same (E4).
    public static readonly Error PlannedWorkNotFound = Error.NotFound("ShramSafal.PlannedWorkNotFound", "Planned work was not found.");

    // The codes below end in ".InvalidCommand" on purpose: every phone in the field reads the LAST segment and PARKS the
    // change for the farmer to see (RejectionPolicy), never retrying it silently (P10).

    /// <summary>The person the work is given to is not an Active member of this farm. PROPOSED words.</summary>
    public static readonly Error PlannedWorkAssigneeNotMember = Error.Validation(
        "ShramSafal.PlannedWorkAssigneeNotMember.InvalidCommand",
        "The person is not an active member of this farm, so the work cannot be given to him.");

    /// <summary>The person's seat does not cover every plot of the work. PROPOSED words.</summary>
    public static readonly Error PlannedWorkAssigneeOutsidePlots = Error.Validation(
        "ShramSafal.PlannedWorkAssigneeOutsidePlots.InvalidCommand",
        "The person does not cover all the plots of this work, so the work cannot be given to him.");

    /// <summary>The work was changed first (cancelled, or answered, or edited elsewhere): this step can no longer be applied. PROPOSED words.</summary>
    public static readonly Error PlannedWorkStateChanged = Error.Conflict(
        "ShramSafal.PlannedWorkState.InvalidCommand",
        "This work was changed first, so this step could not be applied.");

    /// <summary>The words or the shape of a task break a rule of the record (a date and a loose word, crew words without a person…).</summary>
    public static readonly Error PlannedWorkInvalid = Error.Validation(
        "ShramSafal.PlannedWork.InvalidCommand",
        "The work is not well formed.");

    // --- spec: plr-d10 lane REM-1 (founder D-78, R17, R21) - the owner's reminder settings. REST only, so no phone parks them: the
    // screen says the rule. Forbidden ends ".Forbidden" (403), the rest are 400 with their code and words.

    /// <summary>Only the primary owner, or a seat that holds "आठवणींची मांडणी बदलणे", may read or change the reminder settings. PROPOSED words.</summary>
    public static readonly Error ReminderSettingsForbidden = Error.Forbidden(
        "ShramSafal.ReminderSettings.Forbidden",
        "Only the primary owner, or a person he gave this, can change who sees reminders.");

    /// <summary>The choice named is not one this kind of reminder offers, or nothing was chosen. PROPOSED words.</summary>
    public static readonly Error ReminderSettingsInvalid = Error.Validation(
        "ShramSafal.ReminderSettings.InvalidCommand",
        "That choice is not offered for that kind of reminder.");

    /// <summary>The person marked is not an Active member of THIS farm (E4: another farm's person is refused). PROPOSED words.</summary>
    public static readonly Error ReminderAlwaysShowNotMember = Error.Validation(
        "ShramSafal.ReminderAlwaysShowNotMember.InvalidCommand",
        "The person is not an active member of this farm.");

    /// <summary>The settings were changed first by someone else: nothing of this change was kept. PROPOSED words.</summary>
    public static readonly Error ReminderSettingsStateChanged = Error.Conflict(
        "ShramSafal.ReminderSettingsState.InvalidCommand",
        "The reminder settings were changed first, so this change could not be applied.");

    // --- lane L8c-3 (founder D-24d): "काम झालं" through the real log, plot by plot. Both end ".InvalidCommand" so every shipped
    // phone parks them; Forbidden and DailyLogNotFound keep their own codes.

    /// <summary>A plot named in a complete is not a plot of the work (or none was named where one is needed).</summary>
    public static readonly Error PlannedWorkPlotsInvalid = Error.Validation(
        "ShramSafal.PlannedWorkPlots.InvalidCommand",
        "The plots named are not plots of this work.");

    /// <summary>Handed-out work needs a log on the plots done; or a log named is not on them.</summary>
    public static readonly Error PlannedWorkLogInvalid = Error.Validation(
        "ShramSafal.PlannedWorkLog.InvalidCommand",
        "The work needs a log made on the plots it was done on.");

    // --- Conflict (state preconditions / duplication) ---------------------------------------
    public static readonly Error CropCycleOverlap = Error.Conflict("ShramSafal.CropCycleOverlap", "Crop cycle dates overlap an existing cycle on this plot.");
    // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - land preparation before day 1. THREE SEGMENTS: every shipped phone
    // keeps the tail after the last dot (InvalidCommand / Conflict are permanent there), the middle lets a new phone say why.
    public static readonly Error CropCyclePreparationInvalid = Error.Validation(
        "ShramSafal.CropCyclePreparation.InvalidCommand",
        "The preparation day and day 1 must be real days up to the farm's tomorrow, day 1 not before the preparation day. Nothing was saved.");
    public static readonly Error CropCycleNoPreparation = Error.Validation(
        "ShramSafal.CropCycleNoPreparation.InvalidCommand",
        "This crop season has no preparation time, so its day 1 is its start day. Nothing was changed.");
    public static readonly Error CropCycleDayOneInvalid = Error.Validation(
        "ShramSafal.CropCycleDayOne.InvalidCommand",
        "Day 1 must be a day up to the farm's tomorrow, not before the preparation day and not after the season ended. Nothing was changed.");
    public static readonly Error CropCycleDayOneAlreadyRecorded = Error.Conflict(
        "ShramSafal.CropCycleDayOne.Conflict",
        "Day 1 of this crop was already recorded as another day. Nothing was changed.");
    public static readonly Error CropCycleInPreparation = Error.Validation(
        "ShramSafal.CropCycleInPreparation.InvalidCommand",
        "This plot is still being made ready: pick its day 1 first, then a schedule. Nothing was changed.");
    public static readonly Error DuplicateLogRequest = Error.Conflict("ShramSafal.DuplicateLogRequest", "A log already exists for this idempotency key.");
    public static readonly Error AttachmentAlreadyFinalized = Error.Conflict("ShramSafal.AttachmentAlreadyFinalized", "Attachment is already finalized and immutable.");
    // Part 03 B4 — a product's purpose is answered once per record; the first answer stands (append-only, P3). A replay of the
    // SAME answer is not this error: it returns the stored row.
    public static readonly Error ProductPurposeAlreadyAnswered = Error.Conflict(
        "ShramSafal.ProductPurposeAnswered.Conflict", "What this product was for was already answered; the first answer is kept.");
    // spec: 2026-08-25-prod-cutover-waves (voice archive path). The client mints the retained
    // clip id, so the id space is shared by every account. An id already held by ANOTHER
    // account must never be answered with the success a repeat upload by its owner gets:
    // that would acknowledge a recording the server did not store for the caller.
    public static readonly Error RetainedClipIdTaken = Error.Conflict("ShramSafal.RetainedClipIdTaken", "This recording id belongs to another account.");
    public static readonly Error ScheduleAlreadyAdopted = Error.Conflict("ShramSafal.ScheduleAlreadyAdopted", "This schedule is already followed on this plot-season.");
    // spec: plr-d10 lane L8b-2 fix round 1 (B006): a switch that names the choice it switches from, and that choice is no longer the plot's.
    public static readonly Error ScheduleChangedElsewhere = Error.Conflict("ShramSafal.ScheduleChangedElsewhere", "The plot's schedule was changed from another phone first.");
    public static readonly Error ScheduleTemplateUnpublished = Error.Conflict("ShramSafal.ScheduleTemplateUnpublished", "Schedule template has not been published.");

    // spec: plr-d10 lane L8b-1 fix round 1 (review M1) — a copy of this schedule (this source and version) is already kept:
    // the one-copy-per-version index (ix_schedule_templates_derived_version) allows no second, until lane SCH-OWN re-keys
    // it. THREE SEGMENTS, tail CONFLICT: every shipped phone classifies it PERMANENT (P11). Words PROPOSED, twinned at the
    // REST door (ScheduleTemplateEndpoints): "ही प्रत आधीच बनवलेली आहे." / this description.
    public static readonly Error ScheduleCopyExists = Error.Conflict(
        "ShramSafal.ScheduleCopy.Conflict",
        "A copy of this schedule already exists.");
    public static readonly Error ScheduleNotActive = Error.Conflict("ShramSafal.ScheduleNotActive", "Schedule subscription is not active and cannot transition.");

    // spec: pre-launch-repair L2b (R-1; founder D-41 phase A). A money entry's id is now DERIVED on the
    // phone from its source (a bill line, a log entry), so a repeat of the same source re-sends the same id.
    // The same id from the same farm and the same person is that entry again and is answered with the stored
    // entry (AddCostEntryHandler). The same id from a DIFFERENT farm or a different person is not the same
    // entry and can never become one: refused with this code, never stored twice, never retried.
    // THREE SEGMENTS for the same reason as LabourAssignmentConflict below: the last one normalises to
    // CONFLICT, which every phone already shipped classifies PERMANENT (doctrine P11).
    public static readonly Error CostEntryIdConflict = Error.Conflict(
        "ShramSafal.CostEntry.Conflict",
        "This money entry id is already recorded on another farm or by another person. It was not saved again.");

    // 2026-08-27 prod incident (device db658ce1, 4 rejected create_daily_log
    // attempts 19:15:19-19:15:57, plus 20 cascaded add_log_task rejections). The
    // client re-asserted a labourAssignmentId that is already the PRIMARY KEY of a
    // committed ssf.labour_assignments row on a DIFFERENT daily log. It reached
    // Postgres as 23505 on PK_labour_assignments, was translated to the generic
    // "ShramSafal.SyncMutationStoreError", classified RETRYABLE by the phone, and
    // retried until the cap -- a payload no retry could ever satisfy.
    //
    // THE CODE HAS THREE SEGMENTS ON PURPOSE. RejectionPolicy.ts normalizeCode
    // keeps the tail after the LAST dot and upper-cases it, so this yields
    // "CONFLICT" -- already in PERMANENT_REJECTION_CODES (RejectionPolicy.ts:69)
    // in every client shipped since 503af2a7 (2026-05-02), which includes APK
    // v1.0.9 / versionCode 17 and the 0.9.0 build in these logs. The phones
    // already in the field therefore stop retrying and park the row in
    // REJECTED_USER_REVIEW with NO client change (doctrine P11), and its orphaned
    // children escalate through PARENT_UNRECOVERABLE instead of waiting on a
    // parent that will never land. A conventional two-segment code
    // ("ShramSafal.LabourAssignmentConflict") would normalize to
    // LABOURASSIGNMENTCONFLICT, miss the set, and keep looping. DO NOT "tidy"
    // this back to two segments without shipping a client first.
    // spec: plr-d10 I27 (founder D-46 §3: "If someone changes the record while it is being
    // reviewed, show the updated version before accepting confirmation"). The confirm named the
    // record version the reviewer saw and the record has changed since: nothing is confirmed, so
    // he sees the new version first. THREE SEGMENTS for the same reason as LabourAssignmentConflict
    // below: the tail CONFLICT is PERMANENT on every shipped phone, so the row is parked for him
    // (P10), never retried for ever (P11). Only phones that send logVersion can reach it.
    public static readonly Error LogChangedSinceReview = Error.Conflict(
        "ShramSafal.LogVersion.Conflict",
        "This record changed after it was opened for review. Look at the new version before confirming it.");

    // spec: plr-d10 (lane F1). The content document (what Sathi understood) does not have the
    // structure the contract states — a key it does not know, a bucket that is not a list of
    // items with an id, or more than the size cap. THREE SEGMENTS, tail INVALIDCOMMAND, so a
    // phone parks the row for the farmer to see (P10) instead of retrying it for ever (P11).
    // The phone's own enqueue applies the same rules, so a real phone cannot reach this.
    public static readonly Error LogContentInvalid = Error.Validation(
        "ShramSafal.LogContent.InvalidCommand",
        "The details of this record are not in the shape the app sends. Nothing was saved.");

    // spec: plr-d10 (lane F1, review N12). A record saved at the हजेरी door holds labour only
    // (B002), so what Sathi understood for it is never revised. THREE SEGMENTS, tail
    // INVALIDCOMMAND: the phone parks the queued edit where the farmer sees it, never drops it.
    public static readonly Error LabourDoorLogContent = Error.Validation(
        "ShramSafal.LabourDoorLog.InvalidCommand",
        "This record was saved at the attendance door and holds labour only; its other details cannot be changed. Nothing was saved.");

    // spec: plr-d10 (lane F1, review N1). Other edits to the same record kept landing first, every
    // time the server re-applied this one on top. Practically unreachable; THREE SEGMENTS, tail
    // CONFLICT, so the phone shows it rather than dropping it.
    public static readonly Error LogContentVersionConflict = Error.Conflict(
        "ShramSafal.LogContent.Conflict",
        "This record kept changing while your edit was being saved. Nothing was saved; please try again.");

    // spec: plr-d10 (lane OF-M fix pass 3, call 1) — a saved record's prices (a priced line's amount changed, a priced
    // line added, said again or removed) are changed only by the record's maker or by someone who reviews money (the
    // money book's rule). Anyone else's edit that changes one is refused WHOLE and nothing is saved: a backstop, since
    // his phone shows him the prices read-only. THREE SEGMENTS, tail CONFLICT: parked where he sees it, never retried
    // for ever (P10, P11). Only this build's phones send revise_log_content.
    public static readonly Error LogContentPricesNotYours = Error.Conflict(
        "ShramSafal.LogContentPrices.Conflict",
        "Only the person who made this entry, or someone who checks money entries, can change its prices. Nothing was saved.");

    // spec: plr-d10 register S5 (founder D-206: an estimate is only shown; money counts only after a person with owner authority
    // confirms it). A revision that adds or changes a rate-list confirmation mark (rateConfirmed on an expense line) from a seat
    // that does not review money (FarmAuthority.ReviewMoney), or that may not read the rate it names (FarmRateGate). Refused
    // WHOLE, nothing saved. THREE SEGMENTS, tail CONFLICT: the phone parks it where he sees it, never retries it (P10, P11).
    public static readonly Error RateConfirmNotAllowed = Error.Conflict(
        "ShramSafal.RateConfirm.Conflict",
        "Only someone who checks money entries can confirm a cost from the rate list. Nothing was saved.");

    // spec: plr-d10 register S5 — the confirmation mark itself is not what the app sends: a field missing or out of bounds, a
    // rate line that is not on THIS farm's list (E4), a version the list does not hold, a stopped version, or a basis / rate
    // amount the version does not state. Refused WHOLE, nothing saved. THREE SEGMENTS, tail INVALIDCOMMAND: parked, never
    // retried (P10, P11).
    public static readonly Error RateConfirmInvalid = Error.Validation(
        "ShramSafal.RateConfirmMark.InvalidCommand",
        "This cost confirmation does not match a rate on this farm's list. Nothing was saved.");

    /// <summary>
    /// spec: plr-d10 register S5 (fix round 3, defect 2) — its OWN code, distinct from <see cref="RateConfirmNotAllowed"/>: an earlier
    /// confirmed cost of this record no longer matches a line (its machine or labour row was replaced), so a new confirm in that bucket
    /// could count the same work twice. Remove the earlier one, or point it at the current line, first. THREE SEGMENTS, tail CONFLICT:
    /// the phone parks it where he sees it, never retries it (P10, P11).
    /// </summary>
    public static readonly Error RateConfirmOrphanBlocks = Error.Conflict(
        "ShramSafal.RateConfirmOrphan.Conflict",
        "An earlier confirmed cost on this record no longer matches a line. Remove it, or point it at the current line, first. Nothing was saved.");

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 B5; founder 28 Nov: "If there is any change, you can do it
    // within 24 hours") — the speaker's own change of what he said in a TALK, made after its 24 hours (Domain.Logs.TalkEditWindow,
    // server clock). Refused WHOLE, before anything is staged; nobody else's change is ever refused by it. THREE SEGMENTS, tail
    // CONFLICT: every phone that can send such a change (revise_log_content, move_daily_log and correct_labour_assignment are
    // this build's; the online count correction answers 409) parks it where he sees it and never retries it (P10, P11). The
    // phone says the reason in its own words by this code, or by the reason key at the end of the message.
    public static readonly Error LogEditWindowClosed = Error.Conflict(
        "ShramSafal.LogEditWindow.Conflict",
        "This talk could be changed for 24 hours after it was saved, and that time has passed. Nothing was changed. [reason:"
        + Logs.TalkEditWindow.ReasonKey + "]");

    // spec: plr-d10 lane BILL-1b (founder D-105 (b), answered 2026-11-08: "Only you, the main owner, can change an approved
    // bill's price. The bill then shows 'changed by owner' to everyone, you included."). A bill that carries a मंजूर stamp
    // keeps its price: a change to it from anyone but the farm's primary account holder is refused and nothing is saved.
    // THREE SEGMENTS, tail CONFLICT, like LogContentPricesNotYours: every phone already parks such a row where its owner
    // sees it, with this reason, and never retries it for ever (P10, P11). The phone says the reason in its own language by
    // this code; the sentence below is the server's English twin.
    public static readonly Error BillPriceLockedAfterApproval = Error.Conflict(
        "ShramSafal.BillPrice.Conflict",
        "This bill was approved, so only the farm's main owner can change its price. Nothing was changed.");

    public static readonly Error LabourAssignmentConflict = Error.Conflict(
        "ShramSafal.LabourAssignment.Conflict",
        "This labour entry is already recorded on another daily log. The same engagement cannot belong to two logs — recording it again would count the same workers twice.");

    // spec: plr-d10 I26 (founder D-34, PLR-D10 L3b). A work entry says HOW MANY people worked; naming
    // people says WHO among them. Naming more people than the work states would contradict its count,
    // and the count is never changed to fit the names (doctrine P7) — so the extra name is refused.
    // REST-only (attach / correction routes), never a sync mutation, so the RejectionPolicy tail rule
    // above does not apply; an older phone shows its generic "could not attach" for it.
    public static readonly Error AttributionExceedsHeadcount = Error.Conflict(
        "ShramSafal.Attribution.ExceedsHeadcount",
        "Every person this work entry counts is already named. Naming one more would contradict the count, and naming people never changes the count.");

    // --- spec: plr-d10 lane SCH-ID-S (founder D-146) - the picture of who made a schedule. REST only (no phone mutation names them).
    // NotFound answers a made-up id, a picture this person may not see and a schedule he may not see alike (E4).
    public static readonly Error PictureNotFound = Error.NotFound("ShramSafal.PictureNotFound", "Picture was not found.");
    public static readonly Error PictureEmpty = Error.Validation("ShramSafal.Picture.Empty", "The picture file is empty.");
    public static readonly Error PictureTooLarge = Error.Validation(
        "ShramSafal.Picture.TooLarge", "The picture is larger than 512 KB. Pictures are shrunk on the phone before they are sent.");
    public static readonly Error PictureUnsupportedType = Error.Validation(
        "ShramSafal.Picture.UnsupportedType", "Only a JPEG, PNG or WebP picture is accepted (checked from the file itself, not its name).");
    public static readonly Error PictureForbidden = Error.Forbidden(
        "ShramSafal.Picture.Forbidden", "This person may not set this picture.");

    // spec: plr-d10-founder-answers-2026-11-23 (C3 = C): "nobody approves his own bill, the owner may." A reviewer's approval of a
    // bill he made himself is refused by THIS name, and nothing is written. Three segments, tail "Forbidden": every phone already
    // parks such a row where he sees it and says "not allowed" (an older phone too), never retrying it for ever (P10, P11). Not
    // an authority-loss refusal (PushSyncBatchHandler.IsAuthorityRefusal): he holds the authority, the bill is simply his own,
    // so no copy of the refused approval is kept for the owner either.
    public static readonly Error OwnBillApprovalForbidden = Error.Forbidden(
        "ShramSafal.OwnBillApproval.Forbidden",
        "By ShramSafal's rules a bill is approved by someone other than the person who made it, or by the farm's main owner. Nothing was approved.");

    // --- Forbidden (role / ownership / not-allowed) ----------------------------------------
    public static readonly Error Forbidden = Error.Forbidden("ShramSafal.Forbidden", "User is not allowed to modify this farm.");
    // READ refusal: the caller is a member but their role may not read this
    // data (e.g. a plain Worker and the farm's crew roster). Distinct from
    // Forbidden, whose text says "modify" and is a WRITE refusal.
    public static readonly Error ReadNotAllowed =
        Error.Forbidden("ShramSafal.ReadNotAllowed", "User is not allowed to view this information.");
    public static readonly Error VerificationTransitionNotAllowedForRole =
        Error.Forbidden("ShramSafal.VerificationTransitionNotAllowedForRole", "Transition not allowed for role.");

    // Voice Diary ship (voice-diary-e2e-2026-05-17) — returned by
    // ParseVoiceInputHandler + PersistVoiceClipRetainedHandler when the
    // FullHistoryJournal consent toggle is OFF. Frontend renders a
    // consent-required CTA pointing at Settings.
    // Defence in depth on the voice archive: the clip says it was recorded before
    // the current continuous grant of cloud-save consent began.
    public static readonly Error RecordedBeforeConsent = Error.Forbidden(
        "ShramSafal.RecordedBeforeConsent",
        "This recording was made before cloud-save consent was granted.");

    public static readonly Error ConsentRequired = Error.Forbidden(
        "ShramSafal.ConsentRequired",
        "Full History Journal consent is required to retain voice notes beyond 30 days.");

    // LABOUR_PHASE2 Phase 5 (founder decision O-4) — the owner tried to toggle
    // the explicit labour-record grant on a member whose ROLE already carries
    // it (owner-tier or Mukadam). Storing the flag would have changed nothing
    // and left the owner looking at a switch that does not work, so the request
    // is refused with a code the UI can branch on (doctrine P5). Conflict, not
    // Forbidden: the caller IS allowed to manage access — this particular
    // member's capability simply is not a grant to give or take.
    public static readonly Error LabourManagementCarriedByRole = Error.Conflict(
        "ShramSafal.LabourManagementCarriedByRole",
        "This member's role already allows managing labour records, so the grant cannot be changed. Change their role instead.");


    // DFES — worker-record portability. Restored during the main->dfes merge: taking
    // main's ShramSafalErrors dropped it, and the two DFES worker handlers that
    // reference it stopped compiling. Not a new decision, just one that main had
    // never seen.
    //
    // The code ends in "Forbidden" deliberately: the worker endpoints map an error code
    // with that suffix to HTTP 403, and this is an authorisation answer, not a malformed
    // request.
    public static readonly Error WorkerRecordPortabilityForbidden = Error.Forbidden(
        "ShramSafal.WorkerRecordPortabilityForbidden",
        "This worker's record cannot leave the farm that recorded it.");

    // --- Validation (bad caller input) -----------------------------------------------------
    public static readonly Error InvalidAmount = Error.Validation("ShramSafal.InvalidAmount", "Amount must be greater than zero.");
    public static readonly Error InvalidVerificationReason = Error.Validation("ShramSafal.InvalidVerificationReason", "Reason is required for disputed verification.");
    /// <summary>spec: plr-d10 (register G27) - a person's reason may not be one of the texts the server marks its own rows with. The tail keeps a phone from re-sending it.</summary>
    public static readonly Error ReservedVerificationReason = Error.Validation("ShramSafal.ReservedVerificationReason.InvalidCommand", "This reason text is reserved by the server. Say the reason in other words.");
    public static readonly Error MissingVoiceTranscript = Error.Validation("ShramSafal.MissingVoiceTranscript", "Text transcript is required for AI parsing.");
    public static readonly Error InvalidCommand = Error.Validation("ShramSafal.InvalidCommand", "Request is invalid.");

    // spec: plr-d10 pilot lane A3 - the owner's stated farm area is outside the rule (more than 0 and at most 100000 acres, or missing).
    public static readonly Error StatedAreaInvalid = Error.Validation(
        "ShramSafal.StatedAreaInvalid", "A stated area is a number of acres, more than 0 and at most 100000.");

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plot boundary measured in the field). Each ends ".InvalidCommand" so a
    // phone PARKS the change: the same ring sent again can never succeed.
    public static readonly Error PlotBoundaryPoints = Error.Validation("ShramSafal.PlotBoundaryPoints.InvalidCommand", "A plot boundary needs 3 to 200 corner points, at least 3 of them different.");
    public static readonly Error PlotBoundaryPosition = Error.Validation("ShramSafal.PlotBoundaryPosition.InvalidCommand", "A boundary point is not a real position.");
    public static readonly Error PlotBoundaryCrosses = Error.Validation("ShramSafal.PlotBoundaryCrosses.InvalidCommand", "The boundary line crosses or touches itself.");
    public static readonly Error PlotBoundaryArea = Error.Validation("ShramSafal.PlotBoundaryArea.InvalidCommand", "The measured area must be from 0.01 to 5000 acres.");

    /// <summary>
    /// spec: D-184 / security audit F04 — one /sync/push carried more changes than the server takes in a single batch
    /// (<c>PushSyncBatchHandler.MaxMutationsPerBatch</c>). Nothing in the batch was read or applied. The endpoint answers 413.
    /// </summary>
    public static readonly Error SyncBatchTooLarge = Error.Validation(
        "ShramSafal.Sync.BatchTooLarge",
        "This sync batch carries more changes than the server takes at once. Send the changes in smaller batches; nothing in this batch was applied.");

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 1, the switch) - a NEW schedule-mechanism change reached the server for a farm the
    /// <c>schedule_mechanism</c> switch is not on for (or for no farm the server can read). Nothing was saved. No phone in the field sends these names;
    /// a build that does asks the pull first, so this is the server's own answer for a switch turned off in between.
    /// </summary>
    public static readonly Error ScheduleMechanismOff = Error.Validation(
        "ShramSafal.ScheduleMechanismOff",
        "The schedule mechanism is not switched on for this farm. Nothing was saved.");

    /// <summary>
    /// spec: plr-d10 schedule slice 3 - an own-schedule change that cannot be applied as sent (a work that does not hold together, a key that was never saved, a
    /// make-main with no stage). Permanent: the same bytes are refused again. The words name the rule; nothing was saved.
    /// </summary>
    public static Error OwnScheduleInvalid(string rule, string words) =>
        Error.Validation("ShramSafal.OwnScheduleInvalid", $"{rule}: {words} Nothing was saved.");

    // spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c) - the refusals of शेतीतील प्रयोग. Each code ends in a segment the phone's
    // RejectionPolicy already reads by its tail: CONFLICT / FORBIDDEN / INVALIDCOMMAND are parked with their words and never re-sent; NOTFOUND waits
    // (an observation may arrive before its experiment). Nothing was saved in every case.

    /// <summary>No experiment with this id is visible to the caller (or it is still on its way from another phone).</summary>
    public static readonly Error ExperimentNotFound = Error.NotFound(
        "ShramSafal.Experiment.NotFound", "This experiment was not found. Nothing was saved.");

    /// <summary>The experiment already holds a different version 1, reading or row for this change (no silent overwrite).</summary>
    public static readonly Error ExperimentConflict = Error.Conflict(
        "ShramSafal.Experiment.Conflict", "This experiment was already changed in another way. Nothing was saved.");

    /// <summary>The experiment is not running: not confirmed yet, or already finished or stopped.</summary>
    public static readonly Error ExperimentNotRunning = Error.Conflict(
        "ShramSafal.ExperimentNotRunning.Conflict", "This experiment is not running. Nothing was saved.");

    /// <summary>A plan change or objective made on an older version than the experiment's current one.</summary>
    public static readonly Error ExperimentVersionStale = Error.Conflict(
        "ShramSafal.ExperimentVersionStale.Conflict", "This experiment's plan was changed from another phone first. Nothing was saved.");

    /// <summary>D-208: only the owner, a co-owner, or a seat with प्रयोग switched on may start an experiment.</summary>
    public static readonly Error ExperimentStartNotAllowed = Error.Forbidden(
        "ShramSafal.ExperimentStartNotAllowed.Forbidden", "Starting an experiment is not switched on for this person on this farm. Nothing was saved.");

    /// <summary>No observation with this id is visible to the caller (or it is still on its way).</summary>
    public static readonly Error ExperimentObservationNotFound = Error.NotFound(
        "ShramSafal.ExperimentObservation.NotFound", "This observation was not found. Nothing was saved.");

    /// <summary>An experiment change that does not hold together as sent (command shape): the same bytes are refused again. The rule is named.</summary>
    public static Error ExperimentInvalid(string rule) =>
        Error.Validation("ShramSafal.ExperimentInvalid.InvalidCommand", $"{rule}: this experiment change does not hold together. Nothing was saved.");

    /// <summary>
    /// spec: plr-d10 repair D-9 (farm setup on the server) - no silent overwrite. A farm-setup change whose base revision is not the stored one (and whose
    /// content is not already there), a change that lost the race to another save in the same instant, or one that names a source, motor or machine that is
    /// no longer part of this farm's setup. Nothing is written. THREE SEGMENTS, tail CONFLICT: every shipped phone parks such a row for the person to see
    /// and never re-sends it (the reasoning of <see cref="ScheduleCopyExists"/>, P10 / P11).
    /// </summary>
    public static readonly Error FarmSetupChangedElsewhere = Error.Conflict(
        "ShramSafal.FarmSetup.Conflict",
        "This was changed from another phone first. Nothing was saved.");

    /// <summary>
    /// spec: plr-d10 repair D-9 - a farm-setup change whose content does not hold together (an unknown type, an empty name, a time that is not HH:mm, a plot
    /// with "no water" and a source ticked). Permanent: the same bytes are refused again. The words name the rule; nothing was saved.
    /// </summary>
    public static Error FarmSetupInvalid(string rule, string words) =>
        Error.Validation("ShramSafal.FarmSetupInvalid", $"{rule}: {words} Nothing was saved.");

    // PLR-D10 I23 / N6 (founder D-16, 2026-10-26): "Future attendance must not be recorded as
    // completed work. Future work belongs in planning." An attendance mark dated after the farm's
    // India date is refused. THREE SEGMENTS for the same reason as LabourAssignmentConflict below:
    // RejectionPolicy.ts normalizeCode keeps the tail after the LAST dot, and INVALIDCOMMAND is in
    // PERMANENT_REJECTION_CODES on every phone already shipped (1.0.15–1.0.17), so an installed
    // phone parks the row for the farmer (P10) instead of retrying it for ever (P11). The full code
    // stays distinct so a new phone can say WHY.
    public static readonly Error AttendanceFutureDate = Error.Validation(
        "ShramSafal.AttendanceFutureDate.InvalidCommand",
        "Attendance cannot be recorded for a day that has not happened yet. Future work belongs in planning.");

    // spec: plr-d10 (lane OF-S; review of lane OF, H1) — no record of done work on a day that has not happened
    // (the farm's India day, LogDayRule). Create and move both refuse it. THREE SEGMENTS, tail InvalidCommand: every
    // shipped phone parks it for the farmer (P10/P11); the middle segment lets a new phone say why.
    public static readonly Error LogDateInFuture = Error.Validation(
        "ShramSafal.LogDateInFuture.InvalidCommand",
        "Work cannot be recorded on a day that has not happened yet. Nothing was saved.");

    // spec: plr-d10 (lane OF-S) — a move made from an older record version: someone changed the record after he
    // saw it. Refused, never applied over the newer change. Tail CONFLICT: parked on every shipped phone.
    public static readonly Error LogMoveStale = Error.Conflict(
        "ShramSafal.LogMove.Conflict",
        "This record was changed after you saw it. The move was not made; the record is as it was.");

    // spec: plr-d10 (lane OF-S) — a single-plot record must carry the season it belongs to, and no season on the
    // chosen plot covers the chosen day. Refused; the record stays where it was.
    public static readonly Error LogMoveNoCropCycle = Error.Validation(
        "ShramSafal.LogMoveNoCropCycle.InvalidCommand",
        "No crop season on that plot covers that day. The move was not made.");

    // spec: plr-d10 (lane OF-S; CTO call; fix pass 2 item 9 — one plain reason per cause, never "change those first"
    // where nothing he can do changes it). Each refuses the move WHOLE; nothing changes. Tail CONFLICT: parked on every
    // shipped phone; the middle segment lets a new phone say why.
    //
    // A हजेरी ruling names a person on this record on the old day, or marks one absent on the new day.
    public static readonly Error LogMoveAttendance = Error.Conflict(
        "ShramSafal.LogMoveAttendance.Conflict",
        "People on this entry are in that day's attendance, so it cannot be moved. Nothing was changed.");

    // A job card is linked to the record (or its money is a card's payout). No screen cancels a card, and a verified or
    // paid card can never be cancelled (JobCard.Cancel), so there is nothing for him to change first.
    public static readonly Error LogMoveJobCard = Error.Conflict(
        "ShramSafal.LogMoveJobCard.Conflict",
        "A job card is linked to this entry, so it cannot be moved. Nothing was changed.");

    // spec: D-205 / D-39 - money of one record over several plots is split among the plots that record names. An amount put
    // on any other plot is refused; the bytes are the bytes, so the phone parks it (its tail is InvalidCommand).
    public static readonly Error SplitPlotNotInRecord = Error.Validation(
        "ShramSafal.SplitPlotNotInRecord.InvalidCommand",
        "This money belongs to an entry that names particular plots, and a share was put on a plot that is not in the entry. "
        + "Nothing was changed.");

    // spec: D-204 / D-205 (register G25) - while "which plot" is not answered, the plots of the record are only where it is
    // kept, so no share of its money may be put on any plot. The bytes are the bytes, so the phone parks it (tail
    // InvalidCommand) and the split is stated again after the plot is answered.
    public static readonly Error SplitPlotNotDecided = Error.Validation(
        "ShramSafal.SplitPlotNotDecided.InvalidCommand",
        "This money belongs to an entry whose plot has not been answered. Answer which plot first, then split it. "
        + "Nothing was changed.");

    // spec: D-39 / P3 - one bill, one split row. While its shares add up to what the bill says, another split is refused, never
    // answered as done (the same plots and amounts sent again are answered as they stand). The phone reads this exact code.
    public static readonly Error SplitAlreadyStands = Error.Conflict(
        "ShramSafal.SplitAlreadyStands",
        "This bill is already split across plots, and that split stands. Nothing was changed.");

    // spec: D-39 / P4, P7 - once the bill has left its split behind, "equal" or "by acreage" would write amounts per plot that
    // nobody stated: it is stated again by amounts only. The bytes are the bytes, so the phone parks it (tail InvalidCommand).
    public static readonly Error SplitMustBeStated = Error.Validation(
        "ShramSafal.SplitMustBeStated.InvalidCommand",
        "This bill changed after it was split. State each plot's amount again. Nothing was changed.");

    // spec: D-18 / G2 - "the same purchase": the entry named as the one kept counts no more (corrected to nothing, or itself
    // marked a repeat), so marking against it would leave the purchase counted nowhere. The phone parks it (InvalidCommand).
    public static readonly Error DuplicateOfNotCounted = Error.Validation(
        "ShramSafal.DuplicateOfNotCounted.InvalidCommand",
        "The other entry no longer counts, so this one cannot be marked as the same purchase. Nothing was changed.");

    // Its money is shared out across plots by a split that counts. A split is never undone (no command removes a DayLedger),
    // so there is nothing for him to change first. One the bill has left behind does not hold the record (StandingSplits.Counts).
    public static readonly Error LogMoveMoneyShared = Error.Conflict(
        "ShramSafal.LogMoveMoneyShared.Conflict",
        "This entry's money is already shared out across plots, so it cannot be moved. Nothing was changed.");

    // spec: plr-d10 (lane OF-S fix pass 2; orchestrator call) — a line of the record STATES an amount but the money made
    // from it cannot be found by its derived id: saved the old way (1.0.15–1.0.17 random ids, a pre-fix key), kept on
    // the phone, or not arrived yet. Moving the record without it would leave a false number on the old plot (P4).
    public static readonly Error LogMoveMoneyNotFound = Error.Conflict(
        "ShramSafal.LogMoveMoneyNotFound.Conflict",
        "This entry's money was saved the old way or has not arrived yet, so it cannot be moved. Nothing was changed.");

    // spec: plr-d10 (lane OF-S fix passes 3–4; orchestrator call) — the server never held the record's details as it was
    // created: a 1.0.15–1.0.17 save, or a create whose details did not fit and stayed on the phone. It cannot tell which
    // of its lines made money, so nobody can show its money follows: refused whole, from every phone (P4). Every record
    // this build makes outside the हजेरी door sends its details, even when empty.
    public static readonly Error LogMoveDetailsNotHeld = Error.Conflict(
        "ShramSafal.LogMoveDetailsNotHeld.Conflict",
        "This entry was saved by an older version of the app, or its details did not reach the server, so its money cannot be shown to move with it. Nothing was changed.");

    // spec: plr-d10 (lane OF-S) — a worker-count / hours correction made against values the engagement no longer
    // holds (someone corrected it meanwhile). Refused, never written over the newer correction.
    public static readonly Error LabourCorrectionStale = Error.Conflict(
        "ShramSafal.LabourCorrection.Conflict",
        "These workers were changed after you saw them. Your change was not made; the record is as it was.");

    // 2026-08-28. POST /shramsafal/corrections passed three client-supplied
    // strings straight into length-capped columns with no bound anywhere on the
    // path; CorrectionEvent.Record only checks non-blank. An over-long value
    // therefore reached Postgres and came back as 22001 -> DbUpdateException ->
    // an unhandled 500, not the 400 the endpoint is already wired to return.
    // REFUSED, NEVER TRUNCATED: the identifying part of a prompt version is the
    // trailing `hash:<16hex>`, so a trimmed value is byte-identical across every
    // prompt build ever shipped - a fabricated identifier (P4) stored in the one
    // table whose whole purpose is reconstructing which prompt ran (P10).
    public static readonly Error CorrectionFieldTooLong = Error.Validation(
        "ShramSafal.CorrectionFieldTooLong",
        "A correction field exceeds its stored length. The value is refused, not truncated — a shortened prompt version is not the prompt version.");
    // spec: plr-d10 lane L8b-1F - an outside schedule is followed only once ShramSafal has checked it (D-82); a sample only while its crop has none (D-91 = 1).
    public static readonly Error ScheduleNotChecked = Error.Validation("ShramSafal.ScheduleNotChecked", "ShramSafal has not checked this schedule yet.");

    // spec: plr-d10 lane ATT-W (R29, "पुढे ठरवा" on a step a FOLLOWED schedule asks) - the refusals that write nothing. Every code ends in
    // ".InvalidCommand" so each shipped phone PARKS the change for the farmer to see (RejectionPolicy), never retrying it silently (P10).
    // A subscription of another farm, or a made-up id, answers ScheduleSubscriptionNotFound: one body for both (E4).
    /// <summary>The schedule is no longer followed on this plot (not Active). PROPOSED words.</summary>
    public static readonly Error ScheduleStepMoveInactive = Error.Validation(
        "ShramSafal.ScheduleStepMoveInactive.InvalidCommand",
        "This schedule is not followed on this plot any more, so its step cannot be moved.");

    /// <summary>The step is not one the schedule asks: not an activity of that schedule, or not one of that activity's days. PROPOSED words.</summary>
    public static readonly Error ScheduleStepNotInSchedule = Error.Validation(
        "ShramSafal.ScheduleStepNotInSchedule.InvalidCommand",
        "The schedule does not ask this step on that day, so it cannot be moved.");

    /// <summary>The new day is before today. PROPOSED words.</summary>
    public static readonly Error ScheduleStepMoveDate = Error.Validation(
        "ShramSafal.ScheduleStepMoveDate.InvalidCommand",
        "The new day cannot be before today.");

    /// <summary>The new day is more than 90 days past the later of today and the day the schedule asks the step (fix round 1, P002). PROPOSED words.</summary>
    public static readonly Error ScheduleStepMoveTooFar = Error.Validation(
        "ShramSafal.ScheduleStepMoveTooFar.InvalidCommand",
        "The new day is too far ahead: a step can be moved at most 90 days past today or past its own day.");

    /// <summary>
    /// spec: plr-d10-redesign-real-integration-2026-10-25 - lane POSTPONE-B (founder pick B, round 5, question 4). A step may be postponed twice;
    /// the third time the farmer must record the work or look at the schedule. The count is the step's own move rows. Ends in ".InvalidCommand"
    /// like its neighbours, so a shipped phone parks rather than retries it. PROPOSED words.
    /// </summary>
    public static readonly Error ScheduleStepPostponeLimit = Error.Validation(
        "ShramSafal.ScheduleStepPostponeLimit.InvalidCommand",
        "This step has already been postponed twice. Record the work, or look at it in the schedule.");
    // spec: plr-d10 lane L8b-1F - the Own branch (a farm's own schedule) opened in SCH-OWN (D-82 = 3). ONE PRODUCER REMAINS: ScheduleLibrary.ChooseAsync, for
    // a schedule filed as Own whose row has no owner (F218). Kept also because shipped phones classify it (RejectionPolicy) and a parked row may carry it.
    public static readonly Error OwnScheduleNotOpenYet = Error.Validation("ShramSafal.OwnScheduleNotOpenYet", "Following the farm's own schedule is not open yet.");
    // spec: plr-d10 lane SCH-OWN (D-82 = 3; P4) - a farm's own schedule that stores no days has nothing to follow: adopt / migrate refuse it and write nothing
    // (never an invented stage or day). Words PROPOSED: "आधी कामं जोडा" ("add the works first").
    public static readonly Error OwnScheduleEmpty = Error.Validation("ShramSafal.OwnScheduleEmpty", "Add the works to this schedule before following it.");
    // spec: plr-d10 lane SCH-OWN (D5) - a farm's own schedule is made for a crop the farm grows (any season, past ones too). Words PROPOSED.
    public static readonly Error ScheduleCropNotOnFarm = Error.Validation("ShramSafal.ScheduleCropNotOnFarm", "This farm has no season of that crop.");
    // spec: plr-d10 lane SCH-OWN (E4; D10) - a schedule id the phone made is already taken (by anyone: the table has no row policy, so the answer is the
    // same for a row the caller may not see). THREE SEGMENTS, tail CONFLICT: every shipped phone classifies it PERMANENT (P11). Nothing is overwritten.
    public static readonly Error ScheduleIdTaken = Error.Conflict("ShramSafal.ScheduleIdTaken.Conflict", "A schedule with this id already exists.");
    // spec: plr-d10 lane L8b-3 (founder D-74, "3 + 1") - a plot-season follows at most 3 outside schedules plus 1 of his own. Two codes, not one with a
    // suffix: the phone keeps only the tail after the last dot of a code (RejectionPolicy.normalizeCode), so a suffix could not say which limit.
    public static readonly Error ScheduleLimitReached = Error.Conflict("ShramSafal.ScheduleLimitReached", "This plot-season already follows 3 outside schedules.");
    public static readonly Error OwnScheduleLimitReached = Error.Conflict("ShramSafal.OwnScheduleLimitReached", "This plot-season already follows 1 schedule of the farm's own.");
    // spec: plr-d10 lane L8b-3 - the plot-season follows several schedules and the request named none of them: never an arbitrary row.
    public static readonly Error ScheduleChoiceNeeded = Error.Conflict("ShramSafal.ScheduleChoiceNeeded", "This plot-season follows several schedules; say which one.");
    public static readonly Error ScheduleTemplateCropMismatch = Error.Validation("ShramSafal.ScheduleTemplateCropMismatch", "Schedule template crop does not match the crop cycle.");

    // --- Internal (server-side fault / config / external service) --------------------------
    public static readonly Error InvalidAiResponse = Error.Internal("ShramSafal.InvalidAiResponse", "AI parser returned an invalid response payload.");
    public static readonly Error AiParsingFailed = Error.Internal("ShramSafal.AiParsingFailed", "Voice parsing failed.");
    // spec: voice-instant-phase-a-2026-11-23 (S6) - the recording is stored and Sarvam could not finish it right now; no other
    // provider takes voice. The voice-parse endpoint answers this with HTTP 503 (not the 400 of AiParsingFailed) so the phone
    // classes it as retryable and sends the same recording again later - the farmer never has to speak again.
    public static readonly Error AiVoiceUnavailable = Error.Internal("ShramSafal.AiVoiceUnavailable", "Voice understanding is not available right now. The recording is saved; try again in a moment.");

    // --- CEI Phase 2 §4.5 (Tests) ----------------------------------------------------------
    public static readonly Error TestProtocolNotFound = Error.NotFound("ShramSafal.TestProtocolNotFound", "Test protocol was not found.");
    public static readonly Error TestInstanceNotFound = Error.NotFound("ShramSafal.TestInstanceNotFound", "Test instance was not found.");
    public static readonly Error TestRoleNotAllowed = Error.Forbidden("ShramSafal.TestRoleNotAllowed", "Role is not allowed to perform this action on a test.");
    public static readonly Error TestInvalidState = Error.Conflict("ShramSafal.TestInvalidState", "Test instance is not in a valid state for this action.");
    public static readonly Error TestAttachmentInvalid = Error.Validation("ShramSafal.TestAttachmentInvalid", "Attachment is missing, not finalized, or not linked to this test instance.");

    // --- CEI Phase 3 §4.6 (Compliance) -----------------------------------------------------
    public static readonly Error ComplianceSignalNotFound = Error.NotFound("ShramSafal.ComplianceSignalNotFound", "Compliance signal was not found.");
    public static readonly Error ComplianceSignalRoleNotAllowed = Error.Forbidden("ShramSafal.ComplianceSignalRoleNotAllowed", "Role is not allowed to perform this action on a compliance signal.");
    public static readonly Error ComplianceSignalInvalidState = Error.Conflict("ShramSafal.ComplianceSignalInvalidState", "Compliance signal is not in a valid state for this action.");
    public static readonly Error ComplianceSignalNoteRequired = Error.Validation("ShramSafal.ComplianceSignalNoteRequired", "A resolution note of at least 3 characters is required.");

    // --- CEI Phase 4 §4.8 (Work Trust Ledger) ----------------------------------------------
    public static readonly Error JobCardNotFound = Error.NotFound("ShramSafal.JobCardNotFound", "Job card was not found.");
    public static readonly Error JobCardRoleNotAllowed = Error.Forbidden("ShramSafal.JobCardRoleNotAllowed", "Role is not allowed to perform this action on a job card.");
    public static readonly Error JobCardWorkerNotMember = Error.Validation("ShramSafal.JobCardWorkerNotMember", "The specified worker is not an active member of this farm.");
    public static readonly Error JobCardInvalidState = Error.Conflict("ShramSafal.JobCardInvalidState", "Job card is not in a valid state for this action.");
    public static readonly Error JobCardDailyLogMismatch = Error.Validation("ShramSafal.JobCardDailyLogMismatch", "The daily log does not belong to the same farm and plot as this job card.");
    public static readonly Error JobCardActivityTypeMismatch = Error.Validation("ShramSafal.JobCardActivityTypeMismatch", "No task in the daily log matches an activity type on this job card.");
    public static readonly Error UseSettleJobCardForLabourPayout = Error.Forbidden("ShramSafal.UseSettleJobCardForLabourPayout", "Use the settle-job-card-payout endpoint to record labour payouts. Direct labour_payout cost entries are not allowed.");

    // --- lane PRV (founder D-26) — who may see one record ---------------------------------------
    // Every code below ends in ".Forbidden" or ".InvalidCommand" on purpose: every phone in the field (1.0.17 included)
    // reads the LAST segment and PARKS the change for the farmer to see (RejectionPolicy), never retrying it silently.

    /// <summary>
    /// A change (an edit, a confirmation, a correction, a photo) to a record the sender may no longer see. Nothing of it
    /// is applied; the phone keeps it, parked and visible (P10). Worded as ShramSafal's rule, never pointing at anyone.
    /// </summary>
    public static readonly Error RecordAudienceClosed = Error.Forbidden(
        "ShramSafal.RecordAudience.Forbidden",
        "By ShramSafal's rules this change could not be applied to this record. The change is kept on the phone.");

    /// <summary>Only the farm's primary account holder chooses who sees a record (D-26).</summary>
    public static readonly Error RecordAudienceNotHolder = Error.Forbidden(
        "ShramSafal.RecordAudienceHolder.Forbidden",
        "Only the farm's primary account holder chooses who sees a record.");

    /// <summary>A chosen person who holds no Active seat on the record's own farm (E4: tenancy both ways).</summary>
    public static readonly Error RecordAudienceStranger = Error.Forbidden(
        "ShramSafal.RecordAudienceMember.Forbidden",
        "Every chosen person must be an active member of this record's farm.");

    /// <summary>A record whose audience this release cannot change (a job card's payout follows its job card).</summary>
    public static readonly Error RecordAudienceNotSettable = Error.Validation(
        "ShramSafal.RecordAudienceState.InvalidCommand",
        "Who sees this record cannot be changed here.");

    // --- spec: plr-d10 lane MU-4 — plots per person ----------------------------------------------------------------
    // Ends in ".Forbidden" / ".InvalidCommand" on purpose, like PRV's codes: every phone in the field reads the LAST segment
    // and PARKS the change for the farmer to see (RejectionPolicy), never retrying it silently.

    /// <summary>
    /// A write that names a plot outside the sender's chosen plots (a record, a cost, a move, a split). Nothing of it is
    /// applied; the phone keeps it, parked and visible (P10). Worded as ShramSafal's rule, never pointing at anyone.
    /// </summary>
    public static readonly Error PlotScopeForbidden = Error.Forbidden(
        "ShramSafal.PlotScope.Forbidden",
        "By ShramSafal's rules this work could not be saved on this plot. The work is kept on the phone.");

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane PERM, contract §3.6) — a record or a money entry carries a kind of work outside the set
    // the farm's registrant gave this person (WorkKindGate). Its code ends in ".Forbidden", so every phone (the released one too) parks it visibly, and the
    // sync layer keeps the work whole for the owner (an authority refusal).
    public static readonly Error WorkKindForbidden = Error.Forbidden(
        "ShramSafal.WorkKind.Forbidden",
        "By ShramSafal's rules this kind of work could not be saved for this person. The work is kept on the phone.");

    // spec: plr-d10 (register S9) — money sent under the id of a priced line a task let in, which no longer says what the record says now (the line, its
    // amount, the record's day or plot). A phone keeps a refused entry and re-sends it unchanged; the tail keeps it parked.
    public static readonly Error TaskLineMoneyOutOfDate = Error.Validation(
        "ShramSafal.TaskLineMoneyOutOfDate.InvalidCommand",
        "The record has changed since this amount was entered, so the money was not saved. Enter it again from the record as it is now.");

    /// <summary>
    /// spec: plr-d10 lane F99 fix pass 1, item 11 (founder D-71) — cancelling an erasure request. Another person's request
    /// and a made-up id get this same answer (E4). PROPOSED words.
    /// </summary>
    public static readonly Error ErasureRequestNotFound = Error.NotFound(
        "ShramSafal.ErasureRequest.NotFound", "No such erasure request of yours.");

    /// <summary>Once the erasure has started, nothing can stop it: it is refused with this reason. PROPOSED words.</summary>
    public static readonly Error ErasureAlreadyStarted = Error.Conflict(
        "ShramSafal.ErasureRequest.AlreadyStarted",
        "Erasure has already started, so this request can no longer be cancelled.");

    /// <summary>
    /// spec: plr-d10 lane F99 fix pass 1 (review F-4; orchestrator call D-72) — the price list is ONE list for every farm, so
    /// only ShramSafal's platform admin writes it, on REST and on push alike. Ends in ".Forbidden": a phone parks a refused
    /// push visibly (P10), never drops it.
    /// </summary>
    public static readonly Error PriceListPlatformAdminOnly = Error.Forbidden(
        "ShramSafal.PriceList.Forbidden",
        "The price list is one list for every farm. Only ShramSafal can change it.");

    /// <summary>A chosen plot that is not a plot of this farm (E4: tenancy both ways; never an oracle for another farm).</summary>
    public static readonly Error MembershipPlotNotOnFarm = Error.Validation(
        "ShramSafal.MembershipPlot.InvalidCommand",
        "Every chosen plot must be a plot of this farm.");

    // --- Farm Geo / Weather Anchor ---------------------------------------------------------
    public static readonly Error FarmCentreMissing = Error.Conflict("ShramSafal.FarmCentreMissing", "Farm has no canonical centre; draw the farm boundary before requesting weather.");
    public static readonly Error WeatherProviderNotConfigured = Error.Internal("ShramSafal.WeatherProviderNotConfigured", "Weather provider is not configured on this server.");
    public static readonly Error WeatherProviderUnavailable = Error.Internal("ShramSafal.WeatherProviderUnavailable", "Weather service is temporarily unavailable. Please try again.");

    // --- Memberships / ClaimJoin (T-IGH-03-PIPELINE-ROLLOUT) -------------------------------
    // Codes preserved verbatim (frontend + endpoint status switch depend
    // on them). The endpoint maps "join.phone_not_verified" => 403 and
    // the rest fall through to 400/401/404/409 per its own switch; the
    // ErrorKind tags here match those statuses so any future converger
    // onto ProblemDetailsMapper produces the same HTTP shape.
    public static readonly Error JoinUnauthenticated = Error.Unauthenticated("join.unauthenticated", "Caller must be authenticated.");
    public static readonly Error JoinPhoneNotVerified = Error.Forbidden("join.phone_not_verified", "Verify your phone via OTP before joining a farm.");
    public static readonly Error JoinInvalidPayload = Error.Validation("join.invalid_payload", "Scan the farm QR again.");

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — the ONE answer for a blank, malformed,
    // wrong or unknown typed farm code. It never names a farm. The endpoint sends only the code
    // ({"error":"join.code_unknown"}); the phone shows its own Marathi text for it.
    public static readonly Error JoinCodeUnknown = Error.NotFound("join.code_unknown", "No farm has this code.");

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — the owner's membership decisions. Conflict
    // (409, with a body the phone can branch on), not Forbidden: the caller IS an owner; this one
    // decision is what cannot happen.
    public static readonly Error MembershipLastOwner = Error.Conflict(
        "membership.last_owner",
        "This would leave the farm without an active primary owner.");

    public static readonly Error MembershipWrongStatus = Error.Conflict(
        "membership.wrong_status",
        "This person's membership is not in a state where that decision applies.");

    /// <summary>
    /// spec: plr-d10 lane MU-2 fix round 1 (review Q2) — the general approval refuses a request claimed from a personal
    /// invitation: that one is let in with EXACTLY the invitation's grant by its own one-tap route.
    /// </summary>
    public static readonly Error MembershipClaimedFromInvitation = Error.Conflict(
        "membership.claimed_from_invitation",
        "This request came from a personal invitation. Let the person in from that invitation.");

    // spec: plr-d10-redesign-real-integration-2026-10-25 — lane WID (founder D-54). The worker-identity answers. Each
    // is a QUESTION the phone asks calmly in its own words (section 9: questions, never errors); none names a person,
    // a number or another farm (R6, case 11).
    public static readonly Error FieldOperatorNotFound = Error.NotFound(
        "ShramSafal.FieldOperatorNotFound", "No such worker on this farm.");

    public static readonly Error IdentityNotFound = Error.NotFound(
        "identity.not_found", "No working ShramSafal card or verified number matches.");

    public static readonly Error IdentityProofNeeded = Error.Validation(
        "identity.proof_needed", "Linking needs the worker's own proof: his card, or a code sent to his phone.");

    public static readonly Error IdentityCodeWrong = Error.Validation(
        "identity.code_wrong", "That code is not the one sent.");

    public static readonly Error IdentityCodeExpired = Error.Validation(
        "identity.code_expired", "That code has expired or was already used; send a new one.");

    public static readonly Error IdentityNumberHeldByVerified = Error.Conflict(
        "identity.number_verified_elsewhere",
        "This number belongs to a verified ShramSafal identity: scan his card, or enter the code sent to him.");

    public static readonly Error IdentityAlreadyOnTeam = Error.Conflict(
        "identity.already_on_team", "This person is already on this farm's team.");

    public static readonly Error IdentityNothingToUndo = Error.Conflict(
        "identity.nothing_to_undo", "There is nothing to undo here.");

    public static readonly Error IdentityCardRetired = Error.Conflict(
        "identity.card_retired", "This card no longer works.");

    public static readonly Error IdentityTooManyCodes = Error.Conflict(
        "identity.too_many_codes", "Too many codes were sent to this number; try again later.");

    public static readonly Error IdentityTooManyTries = Error.Conflict(
        "identity.too_many_tries", "Too many wrong codes from this farm today; try again tomorrow.");

    // Fix pass 3 add-on (P5) — ONE code's five tries are spent: ask a new code (it works today). Not the daily cap, which
    // stays IdentityTooManyTries ("try again tomorrow").
    public static readonly Error IdentityCodeUsedUp = Error.Validation(
        "identity.code_used_up", "This code can no longer be used; ask for a new code.");

    public static readonly Error IdentityOwnerOnly = Error.Conflict(
        "identity.owner_only", "Only the farm's owner may confirm this on his word.");

    public static readonly Error IdentityFlowOff = Error.NotFound(
        "identity.flow_off", "This step is not open yet.");

    public static readonly Error IdentityUseMove = Error.Conflict(
        "identity.use_move", "His verified number changes only by moving it to the new number with a code.");

    public static readonly Error IdentityNoPhone = Error.Conflict(
        "identity.no_phone", "No phone is on record for this worker on this farm.");

    public static readonly Error IdentityErased = Error.Conflict(
        "identity.erased", "This worker's identity has been erased.");

    public static readonly Error WorkerCodeSmsOff = Error.Conflict(
        "identity.sms_off", "Sending the worker's code by SMS is not switched on yet.");

    public static readonly Error WorkerCodeSmsFailed = Error.Conflict(
        "identity.sms_failed", "The code could not be sent just now.");
}
