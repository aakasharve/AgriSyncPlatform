// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T21)
using AgriSync.BuildingBlocks.Analytics;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotEventStoreReader"/>: one statement over the system catalogue on the analytics connection. Every part
/// attached to <c>analytics.events</c> (<c>pg_inherits</c> to <c>pg_class</c>), its bound as Postgres prints it, and the
/// bound's two quoted instants read as <c>timestamptz</c> (the partition key's own type, so each instant carries its offset
/// and the session's time zone cannot shift it). <c>MINVALUE</c>, <c>MAXVALUE</c> and <c>DEFAULT</c> give no instant and are
/// left in the bound text for the rule. Nothing is created, altered or caught.
/// </summary>
public sealed class PilotEventStoreReader(AnalyticsDbContext analytics) : IPilotEventStoreReader
{
    public async Task<IReadOnlyList<PilotEventPart>> ReadPartsAsync(CancellationToken ct = default)
    {
        var parts = new List<PilotEventPart>();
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
                WITH parts AS (
                    SELECT c.relname::text AS name, pg_catalog.pg_get_expr(c.relpartbound, c.oid) AS bound
                    FROM pg_catalog.pg_inherits i
                    JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
                    JOIN pg_catalog.pg_class parent ON parent.oid = i.inhparent
                    JOIN pg_catalog.pg_namespace n ON n.oid = parent.relnamespace
                    WHERE n.nspname = 'analytics' AND parent.relname = 'events'
                )
                SELECT name,
                       COALESCE(bound, ''),
                       CASE WHEN bound ~ $re$FROM \('[^']+'\)$re$
                            THEN substring(bound from $re$FROM \('([^']+)'\)$re$)::timestamptz END,
                       CASE WHEN bound ~ $re$TO \('[^']+'\)$re$
                            THEN substring(bound from $re$TO \('([^']+)'\)$re$)::timestamptz END
                FROM parts
                ORDER BY name
                """;
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                parts.Add(new PilotEventPart(
                    r.GetString(0),
                    r.GetString(1),
                    r.IsDBNull(2) ? null : DateTime.SpecifyKind(r.GetDateTime(2), DateTimeKind.Utc),
                    r.IsDBNull(3) ? null : DateTime.SpecifyKind(r.GetDateTime(3), DateTimeKind.Utc)));
            }
        }
        finally
        {
            if (!wasOpen)
            {
                await conn.CloseAsync();
            }
        }

        return parts;
    }
}
