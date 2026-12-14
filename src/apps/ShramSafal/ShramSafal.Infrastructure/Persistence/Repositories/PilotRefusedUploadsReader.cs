// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T8, D-154)
using System.Data.Common;
using AgriSync.BuildingBlocks.Analytics;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotRefusedUploadsReader"/>. The refused items come from the <c>sync.mutation_rejected</c> rows the server
/// wrote (<c>props.rejectedItems</c>, <see cref="RejectedWorkItem"/>) on the analytics connection, the
/// <see cref="CompanyMisReader"/> shape (no actor, role <c>system</c>). Every value is read with a guard: an entry that is
/// not an object gives nothing, a farm or person that is not a uuid is null (an unguarded cast is forbidden, C4). The
/// accepted ids come from <c>ssf.sync_mutations</c> on the scoped context. A database refusal (any
/// <see cref="DbException"/>) is logged and answered as not readable, never as no refusals.
/// </summary>
public sealed class PilotRefusedUploadsReader(
    ShramSafalDbContext db,
    AnalyticsDbContext analytics,
    ILogger<PilotRefusedUploadsReader> logger) : IPilotRefusedUploadsReader
{
    private const string Uuid = "'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'";

    public async Task<PilotRefusedRows> ReadAsync(DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default)
    {
        try
        {
            var refusals = await ReadRefusalsAsync(sinceUtc, countedAtUtc, ct);
            var ids = refusals.Select(r => r.ClientRequestId).OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
            var accepted = ids.Length == 0
                ? new HashSet<string>(StringComparer.Ordinal)
                : await ReadAcceptedAsync(ids, countedAtUtc, ct);
            return new PilotRefusedRows(refusals, accepted, NotReadableReason: null);
        }
        catch (DbException ex)
        {
            // The named landing place of a failed read: this Warning, and the box's reason. Type only, never the message.
            logger.LogWarning(
                "PilotRefusedUploadsNotReadable: {ExceptionType}. The refused-uploads box says it cannot be read; it is not zero.",
                ex.GetType().Name);
            return PilotRefusedRows.NotReadable(PilotRefusedUploads.RefusedUploadsNotReadable);
        }
    }

    private async Task<List<PilotRefusalRow>> ReadRefusalsAsync(DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct)
    {
        var rows = new List<PilotRefusalRow>();
        var conn = analytics.Database.GetDbConnection();
        var wasOpen = conn.State == System.Data.ConnectionState.Open;
        if (!wasOpen)
        {
            await conn.OpenAsync(ct);
        }

        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = $$"""
                SELECT e.occurred_at_utc,
                       CASE WHEN e.props->>'personId' ~* {{Uuid}} THEN (e.props->>'personId')::uuid END,
                       item->>'clientRequestId',
                       CASE WHEN item->>'farmId' ~* {{Uuid}} THEN (item->>'farmId')::uuid END,
                       item->>'code'
                FROM analytics.events e
                CROSS JOIN LATERAL jsonb_array_elements(
                    CASE WHEN jsonb_typeof(e.props->'rejectedItems') = 'array' THEN e.props->'rejectedItems' ELSE '[]'::jsonb END
                ) AS item
                WHERE e.event_type = 'sync.mutation_rejected'
                  AND e.actor_user_id IS NULL
                  AND e.actor_role = 'system'
                  AND jsonb_typeof(item) = 'object'
                  AND e.occurred_at_utc >= @since
                  AND e.occurred_at_utc < @counted
                """;
            Add(cmd, "since", DateTime.SpecifyKind(sinceUtc, DateTimeKind.Utc));
            Add(cmd, "counted", DateTime.SpecifyKind(countedAtUtc, DateTimeKind.Utc));
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                rows.Add(new PilotRefusalRow(
                    DateTime.SpecifyKind(r.GetDateTime(0), DateTimeKind.Utc),
                    r.IsDBNull(1) ? null : r.GetGuid(1),
                    r.IsDBNull(2) ? null : RejectedWorkItem.SafeId(r.GetString(2)),
                    r.IsDBNull(3) ? null : r.GetGuid(3),
                    r.IsDBNull(4) ? null : RejectedWorkItem.SafeId(r.GetString(4))));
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

    private async Task<HashSet<string>> ReadAcceptedAsync(string[] ids, DateTime countedAtUtc, CancellationToken ct)
    {
        var accepted = new HashSet<string>(StringComparer.Ordinal);
        var conn = db.Database.GetDbConnection();
        var wasOpen = conn.State == System.Data.ConnectionState.Open;
        if (!wasOpen)
        {
            await conn.OpenAsync(ct);
        }

        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
            cmd.CommandText = """
                SELECT DISTINCT client_request_id
                FROM ssf.sync_mutations
                WHERE client_request_id = ANY(@ids)
                  AND processed_at_utc < @counted
                """;
            Add(cmd, "ids", ids);
            Add(cmd, "counted", DateTime.SpecifyKind(countedAtUtc, DateTimeKind.Utc));
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                accepted.Add(r.GetString(0));
            }
        }
        finally
        {
            if (!wasOpen)
            {
                await conn.CloseAsync();
            }
        }

        return accepted;
    }

    private static void Add(DbCommand cmd, string name, object value)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.Value = value;
        cmd.Parameters.Add(p);
    }
}
