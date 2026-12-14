// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T13)
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotPlotsReader"/>, the <see cref="PilotInvitationsReader"/> pattern: one farm per transaction under its own
/// row-level security scope (<see cref="RlsIdentityScope.RunAsFarmAsync{T}"/>; <c>ssf.plots</c> is FORCE RLS on its own
/// <c>farm_id</c>, policy <c>p_tenant_plots</c>), plots made strictly before the counting instant. Only the farm, the plot id and
/// the area are selected (never the plot's name or group). Sample plots never reach <c>ssf.plots</c> (they live only on the
/// phone), so every row is a real plot. Nothing is caught.
/// </summary>
public sealed class PilotPlotsReader(ShramSafalDbContext db) : IPilotPlotsReader
{
    public async Task<PilotPlotRows> ReadAsync(
        IReadOnlyList<PilotFarm> farms, DateTime countedAtUtc, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(farms);

        var rows = new List<PilotPlotRow>();
        var notReadable = new HashSet<Guid>();
        foreach (var farm in farms)
        {
            if (farm.OwnerAccountId == Guid.Empty)
            {
                notReadable.Add(farm.FarmId);
                continue;
            }

            var read = await RlsIdentityScope.RunAsFarmAsync(
                db, farm.FarmId, farm.OwnerAccountId, actorUserId: null,
                token => ReadFarmAsync(farm.FarmId, countedAtUtc, token),
                ct);
            if (read is null)
            {
                notReadable.Add(farm.FarmId);
                continue;
            }

            rows.AddRange(read);
        }

        return new PilotPlotRows(rows, notReadable);
    }

    /// <summary>Runs inside the farm's own scope. Null when the farm row does not come back.</summary>
    private async Task<List<PilotPlotRow>?> ReadFarmAsync(Guid farmGuid, DateTime countedAtUtc, CancellationToken ct)
    {
        var farmId = new FarmId(farmGuid);
        if (!await db.Farms.AsNoTracking().AnyAsync(f => f.Id == farmId, ct))
        {
            return null;
        }

        var plots = await db.Plots
            .AsNoTracking()
            .Where(p => p.FarmId == farmId && p.CreatedAtUtc < countedAtUtc)
            .Select(p => new { p.Id, p.AreaInAcres })
            .ToListAsync(ct);

        return plots.Select(p => new PilotPlotRow(farmGuid, p.Id, p.AreaInAcres)).ToList();
    }
}
