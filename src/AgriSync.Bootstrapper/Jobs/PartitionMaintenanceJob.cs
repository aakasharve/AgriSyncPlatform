using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Analytics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;
using Serilog.Context;

namespace AgriSync.Bootstrapper.Jobs
{
    /// <summary>
    /// Checks that the monthly range partitions of <c>analytics.events</c> exist a fixed horizon ahead, and raises
    /// the alarm when the ones live inserts land in do not.
    ///
    /// <para>
    /// WHY THIS EXISTS: a missing partition makes EVERY analytics insert in that month raise SQLSTATE 23514, and
    /// <see cref="AnalyticsWriter"/> swallows that error by design — so analytics silently and totally stops. This job
    /// is the alarm the swallow removed: a missing current/next partition is logged at Error level as CRITICAL,
    /// without crashing unrelated traffic.
    /// </para>
    ///
    /// <para>
    /// WHO MAKES PARTITIONS (P0, 11 Dec 2026): the database OWNER role, through the analytics migration
    /// <see cref="OwnerMigration"/>, which makes this month through 24 months ahead. This job runs as the APP role
    /// (<c>ConnectionStrings:AnalyticsDb ?? UserDb</c>), which has no CREATE on schema <c>analytics</c> by design.
    /// It used to issue <c>CREATE TABLE IF NOT EXISTS</c> for every month, and Postgres checks the schema privilege
    /// before IF NOT EXISTS — so it failed with 42501 even for partitions that existed, ensured 0/4 every cycle, and
    /// cried wolf. Now it LOOKS first (catalog read, no privilege needed): an attached partition counts as ensured and
    /// is never re-created. Only a missing one is attempted — which succeeds where the connecting role may create
    /// (e.g. a developer's owner connection) — and the CRITICAL error fires only if the current or next month is
    /// still missing after that.
    /// </para>
    ///
    /// Mirrors <see cref="MisRefreshJob"/>: a <see cref="BackgroundService"/> that resolves the analytics connection
    /// string from configuration and talks to Postgres via Npgsql.
    /// </summary>
    public sealed class PartitionMaintenanceJob : BackgroundService
    {
        /// <summary>The analytics migration that makes the partitions, as the owner role. Named in the alarm.</summary>
        public const string OwnerMigration = "20261211090000_ProvisionAnalyticsEventPartitions";

        /// <summary>
        /// Months beyond the current month to check. 3 gives a wide safety cushion: a missing month is warned about
        /// well before inserts land in it.
        /// </summary>
        private const int MonthsAhead = 3;

        /// <summary>
        /// The partitions currently attached to <c>analytics.events</c>, by name. Reads only the system catalogs, so
        /// it needs no privilege on schema <c>analytics</c>. A same-named table that is NOT attached does not count:
        /// it would not receive inserts.
        /// </summary>
        private const string AttachedPartitionsSql = """
            SELECT child.relname
            FROM pg_inherits i
            JOIN pg_class child ON child.oid = i.inhrelid
            JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
            JOIN pg_class parent ON parent.oid = i.inhparent
            JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
            WHERE parent_ns.nspname = 'analytics'
              AND parent.relname = 'events'
              AND child_ns.nspname = 'analytics';
            """;

        private readonly IServiceProvider _serviceProvider;
        private readonly ILogger<PartitionMaintenanceJob> _logger;
        private readonly TimeSpan _checkInterval = TimeSpan.FromHours(12);

        // Short backoff used when the current/next partition is missing (or could not be checked) — retry soon
        // instead of leaving analytics silently broken for the full _checkInterval.
        private readonly TimeSpan _retryInterval = TimeSpan.FromMinutes(5);

