using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;

namespace ShramSafal.Application.UseCases.Attachments.CreateAttachment;

public sealed class CreateAttachmentHandler(
    IShramSafalRepository repository,
    IIdGenerator idGenerator,
    IClock clock,
    IExperimentStore? experiments = null)
    : IHandler<CreateAttachmentCommand, AttachmentDto>
{
    public async Task<Result<AttachmentDto>> HandleAsync(CreateAttachmentCommand command, CancellationToken ct = default)
    {
        var linkedEntityType = command.LinkedEntityType?.Trim();
        var normalizedEntityType = NormalizeLinkedEntityType(linkedEntityType);
        if (command.FarmId == Guid.Empty ||
            command.CreatedByUserId == Guid.Empty ||
            command.LinkedEntityId == Guid.Empty ||
            string.IsNullOrWhiteSpace(normalizedEntityType) ||
            string.IsNullOrWhiteSpace(command.FileName) ||
            string.IsNullOrWhiteSpace(command.MimeType))
        {
            return Result.Failure<AttachmentDto>(ShramSafalErrors.InvalidCommand);
        }

        var canWriteFarm = await repository.IsUserMemberOfFarmAsync(command.FarmId, command.CreatedByUserId, ct);
        if (!canWriteFarm)
        {
            return Result.Failure<AttachmentDto>(ShramSafalErrors.Forbidden);
        }

        var linkCheck = await ValidateLinkTargetAsync(command.FarmId, command.LinkedEntityId, normalizedEntityType, command.CreatedByUserId, ct);
        if (!linkCheck.IsSuccess)
        {
            return Result.Failure<AttachmentDto>(linkCheck.Error);
        }

        var attachment = Domain.Attachments.Attachment.Create(
            command.AttachmentId ?? idGenerator.New(),
            new FarmId(command.FarmId),
            command.LinkedEntityId,
            normalizedEntityType,
            command.FileName,
            command.MimeType,
            new UserId(command.CreatedByUserId),
            clock.UtcNow);

        // Stage A0 / A3 — the ledger records the actor's role ON THIS FARM; see
        // UpdateFarmBoundaryHandler for the full reasoning. Null is unreachable:
        // IsUserMemberOfFarmAsync above shares this resolver's predicate exactly.
        var resolvedActorRole = await repository.GetUserRoleForFarmAsync(
            command.FarmId, command.CreatedByUserId, ct);

        await repository.AddAttachmentAsync(attachment, ct);
        // DATA_PRINCIPLE_SPINE sub-phase 04.3b — migrate from AuditEvent.Create
        // (sentinel provenance) to AuditEventFactory.Create with the real
        // X-Device-Id / IP hash / X-App-Version sourced from the endpoint's
        // AuditContextAccessor.
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "Attachment",
                entityId: attachment.Id,
                action: "Created",
                actorUserId: command.CreatedByUserId,
                actorRole: resolvedActorRole?.ToString().ToLowerInvariant() ?? "unknown",
                payload: new
                {
                    attachment.Id,
                    command.FarmId,
                    command.LinkedEntityId,
                    LinkedEntityType = normalizedEntityType,
                    command.FileName,
                    command.MimeType,
                    attachment.Status
                },
                farmId: command.FarmId,
                clientCommandId: command.ClientCommandId,
                appVersion: string.IsNullOrWhiteSpace(command.ClientAppVersion)
                    ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
                    : command.ClientAppVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: null),
            ct);

        await repository.SaveChangesAsync(ct);
        return Result.Success(attachment.ToDto());
    }

    private async Task<Result> ValidateLinkTargetAsync(
        Guid farmId,
        Guid linkedEntityId,
        string linkedEntityType,
        Guid actorUserId,
        CancellationToken ct)
    {
        // A bill photo hangs on the farm, exactly as a farm photo does (lane MU-3 fix 1, F2).
        if (linkedEntityType.Equals("farm", StringComparison.OrdinalIgnoreCase)
            || linkedEntityType.Equals("bill", StringComparison.OrdinalIgnoreCase))
        {
            var farm = await repository.GetFarmByIdAsync(linkedEntityId, ct);
            if (farm is null)
            {
                return Result.Failure(ShramSafalErrors.FarmNotFound);
            }

            return (Guid)farm.Id == farmId
                ? Result.Success()
                : Result.Failure(ShramSafalErrors.Forbidden);
        }

        if (linkedEntityType.Equals("dailylog", StringComparison.OrdinalIgnoreCase))
        {
            var log = await repository.GetDailyLogByIdAsync(linkedEntityId, ct);
            if (log is null)
            {
                return Result.Failure(ShramSafalErrors.DailyLogNotFound);
            }

            if ((Guid)log.FarmId != farmId)
            {
                return Result.Failure(ShramSafalErrors.Forbidden);
            }

            // spec: plr-d10 lane PRV fix pass 1 (H2) — never a photo on a record kept from him.
            return await Services.RecordAudienceGate.MaySeeLogAsync(repository, log, actorUserId, clock.UtcNow, ct)
                ? Result.Success()
                : Result.Failure(ShramSafalErrors.RecordAudienceClosed);
        }

        if (linkedEntityType.Equals("costentry", StringComparison.OrdinalIgnoreCase))
        {
            var entry = await repository.GetCostEntryByIdAsync(linkedEntityId, ct);
            if (entry is null)
            {
                return Result.Failure(ShramSafalErrors.CostEntryNotFound);
            }

            if ((Guid)entry.FarmId != farmId)
            {
                return Result.Failure(ShramSafalErrors.Forbidden);
            }

            // spec: plr-d10 lane PRV fix pass 1 (H2) — never a receipt on a money record kept from him.
            return await Services.RecordAudienceGate.MaySeeCostAsync(repository, entry, actorUserId, clock.UtcNow, ct)
                ? Result.Success()
                : Result.Failure(ShramSafalErrors.RecordAudienceClosed);
        }

        // spec: farmer-experiments-fis-2026-11-30 (Task S6) — a photo on an experiment observation: it must exist, be on this farm, and be read
        // by the sender (its plot, and its author's records: ExperimentReadRule.MayReadRecord's two terms, the same as AttachmentParentRule).
        if (linkedEntityType.Equals("experimentobservation", StringComparison.OrdinalIgnoreCase))
        {
            var place = experiments is null
                ? null
                : (await experiments.GetObservationPlacesAsync([linkedEntityId], ct)).GetValueOrDefault(linkedEntityId);
            if (place is null)
            {
                return Result.Failure(ShramSafalErrors.ExperimentObservationNotFound);
            }

            if (place.FarmId != farmId)
            {
                return Result.Failure(ShramSafalErrors.Forbidden);
            }

            var scope = await Services.FarmReadGate.ScopeAsync(repository, farmId, actorUserId, clock.UtcNow, ct);
            if (scope is null || !scope.CoversPlot(place.PlotId) || !scope.MayReadRecordOf(actorUserId, place.ByUserId))
            {
                return Result.Failure(ShramSafalErrors.RecordAudienceClosed);
            }

            // spec: r18-build-plan-2026-12-31 (X5, D-242) - reads and writes agree: a seat that does not see शेतीतील प्रयोग (a कामगार with
            // प्रयोग switched off) saves no photo on an observation, not even on his own; the same refusal as ExperimentWriteGate (X4).
            if (!scope.SeesExperiments)
            {
                return Result.Failure(ShramSafalErrors.Forbidden);
            }

            // D-209b — and never on an observation fed from a work log kept from him.
            if (place.DailyLogId is not { } fedFrom)
            {
                return Result.Success();
            }

            var source = await repository.GetDailyLogByIdAsync(fedFrom, ct);
            return source is not null && await Services.RecordAudienceGate.MaySeeLogAsync(repository, source, actorUserId, clock.UtcNow, ct)
                ? Result.Success()
                : Result.Failure(ShramSafalErrors.RecordAudienceClosed);
        }

        return Result.Failure(ShramSafalErrors.InvalidCommand);
    }

    private static string? NormalizeLinkedEntityType(string? linkedEntityType)
    {
        if (string.IsNullOrWhiteSpace(linkedEntityType))
        {
            return null;
        }

        return linkedEntityType.Trim().ToLowerInvariant() switch
        {
            "farm" => "Farm",
            // lane MU-3 fix 1 (F2) — a bill or receipt photo of the farm: money (AttachmentParentRule).
            "bill" => "Bill",
            "dailylog" => "DailyLog",
            "costentry" => "CostEntry",
            "experimentobservation" => "ExperimentObservation",
            _ => null
        };
    }
}
