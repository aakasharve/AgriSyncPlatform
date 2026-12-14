using System;
using System.Collections.Generic;
using System.Linq;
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
    /// Keeps the Company MIS numbers current: asks the database to refresh the <c>mis.*</c> materialized views, as soon
    /// as the app starts and then every <c>CompanyMis:RefreshIntervalMinutes</c> (default 60; see
    /// <see cref="CompanyMisRefreshSettings"/>).
    ///
    /// <para>
    /// <b>WHO REFRESHES (11 Dec 2026).</b> The database OWNER role, through the <c>SECURITY DEFINER</c> function
    /// <c>mis.refresh_views()</c> made by the analytics migration <see cref="OwnerMigration"/>. This job connects as the
    /// APP role (<c>ConnectionStrings:AnalyticsDb ?? UserDb</c>) and only calls it. It used to run
    /// <c>REFRESH MATERIALIZED VIEW</c> itself; refresh is owner-only in Postgres 16, so on the PC test server every view
    /// failed with <c>42501: must be owner of materialized view</c> (9, 10 and 11 Dec) and every Company MIS number
    /// stayed frozen while being shown as current.
    /// </para>
    ///
    /// <para>
    /// The list of views and their ORDER now live in that function (bases first, <c>dwc_score_per_farm_week</c> last),
    /// not here. The function refreshes each view on its own, records one <c>mis.view_refreshes</c> row per view (one
    /// <c>run_id</c> per call, with each view's <c>elapsed_ms</c>), and returns the same rows; this job logs each one —
    /// Information when refreshed, Error naming the view when not — and the run's total duration.
    /// </para>
    ///
    /// <para>
    /// <b>CADENCE.</b> Hourly by default, not daily: the Control Room shows "not measured" for any number older than
    /// twice the interval, so a daily refresh would blank the numbers for most of the day. A failed or thrown run is
    /// logged and never stops the next one.
    /// </para>
    /// </summary>
    public sealed class MisRefreshJob : BackgroundService
    {
        /// <summary>The analytics migration that makes <c>mis.refresh_views()</c>, as the owner role. Named in the alarm.</summary>
        public const string OwnerMigration = "20261211100000_AddMisViewRefreshFunction";

        /// <summary>
        /// One call refreshes every view inside ONE statement. Npgsql's default command timeout (30 s) would cancel a
        /// long run and roll all of it back, log rows included, so the call gets its own, generous limit.
        /// </summary>
        public static readonly TimeSpan RunCommandTimeout = TimeSpan.FromMinutes(30);

        /// <summary>Postgres <c>undefined_function</c>: the owner migration has not run on this database.</summary>
        private const string UndefinedFunctionSqlState = "42883";

        /// <summary>The rows in the function's own order (its fixed list), read with WITH ORDINALITY.</summary>
        private const string RefreshSql = """
            SELECT r.view_name, r.ok, r.error_text, r.elapsed_ms, r.run_id, r.refreshed_at_utc, r.concurrent_refresh
            FROM mis.refresh_views() WITH ORDINALITY
                 AS r(view_name, ok, error_text, elapsed_ms, run_id, refreshed_at_utc, concurrent_refresh, n)
            ORDER BY r.n;
            """;

        private readonly IServiceProvider _serviceProvider;
        private readonly ILogger<MisRefreshJob> _logger;
        private readonly TimeProvider _timeProvider;

        /// <param name="serviceProvider">Root provider; the configuration is read from it.</param>
        /// <param name="logger">Logger.</param>
        /// <param name="timeProvider">Clock for the interval wait and the run duration; the system clock when omitted.</param>
        public MisRefreshJob(IServiceProvider serviceProvider, ILogger<MisRefreshJob> logger, TimeProvider? timeProvider = null)
        {
            _serviceProvider = serviceProvider;
            _logger = logger;
            _timeProvider = timeProvider ?? TimeProvider.System;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            var interval = CompanyMisRefreshSettings.ResolveRefreshInterval(
                _serviceProvider.GetService<IConfiguration>(), _logger);

            _logger.LogInformation(
                "MisRefreshJob starting; the Company MIS views refresh now and then every {IntervalMinutes} minutes.",
                (int)interval.TotalMinutes);

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await RunOnceAsync(stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    // A run never stops the runs after it.
                    _logger.LogError(
                        ex,
                        "MIS refresh run failed; the next run is in {IntervalMinutes} minutes.",
                        (int)interval.TotalMinutes);
                }

                try
                {
                    await Task.Delay(interval, _timeProvider, stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }

            _logger.LogInformation("MisRefreshJob stopping.");
        }

        /// <summary>
        /// One run: one call of <c>mis.refresh_views()</c> as the configured (app) role, each returned view logged.
        /// Never throws for a database problem (it is logged at Error and <see cref="MisRefreshRunResult.NotRun"/> is
        /// returned); only cancellation propagates.
        /// </summary>
        public async Task<MisRefreshRunResult> RunOnceAsync(CancellationToken ct)
        {
            using (LogContext.PushProperty("Job", "MisRefreshJob"))
            {
                _logger.LogInformation("Starting a Company MIS view refresh run.");

                using var scope = _serviceProvider.CreateScope();
                var config = scope.ServiceProvider.GetRequiredService<IConfiguration>();
                var connectionString = config.GetConnectionString("AnalyticsDb") ?? config.GetConnectionString("UserDb");
                if (string.IsNullOrEmpty(connectionString))
                {
                    _logger.LogError(
                        "MIS views were NOT refreshed: no AnalyticsDb (or UserDb) connection string is configured.");
                    return MisRefreshRunResult.NotRun;
                }

                var started = _timeProvider.GetTimestamp();
                var views = new List<MisViewRefreshRow>();

                NpgsqlConnection conn;
                try
                {
                    conn = new NpgsqlConnection(connectionString);
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex, "MIS views were NOT refreshed: could not connect to the analytics database.");
                    return MisRefreshRunResult.NotRun;
                }

                await using (conn)
                {
                    try
                    {
                        await conn.OpenAsync(ct);
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        _logger.LogError(ex, "MIS views were NOT refreshed: could not connect to the analytics database.");
                        return MisRefreshRunResult.NotRun;
                    }

                    try
                    {
                        await using var cmd = conn.CreateCommand();
                        cmd.CommandText = RefreshSql;
                        cmd.CommandTimeout = (int)RunCommandTimeout.TotalSeconds;
                        await using var reader = await cmd.ExecuteReaderAsync(ct);
                        while (await reader.ReadAsync(ct))
                        {
                            views.Add(new MisViewRefreshRow(
                                ViewName: reader.GetString(0),
                                Ok: reader.GetBoolean(1),
                                ErrorText: reader.IsDBNull(2) ? null : reader.GetString(2),
                                ElapsedMilliseconds: reader.GetInt32(3),
                                RunId: reader.GetGuid(4),
                                RefreshedAtUtc: reader.GetDateTime(5),
                                Concurrent: reader.GetBoolean(6)));
                        }
                    }
                    catch (PostgresException ex) when (ex.SqlState == UndefinedFunctionSqlState)
                    {
                        _logger.LogError(
                            ex,
                            "MIS views were NOT refreshed: mis.refresh_views() does not exist on this database. It is made by "
                            + "the analytics migration {OwnerMigration}: run the migrations as the database owner role "
                            + "(--migrate-only). This job runs as the app role, which cannot refresh a view itself.",
                            OwnerMigration);
                        return MisRefreshRunResult.NotRun;
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        _logger.LogError(ex, "MIS views were NOT refreshed: the call to mis.refresh_views() failed.");
                        return MisRefreshRunResult.NotRun;
                    }
                }

                var elapsed = _timeProvider.GetElapsedTime(started);

                foreach (var view in views)
                {
                    if (!view.Ok)
                    {
                        // Failure isolation is in the function: one failing view does not block the others.
                        _logger.LogError(
                            "Failed to refresh materialized view {ViewName}: {Error}. The other views were still refreshed.",
                            view.ViewName,
                            view.ErrorText);
                    }
                    else if (view.Concurrent)
                    {
                        _logger.LogInformation(
                            "Refreshed {ViewName} concurrently in {ElapsedMilliseconds}ms.",
                            view.ViewName,
                            view.ElapsedMilliseconds);
                    }
                    else
                    {
                        // Created WITH NO DATA (or no unique index): CONCURRENTLY is refused until one plain refresh.
                        _logger.LogInformation(
                            "Refreshed {ViewName} with a plain refresh (it had never been populated, or has no unique index) in {ElapsedMilliseconds}ms.",
                            view.ViewName,
                            view.ElapsedMilliseconds);
                    }
                }

                var result = new MisRefreshRunResult(
                    views.Count > 0 ? views[0].RunId : null,
                    views,
                    (long)elapsed.TotalMilliseconds);

                _logger.LogInformation(
                    "Completed Company MIS refresh run {RunId}: {Refreshed}/{Total} views refreshed, {Failed} failed, "
                    + "in {TotalElapsedMilliseconds}ms ({ViewsElapsedMilliseconds}ms inside the views).",
                    result.RunId,
                    views.Count - result.FailedCount,
                    views.Count,
                    result.FailedCount,
                    result.ElapsedMilliseconds,
                    views.Sum(v => (long)v.ElapsedMilliseconds));

                return result;
            }
        }
    }

    /// <summary>One row returned by <c>mis.refresh_views()</c> (and written to <c>mis.view_refreshes</c>).</summary>
    /// <param name="ViewName">Schema-qualified, e.g. <c>mis.wvfd_weekly</c>.</param>
    /// <param name="Ok">False when this view's refresh failed; the others still ran.</param>
    /// <param name="ErrorText">SQLSTATE and message when <paramref name="Ok"/> is false; otherwise null.</param>
    /// <param name="ElapsedMilliseconds">This view's refresh cost.</param>
    /// <param name="RunId">Shared by every row of one call.</param>
    /// <param name="RefreshedAtUtc">When this view's refresh began: the instant its data is as of.</param>
    /// <param name="Concurrent">True when <c>REFRESH ... CONCURRENTLY</c> was used; false for a plain refresh.</param>
    public sealed record MisViewRefreshRow(
        string ViewName,
        bool Ok,
        string? ErrorText,
        int ElapsedMilliseconds,
        Guid RunId,
        DateTime RefreshedAtUtc,
        bool Concurrent);

    /// <summary>What one <see cref="MisRefreshJob"/> run saw.</summary>
    /// <param name="RunId">The function's run id; null when the run did not reach the function.</param>
    /// <param name="Views">One row per view, in refresh order.</param>
    /// <param name="ElapsedMilliseconds">The whole run, as the job measured it.</param>
    public sealed record MisRefreshRunResult(Guid? RunId, IReadOnlyList<MisViewRefreshRow> Views, long ElapsedMilliseconds)
    {
        /// <summary>The run could not call the function; nothing was refreshed.</summary>
        public static MisRefreshRunResult NotRun { get; } = new(null, Array.Empty<MisViewRefreshRow>(), 0);

        /// <summary>Views whose refresh failed in this run.</summary>
        public int FailedCount => Views.Count(v => !v.Ok);
    }
}
