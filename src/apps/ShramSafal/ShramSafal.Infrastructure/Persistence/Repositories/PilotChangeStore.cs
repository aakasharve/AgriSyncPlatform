// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19)
using Microsoft.EntityFrameworkCore;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Configurations;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotChangeStore"/>. Reads and adds over the request's own <see cref="ShramSafalDbContext"/> (the app role:
/// SELECT and INSERT on <c>ssf.pilot_changes</c>, nothing else; the table has no row-level security and no farm in it, so no
/// farm scope and no cross-farm read is involved). Only the index that keeps one correction per row
/// is caught; every other failure escapes.
/// </summary>
internal sealed class PilotChangeStore(ShramSafalDbContext db) : IPilotChangeStore
{
    public Task<PilotChange?> FindAsync(Guid changeId, CancellationToken ct) =>
        db.PilotChanges.AsNoTracking().FirstOrDefaultAsync(c => c.Id == changeId, ct);

    public Task<bool> IsReplacedAsync(Guid changeId, CancellationToken ct) =>
        db.PilotChanges.AsNoTracking().AnyAsync(c => c.ReplacesChangeId == changeId, ct);

    public async Task<bool> TryAddAsync(PilotChange change, CancellationToken ct)
    {
        db.PilotChanges.Add(change);
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg
                                           && pg.ConstraintName == PilotChangeConfiguration.UniqueReplacesIndex)
        {
            db.Entry(change).State = EntityState.Detached;
            return false;
        }
    }

    public async Task<IReadOnlyList<PilotChange>> ListAsync(CancellationToken ct) =>
        await db.PilotChanges
            .AsNoTracking()
            .OrderBy(c => c.EnteredAtUtc).ThenBy(c => c.Id)
            .ToListAsync(ct);
}
