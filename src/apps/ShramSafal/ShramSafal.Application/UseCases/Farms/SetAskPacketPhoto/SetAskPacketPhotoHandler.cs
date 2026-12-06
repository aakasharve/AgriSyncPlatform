using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Farms.FarmSetup;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;

namespace ShramSafal.Application.UseCases.Farms.SetAskPacketPhoto;

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G15; founder 19 Nov 2026: the product packet photo is optional, one more
// trust layer, and the OWNER chooses whether to ask for it every time)

/// <summary>Turn the farm's "ask for the product packet photo every time" switch on or off.</summary>
public sealed record SetAskPacketPhotoCommand(Guid FarmId, bool Ask, FarmSetupCaller Caller);

/// <summary>The farm's packet-photo switch as it stands after the command.</summary>
public sealed record AskPacketPhotoResult(Guid FarmId, bool Ask);

/// <summary>
/// The door of the farm's packet-photo switch. ONLY the farm's primary account holder may turn it; anyone else, whatever authority his seat holds, is
/// refused <see cref="ShramSafalErrors.Forbidden"/> and nothing is written. The same value again is a success that writes nothing. A real change writes
/// ONE audit row <see cref="SwitchSetAction"/> (who, when, old, new) with the farm row, in one save. The switch only makes the phone ask: it refuses,
/// holds and changes no record. Not behind any entitlement.
/// </summary>
public sealed class SetAskPacketPhotoHandler(IShramSafalRepository repository, IClock clock)
{
    public const string SwitchSetAction = "AskPacketPhotoSwitchSet";

    public async Task<Result<AskPacketPhotoResult>> HandleAsync(SetAskPacketPhotoCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.FarmId == Guid.Empty || command.Caller is null || command.Caller.UserId == Guid.Empty)
        {
            return Result.Failure<AskPacketPhotoResult>(ShramSafalErrors.InvalidCommand);
        }

        var farm = await repository.GetFarmByIdAsync(command.FarmId, ct);
        if (farm is null)
        {
            return Result.Failure<AskPacketPhotoResult>(ShramSafalErrors.FarmNotFound);
        }

        if (!await FarmAuthorityGate.IsPrimaryAccountHolderAsync(repository, command.FarmId, command.Caller.UserId, ct))
        {
            return Result.Failure<AskPacketPhotoResult>(ShramSafalErrors.Forbidden);
        }

        var old = farm.AskPacketPhotoEveryTime;
        if (!farm.SetAskPacketPhotoEveryTime(command.Ask, clock.UtcNow))
        {
            return Result.Success(new AskPacketPhotoResult(command.FarmId, farm.AskPacketPhotoEveryTime));
        }

        var role = await repository.GetUserRoleForFarmAsync(command.FarmId, command.Caller.UserId, ct);
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "Farm",
                entityId: command.FarmId,
                action: SwitchSetAction,
                actorUserId: command.Caller.UserId,
                actorRole: role?.ToString() ?? "PrimaryOwner",
                payload: new { farmId = command.FarmId, old, @new = farm.AskPacketPhotoEveryTime },
                farmId: command.FarmId,
                clientCommandId: command.Caller.ClientCommandId,
                appVersion: string.IsNullOrWhiteSpace(command.Caller.ClientAppVersion) ? "unknown" : command.Caller.ClientAppVersion,
                deviceId: string.IsNullOrWhiteSpace(command.Caller.AuditDeviceId) ? "unknown" : command.Caller.AuditDeviceId,
                ipHash: "sha256:unknown"),
            ct);
        await repository.SaveChangesAsync(ct);

        return Result.Success(new AskPacketPhotoResult(command.FarmId, farm.AskPacketPhotoEveryTime));
    }
}
