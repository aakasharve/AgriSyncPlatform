// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18)
using Microsoft.EntityFrameworkCore;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Configurations;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotVoiceCheckStore"/>. Reads and adds over the request's own <see cref="ShramSafalDbContext"/> (the app role:
/// SELECT and INSERT on <c>ssf.pilot_voice_checks</c>, nothing else; the table has no row-level security and no farm in it, so no
/// farm scope and no cross-farm read is involved; it never reads <c>ai_jobs</c>). Only the index that keeps one correction per row
/// is caught; every other failure escapes.
/// </summary>
internal sealed class PilotVoiceCheckStore(ShramSafalDbContext db) : IPilotVoiceCheckStore
{
    public Task<PilotVoiceCheck?> FindAsync(Guid checkId, CancellationToken ct) =>
        db.PilotVoiceChecks.AsNoTracking().FirstOrDefaultAsync(c => c.Id == checkId, ct);

    public Task<bool> IsReplacedAsync(Guid checkId, CancellationToken ct) =>
        db.PilotVoiceChecks.AsNoTracking().AnyAsync(c => c.ReplacesCheckId == checkId, ct);

    public async Task<bool> TryAddAsync(PilotVoiceCheck check, CancellationToken ct)
    {
        db.PilotVoiceChecks.Add(check);
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg
                                           && pg.ConstraintName == PilotVoiceCheckConfiguration.UniqueReplacesIndex)
        {
            db.Entry(check).State = EntityState.Detached;
            return false;
        }
    }

    public async Task<IReadOnlyList<PilotVoiceCheck>> ListAsync(CancellationToken ct) =>
        await db.PilotVoiceChecks
            .AsNoTracking()
            .OrderBy(c => c.EnteredAtUtc).ThenBy(c => c.Id)
            .ToListAsync(ct);
}
