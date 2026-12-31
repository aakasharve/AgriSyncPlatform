namespace AgriSync.BuildingBlocks.Results;

/// <param name="Meaning">What went wrong, in one plain sentence.</param>
/// <param name="UsualCause">What normally produces it — the first thing to check.</param>
public sealed record ErrorExplanation(string Meaning, string UsualCause);

/// <summary>
/// A plain-language explanation for every catalogued error. Written once, read
/// wherever the code appears — the recorded analytics row, the admin ops list,
/// and (later) the console. A code without an entry here fails
/// <c>ErrorExplanationCoverageTests</c>, which is deliberate: adding a named
/// error without explaining it recreates the problem this file was built to solve.
///
/// <para>
/// <b>Keys are the literal <c>Error.Code</c> string.</b> They are
/// namespace-prefixed, they are not uniformly shaped, and no key may be derived
/// from a field name. <c>ShramSafal.LabourAssignment.Conflict</c> has three
/// segments on purpose (ShramSafalErrors.cs:53-64 — RejectionPolicy.ts in every
/// shipped client depends on it). The <c>join.*</c> family carries no
/// <c>ShramSafal.</c> prefix at all. <c>UserErrors.UserNotFound</c> declares the
/// code <c>User.NotFound</c>. Read the code off the Error; do not infer it.
/// </para>
///
/// <para>
/// <b>Why this lives in BuildingBlocks.</b> It must cover both ShramSafal and
/// User (how many errors each declares is pinned in
/// <c>ErrorExplanationCoverageTests</c>, not written here, where it went
/// stale). ShramSafal.Domain may not reference User.Domain
/// (DependencyRuleTests.ShramSafal_Domain_Does_Not_Depend_On_User_Domain).
/// BuildingBlocks is referenced by both, references neither, and already owns
/// Error. It is keyed on strings precisely so it needs no reference back.
/// </para>
///
/// <para>
/// <b>What the coverage test cannot see.</b> It reads the public Error fields
/// of <c>ShramSafalErrors</c> and <c>UserErrors</c> and nothing else. A code
/// that is built at the place that returns it (<c>Error.Validation("...")</c>
/// inside a handler, a code written straight onto a refused sync mutation, an
/// Error field declared in some other class) is invisible to it, and nothing
/// fails when such a code has no entry. The section "built where they are
/// returned" below explains four of them. <b>It is not complete:</b> a search
/// on 2026-11-14 found many more with no entry yet, among them the
/// <c>ShramSafal.ScheduleImport*</c>, <c>ShramSafal.ScheduleCheck*</c>,
/// <c>ShramSafal.FarmRate.*</c>, <c>invitation.*</c>, <c>otp.*</c>,
/// <c>exit.*</c> and <c>msg91.*</c> families. For those, <see cref="For"/>
/// answers null, which is the honest answer until each is read off its
/// producer and written here.
/// </para>
///
/// <para>
/// <b>Text authored here is the ONLY free text recorded into analytics props.</b>
/// analytics.events is append-only (DO INSTEAD NOTHING on UPDATE/DELETE), so
/// whatever lands there can never be scrubbed. Raw <c>Error.Description</c> is
/// NOT recorded, because descriptions are not uniformly static — several are
/// built with string interpolation. Nothing farmer-authored may appear below.
/// </para>
///
/// <para>
/// <b>Every UsualCause below was read off the handlers that return the code, not
/// paraphrased from its Description.</b> Where a code has no production call site
/// at all, that is what the entry says — an admitted gap beats a plausible
/// invention (doctrine P4). Six entries say so: DayLedgerNotFound,
/// DuplicateLogRequest, InvalidAiResponse, TestProtocolNotFound,
/// User.DuplicateMembership, and — for the catalogued instance only —
/// InvalidAmount.
/// </para>
///
/// <para>
/// <b>One mechanism worth knowing before reading any "not found" entry.</b>
/// ssf.daily_logs, cost_entries, crop_cycles, plots, attachments,
/// compliance_signals, job_cards, workers, test_instances, ai_jobs and
/// farm_memberships all carry FORCE ROW LEVEL SECURITY with
/// <c>USING (farm_id = current_setting('agrisync.farm_id'))</c>, and ssf.farms
/// keys the same policy on its own "Id"
/// (20260516130000_EnableRowLevelSecurity.cs:102-131). A row outside the
/// transaction's tenant GUC — or any row at all when the GUC was never set —
/// reads back as NULL, so the handler answers "not found" for what is really a
/// scope problem. Schedule templates, schedule subscriptions and planned
/// activities are NOT in that set, so their not-founds are genuinely missing rows.
/// </para>
/// </summary>
public static class ErrorExplanations
{
    private static readonly Dictionary<string, ErrorExplanation> Map = new(StringComparer.Ordinal)
    {
        // ── ShramSafal — NotFound ────────────────────────────────────────────
        ["ShramSafal.FarmNotFound"] = new(
            "The farm this request names does not exist, or the caller cannot see it.",
            "Far more often a tenant-scope problem than a deleted farm. ssf.farms is under FORCE "
            + "RLS keyed on current_setting('agrisync.farm_id'), so GetFarmByIdAsync returns null "
            + "whenever that GUC is unset or set to a different farm — the row is there and "
            + "invisible. GetFarmWeatherHandler.cs:31 also answers a failed membership check with "
            + "this instead of Forbidden, on purpose, so a stranger cannot probe which farm ids "
            + "exist. Check the transaction's farm_id GUC and the caller's membership before "
            + "checking the row."),

        ["ShramSafal.PlotNotFound"] = new(
            "The plot this request names is not readable as part of the farm the request is scoped to.",
            "The guard is `plot is null || plot.FarmId != farmId` in every handler, so a plot that "
            + "exists but belongs to a DIFFERENT farm reports as missing — typically a plot id "
            + "carried over after a farm switch, or a cached id on a multi-farm login. One outlier: "
            + "AllocateGlobalExpenseHandler.cs:74 returns this when the farm has zero plots at all, "
            + "which is a farm-setup gap, not a bad id."),

        ["ShramSafal.CropCycleNotFound"] = new(
            "The crop cycle this request names is not readable, or does not sit where the request says it does.",
            "The guard is a triple check — `cropCycle is null || cropCycle.FarmId != farmId || "
            + "cropCycle.PlotId != plotId` (CreateDailyLogHandler.cs:174). A cycle that exists on "
            + "the same farm but a different plot fails here, so this frequently means the plot id "
            + "and the cycle id in one payload disagree, not that the cycle is gone."),

        ["ShramSafal.DailyLogNotFound"] = new(
            "The daily log this request builds on is not readable by this caller.",
            "On /sync/push this is the offline parent-before-child case: add_log_task or verify_log "
            + "reached the server before — or instead of — the create_daily_log that would have made "
            + "the parent exist. EstablishFarmScopeForOwnedEntityAsync sets only the user-scoped GUC "
            + "and reads the log to discover its farm, so a log on a farm the actor has no "
            + "membership on also lands here rather than on Forbidden."),

        ["ShramSafal.PlannedActivityNotFound"] = new(
            "The planned activity this request targets is not available to change.",
            "The guard is `activity is null || activity.IsRemoved` "
            + "(OverridePlannedActivityHandler.cs:47) — a SOFT-DELETED activity reports as missing. "
            + "Usually a plan item removed on one device while another device still had it on screen."),

        ["ShramSafal.CostEntryNotFound"] = new(
            "The cost entry this request corrects or allocates is not readable by this caller.",
            "Same two-phase scope discovery as the daily-log case: correct_cost_entry and "
            + "allocate_global_expense carry only a costEntryId and no farmId, so "
            + "PushSyncBatchHandler.cs:1653/1728 must read ssf.cost_entries under the user GUC "
            + "first. A queued correction for an entry that was never accepted, or that belongs to "
            + "a farm the actor has left, arrives here."),

        ["ShramSafal.DayLedgerNotFound"] = new(
            "The day ledger this request names does not exist.",
            "NO HANDLER RETURNS THIS TODAY — a repo-wide search for ShramSafalErrors.DayLedgerNotFound "
            + "and for the literal code string finds only the declaration. If it ever appears in a "
            + "recorded row, something outside the catalogue minted the code; start by finding what "
            + "constructed it rather than by looking for a ledger."),

        ["ShramSafal.AttachmentNotFound"] = new(
            "The attachment could not be produced — either its record or its stored file is missing.",
            "Two very different failures share this code. GetAttachmentFileHandler.cs:22 is the "
            + "ordinary missing or out-of-scope row; line 40 fires AFTER the row was found and "
            + "passed its Finalized check, when storageService.OpenReadAsync returns null — the "
            + "metadata survived and the object-storage blob did not. If the caller could see the "
            + "attachment in a list and then failed to open it, it is the second one, and that is a "
            + "storage incident, not a bad id."),

        ["ShramSafal.ScheduleTemplateNotFound"] = new(
            "The schedule template being cloned, edited or adopted does not exist.",
            "Schedule templates are NOT under row-level security, so unlike most not-founds here "
            + "this really is a missing row: a template id from a stale client cache, or one deleted "
            + "between the list call and the adopt call."),

        ["ShramSafal.ScheduleSubscriptionNotFound"] = new(
            "No active schedule subscription matches this plot, crop and cycle.",
            "The lookup is composite, not by id: GetActiveScheduleSubscriptionAsync(plotId, cropKey, "
            + "cropCycleId), where cropKey is the crop cycle's CropName trimmed and lower-cased "
            + "(AbandonScheduleHandler.cs:67-69). RENAMING THE CROP ON THE CYCLE ORPHANS ITS OWN "
            + "SUBSCRIPTION — the row is still Active and can no longer be found. Compare the "
            + "cycle's current CropName against the subscription's stored crop key first."),

        // ── ShramSafal — Conflict ────────────────────────────────────────────
        ["ShramSafal.CropCycleOverlap"] = new(
            "Two crop cycles claim the same plot over the same dates.",
            "Almost always an UNCLOSED previous cycle rather than two genuinely overlapping ones: "
            + "CreateCropCycleHandler.cs:82 substitutes DateOnly.MaxValue for a null EndDate, so a "
            + "cycle nobody ever ended overlaps every future cycle on that plot forever. Check "
            + "whether the prior cycle has an EndDate before looking at the dates being submitted."),

        ["ShramSafal.DuplicateLogRequest"] = new(
            "A log already exists for this idempotency key.",
            "NO HANDLER RETURNS THIS TODAY, and the behaviour it describes was deliberately changed: "
            + "CreateDailyLogHandler.cs:233-236 now looks the existing log up by idempotency key and "
            + "returns it as a SUCCESS, because a resend is the expected shape of at-least-once sync "
            + "delivery. A duplicate push is a 200 carrying the original log, not a 409. If this code "
            + "appears, an older binary is answering."),

        ["ShramSafal.AttachmentAlreadyFinalized"] = new(
            "The file for this attachment was already uploaded and sealed.",
            "A retried upload for an attachment whose first upload actually succeeded "
            + "(UploadAttachmentHandler.cs:39). The work is stored — this is the immutability guard "
            + "doing its job, not lost data. Check whether the client lost the acknowledgement "
            + "rather than whether the file failed."),

        ["ShramSafal.ScheduleAlreadyAdopted"] = new(
            "This plot-season already follows this schedule, so it was not followed a second time.",
            "The rule is 'never the same schedule twice', NOT 'one schedule per plot-season': a "
            + "plot-season may follow up to three outside schedules and one of the farm's own "
            + "(this replaced invariant I-14; see ShramSafal.ScheduleLimitReached). Five producers. "
            + "AdoptScheduleHandler.cs:169-172: one of the plot-season's Active subscriptions "
            + "already has this template. :177-180 is the exception to the name: a carry-over "
            + "(a phone's one-time upload of the single choice it held before several could be "
            + "followed) onto a plot-season that already follows ANYTHING on the server, so there "
            + "the schedule need not be the same one. :199-200 and MigrateScheduleHandler.cs:267-268: "
            + "the save itself found the template already followed, which is two phones at once. "
            + "MigrateScheduleHandler.cs:148-151: a switch TO a schedule already followed in "
            + "another place. Usually a double tap or two devices; the subscription already "
            + "there is intact."),

        ["ShramSafal.ScheduleTemplateUnpublished"] = new(
            "The schedule template is still a draft, so it cannot be adopted.",
            "`!template.IsPublished` (AdoptScheduleHandler.cs:76). The template was authored and "
            + "listed but never published, or it was unpublished after the client cached the list. "
            + "Look at the authoring surface that offered it, not at the adopting client."),

        ["ShramSafal.ScheduleNotActive"] = new(
            "The schedule subscription has already ended, so it cannot be changed again.",
            "`subscription.State != ScheduleSubscriptionState.Active` on abandon, complete and "
            + "migrate. Nearly always a REPLAYED action — an offline complete or abandon that synced "
            + "twice, or two people ending the same schedule — so the first one succeeded and the "
            + "second is the one you are looking at."),

        ["ShramSafal.LabourAssignment.Conflict"] = new(
            "This labour entry is already recorded on another daily log.",
            "CreateDailyLogHandler.cs:315-318 finds the submitted labourAssignmentId already owned "
            + "by a DIFFERENT daily log. The client re-asserted an id that is already a committed "
            + "primary key, so no retry can ever satisfy it — the phone parks the row for review and "
            + "its orphaned children escalate instead of waiting. This is the 2026-08-27 prod "
            + "retry-loop incident; read the note at ShramSafalErrors.cs:45-64 before touching the "
            + "shape of this code."),

        // ── ShramSafal — Forbidden / role ────────────────────────────────────
        ["ShramSafal.Forbidden"] = new(
            "The caller is not allowed to act on this farm.",
            "The blunt instrument of the catalogue — 135 call sites, and the guard is almost always "
            + "one of `!isMember` / `!canWriteFarm` / `!canReadFarm` (IsUserMemberOfFarmAsync false) "
            + "or `callerRole is null` (no membership row resolved a role at all). A membership that "
            + "went Revoked or Exited produces both. A minority are rank gates such as "
            + "`role < AppRole.Mukadam`. Start at the caller's FarmMembership row and its Status: "
            + "most endpoints answer this with a bodyless 403, so that row is the only evidence "
            + "there is."),

        ["ShramSafal.VerificationTransitionNotAllowedForRole"] = new(
            "The caller's role cannot move this log's verification status to the one requested.",
            "Not a flat role check — VerifyLogHandler.cs:127 WALKS the verification state machine "
            + "toward the target, and this is the InvalidOperationException it throws when the caller "
            + "lacks an edge along the way. Draft->Verified is reached as Draft->Confirmed then "
            + "Confirmed->Verified, and only owner-tier roles hold the second hop, so a Mukadam or "
            + "foreman approving a Draft day is the standard producer. Read the log's CURRENT status "
            + "and the caller's role together; either one alone looks fine."),

        ["ShramSafal.ConsentRequired"] = new(
            "The Full History Journal consent toggle is off, so this voice note cannot be retained.",
            "One production call site — PersistVoiceClipRetainedHandler.cs:68, where "
            + "consentEnforcer.RequireGrantAsync(FullHistoryJournal) says no. The farmer has not "
            + "turned the toggle on in Settings; the frontend is expected to render a consent CTA "
            + "rather than an error. (The catalogue comment at ShramSafalErrors.cs:74-77 also names "
            + "ParseVoiceInputHandler, which no longer returns it — that comment is stale.)"),

        ["ShramSafal.LabourManagementCarriedByRole"] = new(
            "This member already manages labour records through their role, so the separate grant cannot be toggled.",
            "SetLabourPermissionHandler.cs:110 — LabourManagementPermission.IsRedundantGrantTarget "
            + "is true for owner-tier and Mukadam. Refused rather than silently stored, because "
            + "writing the flag would leave the owner looking at a switch that does nothing "
            + "(doctrine P5). The fix is a role change, not a permission change."),

        ["ShramSafal.WorkerRecordPortabilityForbidden"] = new(
            "Reading this worker's record here would carry it out of the farm that recorded it.",
            "The caller DOES share a farm with the worker — a stranger gets plain ShramSafal.Forbidden "
            + "instead (GetWorkerProfileHandler.cs:73-75). This fires on one of the other reasons in "
            + "WorkerRecordPortability.DenyReasons: an unscoped request (no farmId) spanning several "
            + "shared farms without the worker's own portability consent, a tier-1 "
            + "operational-detail read that no consent ever opens, a named farm the caller does not "
            + "belong to, or a named farm that holds no record of the worker. Sending a farmId with "
            + "the request resolves most of them."),

        // ── ShramSafal — Validation ──────────────────────────────────────────
        ["ShramSafal.InvalidAmount"] = new(
            "A money amount was zero, negative, or above the accepted ceiling.",
            "The catalogued instance has no call site. The code reaches the wire from two locally "
            + "constructed Errors instead — AllocateGlobalExpenseHandler.cs:312 and "
            + "CorrectCostEntryHandler.cs:137 — which enforce `> 0 and <= 999999999` and use the "
            + "two-argument Error constructor, so they carry ErrorKind.Internal rather than "
            + "Validation. Do not go looking for ShramSafalErrors.InvalidAmount; grep the string."),

        ["ShramSafal.InvalidVerificationReason"] = new(
            "A verification change that requires a written reason arrived without a usable one.",
            "Caught as ArgumentException out of the verification state machine "
            + "(VerifyLogHandler.cs:170), not checked at the endpoint — so the request passed "
            + "validation and the DOMAIN refused it. A Disputed transition with a blank reason is "
            + "the usual shape: the client sent the status without the reason field."),

        ["ShramSafal.MissingVoiceTranscript"] = new(
            "A voice request arrived with nothing to parse.",
            "ParseVoiceInputHandler.cs:120 requires text OR audio and got neither, so this normally "
            + "means capture failed on the device — a denied microphone permission, an empty "
            + "recording, or an on-device transcription that returned an empty string — rather than "
            + "anything server-side. AiEndpoints.cs:491 is the stricter text-only path."),

        ["ShramSafal.InvalidCommand"] = new(
            "A required field on the request was missing, empty, or self-contradictory.",
            "The catch-all of the catalogue — 206 call sites, overwhelmingly `x == Guid.Empty` or "
            + "`string.IsNullOrWhiteSpace(...)` guards at the top of a handler. Two shapes are worth "
            + "checking first: an identity claim that did not resolve, so the endpoint passed "
            + "Guid.Empty as the caller id; and an offline temporary id that was never rewritten to "
            + "the server id before sync. Read WHICH endpoint answered — the failing field is not in "
            + "the code."),

        ["ShramSafal.CorrectionFieldTooLong"] = new(
            "A correction carried a value longer than the column that stores it, and was refused whole.",
            "RecordCorrectionEventHandler.cs:53-61, added 2026-08-28 after over-long values reached "
            + "Postgres as 22001 and surfaced as unhandled 500s. Prompt version is the usual "
            + "offender: its identifying part is the trailing hash, so a trimmed value would be "
            + "byte-identical across every build ever shipped — refused, never truncated (P4/P10). "
            + "The field NAME is in the server log; the value deliberately is not."),

        ["ShramSafal.ScheduleTemplateCropMismatch"] = new(
            "The template's crop is not the crop growing in this cycle.",
            "The comparison is Ordinal between template.CropKey and the cycle's CropName trimmed and "
            + "lower-cased (AdoptScheduleHandler.cs:81-82), so it is a raw STRING match with no "
            + "synonym handling: a Devanagari crop name against an English template key, a spelling "
            + "variant, or a stray inner space all fail while looking identical to a human. Compare "
            + "the two strings character by character."),

        // ── ShramSafal — Internal / AI ───────────────────────────────────────
        ["ShramSafal.InvalidAiResponse"] = new(
            "The AI parser returned a payload the server could not use.",
            "NO HANDLER RETURNS THIS TODAY — neither the field nor the literal code string appears "
            + "anywhere outside its own declaration. Malformed model output currently surfaces as "
            + "ShramSafal.AiParsingFailed instead. Treat an occurrence as evidence of an older binary "
            + "or an uncatalogued producer."),

        ["ShramSafal.AiParsingFailed"] = new(
            "The AI step did not return a usable answer.",
            "Three producers, and the provider is the first suspect in all of them: no provider "
            + "wired for this deployment (CoVeReverifyHandler.cs:128 fails closed rather than falling "
            + "back to a different model), a provider call that threw, or a canonical result marked "
            + "unsuccessful — recorded as validationOutcome 'provider_fail' or 'exception' on the "
            + "ai-invocation row. Confirm the configured model is still alive and in quota BEFORE "
            + "reading any of our parsing code; a retired model id has caused this before."),

        // ── ShramSafal — Tests (CEI §4.5) ────────────────────────────────────
        ["ShramSafal.TestProtocolNotFound"] = new(
            "The test protocol this request names does not exist.",
            "NO HANDLER RETURNS THIS TODAY — declared during the CEI Phase 2 build and never wired; "
            + "there is no protocol-by-id lookup for it to answer. If it appears, find the producer "
            + "before looking for a protocol row."),

        ["ShramSafal.TestInstanceNotFound"] = new(
            "The test this request updates is not readable by this caller.",
            "ssf.test_instances is under FORCE RLS keyed on the farm_id GUC, so on /sync/push "
            + "PushSyncBatchHandler.cs:1893 must discover the farm through a user-scoped read first. "
            + "A queued collect or result mutation for a test on a farm the actor no longer belongs "
            + "to — or for a test that was never created server-side — lands here."),

        ["ShramSafal.TestRoleNotAllowed"] = new(
            "This role may not perform this particular step of the test workflow.",
            "The allowed set is DIFFERENT for every step, which is what surprises people: authoring "
            + "a protocol takes owner-tier / Agronomist / Consultant; recording collection takes "
            + "LabOperator, SecondaryOwner or Mukadam (PrimaryOwner is NOT in that set); recording a "
            + "RESULT takes LabOperator and nobody else. The same person legitimately passes one step "
            + "and is refused at the next — check the step, not just the role."),

        ["ShramSafal.TestInvalidState"] = new(
            "The test is not at a point in its lifecycle where this action is legal.",
            "Thrown by the TestInstance domain object (MarkCollected / RecordResult / Waive) and "
            + "caught as InvalidOperationException. Usually a repeat of a step already taken — a "
            + "replayed offline mutation or a second tap — so the earlier action succeeded. Read the "
            + "instance's current status; the sequence is the whole story."),

        ["ShramSafal.TestAttachmentInvalid"] = new(
            "A test result was submitted without the finalised document that must accompany it.",
            "Invariant CEI-I5, enforced at TestInstance.cs:222 and matched on message text at "
            + "RecordTestResultHandler.cs:76: a reported result requires at least one finalised "
            + "attachment, normally the lab report. The common shape is a race rather than an "
            + "omission — the report was picked but its upload had not reached Finalized when the "
            + "result was submitted. Check the attachment's status, not whether one was chosen."),

        // ── ShramSafal — Compliance (CEI §4.6) ───────────────────────────────
        ["ShramSafal.ComplianceSignalNotFound"] = new(
            "The compliance signal this request acts on is not readable by this caller.",
            "ssf.compliance_signals is under FORCE RLS on the farm_id GUC. On /sync/push the "
            + "two-phase scope discovery at PushSyncBatchHandler.cs:2195 is also what closed an "
            + "older gap where anyone who knew a SignalId could acknowledge it on a farm they did "
            + "not belong to — so a caller who used to manage this and now cannot is the fix "
            + "working, not a regression."),

        ["ShramSafal.ComplianceSignalRoleNotAllowed"] = new(
            "This role may not take this action on a compliance signal.",
            "Acknowledge and resolve carry different sets, and the difference is exactly one role: "
            + "Mukadam MAY acknowledge (AcknowledgeSignalHandler.cs:21-29) and MAY NOT resolve "
            + "(ResolveSignalHandler.cs:20-28). A Mukadam who acknowledged a signal and is then "
            + "refused on resolving it is the design, not a bug."),

        ["ShramSafal.ComplianceSignalInvalidState"] = new(
            "The signal has already moved past the point where this action applies.",
            "signal.Acknowledge or signal.Resolve throwing InvalidOperationException — acknowledging "
            + "one already acknowledged, or resolving one already resolved. A duplicate arrival, so "
            + "the first one landed."),

        ["ShramSafal.ComplianceSignalNoteRequired"] = new(
            "Resolving a compliance signal needs a written note, and this one was too short.",
            "ResolveSignalHandler.cs:34 requires at least 3 characters after trimming. Note the "
            + "ORDER: this check runs BEFORE the role check, so a caller who also lacks permission to "
            + "resolve still sees this code rather than RoleNotAllowed — supplying a longer note may "
            + "just reveal a permission error underneath."),

        // ── ShramSafal — Work Trust Ledger (CEI §4.8) ────────────────────────
        ["ShramSafal.JobCardNotFound"] = new(
            "The job card this request acts on is not readable by this caller.",
            "Always `jobCard is null` (12 sites). ssf.job_cards is under FORCE RLS on the farm_id "
            + "GUC, so a card on another farm — or any card at all when the GUC was never set — is "
            + "invisible rather than forbidden. Check the tenant scope of the request before "
            + "concluding the card was deleted."),

        ["ShramSafal.JobCardRoleNotAllowed"] = new(
            "This role may not take this step in the job-card lifecycle.",
            "Four separate eligibility sets that narrow as money gets closer: create and assign "
            + "allow Mukadam plus owner-tier (AssignJobCardHandler.cs:85-86), while verify-for-payout "
            + "and settle allow PrimaryOwner and SecondaryOwner ONLY. A Mukadam who can raise and "
            + "assign a card and is then refused at payout is behaving exactly as designed."),

        ["ShramSafal.JobCardWorkerNotMember"] = new(
            "The worker being put on this card is not currently a member of the farm.",
            "GetFarmMembershipAsync excludes Revoked and Exited memberships "
            + "(ShramSafalRepository.cs:59-66), so this covers three situations that look identical "
            + "in the app: the worker was invited but never claimed the join link, the worker was "
            + "removed, or the worker left. Read the membership row's Status — 'no row' and 'revoked "
            + "row' need different answers."),

        ["ShramSafal.JobCardInvalidState"] = new(
            "The job card has already reached a state where this action no longer applies.",
            "The domain throws and the handler catches on message text ('terminal', 'already "
            + "cancelled') at CancelJobCardHandler.cs:58-64. Acting on a card that is already "
            + "completed, cancelled or settled, which on an offline-first client usually means a "
            + "queued mutation arriving after the outcome it predates."),

        ["ShramSafal.JobCardDailyLogMismatch"] = new(
            "The day's log being used to complete this card belongs to a different farm or plot.",
            "`dailyLog.FarmId != jobCard.FarmId || dailyLog.PlotId != jobCard.PlotId` "
            + "(CompleteJobCardHandler.cs:47). The plot is the half that actually fails: a log "
            + "recorded against the wrong plot, or against the farm with no plot chosen, cannot "
            + "close a card that is pinned to one. Compare the two PlotIds first."),

        ["ShramSafal.JobCardActivityTypeMismatch"] = new(
            "Nothing in the day's log matches the work this card was raised for.",
            "CompleteJobCardHandler.cs:51-58 intersects the card's line-item ActivityType strings "
            + "with the log's task ActivityType strings, OrdinalIgnoreCase. Those are free-text-ish "
            + "activity names and several are AI-derived from speech, so the usual cause is naming "
            + "drift between what the card was raised for and what the voice parse wrote — not a "
            + "farmer logging the wrong work. Compare the two literal strings."),

        ["ShramSafal.UseSettleJobCardForLabourPayout"] = new(
            "Labour payouts may not be recorded as an ordinary expense.",
            "AddCostEntryValidator.cs:57 refuses any cost entry whose categoryId is 'labour_payout' "
            + "and routes it to SettleJobCardPayoutHandler instead, because that path links the money "
            + "to a job card that was verified for payout. A plain cost row would record the spend "
            + "with no link to the work — refused loudly rather than accepted quietly."),

        // ── ShramSafal — Farm geo / weather ──────────────────────────────────
        ["ShramSafal.FarmCentreMissing"] = new(
            "The farm has no map location, so there is nowhere to fetch weather for.",
            "`farm.CanonicalCentreLat is null || farm.CanonicalCentreLng is null` "
            + "(GetFarmWeatherHandler.cs:35). The centre is derived from the drawn farm boundary, so "
            + "this means onboarding finished without the boundary step — an expected state for a "
            + "new farm, and the client should offer 'draw your farm' rather than an error."),

        ["ShramSafal.WeatherProviderNotConfigured"] = new(
            "This server has no weather provider set up.",
            "`!weatherProvider.IsConfigured` — a missing or blank Tomorrow.io API key in this "
            + "environment's configuration. A DEPLOYMENT problem, identical for every farmer on the "
            + "box, so if you see one you should see them all. Check the environment, not the request."),

        ["ShramSafal.WeatherProviderUnavailable"] = new(
            "The upstream weather service did not answer usably.",
            "The catch of HttpRequestException / InvalidOperationException / TaskCanceledException "
            + "around the Tomorrow.io call (GetCoordinateWeatherHandler.cs:35), mapped to 503 rather "
            + "than 500 on purpose. Transient by assumption: an outage, a request timeout, or an "
            + "exhausted quota. Check Tomorrow.io's status and our quota before reading any of our "
            + "code."),

        // ── ShramSafal — Saving, revising, confirming and moving a record ────
        // Most of these carry THREE segments on purpose: every shipped phone reads
        // the tail after the last dot (CONFLICT / INVALIDCOMMAND / FORBIDDEN) and
        // parks the row for the farmer instead of retrying it for ever.
        ["ShramSafal.LogVersion.Conflict"] = new(
            "The record or bill being confirmed changed after the reviewer's phone last showed it, so nothing was confirmed.",
            "Two producers, and despite the name one of them is a bill. VerifyLogHandler.cs:188-192: "
            + "an owner confirmation that names the version it reviewed (ExpectedLogVersion) and "
            + "that version is no longer the log's ContentVersion; a phone that sends no version "
            + "never reaches it. ApproveCostEntryHandler.cs:121-123: a bill approval whose "
            + "BillVersion is not the bill's ContentVersion (a re-sent approval that already made "
            + "its stamp is answered as success first). Someone edited or moved the record while "
            + "it sat on the reviewer's screen; the reviewer needs the new version, not a retry."),

        ["ShramSafal.LogContent.InvalidCommand"] = new(
            "The details document sent with a record is not in the shape or size the server accepts, so nothing was saved.",
            "CreateDailyLogHandler.cs:112 (IsAcceptableContent) and ReviseLogContentHandler.cs:80 "
            + "both check the document before anything is staged. The phone applies the same rules "
            + "before it queues, so a current phone should not reach either. The reachable case is "
            + "the size cap: ReviseLogContentHandler.cs:198, 216 and 234 re-check the document "
            + "AFTER the server carries forward the words, amounts or prices the editor's copy was "
            + "sent without, and only the cap can fail there, so an edit that fitted on the phone "
            + "no longer fits once the carried content is added. The server log line names which "
            + "rule failed."),

        ["ShramSafal.LogContent.Conflict"] = new(
            "An edit to a record's details lost the race for the record's next version every time the server tried to apply it.",
            "One call site: ReviseLogContentHandler.cs:94-99, after MaxAttempts (3) re-applications "
            + "each found that another edit to the same record had landed first. It takes three "
            + "other writes to one record inside the time one edit is saved, so it points at "
            + "several devices or a replaying queue editing the same record at once, not at the "
            + "edit itself. Nothing was saved."),

        ["ShramSafal.LogContentPrices.Conflict"] = new(
            "An edit changed a price on a saved record, and the editor neither made the record nor reviews money.",
            "EditMoney.cs:132. MayChangePricesAsync (EditMoney.cs:286) passes only for the log's own "
            + "operator, or for a member who holds FarmAuthority.ReviewMoney and from whom the "
            + "record's money is not hidden. Anyone else is refused only for a REAL price change: "
            + "the edit must differ in price from the current version and also from the version "
            + "the editor saw (or that version cannot be found); otherwise the edit simply takes "
            + "the current prices. The phone shows such a person the prices read-only, so this is "
            + "a backstop: look for an authority switched off while the edit was queued, or a "
            + "client that let a price be typed."),

        ["ShramSafal.LogDateInFuture.InvalidCommand"] = new(
            "The record names a day that has not happened yet on the farm's India calendar.",
            "Two handlers with DIFFERENT limits. CreateDailyLogHandler.cs:318 refuses only a day "
            + "after the farm's TOMORROW (LogDayRule.IsAfterFarmTomorrow): one day of slack on "
            + "purpose, because installed phones date a save by their own clock. It sits after the "
            + "idempotency return, so a resend of a record already stored is still answered as "
            + "saved. MoveDailyLogHandler.cs:152 refuses a chosen day after the farm's TODAY. On "
            + "create this is nearly always a phone whose date is set ahead; on move it is a "
            + "future day picked in the day chooser."),

        ["ShramSafal.LogMove.Conflict"] = new(
            "A move of a record to another day or plot was made from an older version than the one the server holds.",
            "MoveDailyLogHandler.cs:206, `command.BaseVersion < log.ContentVersion`. The record was "
            + "changed after this phone last pulled it; an offline move queued behind another "
            + "device's edit is the usual shape. The check runs AFTER the already-there shortcut "
            + "(line 200), so a move to where the record already sits succeeds even from a stale "
            + "version. Nothing was changed."),

        ["ShramSafal.LogMoveNoCropCycle.InvalidCommand"] = new(
            "A record was being placed on a single plot on a day that no crop season on that plot covers.",
            "MoveDailyLogHandler.cs:189-195: the target is exactly one plot and CycleCoveringAsync "
            + "(line 455) finds no cycle on it with StartDate <= day and EndDate null or >= day. "
            + "It applies to a day-only move too, because the record's existing single plot is "
            + "re-checked against the new day; whole-farm and multi-plot targets skip it. Usual "
            + "shape: the chosen day is before the season on that plot began or after it was "
            + "closed. Compare the day against that plot's cycle dates."),

        ["ShramSafal.LogMoveAttendance.Conflict"] = new(
            "A record cannot move to another day because an attendance ruling already names a person on it.",
            "MoveDailyLogHandler.cs:284-297, reached only when the DAY changes; a place-only move is "
            + "never stopped here. For each worker named on the record's labour rows, either an "
            + "attendance mark exists for that worker on the record's CURRENT day (line 284), or "
            + "the worker is marked Absent on the TARGET day (line 293). A present mark on the "
            + "target day does not block. Compare the record's named workers against the "
            + "attendance marks of both days."),

        ["ShramSafal.LogMoveJobCard.Conflict"] = new(
            "A record cannot be moved because a job card is tied to it or to its money.",
            "Two checks in MoveDailyLogHandler. Lines 216-222: any job card linked to the log whose "
            + "status is not Cancelled. Lines 256-259: one of the money entries made from the "
            + "record's lines carries a JobCardId, meaning it is a card's payout. Nothing the "
            + "sender can change clears it (a verified or paid card is never cancelled), so this "
            + "is a standing limit of the record, not a fault to chase."),

        ["ShramSafal.LogMoveMoneyShared.Conflict"] = new(
            "A record cannot be moved because its money was already shared out across plots.",
            "MoveDailyLogHandler.cs:262-265: GetDayLedgerBySourceCostEntryIdAsync finds a day ledger "
            + "for one of the money entries made from the record's lines, meaning that entry went "
            + "through allocate-global-expense. No command removes an allocation, so the record "
            + "stays where it is; nothing was changed."),

        ["ShramSafal.LogMoveMoneyNotFound.Conflict"] = new(
            "A record cannot be moved because a line of it states an amount and the matching money entry is not on the server.",
            "MoveDailyLogHandler.cs:242-251: a line the record's create-time details priced has no "
            + "cost entry under its derived id on the record's farm. Three shapes: the money was "
            + "saved by an older app with random ids, it is still queued on a phone, or its push "
            + "was refused. Check the sync queue of the phone that made the record before "
            + "anything else. This is the one code whose Description is rewritten per request "
            + "(the missing ids are appended), which is why descriptions are never recorded."),

        ["ShramSafal.LogMoveDetailsNotHeld.Conflict"] = new(
            "A record cannot be moved because the server never held its details as they were when it was created.",
            "MoveDailyLogHandler.cs:231-234, `!lines.HeldFromCreate` from RecordFirstMoney.OfAsync. "
            + "Without the create-time details the server cannot tell which lines made money, so "
            + "it cannot show the money moving with the record and refuses whole. The record was "
            + "saved by app 1.0.15 to 1.0.17, or its create arrived without its details. No phone "
            + "can unlock it; it is a property of when the record was made."),

        ["ShramSafal.RecordedBeforeConsent"] = new(
            "A voice clip sent for cloud keeping says it was recorded before the current cloud-save consent began.",
            "One call site: PersistVoiceClipRetainedHandler.cs:87-92, after the consent gate itself "
            + "has passed. The consent ledger shows when the CURRENT continuous grant began and the "
            + "clip's client-declared recordedAt is earlier. Usual shape: clips recorded while the "
            + "toggle was off (or before it was turned off and on again) and uploaded once it was "
            + "on. The phone is meant to filter these first, so a row here means that filter "
            + "missed, or the phone's clock runs behind. When the ledger cannot show a start the "
            + "check is skipped."),

        ["ShramSafal.PlotScope.Forbidden"] = new(
            "The work names a plot outside the plots this member's seat on the farm covers.",
            "Only a seat limited to CHOSEN plots can get this (FarmReadGate scope with PlotIds set); "
            + "every other seat passes. Producers: PlotScopeGate.cs:47 (a named plot not among "
            + "his) and :104 (a crop season on another farm or on a plot not his), called from "
            + "about two dozen write handlers; PushSyncBatchHandler.cs:4597 (a change to an "
            + "existing record that lies outside his plots) and :4686 (a new mutation naming such "
            + "a plot); MoveDailyLogHandler.cs:141 (a move that reaches a plot not his). Usual "
            + "shape: work queued offline on a plot that the owner has since taken out of the "
            + "member's plots. Read the member's chosen plots on the farm first; the push keeps "
            + "the refused change for the owner."),

        ["ShramSafal.ReadNotAllowed"] = new(
            "The caller is on the farm but may not read this particular information.",
            "A READ refusal with four producers. GetFieldOperatorsHandler.cs:72-76: an own-records "
            + "seat asking for the crew list while holding neither the take-attendance nor the "
            + "confirm-records authority. GetLogOriginalVoiceHandler.cs:113: no role on the "
            + "record's farm at all; :119: the record's chosen audience leaves the caller out; "
            + ":133: RecordWordsGate says this caller may not hear the record's words (not the "
            + "speaker and no confirm-records authority). Check which endpoint answered, then the "
            + "caller's authorities on that farm."),

        ["ShramSafal.ScheduleChangedElsewhere"] = new(
            "The schedule choice this request acts on is no longer one the plot-season follows.",
            "Three producers. FollowedScheduleChoice.cs:39-41: an abandon or complete names a "
            + "subscription that belongs to this plot-season and is no longer Active. "
            + "MigrateScheduleHandler.cs:130-133: a switch names the schedule it switches FROM and "
            + "that one is not among the Active ones. MigrateScheduleHandler.cs:271: the save "
            + "itself lost the place to a rival write. In all three another phone, or an offline "
            + "action that synced first, already changed the plot's schedules; nothing was "
            + "written and the phone needs a fresh pull."),

        // ── ShramSafal — Schedules: following, copying and making one ────────
        ["ShramSafal.ScheduleChoiceNeeded"] = new(
            "The plot-season follows several schedules and the request did not say which one it means.",
            "FollowedScheduleChoice.cs:45-49 (an abandon or complete with no subscriptionId while "
            + "more than one subscription is Active) and MigrateScheduleHandler.cs:138-144 (a "
            + "switch that names no schedule to switch from, same condition). Phones built before "
            + "a plot-season could follow several never name one, so this is an older app acting "
            + "on a plot-season that a newer app gave a second schedule. Nothing was written; the "
            + "server never picks one arbitrarily."),

        ["ShramSafal.ScheduleCopy.Conflict"] = new(
            "A copy of this schedule is already kept, so a second one was not made.",
            "TrySaveNewScheduleAsync answered CopyExists at the save: CloneScheduleTemplateHandler.cs:159, "
            + "CreateOwnScheduleHandler.cs:123, EditScheduleTemplateHandler.cs:168. A unique index "
            + "refused the row: one copy per source and version, and one own copy of a source per "
            + "PERSON whichever of his farms is named. So besides a second tap on copy, a person "
            + "copying the same schedule for a second farm lands here. The first copy is intact."),

        ["ShramSafal.ScheduleCropNotOnFarm"] = new(
            "The schedule is for a crop this farm has no season of.",
            "ScheduleTemplateWriteGate.FarmGrowsAsync (ScheduleTemplateWriteGate.cs:101) is false, "
            + "returned from CreateOwnScheduleHandler.cs:85-87 (making the farm's own schedule) "
            + "and ScheduleTemplateWriteGate.cs:93 (copying a checked schedule into the farm's "
            + "own). Two ways to fail: the crop key is not a crop the library knows at all, or no "
            + "crop cycle on the farm, past ones included, has the same crop code. The comparison "
            + "is on the derived crop code, so check how the farm's cycle names its crop before "
            + "concluding the farm does not grow it."),

        ["ShramSafal.ScheduleIdTaken.Conflict"] = new(
            "The id the phone made for a new schedule is already used by a stored schedule.",
            "Two places in each of CloneScheduleTemplateHandler, CreateOwnScheduleHandler and "
            + "EditScheduleTemplateHandler. The pre-check (Clone :104, CreateOwn :80, Edit :75) "
            + "refuses whenever any row has the id, and it does NOT tell a re-send of this "
            + "request's own earlier success from someone else's row. The save branch (Clone "
            + ":165, CreateOwn :130, Edit :174) fires when a rival took the id between check and "
            + "save and ScheduleReplay.IsSameRequest says the stored row is not this request. "
            + "First thing to check: whether the schedule with that id is in fact the sender's "
            + "own, saved by an earlier attempt whose answer the phone never received."),

        ["ShramSafal.ScheduleLimitReached"] = new(
            "The plot-season already follows the most outside schedules it may, which is three.",
            "ScheduleSlots.MaxOutsideSchedulesPerPlot = 3. AdoptScheduleHandler.cs:183-191 and "
            + "MigrateScheduleHandler.cs:164-174 count the Active subscriptions of outside origin "
            + "on the plot-season (a row with no slot still counts) and refuse a fourth. "
            + "AdoptScheduleHandler.cs:207-209 is the second route: two phones raced for the last "
            + "free place and this one lost twice. One of the followed schedules has to be ended "
            + "before another can be followed."),

        ["ShramSafal.ScheduleNotChecked"] = new(
            "The schedule has not passed ShramSafal's check, so it cannot be followed or copied yet.",
            "Two producers. ScheduleLibrary.ChooseAsync (ScheduleLibrary.cs:241-253), on adopt and "
            + "switch: an outside schedule whose check state is not Checked, that is neither a "
            + "bridged carry-over nor a sample still open for its crop. A sample (a built-in, or a "
            + "library row storing no days) stops being open once its crop has a Checked outside "
            + "schedule, so a schedule that could be followed last week can be refused today. "
            + "ScheduleTemplateWriteGate.cs:82-90, on copying into the farm's own: the source is "
            + "not a Public row with stored days, or its check state is not Checked. Read the "
            + "schedule's check state, then whether its crop gained a checked schedule."),

        ["ShramSafal.OwnScheduleEmpty"] = new(
            "The farm's own schedule has no works stored in it yet, so there is nothing to follow.",
            "ScheduleLibrary.cs:235-237, on adopt and switch: the chosen schedule is the farm's own "
            + "and its row stores no days (HasStoredDays false). The schedule was made and then "
            + "followed before any work was added to it. Refused rather than followed, because "
            + "following it would need invented days. The phone should send the person to add "
            + "works first."),

        ["ShramSafal.OwnScheduleLimitReached"] = new(
            "The plot-season already follows one schedule of the farm's own, which is the most it may.",
            "ScheduleSlots.MaxOwnSchedulesPerPlot = 1. Same counting as ScheduleLimitReached "
            + "(AdoptScheduleHandler.cs:183-191 and :207-209, MigrateScheduleHandler.cs:164-174), "
            + "for a schedule whose origin is Own. Two codes instead of one on purpose: the phone "
            + "keeps only the tail after the last dot, so a suffix could not say which limit was "
            + "hit. The own schedule already followed has to be ended, or switched from, first."),

        ["ShramSafal.OwnScheduleNotOpenYet"] = new(
            "The schedule is filed as a farm's own but has no owner on its row, so it cannot be followed.",
            "One call site remains: ScheduleLibrary.cs:227-229, on adopt and switch, when the chosen "
            + "schedule classifies as Own and its row's OwnerUserId is null (a Team row nobody "
            + "owns). Every other own schedule has been followable since the own branch opened, "
            + "or answers ShramSafal.OwnScheduleEmpty. A current row here means an ownerless "
            + "Team schedule row exists, which is a data question, not something the farmer "
            + "did. Shipped phones may also still hold older parked rows carrying it."),

        // Moving one step of a followed schedule to another day (plan CR-2d D13: written in plain words; where
        // each is raised is cited in the commit that added them).
        ["ShramSafal.ScheduleStepMoveInactive.InvalidCommand"] = new(
            "A step of a schedule could not be moved to another day because that schedule is no longer followed on this plot.",
            "The farm stopped following the schedule on that plot, switched it for another, or the schedule "
            + "ran to its end, while the step was still showing on someone's phone. Nothing was moved."),

        ["ShramSafal.ScheduleStepNotInSchedule.InvalidCommand"] = new(
            "The step named is not one this schedule asks for on that day, so it could not be moved.",
            "The schedule's days are worked out again from its start day every time. If the start day or the "
            + "schedule itself changed after the screen was loaded, the step is no longer on the day the phone "
            + "named. The same answer is given when the person cannot read that schedule at all. Nothing was moved."),

        ["ShramSafal.ScheduleStepMoveDate.InvalidCommand"] = new(
            "A step was being moved to a day that has already passed.",
            "The new day is earlier than today on the farm's calendar, as the server counts it. Usually a "
            + "screen left open past midnight, or a phone whose date is behind the real date. Nothing was moved."),

        ["ShramSafal.ScheduleStepMoveTooFar.InvalidCommand"] = new(
            "A step was being moved too far ahead: more than 90 days past today, or past the step's own day when that is later.",
            "The limit is there so a step cannot be pushed away for ever. Usually a day picked by mistake, "
            + "such as the wrong month or year. Nothing was moved."),

        ["ShramSafal.ScheduleStepPostponeLimit.InvalidCommand"] = new(
            "This step has already been postponed twice, and a third postponement is not allowed.",
            "The count is the step's own earlier moves. After two, the farmer is asked to record the work or "
            + "look at it in the schedule instead. A third attempt usually comes from an older app, or from a "
            + "second phone that had not caught up with the earlier moves. Nothing was moved."),

        // ── ShramSafal — Planned work and reminders ──────────────────────────
        ["ShramSafal.PlannedWorkNotFound"] = new(
            "The planned work this request names is not one this person can act on in this farm.",
            "PlannedWorkDoor.OpenAsync. Lines 58-61: no row with that id, or the row belongs to "
            + "another farm than the one the request names. Lines 64-71: the row exists and the "
            + "caller's seat sees none of its plots, or it was made from a record the caller may "
            + "not see. All three answer alike on purpose, so one cannot be told from another "
            + "from outside. Usual shapes: a task queued offline whose create never landed, or a "
            + "member whose plots or record access changed after the task reached his phone. A "
            + "seat that reads nothing of the farm gets ShramSafal.Forbidden instead."),

        ["ShramSafal.PlannedWork.InvalidCommand"] = new(
            "A planned-work request was missing a required part or had a shape the record forbids.",
            "Thirteen sites in PlannedWorkHandlers.cs, in four kinds. Empty ids or a missing caller "
            + "or details at the top of every step (:30, :110, :185, :229, :294, :437). A create "
            + "whose id already belongs to a task of another farm or another maker (:45-49; the "
            + "same maker's re-send is answered as success). A create whose recorded-on day is "
            + "more than two days from the server's today (:68, PlannedWorkDoor.cs:40). And the "
            + "domain object refusing the shape with ArgumentException on create, edit, cancel or "
            + "reopen (:86, :159, :254, :462), which includes a reopen sent without a reason. On "
            + "complete: an empty, repeated or too many linked log ids (:301-305). Read which "
            + "step answered; a phone clock days off shows up as the recorded-on case."),

        ["ShramSafal.PlannedWorkAssigneeNotMember.InvalidCommand"] = new(
            "The person the work is being given to is not an active member of this farm.",
            "PlannedWorkDoor.cs:103-108: the assignee is someone other than the sender and "
            + "FarmAccessPolicy.MayRead is false for his access on the farm. He was removed, left, "
            + "or never completed joining, after the sender's phone last refreshed its list of "
            + "people. Read the assignee's membership row and its status on that farm."),

        ["ShramSafal.PlannedWorkAssigneeOutsidePlots.InvalidCommand"] = new(
            "The person the work is being given to does not cover every plot the work names.",
            "PlannedWorkDoor.cs:111-113: the assignee's seat is limited to chosen plots "
            + "(CoveredPlotIds set) and at least one plot of the work is not among them. A seat "
            + "with no plot limit never fails here. Either the work names a plot too many, or the "
            + "assignee's plots were narrowed after the sender's phone last refreshed. Compare "
            + "the work's plots with the assignee's chosen plots."),

        ["ShramSafal.PlannedWorkState.InvalidCommand"] = new(
            "The planned work was changed first, so this step no longer applies to it.",
            "Declared with kind Conflict although the code's tail is InvalidCommand (the tail is "
            + "what makes phones park it). Producers in PlannedWorkHandlers.cs: an edit of a "
            + "closed task (:125), an edit that would take off a plot already done (:150), a seen "
            + "or accept on a closed task (:207), a cancel of a done task (:261), a complete of a "
            + "cancelled task (:324) or one the domain reports closed (:416), a reopen of a task "
            + "that is not Done (:467). PlannedWorkDoor.cs:158-160 adds the lost save race. "
            + "Nearly always two people, or one person on two phones, acting on the same task; "
            + "the earlier action stands."),

        ["ShramSafal.PlannedWorkPlots.InvalidCommand"] = new(
            "The plots named when marking planned work done are not plots that work still has open.",
            "PlannedWorkHandlers.cs:337-342: a plot id is empty, repeated, or not one of the work's "
            + "live plots, or no plot was named while some are still Pending. Line 407-409: the "
            + "domain's Complete refused the plots with ArgumentException. A plot of another farm "
            + "and a made-up plot get this same answer. Usual shape: the task was edited to other "
            + "plots after the sender's phone last pulled it."),

        ["ShramSafal.PlannedWorkLog.InvalidCommand"] = new(
            "Handed-out work was marked done without a record made on the plots it was done on.",
            "Applies only to work given to someone, never to a reminder (`!work.IsReminder`). "
            + "PlannedWorkHandlers.cs:346-348: no record id was sent at all. Line 375-377: a "
            + "record was sent that stands on none of the plots this step is about. Line 397-399: "
            + "one of the named plots has no record on it. A record that is on another farm or "
            + "hidden from the sender answers ShramSafal.DailyLogNotFound instead. Check that the "
            + "day's record was saved on the same plots the work names."),

        // The owner's reminder settings (plan CR-2d D13: written in plain words; where each is raised is cited in
        // the commit that added them).
        ["ShramSafal.ReminderSettings.Forbidden"] = new(
            "This person may not see or change the farm's reminder settings.",
            "Only the farm's primary owner, or a member he has given the right to arrange reminders, may open "
            + "them. A worker, a member with other rights only, or a member whose place on the farm is paused "
            + "is refused. Usually the right was never given, or was taken away after the screen was loaded."),

        ["ShramSafal.ReminderSettings.InvalidCommand"] = new(
            "A reminder setting was sent with nothing chosen, or with a choice that kind of reminder does not offer.",
            "Each kind of reminder (from records, from the farm's own planning, from a schedule) has its own "
            + "list of choices. Usually the app and the server disagree on that list, for example when they "
            + "are on different versions, or the setting was sent from outside the app. Marking a person "
            + "without naming one gets the same answer. Nothing was changed."),

        ["ShramSafal.ReminderAlwaysShowNotMember.InvalidCommand"] = new(
            "The person being marked, so that everyone on the plot sees his reminders, is not an active member of this farm.",
            "Usually he left the farm, or was removed from it, after the list of people was loaded on the "
            + "phone. A person from another farm is refused the same way. Nothing was changed."),

        ["ShramSafal.ReminderSettingsState.InvalidCommand"] = new(
            "The reminder settings were changed by someone else at the same moment, so this change was not kept.",
            "Two people, or one person on two phones, changed the reminder settings or marked the same person "
            + "at the same time. The first change stands and nothing of the second was kept. Load the "
            + "settings again and repeat the change if it is still wanted."),

        // ── ShramSafal — Pictures (a person's own, a schedule's, a logo) ─────
        // Plan CR-2d D13: written in plain words; where each is raised is cited in the commit that added them.
        ["ShramSafal.PictureNotFound"] = new(
            "The picture asked for could not be shown to this person.",
            "A picture this person may not see gets exactly the same answer as one that does not exist, so "
            + "nobody can find out whose pictures exist. Otherwise the picture was removed, or its stored "
            + "file could not be opened."),

        ["ShramSafal.Picture.Empty"] = new(
            "A picture was sent with no file in it, so nothing was saved.",
            "The upload arrived empty. The app's picture chooser sends the picture it has just made smaller, "
            + "so this usually points to an upload that did not come from the app."),

        ["ShramSafal.Picture.TooLarge"] = new(
            "The picture is larger than 512 KB, so it was not saved.",
            "The app's picture chooser makes a picture smaller, to at most 512 KB, before sending it, so this "
            + "usually means the file did not come through it."),

        ["ShramSafal.Picture.UnsupportedType"] = new(
            "The file is not a JPEG, PNG or WebP picture, judged from the file itself and not from its name, so it was not saved.",
            "The app's picture chooser sends every picture as a JPEG it has just made, so this usually means "
            + "a different kind of file, or a damaged one, was sent from outside the app."),

        ["ShramSafal.Picture.Forbidden"] = new(
            "This person may not set or remove this picture.",
            "A schedule's picture may be set only by the person the schedule belongs to: a co-owner, a "
            + "mukadam, or a worker who typed a version of it is refused, and no one may set one on an outside "
            + "schedule. The logo of an outside schedule may be set only by ShramSafal staff who check "
            + "schedules, and only on its first version. A person's own picture is always his own, so this "
            + "is not seen there."),

        // ── ShramSafal — Who may see one record (record audience) ────────────
        ["ShramSafal.RecordAudience.Forbidden"] = new(
            "A change was sent to a record that the sender is no longer among the people allowed to see.",
            "The record's audience was narrowed by the farm's holder and leaves the sender out. "
            + "About twenty producers, all the same guard (RecordAudienceGate / RecordAudienceRule "
            + "MaySee is false): PushSyncBatchHandler.cs:4606-4616 for any queued change to an "
            + "existing record, and the REST doors for confirm (VerifyLogHandler.cs:85), add "
            + "task, attachments, cost approve and correct, allocate, labour attach and correct, "
            + "job-card complete and verify, compliance acknowledge and resolve. One odd case: "
            + "CreateDailyLogHandler.cs:262-273 answers it to a RE-SENT create whose stored "
            + "record is now kept from the sender. Usual shape: an edit queued offline before "
            + "the audience changed. Nothing was applied; the phone keeps the change."),

        ["ShramSafal.RecordAudienceHolder.Forbidden"] = new(
            "Someone other than the farm's primary account holder tried to choose who sees a record.",
            "SetRecordAudienceHandler.cs:75-79: GetFarmAccessForUserAsync for the sender is not "
            + "`{ IsRegistrant: true }`. The test is the farm's REGISTRANT, not the PrimaryOwner "
            + "role, so a second owner-tier member is refused here too. A current phone only "
            + "offers the control to the registrant, so look for a stale client or a farm whose "
            + "registrant is not who the team assumes."),

        ["ShramSafal.RecordAudienceMember.Forbidden"] = new(
            "One of the people chosen to see a record holds no active seat on that record's farm.",
            "SetRecordAudienceHandler.cs:83-89: FarmAccessPolicy.MayRead is false for a chosen user "
            + "on the record's own farm. Checked after the holder check, so the sender is the "
            + "registrant. Usual shape: a member who was removed or left after the sender's "
            + "phone last refreshed its people list; the whole request is refused, not just "
            + "that one person."),

        ["ShramSafal.RecordAudienceState.InvalidCommand"] = new(
            "Who sees this record cannot be chosen separately, because it follows another record.",
            "One call site: SetRecordAudienceHandler.cs:93-96, for a money entry that is a job "
            + "card's payout (IsJobCardPayout). Its audience follows its job card, so no request "
            + "can set it here. The phone offered a control it should not have for this entry."),

        // ── ShramSafal — Attendance and labour corrections ───────────────────
        ["ShramSafal.AttendanceFutureDate.InvalidCommand"] = new(
            "An attendance mark was sent for a day that has not happened yet on the farm's India calendar.",
            "RecordAttendanceMarkHandler.cs:64, `command.WorkDate > FarmLocalDay.From(now)`. The "
            + "server's clock in India time decides today, never the phone and never UTC, and "
            + "unlike creating a record there is NO one-day slack. Usual shape: a phone whose "
            + "date is set ahead, or a mark made just after midnight on a phone clock running "
            + "fast. Past days are never refused here."),

        ["ShramSafal.LabourDoorLog.InvalidCommand"] = new(
            "The record was saved at the attendance door and holds labour only, so this change does not apply to it.",
            "LogEditGate.cs:58, `log.WasCapturedAtLabourDoor`, the last check of the shared gate "
            + "(membership, entitlement and who-may-edit all passed first). The gate serves two "
            + "handlers, so the code reaches the wire from an edit of the record's details "
            + "(ReviseLogContentHandler.cs:140) AND from a move of the record "
            + "(MoveDailyLogHandler.cs:123), although its wording speaks only of details. The "
            + "phone offered an edit or a move on an attendance-door record; that is the thing "
            + "to check."),

        ["ShramSafal.LabourCorrection.Conflict"] = new(
            "A correction to a work entry's worker count or hours was made against values the entry no longer holds.",
            "CorrectLabourHandler.cs:233-238: the request carries what the reviewer saw (Seen) and "
            + "IsStale finds a section he is correcting no longer matches it. Only the sections "
            + "being corrected are compared, and a request without Seen never reaches the check. "
            + "A replay of a correction already applied is answered as success just above. Two "
            + "people corrected the same entry, or one phone corrected from a stale copy; the "
            + "newer correction stands and nothing was written."),

        ["ShramSafal.Attribution.ExceedsHeadcount"] = new(
            "Naming one more person on a work entry would name more people than the entry says worked.",
            "AttachFieldOperatorHandler.cs:136-140: the person is not already on the work and the "
            + "names already attached plus one exceed the entry's stated headcount. "
            + "CorrectLabourHandler.cs:276-284: a correction that adds names exceeds the "
            + "headcount as it will stand after that same correction's own count section. The "
            + "count is read and never raised to fit the names. REST only, never a sync "
            + "mutation. Check the entry's stated count: the usual cause is a count spoken or "
            + "typed lower than the crew that is now being named."),

        // ── ShramSafal — Money entries, bills and the price list ─────────────
        ["ShramSafal.CostEntry.Conflict"] = new(
            "The id sent for a new money entry is already held by an entry of another farm or another person.",
            "A money entry's id is derived on the phone from its source, so the same source re-sends "
            + "the same id. AddCostEntryHandler.cs:103-110: a stored entry has the id and its farm "
            + "or its creator differs from the request's (same farm and same person is answered "
            + "with the stored entry as success). PushSyncBatchHandler.cs:976-982: the insert hit "
            + "the primary key because the stored row was invisible to this farm's scope; the "
            + "first such clash is answered with a recheck code and only the second with this "
            + "one. Usual shape: two people on one farm entering money from the same bill line "
            + "or record line. Nothing was stored twice."),

        ["ShramSafal.BillPrice.Conflict"] = new(
            "A price change was sent for a bill that has been approved, by someone who is not the farm's main owner.",
            "CorrectCostEntryHandler.cs:85-91: the bill has at least one approval stamp (any "
            + "version's stamp counts, they are append-only) and the corrector is not the farm's "
            + "primary account holder. Asked after the authority gates, so the sender is someone "
            + "otherwise allowed to correct money. Usual shape: a correction queued before the "
            + "bill was approved, or a phone that had not yet pulled the approval. Nothing was "
            + "changed."),

        ["ShramSafal.PriceList.Forbidden"] = new(
            "Someone other than ShramSafal's platform admin tried to change the shared price list.",
            "SetPriceConfigVersionHandler.cs:41-43: adminResolver.IsPlatformOwnerAsync is false for "
            + "the sender. The price list is one list for every farm, and the rule sits in the "
            + "handler so REST and push obey it alike. No farmer role can pass it, an owner "
            + "included, so a row here means a phone still offers or still has queued a "
            + "price-list write from before the rule; it is not a membership problem."),

        // ── ShramSafal — Privacy, voice archive, workers, plots per person ───
        ["ShramSafal.ErasureRequest.NotFound"] = new(
            "No erasure request with this id belongs to the person trying to cancel it.",
            "CancelErasureHandler.cs:47-51: no request has the id, or the caller is neither the one "
            + "who asked for it nor the person it is about. Both answer alike on purpose. Usual "
            + "shape: a cancel sent from a different account than the one that made the request, "
            + "or an id the phone kept from an earlier sign-in."),

        ["ShramSafal.ErasureRequest.AlreadyStarted"] = new(
            "The erasure has already begun or finished, so the request can no longer be cancelled.",
            "CancelErasureHandler.cs:59-61: the request is no longer waiting (`!request.IsWaiting`); "
            + "a request already Cancelled is answered as success before this. Lines 65-68: the "
            + "guarded update lost to the erasure worker between the read and the write. The "
            + "cancel came after the waiting period ended. This is final by design; there is "
            + "nothing to retry."),

        ["ShramSafal.RetainedClipIdTaken"] = new(
            "The id sent for a voice clip to keep is already held by a clip of another account.",
            "PersistVoiceClipRetainedHandler.cs:135-138 catches RetainedClipIdConflictException, "
            + "thrown at S3RetainedBlobStore.cs:150-157 when a row with that clip id exists under "
            + "a different user. The phone mints clip ids, so all accounts share one id space; "
            + "the same id from the same account is a no-op success. Usual shape: one phone used "
            + "by two accounts, re-sending clips recorded under the earlier sign-in. Nothing was "
            + "stored for this caller."),

        ["ShramSafal.FieldOperatorNotFound"] = new(
            "The worker record this request names is not a record of this farm.",
            "WorkerIdentityService.RecordOnFarmAsync (WorkerIdentityService.cs:979-982) returns null "
            + "when no worker record has the id OR its OriginatingFarmId is not the farm in the "
            + "request, so a real worker of another farm reads as missing. Returned from "
            + "ManagedRecordAsync (:994) and OwnerRecordAsync (:1006), which a dozen "
            + "worker-identity steps go through after their permission check, and from :267. "
            + "Usual shape: a worker id carried over after switching farms on a multi-farm "
            + "login."),

        ["ShramSafal.MembershipPlot.InvalidCommand"] = new(
            "One of the plots chosen for a member is not a plot of this farm.",
            "ManageMembershipHandler.cs:205-213: the plots chosen for the member's seat are checked "
            + "against GetPlotsByFarmIdAsync for the farm and at least one is not among them. A "
            + "plot of another farm and a made-up id answer alike. Usual shape: a plot removed "
            + "from the farm after the owner's phone last refreshed, or plot ids left over from "
            + "another farm on a multi-farm login."),

        // ── Test app codes joined 10 Dec: farmer experiments ──────────────────
        // The 28 catalogue codes the test app added while the control room was apart, each read
        // off its producers when the two joined (2026-12-10). The experiment codes keep the tail
        // rule of ShramSafalErrors.cs:367-369: CONFLICT / FORBIDDEN / INVALIDCOMMAND are parked
        // on the phone with their words; NOTFOUND waits and is sent again.
        ["ShramSafal.Experiment.NotFound"] = new(
            "The experiment this change or request names is not one the server can read for the caller.",
            "ExperimentHandlers.cs:472-477 (ExperimentDoor.LoadAsync) and :487-491 "
            + "(LoadObservationAsync): no experiment with the id in the store, asked before any "
            + "gate, so every experiment handler except create can answer it. On /sync/push, "
            + "EstablishExperimentScopeAsync (PushSyncBatchHandler.cs:4423-4425) first reads the "
            + "experiment under the user scope to find its farm; its comment says another farm's "
            + "experiment reads as nothing there. FisEndpoints.cs:215-219: the /fis/observation "
            + "route, when the experiment is missing or its farm is not the farm in the body. "
            + "Usual shape: a change that reached the server before the experiment.create it "
            + "depends on; the phone keeps it and sends it again."),

        ["ShramSafal.Experiment.Conflict"] = new(
            "An experiment change reused an id the server already holds for a different change, so nothing was saved.",
            "Every producer is an id already taken by something else; the same change sent again "
            + "is answered as saved before any of these. ExperimentHandlers.cs:62-67: an "
            + "experiment.create whose id is held by an experiment of another farm, plot or "
            + "creator. :189-193 and :233-237: a plan change or objective whose version id is a "
            + "version of another kind. :281-285: an observation id held by another experiment or "
            + "another person. Experiment.cs:115-121: a confirm whose version id is not a confirm "
            + "version; :123-126: a confirm of an experiment that already has its version 1 or is "
            + "no longer an idea; :159-163: a new version whose id is a version of another kind. "
            + "ExperimentObservationReading.cs:67-72: a structured reading for an observation that "
            + "already has a reading under another id (experiment.observation.structure). Compare "
            + "the refused id with the stored row that holds it."),

        ["ShramSafal.ExperimentNotRunning.Conflict"] = new(
            "The experiment does not take this change in its present state: it is not confirmed yet, or it is already finished or stopped.",
            "Experiment.cs:170-173: a plan change or objective (NewVersion) when the status is not "
            + "Running. Experiment.cs:210-213: a close when the status is not Running (the same "
            + "close id again is answered as saved first). ExperimentObservation.cs:70-73: an "
            + "observation when the status is not Running, which includes one not confirmed yet. "
            + "ExperimentAnswer.cs:53-56: a creation-deck answer when the experiment is Done or "
            + "Stopped. ExperimentHandlers.cs:196-199 and :240-243: a plan change or objective on "
            + "an experiment with no version at all. All of these point at a phone whose copy of "
            + "the experiment's status is behind the server's: closed elsewhere, or its confirm "
            + "not yet arrived. ExperimentLogFeedWorker.cs:371 also calls "
            + "ExperimentObservation.Record, but a refusal there is thrown (:415-416), never "
            + "answered with this code."),

        ["ShramSafal.ExperimentVersionStale.Conflict"] = new(
            "A plan change or new objective was made on an older version of the experiment than the one the server holds.",
            "One check: Experiment.cs:175-178, `baseVersionNo != CurrentVersionNo` in NewVersion, "
            + "reached from experiment.plan.update and experiment.objective.add through "
            + "ExperimentHandlers.cs:514. It runs after the replay check (the same version id "
            + "again is answered as saved) and after the running check. Another plan change or "
            + "objective landed first, from another phone or an earlier queued change; the sender "
            + "needs the current version, not a retry. Nothing was saved."),

        ["ShramSafal.ExperimentStartNotAllowed.Forbidden"] = new(
            "The person may not start an experiment on this farm.",
            "ExperimentWriteGate.cs:74-78, the Start branch: the caller is not the farm's "
            + "registrant, not a primary or secondary owner, and his seat does not have "
            + "MayStartExperiments switched on. Asked only after his standing on the farm and his "
            + "cover of the plot have passed. Reached from experiment.create "
            + "(ExperimentHandlers.cs:56), experiment.answer.save (:98) and experiment.confirm "
            + "(:133), and from /fis/questions (FisEndpoints.cs:84) and /fis/draft (:150, while "
            + "the experiment is not on the server yet). The pull gives the phone the same rule "
            + "(ExperimentWriteGate.MayStart, :91-93), so check whether the seat changed after "
            + "the phone last pulled."),

        ["ShramSafal.ExperimentObservation.NotFound"] = new(
            "The experiment observation this change names is not on the server, or not under the experiment named with it.",
            "ExperimentHandlers.cs:493-497 (LoadObservationAsync): no observation with the id, or "
            + "it belongs to another experiment, asked after the experiment itself was found and "
            + "before any gate. It serves experiment.observation.structure and "
            + "experiment.observation.review. CreateAttachmentHandler.cs:159-167: a photo linked "
            + "to an experimentobservation that GetObservationPlacesAsync does not find (also "
            + "when no experiment store is wired). Usual shape: a structure, review or photo that "
            + "reached the server before the observation.add it depends on."),

        // ── Test app codes joined 10 Dec: farm setup and plot boundary ────────
        ["ShramSafal.FarmSetup.Conflict"] = new(
            "A farm-setup change (water source, motor, machine, power times or a plot's water) was made against a setup that has changed since.",
            "Three shapes, all in FarmSetupHandlers.cs, each after the farm, edit-farm-setup and "
            + "entitlement gates. A base revision that is not the stored one, with content that "
            + "differs from what is stored (the same content is answered as saved): :63-68 water "
            + "source, :185-190 power times, :241-246 machine, :363-368 plot water, :138-141 and "
            + ":302-305 the two removes. A named item that is not part of this farm's setup: "
            + ":50-53 and :236-239 an id held by another farm, :128-131 and :292-295 a remove of an "
            + "unknown id or another farm's, :347-355 a plot-water link to a source or motor that "
            + "is unknown, removed or another farm's. And :438-441: the save lost to another save "
            + "in the same instant (the revision is the row's concurrency token). Usual shape: two "
            + "phones editing the farm's setup, or a source removed on one phone while another "
            + "still links it. Nothing was written; the phone needs a fresh pull."),

        ["ShramSafal.PlotBoundaryPoints.InvalidCommand"] = new(
            "A plot boundary was sent with too few or too many corner points.",
            "PlotBoundaryGeometry.cs:51-54: the list is missing, or has fewer than 3 or more than "
            + "200 points. :61-65: fewer than 3 corners remain once a point that repeats the one "
            + "before it, and a last point that repeats the first, are folded together. When the "
            + "count looked fine, the second case applies: most points repeat the same position. "
            + "SetPlotBoundaryHandler.cs:43-52 maps the fault before the farm, the authority or "
            + "the plot is read. The only route is the set_plot_boundary sync mutation "
            + "(PushSyncBatchHandler.cs:4088-4125), which first refuses a sender who is not a "
            + "member of the farm. The same ring can never pass; the tail parks it."),

        ["ShramSafal.PlotBoundaryPosition.InvalidCommand"] = new(
            "A plot boundary point is not a real position on the earth.",
            "PlotBoundaryGeometry.cs:56-59 with IsRealPosition (:89-94): a point is missing, its "
            + "latitude or longitude is not a finite number or lies outside -90..90 or -180..180, "
            + "it is exactly 0,0, or its stated accuracy is negative or not finite. The code's own "
            + "note: 0,0 is what a phone with no fix reports. Checked after the point count and "
            + "before the crossing test; only route set_plot_boundary on /sync/push "
            + "(SetPlotBoundaryHandler.cs:49). Usual shape: a corner taken before the phone had a "
            + "location fix."),

        ["ShramSafal.PlotBoundaryCrosses.InvalidCommand"] = new(
            "The plot boundary's edge crosses or touches itself.",
            "PlotBoundaryGeometry.cs:67-71, CrossesItself (:130 onward) on a flat local drawing of "
            + "the ring: two edges that share no corner touch at all, or two neighbouring edges run "
            + "back over each other. The ring is open, so the last point joins the first. Only "
            + "route: set_plot_boundary on /sync/push (SetPlotBoundaryHandler.cs:50). Usual shape: "
            + "corners walked or tapped out of order, so the closing edge cuts across the plot."),

        ["ShramSafal.PlotBoundaryArea.InvalidCommand"] = new(
            "The area the server measured inside a plot boundary is below 0.01 acre or above 5000 acres.",
            "PlotBoundaryGeometry.cs:73-77: the area on a sphere, worked out by the server from the "
            + "ring (the phone's own figure is never taken), is outside MinAreaAcres and "
            + "MaxAreaAcres (:40-41). Asked last, after count, position and crossing; "
            + "SetPlotBoundaryHandler.cs:51 maps any remaining fault to this code. Only route: "
            + "set_plot_boundary on /sync/push. At the low end it means corners so close together, "
            + "or so nearly on one line, that they enclose almost nothing."),

        // ── Test app codes joined 10 Dec: changing a saved record ─────────────
        ["ShramSafal.LogEditWindow.Conflict"] = new(
            "The person who spoke a voice-saved record tried to change what he said after its 24 hours had passed.",
            "LogEditGate.cs:35-38 (EditWindowRefusal) with DailyLog.cs:836-846: the sender is the "
            + "record's operator, the record was auto-saved from voice (only those have an "
            + "EditableUntilUtc: created plus TalkEditWindow.Length, 24 hours) and the server's "
            + "clock is at or past it. Nobody else is ever stopped by it. It is the last rule of "
            + "LogEditGate.CheckAsync (:87), so it reaches the wire from an edit of the record's "
            + "details (ReviseLogContentHandler.cs:158) and from a move (MoveDailyLogHandler.cs:146). "
            + "CorrectLabourHandler.cs:235-242 asks it for a headcount or hours change, after the "
            + "replay check. A confirm-only rate revision by someone who may change marks is exempt "
            + "(ReviseLogContentHandler.cs:159-166). Usual shape: an edit made offline inside the "
            + "window that reached the server after it. The owner tier or a labour-permission "
            + "grant holder can still make the change."),

        ["ShramSafal.ProductPurposeAnswered.Conflict"] = new(
            "What a product on a record was for had already been answered differently, so the first answer was kept.",
            "RecordQuestionEventHandler.cs:422-425: the request names no CorrectsAnswerId and the "
            + "record's slot already holds an answer about the same product that says something "
            + "else (the same words, mode and chip code again are answered with the stored row). "
            + ":440-443: a correction whose CorrectsAnswerId is not the latest stored answer for "
            + "that product. Asked after every gate. Answers come from the record's speaker or a "
            + "holder of the confirm-records authority, so the usual shape is two of them "
            + "answering apart, or a correction from a phone that had not pulled the newer answer. "
            + "Nothing is replaced in silence: a correction that names the standing answer is "
            + "appended."),

        ["ShramSafal.RateConfirm.Conflict"] = new(
            "An edit adds, changes or removes a cost confirmed from the farm's rate list, and the sender may not change those.",
            "MayChangeMarksAsync (RateConfirmRevision.cs:613-629) is false: no role on the farm, "
            + "no FarmAuthority.ReviewMoney, a seat that does not cover the record's plots or does "
            + "not receive rate marks, or the record's money hidden from him. Three refusals in "
            + "ReviseLogContentHandler: :192-201 the edit adds a mark on a line that had none; "
            + ":347-353 it changes a confirmed line that his own base version held exactly as "
            + "stored (a confirmed line merely missing from his copy is kept, not refused); and "
            + ":491 through CheckMarksAsync (RateConfirmRevision.cs:505-508), a mark added, or a "
            + "stored marked line changed or removed, on the document that would be stored. "
            + "Usual shape: an edit by someone without money review, the record's maker "
            + "included, that touches a confirmed line. Nothing was saved."),

        ["ShramSafal.RateConfirmMark.InvalidCommand"] = new(
            "A cost confirmation added to a record does not hold together or does not match a rate on this farm's list.",
            "All in RateConfirmRevision.CheckMarksAsync, reached from ReviseLogContentHandler.cs:491 "
            + "after the may-change-marks check passed. :515-518 two marks name the same machine "
            + "line or labour row; :525-528 the mark is not on an expense line, its fields cannot "
            + "be read, or its estimate does not add up; :530-533 the machine it names is not a "
            + "machine line of the document; :537-540 the labour row is not a usable id; :577-580 "
            + "the labour row is not this record's; :588-591 the rate line is not found or is "
            + "another farm's; :596-600 the version named is not the one in effect on the "
            + "record's day, or its basis or rate amount differs. That last check also fails when "
            + "the phone's copy of the farm's rate list is behind the server's (a version since "
            + "replaced, ended or retired). Nothing was saved."),

        ["ShramSafal.RateConfirmOrphan.Conflict"] = new(
            "A new cost confirmation was refused because an earlier confirmation on the record no longer points at a current line of that kind.",
            "RateConfirmRevision.cs:566-571 in CheckMarksAsync (from ReviseLogContentHandler.cs:491), "
            + "after the sender passed the may-change-marks check: a mark the record keeps (not "
            + "added now) names a machine line that is no longer in the document, or a labour row "
            + "that is not this record's, and one of the new marks is in the same bucket "
            + "(machinery or labour). A new confirm there could count the same work twice. The "
            + "code's comment names the usual shape: a confirmed machine line replaced by a voice "
            + "correction, then a confirm of the new line. The server never deletes the confirmed "
            + "line itself; removing the old confirm, or pointing it at the current line, in the "
            + "same edit clears it."),

        ["ShramSafal.ReservedVerificationReason.InvalidCommand"] = new(
            "A record confirmation or dispute carried a reason text that the server reserves for rows it writes itself.",
            "VerifyLogHandler.cs:66-71, the first check of the handler body: the trimmed Reason "
            + "equals DailyLog.EnRouteConfirmReason, SelfAttestationReason or "
            + "BackfilledAttestationReason. Rows carrying those are never shown as a person's "
            + "decision, so a person's request using one would hide that he decided. The comment "
            + "there says no phone sends them; a row here means a client sent one of those exact "
            + "texts back, or a hand-made request. Nothing was written."),

        ["ShramSafal.WorkKind.Forbidden"] = new(
            "The work carries a kind of work outside the set the farm's registrant gave this person.",
            "WorkKindGate.cs:109 (DecideForAsync): the seat carries a limit (LimitedAccessAsync, "
            + ":42-53: not the registrant, not the primary owner, WorkKinds set), a kind in the "
            + "work is outside it, and the late-arrival window (:93-107: work done offline before "
            + "the owner narrowed the set, within LateArrivalWindow's limits) did not accept it. "
            + "Asked by CreateDailyLogHandler.cs:456-477 (after trying a task that opened the kind "
            + "for him), ReviseLogContentHandler.cs:224-231 (new items only), "
            + "AddLogTaskHandler.cs:102-108 and AddCostEntryHandler.cs:120-128. "
            + "AssignedTaskWork.cs:324 refuses a revision, by the person a task opened the kind "
            + "for, that changes lines beyond the task (ReviseLogContentHandler.cs:518-528), and "
            + ":386 a move of such a record outside the task's place or to a day the task would "
            + "not allow (MoveDailyLogHandler.cs:257). On /sync/push it is an authority refusal "
            + "(PushSyncBatchHandler.cs:630-634, :648-656), so the work is kept whole for the "
            + "owner; REST answers 403 with its words (PlotRefusalResult.cs:15-18). Read the "
            + "seat's kinds and when they last changed (audit action MemberWorkKindsChanged) "
            + "first."),

        ["ShramSafal.TaskLineMoneyOutOfDate.InvalidCommand"] = new(
            "Money was sent for a record line that a task let in, and that line no longer says what the money says.",
            "AssignedTaskWork.cs:241-289 (RefuseOutOfDateLineMoneyAsync), from "
            + "AddCostEntryHandler.cs:133-137 after the id replay and the kind check. It acts only "
            + "when the entry's id is one that a WorkKindsOpenedForTask audit row lists as a "
            + "priced line left without money. It then refuses when that record is gone or on "
            + "another farm, has no current content, no longer holds the line, holds it at "
            + "another amount, is dated another day than the entry, or keeps its money on another "
            + "plot than the entry names (none for several plots, the whole farm or an open "
            + "which-plot). The code's comment gives the shape: the phone keeps a refused entry "
            + "and re-sends it unchanged after the record changed. Entering the amount again from "
            + "the record as it is now is the way through."),

        // ── Test app codes joined 10 Dec: money splits, repeats, own bills ────
        ["ShramSafal.SplitAlreadyStands"] = new(
            "A different split was sent for a bill whose split across plots still stands.",
            "AllocateGlobalExpenseHandler.cs:122-128: the bill has a day ledger whose current "
            + "lines add up to what the bill says now (DayLedger.StandsFor, DayLedger.cs:70-73) "
            + "and the request is not the same split (the same basis and plots or amounts are "
            + "answered with the split as it stands). Asked after the membership, plot, "
            + "review-money and entitlement gates. REST answers 409 with its words "
            + "(FinanceEndpoints.cs:200-204). Usual shape: two people splitting the same bill, or "
            + "a second split from a phone that had not pulled the first. The split can be stated "
            + "again only once the bill is corrected away from it. Nothing was changed."),

        ["ShramSafal.SplitPlotNotDecided.InvalidCommand"] = new(
            "A split was sent for money that belongs to a record whose which-plot question is still open.",
            "AllocateGlobalExpenseHandler.cs:133-137 with SharedRecordMoney.cs:93-112: among the "
            + "records of the entry's farm on the entry's day, one whose place is still open "
            + "(OpenPlaceRecords) made this money from one of its lines (RecordFirstMoney). Asked "
            + "after the standing-split check and before anything about plots or amounts. Such "
            + "money is no plot's yet. Answering the record's plot first, then splitting again, "
            + "is the way through; a split stored before is left as it is."),

        ["ShramSafal.SplitMustBeStated.InvalidCommand"] = new(
            "A bill changed after it was split, and the new split was asked for as equal or by acreage rather than by amounts.",
            "AllocateGlobalExpenseHandler.cs:139-142: the bill has a day ledger whose lines no "
            + "longer stand for its amount now (the bill corrected after the split, or its "
            + "record moved away from it: DayLedger.cs:70-73) and the basis is not custom. Equal "
            + "or by-acreage would write per-plot amounts nobody stated, so a split stated again "
            + "must give each plot's amount. Asked after the which-plot check. A phone that offers "
            + "the equal or by-acreage choice on a bill split before is the thing to check."),

        ["ShramSafal.SplitPlotNotInRecord.InvalidCommand"] = new(
            "A share of a record's money was put on a plot that the record does not name.",
            "AllocateGlobalExpenseHandler.cs:284-287, inside LinesAskedForAsync (called at :144): "
            + "the money was made by a line of one record over several plots "
            + "(SharedRecordMoney.RecordOverPlotsOfAsync), the basis is custom, and an allocation "
            + "names a plot outside that record's plots. Equal and by-acreage spread over the "
            + "record's plots only, so they never meet it; money no such record made keeps the "
            + "whole farm. Compare the request's plots with the record's plots."),

        ["ShramSafal.DuplicateOfNotCounted.InvalidCommand"] = new(
            "A money entry was marked as a repeat of another entry that itself no longer counts.",
            "CorrectCostEntryHandler.cs:126-130 through RefusalOfKeptAsync (:248-272): the entry "
            + "named as the one kept (DuplicateOfCostEntryId) is on the farm and visible to the "
            + "sender, but its latest correction, or its own amount when it has none, is not above "
            + "zero: it was itself marked a repeat or its line removed. Asked last, after every "
            + "gate on the entry being marked. Marking against it would leave the purchase counted "
            + "nowhere. Usual shape: two entries marked as repeats of each other; both bills are "
            + "held in id order, so the second request reads what the first did and is refused."),

        ["ShramSafal.OwnBillApproval.Forbidden"] = new(
            "A reviewer tried to approve a bill he made himself, and this farm does not allow that.",
            "ApproveCostEntryHandler.cs:104-113 with BillApprovalRules.MayApproveOwnBill: the "
            + "approver created the bill, is not the farm's primary account holder, and the farm's "
            + "ReviewerMayApproveOwnBill switch is off when the approval arrives (one tapped while "
            + "it was on and arriving after it was turned off is refused). Asked after the place, "
            + "plot, audience and review-money gates, so the sender may otherwise approve. REST "
            + "answers 403 with its words (FinanceEndpoints.cs:516-519). On /sync/push it is not "
            + "an authority refusal, so no copy is kept for the owner. The owner, or another "
            + "reviewer, approves such a bill. Nothing was approved."),

        // ── Test app codes joined 10 Dec: voice, sync batch, schedule switch ──
        ["ShramSafal.AiVoiceUnavailable"] = new(
            "The recording was stored but could not be turned into a record right now; the phone may send it again later.",
            "ParseVoiceInputHandler.cs:285-288: the parse failed and the result is marked "
            + "Retryable. Only the two-stage voice path in AiOrchestrator sets that: :593-610 "
            + "speech-to-text failed and no other provider takes voice; :786-796 no sorting step "
            + "is registered and no other provider takes voice; :926-934 the sorting step failed "
            + "with a failure class eligible for fallback and the fallback branch above it "
            + "(:891-917) did not run. The recording, and the transcript when there is one, stay "
            + "on the AI job, which is marked failed. AiEndpoints.cs:670-674 answers 503 so the "
            + "phone sends the same recording again. Every other voice failure is "
            + "ShramSafal.AiParsingFailed. Check the speech-to-text and sorting providers "
            + "(unreachable or slow, in the code's words) before our code."),

        ["ShramSafal.Sync.BatchTooLarge"] = new(
            "One sync push carried more changes than the server takes in a single batch, so nothing in it was applied.",
            "The cap is PushSyncBatchHandler.MaxMutationsPerBatch, 200 (PushSyncBatchHandler.cs:300). "
            + "SyncEndpoints.cs:38-41 refuses a bigger batch before any payload is copied or handed "
            + "on; PushSyncBatchHandler.cs:335-343 asks the same for a caller that does not come "
            + "through that route, and logs the count. The answer is HTTP 413 with the code in "
            + "the body (SyncEndpoints.cs:220-225). This entry does not establish whether the "
            + "current phone can build a push that large; count the changes the sending client "
            + "put in one push first."),

        ["ShramSafal.ScheduleMechanismOff"] = new(
            "A schedule-mechanism change reached the server for a farm the schedule_mechanism switch is not on for.",
            "ScheduleMechanismSwitch.cs:152-165, asked at PushSyncBatchHandler.cs:1152 before the "
            + "catalog guard and before any handler, only for the reserved mutation names "
            + "(ReservedMutationNames, :55-70: the own-schedule, plan, task-event, take-task, "
            + "carry-forward and owner-message names). Refused when the payload names no single "
            + "readable farmId (missing, not an id, empty, or named twice: FarmIdOf, :172-199), or "
            + "when the ssf.feature_flags row schedule_mechanism is missing or disabled or its "
            + "cohort pattern lists neither all nor this farm (Admits, :121-142). The row is read "
            + "on every request, so a flip is seen at once. Usual shape: the switch turned off, "
            + "or the farm taken out of the cohort, while a phone still had such changes queued. "
            + "Nothing was saved."),

        // ── Test app codes joined 10 Dec: pilot codes and stated area ─────────
        // Added with the second x1 tip (606ea54d5, pilot APK day lane A). The four pilot-code codes are declared in
        // UserErrors and carry no prefix of their own; read the code off the Error.
        ["ShramSafal.StatedAreaInvalid"] = new(
            "An owner's stated farm area was missing or outside the rule: more than 0 and at most 100000 acres.",
            "One call site: SetFarmStatedAreaHandler.cs:52-55 (PUT /farms/{farmId}/stated-area, "
            + "FarmEndpoints.cs:244-271), after the empty-id, farm and owner-role checks. Refused "
            + "when the body carries no acres value, or when Farm.NormalizeStatedArea "
            + "(Farm.cs:165-169) rounds it to four decimals and the result is 0 or less, or above "
            + "Farm.MaxStatedAreaAcres (100000). Answered as HTTP 400. Usual shape: an empty or zero "
            + "area sent from the owner's farm screen. Nothing was saved."),

        ["PILOT_CODE_REQUIRED"] = new(
            "A phone number the server has never seen tried to sign up without a pilot code while the pilot-code gate is on.",
            "PilotCodeGate.cs:60-64. Asked by start-otp before any SMS is sent, by verify-otp "
            + "before the one-time code is checked, and by password sign-up "
            + "(RegisterUserHandler.cs:59). Only when Auth:PilotCodesRequired is on (off, the gate "
            + "reads nothing: :49-52) and no account has this phone (:55-58); a code that is blank "
            + "after PilotCodeFormat.Normalize counts as none. It is not counted as a wrong guess. "
            + "Since the 10 Dec join the control-room door never asks the gate. Answered as HTTP "
            + "403. Usual shape: an app from before the pilot-code field, or a person who was not "
            + "given a code."),

        ["PILOT_CODE_INVALID"] = new(
            "The pilot code given is not one that was issued, or it was withdrawn; the two are answered alike on purpose.",
            "PilotCodeGate.cs:91-95: the code's peppered hash finds no issued or redeemed row "
            + "(IPilotCodeRepository.FindStatusAsync). Counted as a wrong guess against the "
            + "caller's network address. Only for a phone with no account, and only with the gate "
            + "on. Answered as HTTP 403. Usual shape: a mistyped code, or a code the issuer "
            + "withdrew."),

        ["PILOT_CODE_USED"] = new(
            "The pilot code has already opened an account; one code opens one account for life.",
            "Two places. PilotCodeGate.cs:86-89: the code's row is already redeemed when "
            + "start-otp, verify-otp or sign-up asks (counted as a wrong guess). And the claim "
            + "itself: the new account is saved together with its code "
            + "(PilotCodeGate.TrySaveNewAccountAsync, :102-103); when another phone took the code "
            + "in between, VerifyOtpHandler.cs:181-185 and RegisterUserHandler.cs:97-100 answer "
            + "this and save nothing. Answered as HTTP 403. Usual shape: one code shared between "
            + "two people, or a second number signed up with the same code."),

        ["otp.rate_limited_pilot_code"] = new(
            "Too many wrong pilot codes came from one network address within an hour, so pilot codes from it are refused for now.",
            "PilotCodeGate.cs:66-71: MaxWrongGuessesPerWindow (10) wrong codes (invalid or used) "
            + "recorded for the caller's address in the last GuessWindow (1 hour); a right code is "
            + "refused too until the oldest wrong guess ages out. The address is "
            + "AuthEndpoints.ClientKeyOf (:535); a request with no address shares one key. The log "
            + "is in the API process's memory (InMemoryPilotCodeGuessLog), so a restart empties "
            + "it. Answered as HTTP 429 by start-otp and verify-otp. Usual shape: codes being "
            + "guessed, or several people behind one network typing wrong codes."),

        // ── Test app codes joined 17 Dec: land preparation and day 1 ──────────
        // Added with the x1 tip af5c9e9af (R14-R17; spec r14-test-build-review-repair-plan-2026-12-14, R16 L5).
        // All five are fields of ShramSafalErrors with three-segment codes: every shipped phone keeps the
        // tail after the last dot, the middle names the reason for a new phone.
        ["ShramSafal.CropCyclePreparation.InvalidCommand"] = new(
            "A new crop season's preparation day, or the day 1 sent with it, cannot be true, so the season was not created.",
            "One call site: CreateCropCycleHandler.cs:97-102, after the plot, membership, plot-scope "
            + "and entitlement checks and before the overlap check. The rule is "
            + "CropCycle.PreparationProblem (CropCycle.cs:139-174), judged on the farm's India day "
            + "(FarmLocalDay): a day 1 without a preparation day; a preparation day that is not the "
            + "season's start date or is after the farm's tomorrow; a day 1 before the preparation day, "
            + "after the farm's tomorrow or after the season's end (tomorrow is the records' own limit, "
            + "LogDayRule.IsAfterFarmTomorrow, R17 review item 21). Only sync create_crop_cycle carries the two days "
            + "(PushSyncBatchHandler.cs:1530-1531); POST /cropcycles (FarmEndpoints.cs:422) sends "
            + "neither, so it never meets this. Nothing was saved."),

        ["ShramSafal.CropCycleNoPreparation.InvalidCommand"] = new(
            "A day 1 was sent for a crop season that did not begin with land preparation; its day 1 is its start day, so nothing was changed.",
            "SetCropCycleDayOneHandler.cs:63-64 (sync cropcycle.day_one.set, "
            + "PushSyncBatchHandler.cs:1361-1362), when CropCycle.RecordDayOne finds no "
            + "PreparationStartedOn (CropCycle.cs:183-186). Asked after the empty-id, season, "
            + "membership and plot-scope refusals and before every day rule. Every season created "
            + "without a preparation day, which includes every season from before R16, answers this."),

        ["ShramSafal.CropCycleDayOne.InvalidCommand"] = new(
            "The day 1 sent for a season in land preparation cannot be true, so nothing was changed.",
            "SetCropCycleDayOneHandler.cs:67-68, the default arm for the three day faults of "
            + "CropCycle.RecordDayOne (CropCycle.cs:193-206): the day is before the preparation day, "
            + "after the farm's India tomorrow (LogDayRule.IsAfterFarmTomorrow, the records' own limit, "
            + "R17 review item 21), or after the season's EndDate. Reached only "
            + "when the season has a preparation day and no day 1 yet."),

        ["ShramSafal.CropCycleDayOne.Conflict"] = new(
            "This season's day 1 is already recorded as a different day; changing it would be a correction, so nothing was changed.",
            "SetCropCycleDayOneHandler.cs:61-62, from CropCycle.RecordDayOne (CropCycle.cs:188-191). "
            + "The same day sent again is a success that writes nothing (a sync retry, a second phone), "
            + "so only a DIFFERENT day lands here: a second phone or a later tap picking another day "
            + "after the first one reached the server."),

        ["ShramSafal.CropCycleInPreparation.InvalidCommand"] = new(
            "A schedule was asked for a season still in land preparation; it has no day 1 to count from, so nothing was changed.",
            "AdoptScheduleHandler.cs:67-70 (POST /plots/{plotId}/cycles/{cycleId}/schedule/adopt, "
            + "ScheduleEndpoints.cs:25, and sync adopt_schedule, PushSyncBatchHandler.cs:1281-1282), "
            + "after the plot, season and membership checks and before the schedule-change gate. In "
            + "preparation means a preparation day with no day 1 (CropCycle.InPreparation, "
            + "CropCycle.cs:79). The new phone sends cropcycle.day_one.set first, then the schedule; "
            + "a schedule that reaches the server before that season's day 1 lands here."),

        // ── ShramSafal — built where they are returned ───────────────────────
        // None of these four is a field of ShramSafalErrors. Each is constructed
        // at the place that returns it, so ErrorExplanationCoverageTests cannot
        // see it. Not the whole set of such codes: see the class summary.
        ["ShramSafal.ScheduleMadeFor"] = new(
            "A schedule was sent with a made-for tag (variety, soil, region or climate) that is not one of the server's choices for it.",
            "Built at three sites. CreateOwnScheduleHandler.cs:56-58 (making the farm's own "
            + "schedule) and EditScheduleTemplateHandler.cs:112-114 (saving a new version) both "
            + "ask MadeForLists.Check before anything is read or written; "
            + "EditScheduleTemplateHandler.cs:129 is the domain's own repeat of the shape rule. A "
            + "tag fails when it is longer than 40 characters or holds a control character, or "
            + "when it is not in its list: soil, region and climate have one list each, and a "
            + "variety is checked against the list of the schedule's CROP code (a crop with no "
            + "list of its own takes the short _other list). The comparison is Ordinal on list "
            + "codes, so `Black` fails where `black` passes. The lists are one JSON file built "
            + "into both the server and the phone, so the usual shape is a phone and a server "
            + "built from different versions of that file, or a variety chosen for one crop sent "
            + "with a schedule of another. A tag never refuses FOLLOWING a schedule. On "
            + "/sync/push the refusal is permanent. Its Description quotes the refused value, "
            + "one more reason descriptions are never recorded."),

        ["ShramSafal.ScheduleCheckDecision"] = new(
            "A check of a library schedule was sent with a decision that is not approve, return or withdraw.",
            "One site: RecordScheduleCheckHandler.cs:68-72. ParseDecision (:118-124) trims and "
            + "lower-cases the word and knows only approved/approve, returned/return and "
            + "withdrawn/withdraw. It is reached only after the caller passed the platform "
            + "review-seat check and the schedule was found as a Public library row, so the "
            + "sender is one of ShramSafal's own checkers, never a farmer. A row here means the "
            + "checking screen sent a word the server does not know: a client and a server out "
            + "of step, or a hand-made request. The check record is append-only and none was "
            + "added."),

        ["ShramSafal.SyncMutationStoreError"] = new(
            "The database refused one save inside a sync push, and that save was rolled back whole.",
            "Never an Error object: the code is written straight onto one refused mutation in "
            + "the answer of POST /sync/push, so it shows among a refused sync row's codes and "
            + "not as a response's own error code. Two producers in PushSyncBatchHandler. "
            + ":985-1004 is the catch of ANY DbUpdateException raised anywhere in the mutation's "
            + "transaction, the domain write included, once the request is known not to be this "
            + "device's own earlier send and not a money-entry id clash. :3558-3562 is the rarer "
            + "one: the row that remembers the request as done could not be stored and no "
            + "earlier copy of it exists. Despite the name, the first is usually NOT about the "
            + "sync store: it is a database constraint refusing the farmer's own write (a "
            + "unique key already taken, for example). The phone treats this code as worth "
            + "retrying and sends the same bytes again, so one person repeating it is a payload "
            + "no retry can satisfy. That was the 2026-08-27 incident, which now has its own "
            + "code, ShramSafal.LabourAssignment.Conflict. The answer does not say which "
            + "constraint failed; the Postgres log for the same moment does. Find it, then give "
            + "that failure a named code of its own."),

        ["ShramSafal.Internal.CostEntryIdClashRecheck"] = new(
            "An internal marker that a new money entry's id clashed once and must be looked at again; it is never sent to a phone.",
            "A private constant (PushSyncBatchHandler.cs:872), not an Error. The DbUpdateException "
            + "catch writes it (:977-982) when an add_cost_entry hit the primary key of "
            + "ssf.cost_entries for the first time and the request is not this device's own "
            + "earlier send. The caller (:543-554) sees it and runs the mutation once more in a "
            + "fresh transaction with the clash marked as already seen. That second run cannot "
            + "answer with the marker again: it either finds the stored entry, or clashes a "
            + "second time and answers ShramSafal.CostEntry.Conflict. So the marker does not "
            + "leave the handler and no recorded row should carry it. If one does, the second "
            + "run was skipped: read the retry wrapper at :523-556 before reading the money "
            + "entry."),

        // ── Memberships / ClaimJoin (codes carry no ShramSafal. prefix) ──────
        ["join.unauthenticated"] = new(
            "The server could not tell who is making this request.",
            "Despite the name this is NOT only the join flow — GetConsentHandler.cs:22 and "
            + "UpdateConsentHandler.cs:34 return it whenever the userId reaching them is Guid.Empty. "
            + "That means the token was accepted by the middleware and its subject claim still did "
            + "not resolve to a user id at the endpoint. Look at claim mapping, not at the login."),

        ["join.phone_not_verified"] = new(
            "The caller tried to join a farm before verifying their phone by OTP.",
            "ClaimJoinValidator.cs:47 reads a PhoneVerified flag carried on the command from the "
            + "token, and short-circuits so no later join error can mask it. A join link or QR opened "
            + "while the account was still unverified; the client should route to OTP verification "
            + "rather than surface a failure."),

        ["join.invalid_payload"] = new(
            "The join request was missing part of what the farm QR encodes.",
            "`string.IsNullOrWhiteSpace(command.Token) || string.IsNullOrWhiteSpace(command.FarmCode)` "
            + "(ClaimJoinValidator.cs:53) — one of the two halves is absent, which is what a "
            + "partially decoded or hand-typed code looks like, not a wrong code. A "
            + "wrong-but-complete code fails later, with a different error."),

        ["join.code_unknown"] = new(
            "No farm has the farm code that was typed.",
            "JoinByCodeHandler.cs:58-61: the typed code does not normalise to a farm code at all "
            + "(blank or malformed). Lines 72-75: it is well formed and no farm carries it. One "
            + "answer for both on purpose, and it never names a farm. The sign-in and "
            + "phone-verified gates run earlier in the validator, so the caller is a verified "
            + "account. Usual shape: a mistyped character, or a code the owner has since "
            + "changed."),

        // The owner's decisions about a person's seat on the farm. Conflict, not
        // Forbidden: the caller IS allowed to manage people; this one decision is
        // what cannot happen.
        ["membership.last_owner"] = new(
            "The decision would leave the farm without an active primary owner, so it was refused.",
            "ManageMembershipHandler.cs:159-171: the seat is an Active PrimaryOwner, the farm has "
            + "at most one of those, and the decision is Suspend, Remove, or a SetAccess to any "
            + "other role. Lines 243-245 catch the same rule thrown by the domain as "
            + "LastPrimaryOwnerRevocationException. Usual shape: the only owner trying to step "
            + "down or leave before another person has been made primary owner."),

        ["membership.wrong_status"] = new(
            "The person's membership is not in a state where this decision applies.",
            "ManageMembershipHandler: setting authorities (:176-180) or plots (:194-197) on a seat "
            + "that is neither Active nor Suspended, typically a request still waiting for "
            + "approval; and :246-249, the domain refusing the decision with "
            + "InvalidOperationException. PersonalInvitationService.cs:333-343, the one-tap "
            + "approve of a personal invitation: the invitation is not Accepted and waiting for "
            + "the owner, or the claimant's seat is missing, not PendingApproval, or not from "
            + "that invitation. Nearly always a second tap, or two owners deciding about the "
            + "same person; read the seat's current Status."),

        ["membership.claimed_from_invitation"] = new(
            "The general approval was used on a join request that came from a personal invitation.",
            "One call site: ManageMembershipHandler.cs:153-156, an Approve decision on a seat whose "
            + "PersonalInvitationId is set. Such a person is let in by the invitation's own "
            + "one-tap approve route, with exactly the role and authorities the invitation "
            + "carried; the general approval would choose them afresh, so it refuses. The phone "
            + "showed the general approve control for an invitation request. Declining still "
            + "works from the general route."),

        // ── Worker identity (codes carry the identity. prefix) ───────────────
        // Declared in ShramSafalErrors, returned by WorkerIdentityService. Each is
        // a question the phone asks calmly; none names a person, a number or
        // another farm, and neither does anything written below.
        ["identity.not_found"] = new(
            "No working card or verified number matches, or this farm is not the one that may act for this worker.",
            "Eleven sites, in two kinds that are made to look alike on purpose. Genuinely unknown: "
            + "FindCardAsync (WorkerIdentityService.cs:1033) finds no card for the code; the "
            + "typed-number link (:224-233) finds no verified holder, or the holder is erased; "
            + "the person a code went to is gone (:1161); CreateFieldOperatorHandler.cs:115 "
            + "links a new worker to a person who no longer exists. The other kind is 'not "
            + "yours to ask': the farm does not hold the worker's proof (HoldsHisProofAsync "
            + "false) when it asks for his first verification (:502, :562), a number move on "
            + "card or owner's word (:647), a card reissue on owner's word (:739) or an erasure "
            + "(:901); and a cancel of an erasure by someone who did not request it (:936). "
            + "When the worker plainly exists, check which farm issued his card."),

        ["identity.proof_needed"] = new(
            "The step needs the worker's own proof, his card or a code sent to his phone, and it was missing or did not hold.",
            "ProveWorkerAsync: a card was shown for a worker who has a verified number and no code "
            + "ticket came with it (WorkerIdentityService.cs:1136-1138), or neither a card nor a "
            + "ticket was sent (:1147-1149). Three steps also FLATTEN every failure of their "
            + "second proof into this code: a number move whose old-number code, card or proof "
            + "kind did not hold (:672-677), a card reissue whose code did not hold (:753-757), "
            + "and a merge whose source card is not the source person's (:806-809). So on move "
            + "and reissue a wrong or expired code shows up here, not as identity.code_wrong."),

        ["identity.code_wrong"] = new(
            "The code read back is not the one that was sent for this step.",
            "ConsumeAsync (WorkerIdentityService.cs:1206-1213): the try was counted and the "
            + "comparison failed, the ordinary mistyped code. Also RefusalFor (:1222): the code "
            + "was issued for a different purpose than the step now using it. And the number "
            + "move (:660-664): the new-number code was correct but had been sent to a different "
            + "number than the one the request names. Each counted wrong try spends one of the "
            + "code's five tries and counts toward the day's cap."),

        ["identity.code_expired"] = new(
            "The code can no longer be used: it has expired, was already used, or does not belong to this request.",
            "Four routes. No challenge exists for the ticket, or it was asked for by another farm "
            + "(WorkerIdentityService.cs:1152-1155). In ConsumeAsync the ticket is unknown, went "
            + "to a different person, or belongs to another farm (:1185-1188). The challenge "
            + "refused before its try was counted for any reason other than purpose or tries "
            + "(:1192-1195, RefusalFor's default). Or a parallel try spent the code first "
            + "(:1203, counted.Spent). Usual shape: the worker read the code back after its "
            + "time ran out, or the phone sent an older ticket after a newer code was asked for."),

        ["identity.code_used_up"] = new(
            "This one code has had all five of its tries, so a new code has to be asked for.",
            "RefusalFor (WorkerIdentityService.cs:1223) when the challenge reports its own tries "
            + "spent before counting, and :1203 when the single-statement try counter refuses "
            + "to count past the limit. It is the limit of ONE code, not the daily cap: a fresh "
            + "code works the same day. The daily cap is identity.too_many_tries. Usual shape: "
            + "the same wrong code entered repeatedly."),

        ["identity.too_many_codes"] = new(
            "Too many codes were asked for in the allowed time, so no new code was sent.",
            "SendCodeAsync (WorkerIdentityService.cs:1236-1240), before anything is sent. One of "
            + "three budgets is spent: the number's own (3 codes in 15 minutes and 6 in a day, "
            + "counted per NumberBudgetSpentAsync), the asking farm's codes for the day, or the "
            + "asking user's codes for the day. Usual shape: repeated taps on send while the SMS "
            + "was slow to arrive. Nothing is sent and the limits clear with time."),

        ["identity.too_many_tries"] = new(
            "The day's allowance of wrong codes is spent, for this farm or for this worker.",
            "TooManyWrongTriesAsync is true: the farm has used its wrong tries for the day, or the "
            + "worker's codes have taken his day's wrong tries from every farm together. Checked "
            + "in ConsumeAsync before any code is read (WorkerIdentityService.cs:1179-1181) and "
            + "ALSO in SendCodeAsync (:1243-1245), so once it is reached no new code can even "
            + "be sent until the day has passed. A burst of these from one farm is worth a "
            + "look as possible guessing."),

        ["identity.card_retired"] = new(
            "The card that was scanned or typed no longer works.",
            "FindCardAsync: the card exists and is not active (WorkerIdentityService.cs:1038-1040), "
            + "which is what a reissue does to the card it replaces; or the card's person cannot "
            + "be found or has been erased (:1043-1046). Usual shape: the worker is still "
            + "carrying the old card after a new one was issued. A code that matches no card at "
            + "all answers identity.not_found instead."),

        ["identity.already_on_team"] = new(
            "The worker whose card or code was just proved already has a record on this farm's team.",
            "Link step, after the proof succeeded: `alreadyHere` (WorkerIdentityService.cs:279-283) "
            + "finds another worker record of this farm already pointing at the same identity. "
            + "Returned at :296-298 when re-pointing an existing record and at :309-312 when "
            + "adding a new team member. Linking the same record to the identity it already has "
            + "is answered as success, not this. Usual shape: the worker was added to the farm "
            + "twice, once by name and once by card; the farm has a duplicate record to tidy."),

        ["identity.erased"] = new(
            "This worker's identity has been erased, so nothing more can be done with it.",
            "The identity's root reads IsErased. Checked at the start of adding or changing a "
            + "number (WorkerIdentityService.cs:404-406), sending a code (:490-492), moving a "
            + "number (:638-640) and reissuing a card (:723-725); and at :908, where "
            + "RequestErasure returns false because the person is already erased "
            + "(ShramPerson.cs:126-131). Erasure reaches every farm's record of the person, so a "
            + "farm that did not ask for it can meet this on a worker it still lists."),

        ["identity.flow_off"] = new(
            "This worker-identity step is switched off on this server.",
            "`UnscreenedOpen` is false (WorkerIdentityService.cs:49): the configuration key "
            + "ShramSafal:WorkerIdentity:UnscreenedFlowsEnabled is not true. It closes the steps "
            + "that have no approved screen yet: re-pointing an existing record to an identity "
            + "(:256-259), unlink (:338-340), sending a code for a number move (:484-486), "
            + "moving a number (:619-621), merge (:788-790), unmerge (:843-845), and asking for "
            + "or cancelling a worker's erasure (:884-886, :920-922). A DEPLOYMENT setting, the "
            + "same for every farm; a row here means a client is calling a step that is not "
            + "open, not that anything is wrong with the worker."),

        ["identity.no_phone"] = new(
            "There is no phone number on record for this worker on this farm to send or match a code against.",
            "Sending a code (WorkerIdentityService.cs:524-527): no target number could be worked "
            + "out for the purpose asked. Confirming a code (:572-577): none of the worker's "
            + "active numbers is the number the code was sent to, which means the number was "
            + "changed or removed between the send and the read-back. First check whether the "
            + "worker's record on this farm has a number at all."),

        ["identity.nothing_to_undo"] = new(
            "There is no earlier step of this kind left to undo for this worker's record.",
            "Unlink (WorkerIdentityService.cs:349-353): the record's history has no link that is "
            + "not already reversed, or the record no longer points at the person that link "
            + "named. Unmerge (:855-859): no unreversed merge, or the merged person no longer "
            + "points at this one. Cancel erasure (:940-942): no erasure request is pending. "
            + "Usual shape: a second tap on undo, or two people undoing the same step."),

        ["identity.number_verified_elsewhere"] = new(
            "The phone number already belongs to another verified ShramSafal identity.",
            "HeldByAnotherAsync is true for the number, checked when sending a verify or move code "
            + "(WorkerIdentityService.cs:530-533), when confirming a verify (:580-583) and when "
            + "moving a number (:681-683). The save can also lose a race for the number (:605, "
            + ":703-705). The person who verified the number must prove himself by his card or "
            + "a code to his phone. Usual shape: a shared family phone, or a number entered "
            + "against the wrong worker. The answer names nobody, by design."),

        ["identity.owner_only"] = new(
            "A step confirmed on the owner's word was sent by someone who is not an owner of the farm.",
            "The proof kind is OwnerConfirms and IsOwnerTierAsync is false for the sender: moving a "
            + "worker's number (WorkerIdentityService.cs:650-652) and reissuing his card "
            + "(:742-744). Checked after the farm-holds-his-proof check, so the farm is the "
            + "right one and the person is not. A manager who may otherwise manage workers "
            + "reaches this; the phone should not offer the owner's-word route to him."),

        ["identity.use_move"] = new(
            "The worker already has a verified number, and that number changes only by the move step with a code.",
            "The worker holds an active verified number and the request would give him a different "
            + "one another way: editing his number (WorkerIdentityService.cs:428-430), asking a "
            + "verify code for a second number (:536-540), confirming such a verify (:587-590, "
            + "and :601-603 when two verifies raced), or merging him into another person "
            + "(:802-804). One verified number at a time is the rule. Note the move step itself "
            + "is behind the identity.flow_off switch, so where that is off there is no route "
            + "open at all."),

        ["identity.sms_off"] = new(
            "Sending a worker's code by SMS is not switched on for this server, so no code was sent.",
            "The configured code sender refused before sending, and SendCodeAsync passes its error "
            + "straight through (WorkerIdentityService.cs:1250-1253). Two producers: "
            + "SwitchedOffWorkerPhoneCodeSender (WorkerPhoneCodeSenders.cs:33), the Production "
            + "default until the host registers the real sender "
            + "(ShramSafal:WorkerPhoneCode:SmsEnabled true), answers this to every send; and "
            + "WorkerPhoneCodeSmsBridge.cs:18-20 answers it when SMS is enabled and the "
            + "template id is blank. A DEPLOYMENT state, the same for every farm: the "
            + "worker-code SMS template is not approved or not configured yet. No challenge is "
            + "stored."),

        ["identity.sms_failed"] = new(
            "The SMS provider did not accept the worker's code, so no code was sent.",
            "One producer: WorkerPhoneCodeSmsBridge.cs:24-25, when the shared SMS sender's "
            + "SendCodeWithTemplateAsync does not succeed. SendCodeAsync returns it before the "
            + "challenge is stored (WorkerIdentityService.cs:1250-1257), so no code exists that "
            + "the worker could read back. Check the SMS provider's status, balance and the "
            + "template id before the request; a run of these across farms is a provider "
            + "incident."),

        // ── User ─────────────────────────────────────────────────────────────
        ["User.PhoneAlreadyRegistered"] = new(
            "Someone already holds an account on this phone number.",
            "ExistsByPhoneAsync is true at RegisterUserHandler.cs:24. In practice this is a farmer "
            + "who already has an account trying to sign UP again instead of logging in — a flow "
            + "problem, and the right answer is to route them to login, not to report a failure."),

        ["User.InvalidCredentials"] = new(
            "The phone number and password together did not match an account.",
            "Returned DELIBERATELY for two different situations — no account for that phone "
            + "(LoginHandler.cs:26) and a wrong password (LoginHandler.cs:36) — so the response "
            + "cannot be used to discover which numbers are registered. Do not read it as 'wrong "
            + "password': it does not distinguish, and it will not tell you which one it was."),

        ["User.NotFound"] = new(
            "No account row exists for the user id in this request.",
            "One call site: GetMeContextHandler.cs:28, where a token that VALIDATED carries a user "
            + "id no longer present in the table — a session outliving its account, typically after "
            + "a re-seed or a deletion. Login never returns this code; it answers "
            + "User.InvalidCredentials instead."),

        ["User.Deactivated"] = new(
            "The account exists but is not allowed to act.",
            "`!user.IsActive` at login (LoginHandler.cs:29). At token refresh the guard is wider — "
            + "`user is null || !user.IsActive` (RefreshTokenHandler.cs:47) — so on the refresh path "
            + "a MISSING user also reports as deactivated. If this appears on refresh, confirm the "
            + "row still exists before assuming somebody switched a flag."),

        ["User.InvalidRefreshToken"] = new(
            "The refresh token presented was not one this server will renew.",
            "Three branches, and they are not equally benign: unknown hash, expired-but-not-revoked, "
            + "and REVOKED. The revoked branch is token REUSE detection — RefreshTokenHandler.cs:30-36 "
            + "responds by revoking every active session for that user and device with reason "
            + "'reuse_detected'. A burst of these from one device means sessions were just killed on "
            + "purpose; read refresh_tokens.revoked_reason before treating it as an expiry."),

        ["User.DuplicateMembership"] = new(
            "The user already has an active membership in this app.",
            "NO HANDLER RETURNS THIS TODAY — neither the field nor the literal code string appears "
            + "anywhere but its own declaration. It belongs to the deprecated AppMembership model "
            + "that FarmMembership replaced (spec §3.2). Farm-level duplicate membership is handled "
            + "on the ShramSafal side; do not wire new code to this."),

        // ── Auth (codes carry the auth. prefix; declared in UserErrors) ──────
        ["auth.password_registration_closed"] = new(
            "Sign-up with a password is closed on this server; accounts are made with the SMS code.",
            "RegisterUserHandler.cs:39-41: the option AllowPasswordRegistration is off, which is "
            + "its default everywhere; the setting Auth:AllowPasswordRegistration is for tests "
            + "only. It is the first check, so every call to the password sign-up endpoint gets "
            + "this whatever it sends. A row here is an old client, a script or a probe still "
            + "calling that endpoint; a current phone signs up through start-otp and "
            + "verify-otp."),

        ["auth.register_role_not_allowed"] = new(
            "A sign-up request tried to choose its own account role.",
            "RegisterUserHandler.cs:44-46: the Role field on the request is not blank. It runs "
            + "AFTER the closed check above, so it is reachable only where password sign-up has "
            + "been switched on, which is a test setup. No app sends a role at sign-up; in any "
            + "other place treat an occurrence as someone trying to grant themselves a role."),

        ["auth.device_check_not_asked"] = new(
            "A phone answered 'this account is not mine' when it was not being asked the new-phone question.",
            "One call site: AnswerDeviceCheckHandler.cs:59-66. The session is active and is not "
            + "held for the device check (the phone is already known, or the question was "
            + "already answered yes), and the answer sent is no. A yes in the same state is "
            + "answered as success. Usual shape: a no tapped after a yes had already gone "
            + "through, or a retried request after the screen moved on. An expired or unknown "
            + "session answers User.InvalidRefreshToken instead."),
    };

    /// <summary>
    /// The explanation for a code, or <c>null</c> if the code is not catalogued.
    /// Null is the honest answer for an uncatalogued failure — never a guess.
    /// </summary>
    public static ErrorExplanation? For(string? code)
        => code is not null && Map.TryGetValue(code, out var e) ? e : null;
}
