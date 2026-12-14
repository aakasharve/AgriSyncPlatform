// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T4)
using System.Globalization;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.AI;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotWorkRowsReader"/>, the <see cref="ConfirmedFarmDaysReader"/> pattern: one farm per transaction under its own
/// row-level security scope, every query bounded strictly before the counting instant. The live task lines are stated from the
/// record's stored content versions exactly as the repository and the Company MIS reader do (<see cref="TaskLineSupersession"/>);
/// the phone time is <c>capturedAtUtc</c> in the record's first content row (<see cref="PilotWorkLevels.PhoneTimeFromContents"/>).
/// <c>from_sample_plot</c> (T5) is handed over as stored: true, false, or null when the phone did not say.
/// </summary>
public sealed class PilotWorkRowsReader(ShramSafalDbContext db, AnalyticsDbContext analytics) : IPilotWorkRowsReader
{
    public async Task<PilotWorkRows> ReadAsync(
        IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(farms);

        var logs = new List<PilotLogRow>();
        var voice = new List<PilotVoiceRow>();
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

            logs.AddRange(rows.Value.Logs);
            voice.AddRange(rows.Value.Voice);
        }

        var appEvents = farms.Count == 0
            ? new List<PilotAppEventRow>()
            : await ReadAppEventsAsync(farms.Select(f => f.FarmId).ToArray(), sinceUtc, countedAtUtc, ct);
        return new PilotWorkRows(logs, voice, appEvents, notReadable);
    }

    /// <summary>Runs inside the farm's own scope. Null when the farm row does not come back.</summary>
    private async Task<(List<PilotLogRow> Logs, List<PilotVoiceRow> Voice)?> ReadFarmAsync(
        Guid farmGuid, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct)
    {
        var farmId = new FarmId(farmGuid);
        if (!await db.Farms.AsNoTracking().AnyAsync(f => f.Id == farmId, ct))
        {
            return null;
        }

        var records = await db.DailyLogs
            .AsNoTracking()
            .Where(l => l.FarmId == farmId && l.CreatedAtUtc >= sinceUtc && l.CreatedAtUtc < countedAtUtc)
            .Select(l => new
            {
                l.Id,
                OperatorUserId = (Guid)l.OperatorUserId,
                l.LogDate,
                l.CreatedAtUtc,
                l.DayOutcome,
                l.SourceAiJobId,
                l.FromSamplePlot,
                l.ContentVersion,
                Lines = l.Tasks.ToList(),
            })
            .ToListAsync(ct);

        var ids = records.Select(r => r.Id).ToList();
        // The CompanyMisReader shape: a content row counts only beside its own record on the same farm.
        var contents = await (
                from content in db.DailyLogContents.AsNoTracking()
                join log in db.DailyLogs.AsNoTracking() on content.DailyLogId equals log.Id
                where ids.Contains(content.DailyLogId) && content.FarmId == log.FarmId
                select new { content.DailyLogId, content.ContentVersion, content.DocumentJson })
            .ToListAsync(ct);
        var versions = contents.OrderBy(c => c.ContentVersion).ToLookup(c => c.DailyLogId);

        var checks = await db.VerificationEvents
            .AsNoTracking()
            .Where(v => ids.Contains(v.DailyLogId) && v.OccurredAtUtc < countedAtUtc)
            .Select(v => new { v.DailyLogId, v.Status, v.Reason, By = (Guid)v.VerifiedByUserId, v.OccurredAtUtc })
            .ToListAsync(ct);
        var checksByLog = checks.ToLookup(c => c.DailyLogId);

        var logs = records.Select(r =>
        {
            var mine = versions[r.Id].ToList();
            var superseded = mine.Count > 1 && r.Lines.Count > 0
                ? TaskLineSupersession.SupersededLineIds(r.Id, r.Lines, mine.Select(v => v.DocumentJson).ToList())
                : new HashSet<Guid>();
            return new PilotLogRow(
                farmGuid,
                r.Id,
                r.OperatorUserId,
                r.LogDate,
                DateTime.SpecifyKind(r.CreatedAtUtc, DateTimeKind.Utc),
                PilotWorkLevels.PhoneTimeFromContents(mine.Select(v => (v.ContentVersion, v.DocumentJson))),
                r.Lines.Count(t => !superseded.Contains(t.Id)),
                r.DayOutcome,
                r.FromSamplePlot,
                r.SourceAiJobId,
                checksByLog[r.Id]
                    .Select(c => new PilotCheckRow(c.Status, c.Reason, c.By, DateTime.SpecifyKind(c.OccurredAtUtc, DateTimeKind.Utc)))
                    .ToList());
        }).ToList();

        var jobs = await db.AiJobs
            .AsNoTracking()
            .Where(j => j.FarmId == farmGuid
                        && j.OperationType == AiOperationType.VoiceToStructuredLog
                        && j.CreatedAtUtc >= sinceUtc
                        && j.CreatedAtUtc < countedAtUtc)
            .Select(j => new { j.Id, j.UserId, j.CreatedAtUtc, j.Status })
            .ToListAsync(ct);
        var voice = jobs
            .Select(j => new PilotVoiceRow(
                j.Id, farmGuid, j.UserId, DateTime.SpecifyKind(j.CreatedAtUtc, DateTimeKind.Utc), j.Status == AiJobStatus.Failed))
            .ToList();

        return (logs, voice);
    }

    /// <summary>
    /// <c>closure.started</c> and <c>closure_summary.viewed</c> rows of these farms in the window, on the analytics connection.
    /// A date key that is not a calendar day (<c>yyyy-MM-dd</c>) is handed over as null (the rule then does not count it).
    /// </summary>
    private async Task<List<PilotAppEventRow>> ReadAppEventsAsync(
        Guid[] farmIds, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct)
    {
        var events = new List<PilotAppEventRow>();
        var conn = analytics.Database.GetDbConnection();
        var wasOpen = conn.State == System.Data.ConnectionState.Open;
        if (!wasOpen)
        {
            await conn.OpenAsync(ct);
        }

        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                SELECT farm_id, actor_user_id, event_type, occurred_at_utc, props ->> 'dateKey'
                FROM analytics.events
                WHERE farm_id = ANY(@farms)
                  AND event_type IN ('closure.started', 'closure_summary.viewed')
                  AND occurred_at_utc >= @since
                  AND occurred_at_utc < @counted
                """;
            Add(cmd, "farms", farmIds);
            Add(cmd, "since", sinceUtc);
            Add(cmd, "counted", countedAtUtc);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                DateOnly? dateKey = !r.IsDBNull(4)
                    && DateOnly.TryParseExact(r.GetString(4), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var key)
                        ? key
                        : null;
                events.Add(new PilotAppEventRow(
                    r.GetGuid(0),
                    r.IsDBNull(1) ? null : r.GetGuid(1),
                    r.GetString(2),
                    DateTime.SpecifyKind(r.GetDateTime(3), DateTimeKind.Utc),
                    dateKey));
            }
        }
        finally
        {
            if (!wasOpen)
            {
                await conn.CloseAsync();
            }
        }

        return events;
    }

    private static void Add(System.Data.Common.DbCommand cmd, string name, object value)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.Value = value;
        cmd.Parameters.Add(p);
    }
}
