using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;

namespace ShramSafal.Application.UseCases.CropCycles.CreateCropCycle;

/// <summary>
/// Creates a <see cref="Domain.Crops.CropCycle"/> on a (Farm, Plot) pair
/// with start/end dates and crop metadata.
///
/// <para>
/// T-IGH-03-PIPELINE-ROLLOUT (CreateCropCycle): caller-shape validation
/// lives in <see cref="CreateCropCycleValidator"/>; farm-existence +
/// plot-existence-on-farm + farm-membership authorization lives in
/// <see cref="CreateCropCycleAuthorizer"/>. When this handler is
/// resolved via the pipeline, both run before the body. The body keeps
/// its inline gates (farm + plot lookup, membership, entitlement, cycle
/// overlap) as defense-in-depth for direct callers; those checks remain
/// the only gate when the pipeline is bypassed.
/// </para>
/// </summary>
public sealed class CreateCropCycleHandler(
    IShramSafalRepository repository,
    IIdGenerator idGenerator,
    IClock clock,
    IEntitlementPolicy entitlementPolicy,
    // spec: plr-d10 (register S4 slice 2, D-205; CTO ruling 5 Dec) - a season changes what is true of the dates it covers, so the plot's
    // records over several plots are worked out again after the save. Isolated: it never fails the season. Optional so the
    // direct-construction unit tests keep compiling.
    Services.IPlotEntryDerivation? plotEntries = null)
    : IHandler<CreateCropCycleCommand, CropCycleDto>
{
    public async Task<Result<CropCycleDto>> HandleAsync(CreateCropCycleCommand command, CancellationToken ct = default)
    {
        var farmId = new FarmId(command.FarmId);

        if (command.FarmId == Guid.Empty ||
            command.PlotId == Guid.Empty ||
            command.ActorUserId == Guid.Empty ||
            string.IsNullOrWhiteSpace(command.CropName) ||
            string.IsNullOrWhiteSpace(command.Stage))
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.InvalidCommand);
        }

        if (command.CropCycleId.HasValue && command.CropCycleId.Value == Guid.Empty)
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.InvalidCommand);
        }

        var farm = await repository.GetFarmByIdAsync(command.FarmId, ct);
        if (farm is null)
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.FarmNotFound);
        }

        var plot = await repository.GetPlotByIdAsync(command.PlotId, ct);
        if (plot is null || plot.FarmId != farmId)
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.PlotNotFound);
        }

        var canWriteFarm = await repository.IsUserMemberOfFarmAsync(command.FarmId, command.ActorUserId, ct);
        if (!canWriteFarm)
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.Forbidden);
        }

        // spec: plr-d10 lane MU-4 fix pass 1 (H1) — a seat on chosen plots writes only on his plots (REST and sync alike).
        if (await Services.PlotScopeGate.RefuseAsync(
                repository, command.FarmId, command.PlotId, command.ActorUserId, clock.UtcNow, ct) is { } outsidePlots)
        {
            return Result.Failure<CropCycleDto>(outsidePlots);
        }

        // Phase 5 entitlement gate (PaidFeature.CreatePlot tier — crop
        // cycles live in the same setup-level entitlement as plots).
        var gate = await EntitlementGate.CheckAsync<CropCycleDto>(
            entitlementPolicy, new UserId(command.ActorUserId), farmId,
            PaidFeature.CreatePlot, ct);
        if (gate is not null) return gate;

        // Stage A0 / A3 — the ledger records the actor's role ON THIS FARM; see
        // UpdateFarmBoundaryHandler for the full reasoning. The JWT membership claim
        // carries one role per ACCOUNT, so a Mukadam here was previously recorded as
        // whatever their token said globally. Null is unreachable: IsUserMemberOfFarmAsync
        // above shares this resolver's predicate exactly (ShramSafalRepository.cs:69-90
        // vs :1112-1133), so "unknown" in a real row means a broken tenant scope.
        var resolvedActorRole = await repository.GetUserRoleForFarmAsync(
            command.FarmId, command.ActorUserId, ct);

        // R16 L5 - the preparation day and a day 1 told with it: the domain's one rule, refused here as a result, never thrown.
        if (Domain.Crops.CropCycle.PreparationProblem(
                command.StartDate, command.EndDate, command.PreparationStartedOn, command.DayOneOn, clock.UtcNow) is not null)
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.CropCyclePreparationInvalid);
        }

        var requestedEndDate = command.EndDate ?? DateOnly.MaxValue;
        var overlappingCycleExists = (await repository.GetCropCyclesByPlotIdAsync(command.PlotId, ct))
            .Where(existing => !command.CropCycleId.HasValue || existing.Id != command.CropCycleId.Value)
            .Any(existing =>
            {
                var existingEndDate = existing.EndDate ?? DateOnly.MaxValue;
                return command.StartDate <= existingEndDate && existing.StartDate <= requestedEndDate;
            });

        if (overlappingCycleExists)
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.CropCycleOverlap);
        }

        var nowUtc = clock.UtcNow;
        var cycle = Domain.Crops.CropCycle.Create(
            command.CropCycleId ?? idGenerator.New(),
            command.FarmId,
            command.PlotId,
            command.CropName,
            command.Stage,
            command.StartDate,
            command.EndDate,
            nowUtc,
            command.PreparationStartedOn,
            command.DayOneOn);

        await repository.AddCropCycleAsync(cycle, ct);
        // DATA_PRINCIPLE_SPINE sub-phase 04.3b — migrate from AuditEvent.Create
        // (sentinel provenance) to AuditEventFactory.Create with the real
        // X-Device-Id / IP hash / X-App-Version sourced from the endpoint's
        // AuditContextAccessor.
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "CropCycle",
                entityId: cycle.Id,
                action: "Created",
                actorUserId: command.ActorUserId,
                actorRole: resolvedActorRole?.ToString().ToLowerInvariant() ?? "unknown",
                payload: new
                {
                    cycle.Id,
                    command.FarmId,
                    command.PlotId,
                    cycle.CropName,
                    cycle.Stage,
                    cycle.StartDate,
                    cycle.EndDate,
                    cycle.PreparationStartedOn,
                    cycle.DayOneOn
                },
                farmId: command.FarmId,
                clientCommandId: command.ClientCommandId,
                appVersion: command.ClientAppVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: null),
            ct);
        await repository.SaveChangesAsync(ct);

        if (plotEntries is not null)
        {
            await plotEntries.DeriveForSeasonAsync(command.FarmId, cycle);
        }

        return Result.Success(cycle.ToDto());
    }
}
