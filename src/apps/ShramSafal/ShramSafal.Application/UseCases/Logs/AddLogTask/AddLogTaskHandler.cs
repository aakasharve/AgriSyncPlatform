using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Planning.PlannedWork;
using ShramSafal.Application.UseCases.ReferenceData.GetDeviationReasonCodes;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Crops;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;

namespace ShramSafal.Application.UseCases.Logs.AddLogTask;

/// <summary>
/// Adds a <see cref="LogTask"/> to an existing <see cref="DailyLog"/>
/// (idempotent on <see cref="AddLogTaskCommand.LogTaskId"/>),
/// stamps schedule compliance, emits an audit row, and saves.
///
/// <para>
/// T-IGH-03-PIPELINE-ROLLOUT (AddLogTask): caller-shape validation
/// lives in <see cref="AddLogTaskValidator"/>; membership authorization
/// lives in <see cref="AddLogTaskAuthorizer"/>. When this handler is
/// resolved via the pipeline, both run before the body. The body
/// retains its own log-lookup + membership re-check as defense-in-depth
/// for direct (non-pipeline) consumers — those checks are the only
/// auth path when callers bypass the pipeline. The sync-batch caller
/// (<c>PushSyncBatchHandler</c>) was migrated to
/// <see cref="IHandler{TCommand,TResult}"/> alongside this rollout
/// to keep validation + auth coverage on the sync entry path.
/// </para>
///
/// <para>
/// Error ordering is preserved verbatim:
/// <c>InvalidCommand → DailyLogNotFound → Forbidden</c>. The pipeline
/// runs validator first, authorizer second (which surfaces
/// DailyLogNotFound before Forbidden internally), then the body
/// (which re-checks the same gates plus deeper domain invariants).
/// </para>
/// </summary>
public sealed class AddLogTaskHandler(
    IShramSafalRepository repository,
    IIdGenerator idGenerator,
    IClock clock,
    IEntitlementPolicy entitlementPolicy,
    IScheduleComplianceService complianceService,
    // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT3a fix pass 1, B003) — required, never optional: the
    // day score of the record's work day is rebuilt inside this transaction (see HandleAsync), so a caller that has
    // not supplied it must not compile.
    IDailyRichnessDerivationService dailyRichnessDerivation,
    // spec: dfes-companion-2026-07-11 (wave-1.3) — I3. Optional so the existing
    // direct-construction unit tests keep compiling; resolved from DI in production
    // (registered in ShramSafal.Api DependencyInjection). Used for ONE thing: when a
    // task addition drops a log OUT of Verified, a payout authorisation that was
    // granted on the strength of that Verified log has to be withdrawn. See the
    // re-open block below.
    Work.Handlers.OnLogVerifiedAutoVerifyJobCard? logVerificationChanged = null,
    // spec: plr-d10 (register S4 slice 2; founder D-205) - a line added to a record over several plots gets its verdict on each plot.
    Services.IPlotEntryDerivation? plotEntries = null)
    : IHandler<AddLogTaskCommand, DailyLogDto>
{
    public async Task<Result<DailyLogDto>> HandleAsync(AddLogTaskCommand command, CancellationToken ct = default)
    {
        // Caller-shape validation (DailyLogId / ActorUserId / ActivityType
        // / explicit-but-empty LogTaskId) lives in AddLogTaskValidator;
        // log-lookup-plus-membership authorization lives in
        // AddLogTaskAuthorizer. Both run as pipeline behaviors before
        // this body when the handler is resolved through the pipeline.
        // The body still performs its own log-lookup + membership check
        // below — that path is defense-in-depth and the only auth gate
        // for direct (non-pipeline) consumers.

        // lane L4b (L6 review S7) — held for this change and re-read after the hold, so a confirmation committing while
        // this task is added is seen below and re-opened (D-46 §4), never left standing over the new version.
        var log = await repository.GetDailyLogForChangeAsync(command.DailyLogId, ct);
        if (log is null)
        {
            return Result.Failure<DailyLogDto>(ShramSafalErrors.DailyLogNotFound);
        }

        var canWriteFarm = await repository.IsUserMemberOfFarmAsync(log.FarmId, command.ActorUserId, ct);
        if (!canWriteFarm)
        {
            return Result.Failure<DailyLogDto>(ShramSafalErrors.Forbidden);
        }

        // Phase 5 entitlement gate (PaidFeature.WriteDailyLog — log tasks
        // are a write on an existing daily log).
        var gate = await EntitlementGate.CheckAsync<DailyLogDto>(
            entitlementPolicy, new UserId(command.ActorUserId), new FarmId(log.FarmId),
            PaidFeature.WriteDailyLog, ct);
        if (gate is not null) return gate;

        // spec: plr-d10 pilot lane PERM (founder 27 Nov "kinds of work he may record") — an older phone sends each part of a record as its own task line:
        // its words are read for their kind (WorkRecogniser) and refused by name when the farm's registrant did not leave him that kind. An observation
        // or a reminder is always open; every seat without a limit is answered at once.
        if (await Services.WorkKindGate.LimitedAccessAsync(repository, (Guid)log.FarmId, command.ActorUserId, ct) is { } limited
            && (await Services.WorkKindGate.DecideForAsync(
                repository, (Guid)log.FarmId, command.ActorUserId, limited,
                Services.WorkKindGate.KindsOfTaskLine(command.ActivityType), clock.UtcNow, happenedAtUtc: null, ct)).Refusal is { } kindClosed)
        {
            return Result.Failure<DailyLogDto>(kindClosed);
        }

        // LABOUR_PHASE2 P2.3 (reader audit) — a cycle-less log NO LONGER refuses
        // the task; it records the task with NO compliance verdict.
        //
        // P2.1 made this path fail closed with CropCycleNotFound, deliberately,
        // as the only fabrication-free option inside its surface. That is now
        // wrong for two reasons, both of which only bite once a client can
        // create a MultiPlot/Farm log (Phase 2b):
        //
        //   1. `AddLogTaskHandler` is the ONLY production path that adds a
        //      LogTask to a DailyLog (verified: the sole other `.AddTask(`
        //      call sites are the two seeders). Failing closed therefore means
        //      a farm-wide log can never carry a single task — the farmer says
        //      "आज संपूर्ण शेतात फवारणी केली" and the record of the फवारणी is
        //      REJECTED. `P9`: no optional field may ever reject a record, and
        //      a schedule-compliance stamp is the definition of optional.
        //   2. `CropCycleNotFound` is not true. Nothing was looked up and not
        //      found; the log HAS no cycle, by design, because the farmer named
        //      no plot. Returning a not-found error for a thing that was never
        //      supposed to exist sends the next reader hunting for a missing row.
        //
        // So: the cycle lookup and its error stay EXACTLY as they were for a
        // log that names a cycle, and a cycle-less log skips both. The task is
        // still created; `LogTask.Compliance` simply stays null, which is the
        // meaning that property already documents ("the evaluator was never
        // run"). We do NOT stamp ComplianceResult.Unscheduled() instead —
        // "Unscheduled" asserts that a plot-crop-cycle was checked and had no
        // active subscription, and no such check happened (`P8`).
        CropCycle? cropCycle = null;
        if (log.CropCycleId is { } logCropCycleId)
        {
            cropCycle = await repository.GetCropCycleByIdAsync(logCropCycleId, ct);
            if (cropCycle is null)
            {
                return Result.Failure<DailyLogDto>(ShramSafalErrors.CropCycleNotFound);
            }
        }

        // Validate deviation reason if non-Completed
        if (command.ExecutionStatus != ExecutionStatus.Completed)
        {
            if (string.IsNullOrWhiteSpace(command.DeviationReasonCode))
                return Result.Failure<DailyLogDto>(ShramSafalErrors.InvalidCommand);

            if (!GetDeviationReasonCodesHandler.IsValidCode(command.DeviationReasonCode))
                return Result.Failure<DailyLogDto>(ShramSafalErrors.InvalidCommand);
        }
        else if (!string.IsNullOrWhiteSpace(command.DeviationReasonCode))
        {
            return Result.Failure<DailyLogDto>(ShramSafalErrors.InvalidCommand);
        }

        var task = log.AddTask(
            command.LogTaskId ?? idGenerator.New(),
            command.ActivityType,
            command.Notes,
            command.OccurredAtUtc ?? clock.UtcNow,
            command.ExecutionStatus,
            command.DeviationReasonCode,
            command.DeviationNote);

        // spec: plr-d10 (I27; founder D-46 §4) — what the record says changed, so its version
        // moves on. An earlier owner confirmation keeps the version it covered; the re-open
        // below is what asks for a fresh one.
        log.NoteContentChanged();

        // Phase 3 MIS: stamp compliance on the task inside the same tx (I-17).
        // LABOUR_PHASE2 P2.3 — only when the parent log names a crop cycle.
        // There is no schedule for "the whole farm", so for a plot-less log
        // there is no verdict to give and `Compliance` stays null. Absence
        // recorded as absence, never a manufactured outcome.
        // spec: plr-d10 register G25 (D-204) - nor while "which plot" is not answered: the cycle is only that of the plot picked
        // on screen, and no schedule step of it was done (P4).
        var placeOpen = await Services.OpenPlaceRecords.IsOpenAsync(repository, log, ct);
        ComplianceResult? compliance = null;
        if (!placeOpen && cropCycle is not null && log.CropCycleId is { } complianceCycleId)
        {
            compliance = await complianceService.EvaluateAsync(
                new ScheduleComplianceQuery(
                    complianceCycleId,
                    command.ActivityType,
                    cropCycle.Stage,
                    log.LogDate),
                ct);
            task.StampCompliance(compliance);
        }

        // ── spec: dfes-companion-2026-07-11 (wave-1.3) — I3 ──────────────────────
        // AN ATTESTATION MUST COVER THE CONTENT IT ATTESTS TO.
        //
        // This handler called log.AddTask and never log.Edit, so a task added after
        // creation rode under an attestation stamped when the log had ZERO tasks.
        // Before wave-1.3 that was invisible (logs started Draft and nothing was
        // attested); now an owner's log starts Verified, so "Verified" could mean
        // "verified, plus three things nobody looked at" — and Verified is what
        // releases a worker's pay (JobCard.cs:206).
        //
        // The naive fix — always call Edit — is WRONG and was explicitly rejected.
        // VerificationStateMachine.GetNextStatusForEdit maps Verified -> Draft, so the
        // owner's SECOND task of the day would re-open his own log and strand it in
        // Draft forever: the exact bug wave-1.3 fixed, through a different door.
        //
        // So: re-open, then re-attest ONLY when the person adding the task is the
        // person whose attestation it was, and his SERVER-DERIVED role still holds both
        // FSM edges. Net effect:
        //   • the owner adding to his own day  -> stays Verified, freshly stamped,
        //     now covering the new task;
        //   • ANYONE ELSE adding to his day    -> the log re-opens into the owner's
        //     inbox, which closes a real pre-existing hole: a mukadam could previously
        //     append work to an already-approved day and it stayed approved.
        //
        // A log NOT currently attested (Draft — e.g. a mukadam's) is untouched: there
        // is nothing to re-open and nothing to invalidate.
        var priorStatus = log.CurrentVerificationStatus;
        VerificationEvent? reOpen = null;
        var reAttested = false;
        string? reAttestedRole = null;

        if (priorStatus != VerificationStatus.Draft)
        {
            // The status fold is OrderBy(OccurredAtUtc).Last(), so every event written
            // here must be strictly LATER than everything already on the log. A clock
            // that has not advanced since creation (or a coarse one) would otherwise
            // leave the fold at the mercy of row order after an EF reload — the same
            // reasoning as the 1 ms offset inside TrySelfVerifyAsCreator.
            var lastEventAtUtc = log.VerificationEvents.Count == 0
                ? DateTime.MinValue
                : log.VerificationEvents.Max(e => e.OccurredAtUtc);
            var now = clock.UtcNow;
            var reOpenAtUtc = now > lastEventAtUtc ? now : lastEventAtUtc.AddMilliseconds(1);

            // Null when the current status has no edit transition (Disputed,
            // CorrectionPending) — those are already "not approved", nothing to re-open.
            reOpen = log.Edit(idGenerator.New(), new UserId(command.ActorUserId), reOpenAtUtc);
            if (reOpen is not null)
            {
                // Fix round 1 (L003): a confirmed day went back to Draft - the tasks done with it must lose "मंजूर" on every phone.
                await PlannedWorkConfirmations.NoteLogStandingChangedAsync(repository, log, reOpenAtUtc, ct);
            }

            // spec: plr-d10 (I13) — a log the phone auto-saved from voice is never
            // re-attested here: TrySelfVerifyAsCreator refuses it (DailyLog.
            // AutoSavedFromVoiceReason), so it re-opens to Draft and waits for the
            // farmer's own confirm, exactly like a day somebody else added to.
            if (reOpen is not null && command.ActorUserId == log.OperatorUserId.Value)
            {
                // Authority from the DATABASE, never from command.ActorRole — the same
                // rule the create path follows, for the same reason.
                var actorRole = await repository.GetUserRoleForFarmAsync(
                    log.FarmId, command.ActorUserId, ct);

                if (actorRole is { } role
                    && log.TrySelfVerifyAsCreator(
                        idGenerator.New(), idGenerator.New(), role, reOpenAtUtc.AddMilliseconds(1)))
                {
                    reAttested = true;
                    reAttestedRole = role.ToString();
                }
            }
        }

        // DATA_PRINCIPLE_SPINE sub-phase 04.3b — migrate from AuditEvent.Create
        // (sentinel provenance) to AuditEventFactory.Create with the real
        // X-Device-Id / IP hash / X-App-Version sourced from the endpoint's
        // AuditContextAccessor.
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "DailyLog",
                entityId: log.Id,
                action: "TaskAdded",
                actorUserId: command.ActorUserId,
                actorRole: command.ActorRole ?? "unknown",
                payload: new
                {
                    logId = log.Id,
                    taskId = task.Id,
                    task.ActivityType,
                    task.Notes,
                    task.OccurredAtUtc,
                    complianceOutcome = compliance?.Outcome.ToString(),
                    complianceDeltaDays = compliance?.DeltaDays,
                    // Explicit, not inferred from two nulls: an auditor five
                    // years from now must be able to tell "no schedule matched"
                    // from "there was no schedule to match against".
                    complianceNotEvaluatedReason = compliance is not null
                        ? null
                        : placeOpen
                            ? "the record's place is not decided"
                            : $"parent daily log scope '{log.Scope}' has no crop cycle"
                },
                farmId: log.FarmId,
                clientCommandId: command.ClientCommandId,
                appVersion: string.IsNullOrWhiteSpace(command.ClientAppVersion)
                    ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
                    : command.ClientAppVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: null),
            ct);

        // spec: dfes-companion-2026-07-11 (wave-1.3) — I3. Same rule as the create
        // path: a verification status that moved without a human pressing a button
        // still has to be reconstructable from the ledger afterwards. One row per
        // task addition that moved the status, saying which way it went and whether
        // anyone's attestation now covers the log.
        if (reOpen is not null)
        {
            var landedOn = log.CurrentVerificationStatus;
            await repository.AddAuditEventAsync(
                AuditEventFactory.Create(
                    entityType: "DailyLog",
                    entityId: log.Id,
                    action: "VerificationChanged",
                    actorUserId: command.ActorUserId,
                    actorRole: command.ActorRole ?? "unknown",
                    payload: new
                    {
                        logId = log.Id,
                        from = priorStatus.ToString(),
                        to = landedOn.ToString(),
                        trigger = "TaskAdded",
                        taskId = task.Id,
                        reAttestedByCreator = reAttested,
                        role = reAttestedRole,
                        // spec: plr-d10 (I13) — says why an operator's own task did not
                        // re-attest his day: it was captured by voice, never reviewed.
                        autoSavedFromVoice = log.WasAutoSavedFromVoice
                    },
                    farmId: log.FarmId,
                    clientCommandId: command.ClientCommandId,
                    appVersion: string.IsNullOrWhiteSpace(command.ClientAppVersion)
                        ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
                        : command.ClientAppVersion,
                    deviceId: command.AuditDeviceId,
                    ipHash: command.AuditIpHash,
                    sourceAiJobId: null),
                ct);
        }

        // spec: plr-d10 lane REM-1 (founder D-79, R14) - a task saved Partial, Delayed or Skipped leaves ONE reminder of the log's speaker
        // behind, in this same save (the line and its reminder commit together or not at all), for every app version: a 1.0.17
        // phone sends this very push. Replay-safe by id; never deleted by anything later.
        await LogLeftovers.StageForTaskAsync(
            repository,
            log,
            task,
            clock.UtcNow,
            new PlannedWorkCaller(
                command.ActorUserId,
                command.ActorRole ?? "unknown",
                command.ClientCommandId,
                string.IsNullOrWhiteSpace(command.ClientAppVersion) ? "unknown" : command.ClientAppVersion,
                command.AuditDeviceId,
                command.AuditIpHash),
            ct);

        await repository.SaveChangesAsync(ct);

        // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT3a fix pass 1, B003; founder D-46) — the streak counts
        // confirmed records only, and this task may have re-opened the record (or re-confirmed it at the new version);
        // the task itself is also something the day score reads. So the day score of the record's WORK day
        // (log.LogDate) is rebuilt from what was just flushed. Inside this transaction, after the record's row hold
        // taken first above, before the commit; database work only. Not a side-car: a failure fails the task, so the
        // two commit together or neither does.
        await dailyRichnessDerivation.RecomputeAsync((Guid)log.FarmId, log.LogDate, ct);
        await repository.SaveChangesAsync(ct);

        // spec: dfes-companion-2026-07-11 (wave-1.3) — I3, the money consequence.
        // Domain events are raised but never dispatched in this codebase (see
        // OnLogVerifiedAutoVerifyJobCard's design note), so a log leaving Verified
        // here would otherwise leave a job card sitting in VerifiedForPayout on the
        // strength of an approval that no longer covers the day's work. Withdraw it,
        // exactly as VerifyLogHandler does when an owner disputes.
        //
        // Deliberately ONE direction. The hook can also PROMOTE a Completed card to
        // VerifiedForPayout when a log becomes Verified; it is not called on the
        // re-attest path, because "the owner typed another task" must never be the
        // act that authorises a payout. Only a person asking for it may do that.
        if (priorStatus == VerificationStatus.Verified
            && log.CurrentVerificationStatus != VerificationStatus.Verified
            && logVerificationChanged is not null)
        {
            await logVerificationChanged.HandleAsync(
                log.Id,
                log.CurrentVerificationStatus,
                new UserId(command.ActorUserId),
                new Work.Handlers.ChangeProvenance(command.ClientCommandId, command.ClientAppVersion, command.AuditDeviceId, command.AuditIpHash),
                ct);
        }

        // spec: plr-d10 (register S4 slice 2; founder D-205) - a line added to a record over several plots gets its verdict on each
        // plot (the line itself stays unstamped: it belongs to no one plot). Isolated: it never fails the task.
        if (plotEntries is not null && log.Scope == DailyLogScope.MultiPlot)
        {
            await plotEntries.DeriveForLogAsync(log.Id, ct);
        }

        // lane MU-3 fix 1 (F5) — the record as the PULL would send it to this person.
        return Result.Success(await ReadScopeProjection.RecordForAsync(
            repository, log.ToDto(), command.ActorUserId, clock.UtcNow, ct));
    }
}
