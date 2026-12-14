// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17)
using Microsoft.EntityFrameworkCore;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Configurations;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotFarmProfileStore"/>. Reads and adds over the request's own <see cref="ShramSafalDbContext"/> (the app role:
/// SELECT and INSERT on <c>ssf.pilot_farm_profiles</c>, nothing else; the table has no row-level security). It reads only this
/// table, never a farm row: whether a farm is a pilot farm is the handler's check, through the audited cross-farm read. Only the
/// two indexes that keep each farm's history one line are caught; every other failure escapes.
/// </summary>
internal sealed class PilotFarmProfileStore(ShramSafalDbContext db) : IPilotFarmProfileStore
{
    public Task<PilotFarmProfile?> FindAsync(Guid profileId, CancellationToken ct) =>
        db.PilotFarmProfiles.AsNoTracking().FirstOrDefaultAsync(p => p.Id == profileId, ct);

    public Task<bool> IsReplacedAsync(Guid profileId, CancellationToken ct) =>
        db.PilotFarmProfiles.AsNoTracking().AnyAsync(p => p.ReplacesProfileId == profileId, ct);

    public Task<bool> FarmHasProfileAsync(Guid farmId, CancellationToken ct) =>
        db.PilotFarmProfiles.AsNoTracking().AnyAsync(p => p.FarmId == farmId, ct);

    public async Task<bool> TryAddAsync(PilotFarmProfile profile, CancellationToken ct)
    {
        db.PilotFarmProfiles.Add(profile);
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg
                                           && pg.ConstraintName is PilotFarmProfileConfiguration.UniqueReplacesIndex
                                               or PilotFarmProfileConfiguration.UniqueFirstRowIndex)
        {
            db.Entry(profile).State = EntityState.Detached;
            return false;
        }
    }

    public async Task<IReadOnlyList<PilotFarmProfile>> ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct)
    {
        if (farmIds.Count == 0)
        {
            return [];
        }

        var ids = farmIds.Distinct().ToList();
        return await db.PilotFarmProfiles
            .AsNoTracking()
            .Where(p => ids.Contains(p.FarmId))
            .OrderBy(p => p.EnteredAtUtc).ThenBy(p => p.Id)
            .ToListAsync(ct);
    }
}
