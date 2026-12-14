// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9b)
using AgriSync.BuildingBlocks.Analytics;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IMisViewRefreshReader"/>: one statement on the analytics connection over the log's
/// <c>(view_name, refreshed_at_utc DESC)</c> index. Reads only; never calls <c>mis.refresh_views()</c>. Nothing is caught.
/// </summary>
public sealed class MisViewRefreshReader(AnalyticsDbContext analytics) : IMisViewRefreshReader
{
    public async Task<IReadOnlyList<MisViewRefreshRow>> ReadAsync(IReadOnlyCollection<string> views, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(views);

        var rows = new List<MisViewRefreshRow>();
        if (views.Count == 0)
        {
            return rows;
        }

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
                (SELECT DISTINCT ON (view_name) view_name, refreshed_at_utc, ok
                 FROM mis.view_refreshes
                 WHERE view_name = ANY(@views) AND ok
                 ORDER BY view_name, refreshed_at_utc DESC)
                UNION ALL
                (SELECT DISTINCT ON (view_name) view_name, refreshed_at_utc, ok
                 FROM mis.view_refreshes
                 WHERE view_name = ANY(@views)
                 ORDER BY view_name, refreshed_at_utc DESC)
                """;
            var p = cmd.CreateParameter();
            p.ParameterName = "@views";
            p.Value = views.ToArray();
            cmd.Parameters.Add(p);

            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                rows.Add(new MisViewRefreshRow(r.GetString(0), DateTime.SpecifyKind(r.GetDateTime(1), DateTimeKind.Utc), r.GetBoolean(2)));
            }
        }
        finally
        {
            if (!wasOpen)
            {
                await conn.CloseAsync();
            }
        }

        return rows;
    }
}
