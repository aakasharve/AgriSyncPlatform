// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15)
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Configurations;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotActionStore"/>. Reads and adds over the request's own <see cref="ShramSafalDbContext"/> (the app role: SELECT and
/// INSERT on <c>ssf.pilot_actions</c>, nothing else; the table has no row-level security). The farm check goes through the audited
/// cross-farm factory (one <c>admin_cross_tenant</c> audit row naming the staff member). Only the two indexes that keep an item's
/// history one line are caught; every other failure escapes.
/// </summary>
internal sealed class PilotActionStore(
    ShramSafalDbContext db,
    IAdminDbContextFactory<ShramSafalDbContext> adminDbFactory) : IPilotActionStore
{
    public async Task<bool> FarmExistsAsync(Guid farmId, Guid adminUserId, CancellationToken ct)
    {
        var farm = new FarmId(farmId);
        await using var admin = await adminDbFactory.CreateAsync($"{nameof(PilotActionStore)}.farm-check", adminUserId, ct);
        return await admin.Farms.AsNoTracking().AnyAsync(f => f.Id == farm, ct);
    }

    public Task<PilotAction?> LatestForItemAsync(string itemKey, CancellationToken ct) =>
        db.PilotActions
            .AsNoTracking()
            .Where(a => a.ItemKey == itemKey && !db.PilotActions.Any(b => b.ReplacesActionId == a.Id))
            .OrderByDescending(a => a.EnteredAtUtc)
            .ThenByDescending(a => a.Id)
            .FirstOrDefaultAsync(ct);

    public async Task<bool> TryAddAsync(PilotAction action, CancellationToken ct)
    {
        db.PilotActions.Add(action);
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg
                                           && (pg.ConstraintName == PilotActionConfiguration.UniqueReplacesIndex
                                               || pg.ConstraintName == PilotActionConfiguration.UniqueFirstRowIndex))
        {
            db.Entry(action).State = EntityState.Detached;
            return false;
        }
    }

    public async Task<IReadOnlyList<PilotAction>> ListAsync(CancellationToken ct) =>
        await db.PilotActions
            .AsNoTracking()
            .OrderBy(a => a.EnteredAtUtc).ThenBy(a => a.Id)
            .ToListAsync(ct);
}
