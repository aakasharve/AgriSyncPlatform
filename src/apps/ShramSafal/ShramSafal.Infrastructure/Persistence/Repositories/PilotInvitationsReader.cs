// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; T16 decision of 14 Dec, built with T12)
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotInvitationsReader"/>, the <see cref="PilotWorkRowsReader"/> pattern: one farm per transaction under its own
/// row-level security scope (<see cref="RlsIdentityScope.RunAsFarmAsync{T}"/>; <c>ssf.farm_personal_invitations</c> is FORCE RLS on
/// its own <c>farm_id</c>, policy <c>p_tenant_farm_personal_invitations</c>), invitations made strictly before the counting instant.
/// Counts only: the person's name, the phone number, the code and the farm's name are never selected. Nothing is caught.
/// </summary>
public sealed class PilotInvitationsReader(ShramSafalDbContext db) : IPilotInvitationsReader
{
    public async Task<PilotInvitationRows> ReadAsync(
        IReadOnlyList<PilotFarm> farms, DateTime countedAtUtc, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(farms);

        var rows = new List<PilotInvitationRow>();
        var notReadable = 0;
        foreach (var farm in farms)
        {
            if (farm.OwnerAccountId == Guid.Empty)
            {
                notReadable++;
                continue;
            }

            var read = await RlsIdentityScope.RunAsFarmAsync(
                db, farm.FarmId, farm.OwnerAccountId, actorUserId: null,
                token => ReadFarmAsync(farm.FarmId, countedAtUtc, token),
                ct);
            if (read is null)
            {
                notReadable++;
                continue;
            }

            rows.AddRange(read);
        }

        return new PilotInvitationRows(rows, notReadable);
    }

    /// <summary>Runs inside the farm's own scope. Null when the farm row does not come back.</summary>
    private async Task<List<PilotInvitationRow>?> ReadFarmAsync(Guid farmGuid, DateTime countedAtUtc, CancellationToken ct)
    {
        var farmId = new FarmId(farmGuid);
        if (!await db.Farms.AsNoTracking().AnyAsync(f => f.Id == farmId, ct))
        {
            return null;
        }

        var invitations = await db.PersonalInvitations
            .AsNoTracking()
            .Where(i => i.FarmId == farmId && i.CreatedAtUtc < countedAtUtc)
            .Select(i => new
            {
                i.Id,
                i.Status,
                i.CreatedAtUtc,
                i.ExpiresAtUtc,
                Claimed = i.ClaimedByUserId != null,
            })
            .ToListAsync(ct);

        return invitations
            .Select(i => new PilotInvitationRow(
                farmGuid,
                i.Id,
                i.Status,
                DateTime.SpecifyKind(i.CreatedAtUtc, DateTimeKind.Utc),
                DateTime.SpecifyKind(i.ExpiresAtUtc, DateTimeKind.Utc),
                i.Claimed))
            .ToList();
    }
}
