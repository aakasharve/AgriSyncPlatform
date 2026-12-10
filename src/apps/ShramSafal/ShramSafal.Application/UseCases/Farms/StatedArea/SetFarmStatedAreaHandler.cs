using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Application.UseCases.Farms.StatedArea;

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A3 - the farm's stated acres)

/// <summary>An owner states the acres of his farm. <paramref name="Acres"/> is nullable only so a missing value reaches the handler and is refused with a typed error.</summary>
public sealed record SetFarmStatedAreaCommand(
    Guid FarmId,
    Guid ActorUserId,
    decimal? Acres,
    string ClientAppVersion = "unknown",
    string AuditDeviceId = "unknown",
    string AuditIpHash = "sha256:unknown");

/// <summary>
/// The door of the farm's stated area. ONLY the farm's own owners, <see cref="AppRole.PrimaryOwner"/> and <see cref="AppRole.SecondaryOwner"/> (an
/// Active seat on THIS farm: another farm's owner holds no seat here), may state it; anyone else is refused <see cref="ShramSafalErrors.Forbidden"/>
/// before the value is even looked at, and nothing is written. A valid statement writes ONE audit row <see cref="AreaSetAction"/> (who, old, new)
/// with the farm row, in one save. The area is the owner's own statement: no other area, plot or report is derived from it or changed by it.
/// </summary>
public sealed class SetFarmStatedAreaHandler(IShramSafalRepository repository, IClock clock)
{
    public const string AreaSetAction = "FarmStatedAreaSet";

    public async Task<Result> HandleAsync(SetFarmStatedAreaCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.FarmId == Guid.Empty || command.ActorUserId == Guid.Empty)
        {
            return Result.Failure(ShramSafalErrors.InvalidCommand);
        }

        var farm = await repository.GetFarmByIdAsync(command.FarmId, ct);
        if (farm is null)
        {
            return Result.Failure(ShramSafalErrors.FarmNotFound);
        }

        var role = await repository.GetUserRoleForFarmAsync(command.FarmId, command.ActorUserId, ct);
        if (role is not (AppRole.PrimaryOwner or AppRole.SecondaryOwner))
        {
            return Result.Failure(ShramSafalErrors.Forbidden);
        }

        if (command.Acres is not { } asked || Farm.NormalizeStatedArea(asked) is null)
        {
            return Result.Failure(ShramSafalErrors.StatedAreaInvalid);
        }

        var old = farm.StatedAreaAcres;
        farm.SetStatedArea(asked, clock.UtcNow);

        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "Farm",
                entityId: command.FarmId,
                action: AreaSetAction,
                actorUserId: command.ActorUserId,
                actorRole: role.Value.ToString(),
                payload: new { farmId = command.FarmId, old, @new = farm.StatedAreaAcres },
                farmId: command.FarmId,
                clientCommandId: null,
                appVersion: string.IsNullOrWhiteSpace(command.ClientAppVersion) ? "unknown" : command.ClientAppVersion,
                deviceId: string.IsNullOrWhiteSpace(command.AuditDeviceId) ? "unknown" : command.AuditDeviceId,
                ipHash: string.IsNullOrWhiteSpace(command.AuditIpHash) ? "sha256:unknown" : command.AuditIpHash),
            ct);
        await repository.SaveChangesAsync(ct);

        return Result.Success();
    }
}
