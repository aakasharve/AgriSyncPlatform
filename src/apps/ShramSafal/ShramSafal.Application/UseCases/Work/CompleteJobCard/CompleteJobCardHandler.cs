using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;

namespace ShramSafal.Application.UseCases.Work.CompleteJobCard;

/// <summary>
/// CEI Phase 4 §4.8 — Task 2.1.4.
/// Completes a JobCard and links it to a DailyLog.
/// Validates that the daily log belongs to the same farm+plot and shares at least
/// one ActivityType with the job card's line items.
///
/// <para>
/// T-IGH-03-PIPELINE-ROLLOUT (CompleteJobCard): wired through the
/// explicit <see cref="HandlerPipeline"/>. Caller-shape validation lives
/// in <see cref="CompleteJobCardValidator"/>; job-card-existence + farm-
/// membership authorization lives in <see cref="CompleteJobCardAuthorizer"/>.
/// When this handler is resolved via the pipeline (see DI registration),
/// both layers run before the body executes; when resolved directly
/// (legacy tests), the body's defense-in-depth load + match checks
/// continue to enforce the same invariants.
/// </para>
/// </summary>
public sealed class CompleteJobCardHandler(
    IShramSafalRepository repository,
    IClock clock)
    : IHandler<CompleteJobCardCommand, CompleteJobCardResult>
{
    public async Task<Result<CompleteJobCardResult>> HandleAsync(
        CompleteJobCardCommand command,
        CancellationToken ct = default)
    {
        // 1. Load job card.
        var jobCard = await repository.GetJobCardByIdAsync(command.JobCardId, ct);
        if (jobCard is null)
            return Result.Failure<CompleteJobCardResult>(ShramSafalErrors.JobCardNotFound);

        // 2. Load daily log.
        var dailyLog = await repository.GetDailyLogByIdAsync(command.DailyLogId, ct);
        if (dailyLog is null)
            return Result.Failure<CompleteJobCardResult>(ShramSafalErrors.DailyLogNotFound);

        // spec: plr-d10 lane MU-4 fix pass 1 (H1) — a seat on chosen plots writes only on his plots (REST and sync alike).
        if (await Services.PlotScopeGate.RefuseAsync(
                repository, jobCard.FarmId.Value, jobCard.PlotId, command.CallerUserId.Value, clock.UtcNow, ct) is { } outsidePlots)
            return Result.Failure<CompleteJobCardResult>(outsidePlots);

        // spec: plr-d10 lane PRV fix pass 1 (L4) — a job card is never linked to a record kept from the caller.
        if (!await Services.RecordAudienceGate.MaySeeLogAsync(repository, dailyLog, command.CallerUserId.Value, clock.UtcNow, ct))
            return Result.Failure<CompleteJobCardResult>(ShramSafalErrors.RecordAudienceClosed);

        // 3. Assert same farm + plot.
        if (dailyLog.FarmId != jobCard.FarmId || dailyLog.PlotId != jobCard.PlotId)
            return Result.Failure<CompleteJobCardResult>(ShramSafalErrors.JobCardDailyLogMismatch);

        // G25 (D-204) - while "which plot" is not answered, the record's plot is only where it is KEPT: it proves no work on
        // the card's plot. Once answered (or moved), the same record is accepted.
        if (await Services.OpenPlaceRecords.IsOpenAsync(repository, dailyLog, ct))
            return Result.Failure<CompleteJobCardResult>(ShramSafalErrors.JobCardDailyLogMismatch);

        // 4. Assert at least one matching ActivityType.
        var jobActivityTypes = jobCard.LineItems
            .Select(li => li.ActivityType)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var hasMatchingActivity = dailyLog.LiveTasks // lane L2 (review B1): work a correction took out of the record proves nothing
            .Any(t => jobActivityTypes.Contains(t.ActivityType));

        if (!hasMatchingActivity)
            return Result.Failure<CompleteJobCardResult>(ShramSafalErrors.JobCardActivityTypeMismatch);

        // 5. Delegate to domain.
        try
        {
            jobCard.CompleteWithLog(command.DailyLogId, command.CallerUserId, clock.UtcNow);
        }
        catch (InvalidOperationException)
        {
            return Result.Failure<CompleteJobCardResult>(ShramSafalErrors.JobCardInvalidState);
        }

        // 6. Emit audit event.
        // DATA_PRINCIPLE_SPINE sub-phase 04.3b — migrate from AuditEvent.Create
        // (sentinel provenance) to AuditEventFactory.Create with the real
        // X-Device-Id / IP hash / X-App-Version sourced from the endpoint's
        // AuditContextAccessor. Worker-initiated state transition; no AI job
        // correlation.
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "JobCard",
                entityId: jobCard.Id,
                action: "jobcard.completed",
                actorUserId: command.CallerUserId.Value,
                actorRole: "Worker",
                payload: new { jobCard.Id, DailyLogId = command.DailyLogId, CompletedAtUtc = jobCard.CompletedAtUtc },
                farmId: jobCard.FarmId.Value,
                clientCommandId: command.ClientCommandId,
                appVersion: string.IsNullOrWhiteSpace(command.ClientAppVersion)
                    ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
                    : command.ClientAppVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: null),
            ct);

        await repository.SaveChangesAsync(ct);

        return Result.Success(new CompleteJobCardResult(
            jobCard.Id,
            command.DailyLogId,
            jobCard.CompletedAtUtc!.Value));
    }
}
