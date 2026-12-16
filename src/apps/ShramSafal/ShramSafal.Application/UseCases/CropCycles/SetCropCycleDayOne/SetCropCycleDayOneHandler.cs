// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5, founder picture r16-prep P2; doctrine P3, P4)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Crops;

namespace ShramSafal.Application.UseCases.CropCycles.SetCropCycleDayOne;

/// <summary>
/// Records the crop's day 1 on a season that began with land preparation. Once: the same day again is a success that writes
/// nothing (a sync retry, a second phone); another day after one is recorded is refused (changing day 1 is a correction, P3).
/// The season's start (the preparation day) never moves, so every record already in the season stays in it.
///
/// <para>Who may: a member of the farm, inside his plots when his seat covers chosen plots - exactly who may create the season
/// (<see cref="CreateCropCycle.CreateCropCycleHandler"/>).</para>
///
/// <para>Order of refusals: <see cref="ShramSafalErrors.InvalidCommand"/> (an empty id), <see cref="ShramSafalErrors.CropCycleNotFound"/>
/// (no such season, or on another plot or farm - they answer alike), <see cref="ShramSafalErrors.Forbidden"/>, the plot scope,
/// then the day's own fault.</para>
/// </summary>
public sealed class SetCropCycleDayOneHandler(
    IShramSafalRepository repository,
    IClock clock,
    // A new day 1 changes what is true of the season's records over several plots (their day count): worked out again after the
    // save, isolated, never failing it. Optional so the direct-construction unit tests keep compiling.
    Services.IPlotEntryDerivation? plotEntries = null)
    : IHandler<SetCropCycleDayOneCommand, CropCycleDto>
{
    public async Task<Result<CropCycleDto>> HandleAsync(SetCropCycleDayOneCommand command, CancellationToken ct = default)
    {
        if (command.FarmId == Guid.Empty || command.PlotId == Guid.Empty || command.CropCycleId == Guid.Empty || command.ActorUserId == Guid.Empty)
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.InvalidCommand);
        }

        var cycle = await repository.GetCropCycleByIdAsync(command.CropCycleId, ct);
        if (cycle is null || (Guid)cycle.FarmId != command.FarmId || cycle.PlotId != command.PlotId)
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.CropCycleNotFound);
        }

        if (!await repository.IsUserMemberOfFarmAsync(command.FarmId, command.ActorUserId, ct))
        {
            return Result.Failure<CropCycleDto>(ShramSafalErrors.Forbidden);
        }

        var now = clock.UtcNow;
        if (await Services.PlotScopeGate.RefuseAsync(repository, command.FarmId, command.PlotId, command.ActorUserId, now, ct) is { } outsidePlots)
        {
            return Result.Failure<CropCycleDto>(outsidePlots);
        }

        switch (cycle.RecordDayOne(command.DayOneOn, now))
        {
            case DayOneOutcome.AlreadyThisDay:
                return Result.Success(cycle.ToDto());
            case DayOneOutcome.AlreadyRecorded:
                return Result.Failure<CropCycleDto>(ShramSafalErrors.CropCycleDayOneAlreadyRecorded);
            case DayOneOutcome.NoPreparation:
                return Result.Failure<CropCycleDto>(ShramSafalErrors.CropCycleNoPreparation);
            case DayOneOutcome.Recorded:
                break;
            default:
                return Result.Failure<CropCycleDto>(ShramSafalErrors.CropCycleDayOneInvalid);
        }

        var role = await repository.GetUserRoleForFarmAsync(command.FarmId, command.ActorUserId, ct);
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "CropCycle",
                entityId: cycle.Id,
                action: "DayOneRecorded",
                actorUserId: command.ActorUserId,
                actorRole: role?.ToString().ToLowerInvariant() ?? "unknown",
                payload: new
                {
                    cycle.Id,
                    command.FarmId,
                    command.PlotId,
                    cycle.StartDate,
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
