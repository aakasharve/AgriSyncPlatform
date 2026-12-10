using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Common;

namespace ShramSafal.Application.UseCases.Farms.StatedArea;

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A3 - the farm's stated acres)

public sealed record GetFarmStatedAreaQuery(Guid FarmId, Guid ActorUserId);

/// <summary>What the owner stated, and when. Both <c>null</c> until an owner states an area.</summary>
public sealed record FarmStatedAreaDto(decimal? Acres, DateTime? SetAtUtc);

/// <summary>The read of the farm's stated area, for the farm's own owners only (the same door as the write).</summary>
public sealed class GetFarmStatedAreaHandler(IShramSafalRepository repository)
{
    public async Task<Result<FarmStatedAreaDto>> HandleAsync(GetFarmStatedAreaQuery query, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        if (query.FarmId == Guid.Empty || query.ActorUserId == Guid.Empty)
        {
            return Result.Failure<FarmStatedAreaDto>(ShramSafalErrors.InvalidCommand);
        }

        var farm = await repository.GetFarmByIdAsync(query.FarmId, ct);
        if (farm is null)
        {
            return Result.Failure<FarmStatedAreaDto>(ShramSafalErrors.FarmNotFound);
        }

        var role = await repository.GetUserRoleForFarmAsync(query.FarmId, query.ActorUserId, ct);
        if (role is not (AppRole.PrimaryOwner or AppRole.SecondaryOwner))
        {
            return Result.Failure<FarmStatedAreaDto>(ShramSafalErrors.Forbidden);
        }

        return Result.Success(new FarmStatedAreaDto(farm.StatedAreaAcres, farm.StatedAreaSetAtUtc));
    }
}
