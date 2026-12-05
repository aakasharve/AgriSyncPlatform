// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3; founder D-204; doctrine P4, E4)
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// The reads that answer with bare lines or a bare count for ONE PLOT cannot be filtered by their caller, so the records whose
/// "which plot" is not answered (<see cref="OpenPlace"/>) are taken out here. Looked up ONCE PER FARM per unit of work, like the
/// farm's superseded lines (a per-plot caller pays nothing extra after the first plot), and forgotten on every save.
/// </summary>
internal sealed partial class ShramSafalRepository
{
    private readonly Dictionary<Guid, HashSet<Guid>> _openPlaceLogsOfFarm = [];

    /// <summary>Bare lines of ONE farm without those of records whose place is not decided.</summary>
    private async Task<List<LogTask>> OnlyDecidedPlaceLinesAsync(FarmId farmId, List<LogTask> tasks, CancellationToken ct)
    {
        if (tasks.Count == 0)
        {
            return tasks;
        }

        var open = await OpenPlaceLogsOfFarmAsync(farmId, ct);
        return open.Count == 0 ? tasks : tasks.Where(t => !open.Contains(t.DailyLogId)).ToList();
    }

    /// <summary>
    /// The farm's records whose place is not decided now. One read finds the records any stored version of which carries the mark
    /// (none = nothing more is asked); each of those is then judged by its newest version of this farm, under the same row security.
    /// </summary>
    private async Task<HashSet<Guid>> OpenPlaceLogsOfFarmAsync(FarmId farmId, CancellationToken ct)
    {
        if (_openPlaceLogsOfFarm.TryGetValue((Guid)farmId, out var known))
        {
            return known;
        }

        var open = new HashSet<Guid>();
        var marked = await PlaceMarkedLogIdsAsync(farmId, ct);
        if (marked.Count > 0)
        {
            var logs = await db.DailyLogs.AsNoTracking()
                .Where(l => l.FarmId == farmId && marked.Contains(l.Id))
                .ToListAsync(ct);
            var newest = (await db.DailyLogContents.AsNoTracking()
                    .Where(c => c.FarmId == farmId && marked.Contains(c.DailyLogId))
                    .ToListAsync(ct))
                .GroupBy(c => c.DailyLogId)
                .ToDictionary(versions => versions.Key, versions => versions.MaxBy(c => c.ContentVersion)!);
            open.UnionWith(logs
                .Where(l => newest.TryGetValue(l.Id, out var content) && OpenPlace.IsOpen(l, content.DocumentJson))
                .Select(l => l.Id));
        }

        _openPlaceLogsOfFarm[(Guid)farmId] = open;
        return open;
    }

    private async Task<List<Guid>> PlaceMarkedLogIdsAsync(FarmId farmId, CancellationToken ct)
    {
        if (!db.Database.IsRelational())
        {
            return (await db.DailyLogContents.AsNoTracking().Where(c => c.FarmId == farmId).ToListAsync(ct))
                .Where(c => c.DocumentJson.Contains(OpenPlace.AnchorKey, StringComparison.Ordinal))
                .Select(c => c.DailyLogId)
                .Distinct()
                .ToList();
        }

        // The document is jsonb, so the mark is looked for in its text, in SQL (one farm's rows under its row security).
        var farm = (Guid)farmId;
        return await db.Database
            .SqlQuery<Guid>($"""
                SELECT DISTINCT c.daily_log_id AS "Value" FROM ssf.daily_log_contents c
                WHERE c.farm_id = {farm} AND c.document::text LIKE '%"placeAnchor"%'
                """)
            .ToListAsync(ct);
    }
}
