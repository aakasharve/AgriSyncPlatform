// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3)
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Configurations;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotResearchEventStore"/>. Reads and adds over the request's own <see cref="ShramSafalDbContext"/> (the app role:
/// SELECT and INSERT on <c>ssf.pilot_research_events</c>, nothing else; the table has no row-level security). The farm and record
/// check, and the privacy redaction, go through the audited cross-farm factory (the migration role, which owns the table): one
/// <c>admin_cross_tenant</c> audit row each, naming the staff member. Only the one-correction-per-row unique index is caught;
/// every other failure escapes.
/// </summary>
internal sealed class PilotResearchEventStore(
    ShramSafalDbContext db,
    IAdminDbContextFactory<ShramSafalDbContext> adminDbFactory) : IPilotResearchEventStore
{
    /// <summary>The event and every row of its correction chain (both directions), by <c>replaces_event_id</c>.</summary>
    private const string ChainSql = """
        WITH RECURSIVE chain(id) AS (
            SELECT e.id FROM ssf.pilot_research_events e WHERE e.id = {0}
            UNION
            SELECT CASE WHEN e.replaces_event_id = c.id THEN e.id ELSE e.replaces_event_id END
              FROM ssf.pilot_research_events e
              JOIN chain c ON e.replaces_event_id = c.id OR e.id = c.id
             WHERE e.replaces_event_id IS NOT NULL
        )
        """;

    public async Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct)
    {
        var farm = new FarmId(farmId);
        await using var admin = await adminDbFactory.CreateAsync(
            $"{nameof(PilotResearchEventStore)}.farm-check", adminUserId, ct);
        if (!await admin.Farms.AsNoTracking().AnyAsync(f => f.Id == farm, ct))
        {
            return PilotFarmCheck.FarmMissing;
        }

        if (recordId is { } record
            && !await admin.DailyLogs.AsNoTracking().AnyAsync(l => l.Id == record && l.FarmId == farm, ct))
        {
            return PilotFarmCheck.RecordNotOnFarm;
        }

        return PilotFarmCheck.Ok;
    }

    public Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct) =>
        db.PilotResearchEvents.AsNoTracking().FirstOrDefaultAsync(e => e.Id == eventId, ct);

    public Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct) =>
        db.PilotResearchEvents.AsNoTracking().AnyAsync(e => e.ReplacesEventId == eventId, ct);

    public async Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct)
    {
        db.PilotResearchEvents.Add(researchEvent);
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg
                                           && pg.ConstraintName == PilotResearchEventConfiguration.UniqueReplacesIndex)
        {
            db.Entry(researchEvent).State = EntityState.Detached;
            return false;
        }
    }

    public async Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(
        IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct)
    {
        if (farmIds.Count == 0)
        {
            return [];
        }

        var ids = farmIds.ToList();
        return await db.PilotResearchEvents
            .AsNoTracking()
            .Where(e => ids.Contains(e.FarmId) && (e.EventDate >= fromDay || e.WorkDay >= fromDay))
            .OrderBy(e => e.EnteredAtUtc).ThenBy(e => e.Id)
            .ToListAsync(ct);
    }

    public async Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct)
    {
        // The audit row names the event: the reason is the record of who redacted what.
        await using var admin = await adminDbFactory.CreateAsync(
            $"{nameof(PilotResearchEventStore)}.redact-words:{eventId:D}", adminUserId, ct);
        await using var tx = await admin.Database.BeginTransactionAsync(ct);

        if (!await admin.PilotResearchEvents.AsNoTracking().AnyAsync(e => e.Id == eventId, ct))
        {
            return null;
        }

        var changed = await admin.Database.ExecuteSqlRawAsync(
            ChainSql
            + "UPDATE ssf.pilot_research_events SET what_happened = NULL, follow_up = NULL, words_erased_at_utc = {1} "
            + "WHERE id IN (SELECT id FROM chain) AND (what_happened IS NOT NULL OR follow_up IS NOT NULL)",
            new object[] { eventId, nowUtc },
            ct);

        var left = await admin.Database
            .SqlQueryRaw<int>(
                ChainSql + @"SELECT count(*)::int AS ""Value"" FROM ssf.pilot_research_events "
                + "WHERE id IN (SELECT id FROM chain) AND (what_happened IS NOT NULL OR follow_up IS NOT NULL)",
                eventId)
            .ToListAsync(ct);
        if (left.Single() != 0)
        {
            throw new InvalidOperationException($"Redaction left {left.Single()} rows of the event's chain still holding words.");
        }

        await tx.CommitAsync(ct);
        return changed;
    }
}
