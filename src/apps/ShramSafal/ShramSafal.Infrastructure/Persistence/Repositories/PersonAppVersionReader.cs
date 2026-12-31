using System.Data;
using AgriSync.BuildingBlocks.Analytics;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPersonAppVersionReader"/> over <c>analytics.events</c>. The same lock as <see cref="AdminOpsRepository"/>'s
/// app.seen reads: only rows the SERVER wrote (no actor, role <c>system</c>), so nothing a phone sends can name its own version
/// here twice or for somebody else. A row that names no version is skipped.
/// </summary>
internal sealed class PersonAppVersionReader(AnalyticsDbContext analytics) : IPersonAppVersionReader
{
    private const string ServerRows = "event_type = 'app.seen' AND actor_user_id IS NULL AND actor_role = 'system'";

    public async Task<IReadOnlyList<AppSeenRow>> ReadAsync(IReadOnlyCollection<Guid> personIds, CancellationToken ct = default)
    {
        if (personIds.Count == 0)
        {
            return [];
        }

        return await WithCommandAsync(async cmd =>
        {
            cmd.CommandText = $"""
                SELECT props->>'personId', props->>'appVersion', props->>'platform', MAX(occurred_at_utc)
                FROM analytics.events
                WHERE {ServerRows}
                  AND props->>'personId' = ANY(@people)
                GROUP BY 1, 2, 3
                """;
            var people = cmd.CreateParameter();
            people.ParameterName = "@people";
            people.Value = personIds.Select(id => id.ToString("D")).ToArray();
            cmd.Parameters.Add(people);

            var rows = new List<AppSeenRow>();
            using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                if (!Guid.TryParse(r.GetString(0), out var person)) continue;
                if (r.IsDBNull(1) || string.IsNullOrWhiteSpace(r.GetString(1))) continue;
                rows.Add(new AppSeenRow(
                    person, r.GetString(1), DateTime.SpecifyKind(r.GetDateTime(3), DateTimeKind.Utc), r.IsDBNull(2) ? null : r.GetString(2)));
            }

            return (IReadOnlyList<AppSeenRow>)rows;
        }, ct);
    }

    public Task<DateTime?> CountedSinceUtcAsync(CancellationToken ct = default) =>
        WithCommandAsync(async cmd =>
        {
            cmd.CommandText = $"SELECT MIN(occurred_at_utc) FROM analytics.events WHERE {ServerRows}";
            return await cmd.ExecuteScalarAsync(ct) is DateTime first ? DateTime.SpecifyKind(first, DateTimeKind.Utc) : (DateTime?)null;
        }, ct);

    private async Task<T> WithCommandAsync<T>(Func<System.Data.Common.DbCommand, Task<T>> read, CancellationToken ct)
    {
        var conn = analytics.Database.GetDbConnection();
        var wasOpen = conn.State == ConnectionState.Open;
        if (!wasOpen) await conn.OpenAsync(ct);
        try
        {
            using var cmd = conn.CreateCommand();
            return await read(cmd);
        }
        finally { if (!wasOpen) await conn.CloseAsync(); }
    }
}