        public PartitionMaintenanceJob(IServiceProvider serviceProvider, ILogger<PartitionMaintenanceJob> logger)
        {
            _serviceProvider = serviceProvider;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _logger.LogInformation(
                "PartitionMaintenanceJob starting; checking analytics.events partitions {MonthsAhead} months ahead.",
                MonthsAhead);

            // Check immediately on startup, then on a slow cadence. A missing current/next partition is a silent
            // total-analytics-loss, so we do not wait for the first interval to elapse.
            while (!stoppingToken.IsCancellationRequested)
            {
                var pass = await RunMaintenancePassAsync(DateOnly.FromDateTime(DateTime.UtcNow), stoppingToken);

                // On a critical failure (current/next partition missing), retry on the short backoff rather than
                // waiting the full cadence — otherwise the alarm goes quiet for 12h.
                var delay = pass.CriticalOk ? _checkInterval : _retryInterval;
                try
                {
                    await Task.Delay(delay, stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }

            _logger.LogInformation("PartitionMaintenanceJob stopping.");
        }

        /// <summary>
        /// One pass: read which partitions exist, attempt CREATE only for the missing ones, read again, and report.
        /// </summary>
        /// <param name="anchorUtc">Any date in the "current" month (the hosted loop passes UTC today).</param>
        /// <param name="ct">Cancellation.</param>
        public async Task<PartitionMaintenancePassResult> RunMaintenancePassAsync(DateOnly anchorUtc, CancellationToken ct)
        {
            using (LogContext.PushProperty("Job", "PartitionMaintenanceJob"))
            {
                using var scope = _serviceProvider.CreateScope();
                var config = scope.ServiceProvider.GetRequiredService<IConfiguration>();
                var connectionString = config.GetConnectionString("AnalyticsDb")
                    ?? config.GetConnectionString("UserDb");

                if (string.IsNullOrEmpty(connectionString))
                {
                    _logger.LogError(
                        "PartitionMaintenanceJob could not resolve an analytics connection string; "
                        + "analytics.events partitions cannot be checked and inserts may be silently dropped.");
                    return PartitionMaintenancePassResult.NotRun;
                }

                await using var conn = new NpgsqlConnection(connectionString);
                try
                {
                    await conn.OpenAsync(ct);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _logger.LogError(
                        ex,
                        "PartitionMaintenanceJob could not connect to the analytics database; "
                        + "partitions may be missing and analytics inserts silently dropped.");
                    return PartitionMaintenancePassResult.NotRun;
                }

                var specs = AnalyticsPartitionPlan.ForHorizon(anchorUtc, MonthsAhead);

                HashSet<string> presentBefore;
                try
                {
                    presentBefore = await ReadAttachedPartitionsAsync(conn, ct);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _logger.LogError(
                        ex,
                        "CRITICAL: PartitionMaintenanceJob could not read which analytics.events partitions exist; "
                        + "if this month's or next month's is missing, analytics inserts are being SILENTLY DROPPED.");
                    return PartitionMaintenancePassResult.NotRun with { Total = specs.Count };
                }

                // Attempt CREATE only for what is missing. The app role is refused (42501) by design; the failure is
                // kept and reported below only if the partition is still missing when we look again.
                var createFailures = new Dictionary<string, Exception>(StringComparer.Ordinal);
                var createAttempts = 0;
                foreach (var spec in specs)
                {
                    if (presentBefore.Contains(spec.TableName))
                    {
                        continue;
                    }

                    ct.ThrowIfCancellationRequested();
                    createAttempts++;
                    try
                    {
                        await using var cmd = conn.CreateCommand();
                        cmd.CommandText =
                            $"CREATE TABLE IF NOT EXISTS {spec.QualifiedName} "
                            + "PARTITION OF analytics.events "
                            + $"FOR VALUES FROM ('{spec.FromInclusive:yyyy-MM-dd}') TO ('{spec.ToExclusive:yyyy-MM-dd}');";
                        await cmd.ExecuteNonQueryAsync(ct);
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        createFailures[spec.TableName] = ex;
                    }
                }

                var presentAfter = presentBefore;
                if (createAttempts > 0)
                {
                    try
                    {
                        presentAfter = await ReadAttachedPartitionsAsync(conn, ct);
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        // Could not look again: judge by what we saw before, so a missing month stays missing.
                        _logger.LogWarning(ex, "PartitionMaintenanceJob could not re-read analytics.events partitions.");
                    }
                }

                var alreadyPresent = 0;
                var created = 0;
                var criticalOk = true;
                for (var i = 0; i < specs.Count; i++)
                {
                    var spec = specs[i];
                    if (presentBefore.Contains(spec.TableName))
                    {
                        alreadyPresent++;
                        continue;
                    }

                    if (presentAfter.Contains(spec.TableName))
                    {
                        created++;
                        _logger.LogInformation(
                            "PartitionMaintenanceJob created missing analytics partition {Partition}.", spec.QualifiedName);
                        continue;
                    }

                    createFailures.TryGetValue(spec.TableName, out var failure);

                    // The current month (i == 0) and next month (i == 1) are the windows live inserts land in RIGHT
                    // NOW. A missing one is the alarm-worthy case.
                    if (i <= 1)
                    {
                        criticalOk = false;
                        _logger.LogError(
                            failure,
                            "CRITICAL: analytics partition {Partition} for [{From:yyyy-MM-dd}..{To:yyyy-MM-dd}) is MISSING; "
                            + "analytics inserts in this window are SILENTLY DROPPED until it exists. Partitions are created "
                            + "by the database owner role through the analytics migration {OwnerMigration}: run the "
                            + "migrations as the owner (--migrate-only). This job runs as the app role, which has no CREATE "
                            + "on schema analytics by design.",
                            spec.QualifiedName, spec.FromInclusive, spec.ToExclusive, OwnerMigration);
                    }
                    else
                    {
                        _logger.LogWarning(
                            failure,
                            "Future analytics partition {Partition} for [{From:yyyy-MM-dd}..{To:yyyy-MM-dd}) is missing; "
                            + "inserts in that month will be dropped unless it exists by then. Partitions are created by the "
                            + "database owner role through the analytics migration {OwnerMigration}.",
                            spec.QualifiedName, spec.FromInclusive, spec.ToExclusive, OwnerMigration);
                    }
                }

                var ensured = alreadyPresent + created;
                _logger.LogInformation(
                    "PartitionMaintenanceJob ensured {Ensured}/{Total} analytics.events partitions through {MonthsAhead} months ahead "
                    + "({AlreadyPresent} already present, {Created} created).",
                    ensured, specs.Count, MonthsAhead, alreadyPresent, created);

                return new PartitionMaintenancePassResult(
                    specs.Count, ensured, alreadyPresent, created, createAttempts, criticalOk);
            }
        }

        private static async Task<HashSet<string>> ReadAttachedPartitionsAsync(NpgsqlConnection conn, CancellationToken ct)
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = AttachedPartitionsSql;
            var names = new HashSet<string>(StringComparer.Ordinal);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                names.Add(reader.GetString(0));
            }

            return names;
        }
    }

    /// <summary>What one <see cref="PartitionMaintenanceJob"/> pass saw and did.</summary>
    /// <param name="Total">Partitions the pass covers (this month through the horizon).</param>
    /// <param name="Ensured">Partitions attached at the end of the pass (<paramref name="AlreadyPresent"/> + <paramref name="Created"/>).</param>
    /// <param name="AlreadyPresent">Found attached before any CREATE; never re-created.</param>
    /// <param name="Created">Missing at first, attached after this pass's CREATE.</param>
    /// <param name="CreateAttempts">CREATE statements issued — one per partition that was missing.</param>
    /// <param name="CriticalOk">False when this month's or next month's partition is missing (or could not be checked).</param>
    public sealed record PartitionMaintenancePassResult(
        int Total, int Ensured, int AlreadyPresent, int Created, int CreateAttempts, bool CriticalOk)
    {
        /// <summary>The pass could not reach the database; nothing was checked.</summary>
        public static PartitionMaintenancePassResult NotRun { get; } = new(0, 0, 0, 0, 0, false);
    }
}
