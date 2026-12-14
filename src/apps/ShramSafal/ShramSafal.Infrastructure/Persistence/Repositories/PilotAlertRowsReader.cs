// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9)
using System.Data.Common;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Finance;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotAlertRowsReader"/>. Per farm the T4 pattern: one farm per transaction under its own row-level security
/// scope (<see cref="RlsIdentityScope.RunAsFarmAsync{T}"/>), every query bounded to [since, counted). The marked repeats are
/// found by the app's own reading (<see cref="SamePurchase.StandingRepeatsAsync"/>) on the same scoped context. Sign-in codes
/// and crash reports on the analytics connection, as <see cref="AdminMisRepository"/> reads <c>public.users</c>: the phone,
/// the code's hash and the report's words are never read into a row. Nothing is caught.
/// </summary>
public sealed class PilotAlertRowsReader(
    ShramSafalDbContext db,
    AnalyticsDbContext analytics,
    IShramSafalRepository repository,
    ILogger<PilotAlertRowsReader> logger) : IPilotAlertRowsReader
{
    public async Task<PilotAlertRows> ReadAsync(
        IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(farms);

        var money = new List<PilotMoneyFarm>();
        var voice = new List<PilotVoiceTiming>();
        var notReadable = 0;
        foreach (var farm in farms)
        {
            if (farm.OwnerAccountId == Guid.Empty)
            {
                notReadable++;
                continue;
            }

            var rows = await RlsIdentityScope.RunAsFarmAsync(
                db, farm.FarmId, farm.OwnerAccountId, actorUserId: null,
                token => ReadFarmAsync(farm.FarmId, sinceUtc, countedAtUtc, token),
                ct);
            if (rows is null)
            {
                notReadable++;
                continue;
            }

            money.Add(rows.Value.Money);
            voice.AddRange(rows.Value.Voice);
        }

        var codes = new List<PilotSignInCode>();
        var ownersNotFound = new HashSet<Guid>();
        var crashes = new List<PilotCrashReport>();
        var conn = analytics.Database.GetDbConnection();
        var wasOpen = conn.State == System.Data.ConnectionState.Open;
        if (!wasOpen)
        {
            await conn.OpenAsync(ct);
        }

        try
        {
            var owners = farms.Select(f => f.OwnerUserId).Where(id => id != Guid.Empty).Distinct().ToArray();
            if (owners.Length > 0)
            {
                await ReadSignInCodesAsync(conn, owners, sinceUtc, countedAtUtc, codes, ownersNotFound, ct);
            }

            await ReadCrashReportsAsync(conn, sinceUtc, countedAtUtc, crashes, ct);
        }
        finally
        {
            if (!wasOpen)
            {
                await conn.CloseAsync();
            }
        }

        return new PilotAlertRows(money, voice, codes, crashes, notReadable, ownersNotFound);
    }

    /// <summary>Runs inside the farm's own scope. Null when the farm row does not come back.</summary>
    private async Task<(PilotMoneyFarm Money, List<PilotVoiceTiming> Voice)?> ReadFarmAsync(
        Guid farmGuid, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct)
    {
        var farmId = new FarmId(farmGuid);
        if (!await db.Farms.AsNoTracking().AnyAsync(f => f.Id == farmId, ct))
        {
            return null;
        }

        var entries = await db.CostEntries
            .AsNoTracking()
            .Where(e => e.FarmId == farmId && e.CreatedAtUtc >= sinceUtc && e.CreatedAtUtc < countedAtUtc)
            .ToListAsync(ct);
        var standing = await SamePurchase.StandingRepeatsAsync(repository, farmGuid, entries, logger, ct);

        var jobs = await db.AiJobs
            .AsNoTracking()
            .Where(j => j.FarmId == farmGuid
                        && j.OperationType == AiOperationType.VoiceToStructuredLog
                        && j.CreatedAtUtc >= sinceUtc
                        && j.CreatedAtUtc < countedAtUtc)
            .Select(j => new { j.Id, j.UserId, j.CreatedAtUtc, j.CompletedAtUtc })
            .ToListAsync(ct);

        return (
            new PilotMoneyFarm(farmGuid, entries, standing),
            jobs.Select(j => new PilotVoiceTiming(
                    j.Id,
                    farmGuid,
                    j.UserId,
                    DateTime.SpecifyKind(j.CreatedAtUtc, DateTimeKind.Utc),
                    j.CompletedAtUtc is { } done ? DateTime.SpecifyKind(done, DateTimeKind.Utc) : null))
                .ToList());
    }

    /// <summary>
    /// Every code made in the window for each owner's stored phone (<c>public.users.phone</c>, the same normalised value the
    /// sign-in stores in <c>phone_number_normalized</c>). Purpose and status as stored; nothing else.
    /// </summary>
    private static async Task ReadSignInCodesAsync(
        DbConnection conn,
        Guid[] owners,
        DateTime sinceUtc,
        DateTime countedAtUtc,
        List<PilotSignInCode> codes,
        HashSet<Guid> ownersNotFound,
        CancellationToken ct)
    {
        var found = new HashSet<Guid>();
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """SELECT u."Id" FROM public.users u WHERE u."Id" = ANY(@owners)""";
            Add(cmd, "@owners", owners);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                found.Add(r.GetGuid(0));
            }
        }

        ownersNotFound.UnionWith(owners.Where(o => !found.Contains(o)));

        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT u."Id", o.created_at_utc, o.purpose, o.status
                FROM public.users u
                JOIN public.otp_challenges o ON o.phone_number_normalized = u.phone
                WHERE u."Id" = ANY(@owners)
                  AND o.created_at_utc >= @since
                  AND o.created_at_utc < @counted
                """;
            Add(cmd, "@owners", owners);
            Add(cmd, "@since", sinceUtc);
            Add(cmd, "@counted", countedAtUtc);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                codes.Add(new PilotSignInCode(
                    r.GetGuid(0),
                    DateTime.SpecifyKind(r.GetDateTime(1), DateTimeKind.Utc),
                    r.GetInt16(2),
                    r.GetInt32(3)));
            }
        }
    }

    /// <summary>Every <c>client.error</c> row of the window: its type and its farm, never its words.</summary>
    private static async Task ReadCrashReportsAsync(
        DbConnection conn, DateTime sinceUtc, DateTime countedAtUtc, List<PilotCrashReport> crashes, CancellationToken ct)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT occurred_at_utc, farm_id, props->>'type'
            FROM analytics.events
            WHERE event_type = 'client.error'
              AND occurred_at_utc >= @since
              AND occurred_at_utc < @counted
            """;
        Add(cmd, "@since", sinceUtc);
        Add(cmd, "@counted", countedAtUtc);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct))
        {
            crashes.Add(new PilotCrashReport(
                DateTime.SpecifyKind(r.GetDateTime(0), DateTimeKind.Utc),
                r.IsDBNull(1) ? null : r.GetGuid(1),
                r.IsDBNull(2) ? null : r.GetString(2)));
        }
    }

    private static void Add(DbCommand cmd, string name, object value)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.Value = value;
        cmd.Parameters.Add(p);
    }
}
