// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — 11 Dec 2026: every Company MIS view failed to refresh (42501).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.Bootstrapper.Jobs;
using AgriSync.BuildingBlocks.Analytics;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests;

/// <summary>
/// The <c>mis.*</c> materialized views are refreshed by the OWNER role, through the <c>SECURITY DEFINER</c> function
/// <c>mis.refresh_views()</c> made by the analytics migration <see cref="RefreshMigration"/>; the app role only calls it.
///
/// <para><b>The bug this guards (PC test server log, 9, 10 and 11 Dec 2026).</b> <c>MisRefreshJob</c> ran
/// <c>REFRESH MATERIALIZED VIEW</c> itself, on the app-role connection (<c>AnalyticsDb ?? UserDb</c>). Refresh is
/// owner-only in Postgres 16 and the views belong to the role that ran the migrations, so every view failed with
/// <c>42501: must be owner of materialized view</c> and every Company MIS number stayed frozen while shown as
/// current.</para>
///
/// <para>Every privilege proof runs on the real <c>agrisync_app</c> connection holding only what the migration chain
/// itself grants it — nothing is granted here, so a grant the migration forgot fails these facts. Each fact builds and
/// drops its own scratch database. <c>RequiresPostgres</c>: unreachable Postgres throws, never skips.</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class MisViewRefreshOwnerFunctionTests : IAsyncLifetime
{
    private const string RefreshMigration = "20261211100000_AddMisViewRefreshFunction";
    private const string MigrationBefore = "20261211090000_ProvisionAnalyticsEventPartitions";

    private const string AppRoleUser = TestRoleCredentials.AppRoleUser;

    /// <summary>
    /// The refresh order the job kept in its C# array until 11 Dec 2026, stated here independently of the function.
    /// ORDER MATTERS: <c>subscription_farms</c> before its two consumers; <c>wvfd_weekly</c> before
    /// <c>engagement_tier</c> and R2; <c>schedule_compliance_weekly</c> before R5; the three DWC siblings, and
    /// <c>dwc_score_per_farm_week</c> — which joins all of them — LAST.
    /// </summary>
    private static readonly string[] ExpectedOrder =
    [
        "mis.wvfd_weekly",
        "mis.log_verify_lag",
        "mis.correction_rate",
        "mis.voice_log_share",
        "mis.schedule_compliance_weekly",
        "mis.schedule_unscheduled_ratio",
        "mis.gemini_cost_per_farm",
        "mis.farmer_suffering_watchlist",
        "mis.alert_r9_api_error_spike",
        "mis.alert_r10_voice_degraded",
        "mis.admin_scope_health",
        "mis.subscription_farms",
        "mis.silent_churn_watchlist",
        "mis.zero_engagement_farms",
        "mis.engagement_tier",
        "mis.activation_funnel",
        "mis.d30_retention_paying",
        "mis.schedule_migration_rate",
        "mis.api_health_24h",
        "mis.alert_r1_smooth_decay",
        "mis.alert_r2_wau_vs_wvfd",
        "mis.alert_r3_rubber_stamp",
        "mis.alert_r4_voice_decay",
        "mis.alert_r5_compliance_plateau",
        "mis.alert_r6_flash_churn",
        "mis.alert_r7_correction_rising",
        "mis.alert_r8_referral_quality",
        "mis.action_simplicity_p50_per_farm",
        "mis.repeat_curve_per_farm",
        "mis.gaming_signals_per_farm",
        "mis.dwc_score_per_farm_week",
    ];

    /// <summary>
    /// <c>mis</c> materialized views deliberately NOT refreshed by the function. Empty on 11 Dec 2026: every one is.
    /// A view added here must say why, in a comment, next to it.
    /// </summary>
    private static readonly string[] DeliberatelyNotRefreshed = [];

    /// <summary>
    /// The view the facts break or prove a refresh with. Only it reads <c>api.slow</c> events (and only it casts
    /// <c>props-&gt;&gt;'latencyMs'</c>), so an <c>api.slow</c> row changes it and no other view.
    /// </summary>
    private const string ProbeView = "mis.api_health_24h";

    private string _adminConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _scratchConn = string.Empty;
    private string _appConn = string.Empty;
    private readonly List<ServiceProvider> _providers = [];

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();

        _scratchDbName = $"mis_refresh_fn_{Guid.NewGuid():N}";
        await using var admin = new NpgsqlConnection(_adminConn);
        await admin.OpenAsync();

        await using (var create = admin.CreateCommand())
        {
            create.CommandText = $"CREATE DATABASE \"{_scratchDbName}\"";
            await create.ExecuteNonQueryAsync();
        }

        await using var confirm = admin.CreateCommand();
        confirm.CommandText = "SELECT 1 FROM pg_database WHERE datname = @db";
        confirm.Parameters.AddWithValue("db", _scratchDbName);
        if (await confirm.ExecuteScalarAsync() is null)
        {
            throw new InvalidOperationException(
                $"MIS refresh function: scratch database '{_scratchDbName}' is absent from pg_database "
                + "immediately after CREATE DATABASE.");
        }

        _scratchConn = new NpgsqlConnectionStringBuilder(_adminConn) { Database = _scratchDbName }.ConnectionString;
        _appConn = new NpgsqlConnectionStringBuilder(_adminConn)
        {
            Database = _scratchDbName,
            Username = AppRoleUser,
            Password = TestRoleCredentials.AppRolePassword,
        }.ConnectionString;
    }

    public async Task DisposeAsync()
    {
        foreach (var provider in _providers)
        {
            await provider.DisposeAsync();
        }

        if (string.IsNullOrEmpty(_scratchDbName) || string.IsNullOrEmpty(_adminConn))
        {
            return;
        }

        try
        {
            NpgsqlConnection.ClearAllPools();
            await using var admin = new NpgsqlConnection(_adminConn);
            await admin.OpenAsync();
            await using (var terminate = admin.CreateCommand())
            {
                terminate.CommandText =
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = @db AND pid <> pg_backend_pid()";
                terminate.Parameters.AddWithValue("db", _scratchDbName);
                await terminate.ExecuteNonQueryAsync();
            }

            await using var drop = admin.CreateCommand();
            drop.CommandText = $"DROP DATABASE IF EXISTS \"{_scratchDbName}\"";
            await drop.ExecuteNonQueryAsync();
        }
        catch
        {
            // Best-effort teardown; a leaked scratch database is harmless.
        }
    }

    // ═════════════════════════════════════════════════════════════════════════
    // (a) The app role refreshes every view through the owner function
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// As the app role, <c>mis.refresh_views()</c> refreshes every listed view, in the fixed order, and writes one
    /// <c>mis.view_refreshes</c> row per view, all sharing one <c>run_id</c>. The refresh is real: an event the owner
    /// inserts before the call is absent from <see cref="ProbeView"/> until the call, and counted after it. A second
    /// call finds every view populated with a unique index, so every refresh is CONCURRENTLY (readers not blocked).
    /// Fails while the migration is absent (42883: the function does not exist).
    /// </summary>
    [Fact]
    public async Task As_the_app_role_the_owner_function_refreshes_every_listed_view_in_order_and_records_one_run()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await AssertAppRoleIsNotVacuousAsync();

        var testStart = await ScalarAsync<DateTime>(_scratchConn, "SELECT clock_timestamp()");
        var endpoint = $"/mis-refresh-proof/{Guid.NewGuid():N}";
        await InsertApiSlowEventAsOwnerAsync(endpoint, latencyMs: "120");
        (await ProbeErrorCountAsync(endpoint)).Should().Be(
            0, "staging: the view has not been refreshed since the event was inserted, so it cannot count it yet");

        var first = await CallRefreshAsAppRoleAsync();

        first.Select(r => r.ViewName).Should().Equal(
            ExpectedOrder, "the function refreshes the fixed list in the fixed order, dwc_score_per_farm_week last");
        first.Should().OnlyContain(r => r.Ok, "every view must refresh as the app role; failures: " + Failures(first));
        first.Should().OnlyContain(r => r.ErrorText == null);
        first.Should().OnlyContain(r => r.ElapsedMs >= 0, "elapsed_ms is the cost of each view's refresh");
        first.Select(r => r.RunId).Distinct().Should().ContainSingle("one call is one run: every row shares its run_id");
        var runId = first[0].RunId;

        var recorded = await ReadRecordedRunAsAppRoleAsync(runId);
        recorded.Select(r => r.ViewName).Should().BeEquivalentTo(
            ExpectedOrder, "one mis.view_refreshes row per view per run, readable by the app role");
        recorded.Should().OnlyContain(r => r.Ok && r.ErrorText == null);
        recorded.Should().OnlyContain(r => r.ElapsedMs >= 0);
        recorded.Should().OnlyContain(
            r => r.RefreshedAtUtc > testStart, "every row was written by this run, after the test began");

        (await ProbeErrorCountAsync(endpoint)).Should().Be(
            1, "the refresh really ran: the event inserted before the call is now counted by the view");
        (await ScalarAsync<long>(_scratchConn, "SELECT count(*) FROM pg_matviews WHERE schemaname = 'mis' AND NOT ispopulated"))
            .Should().Be(0, "after one run every mis view is populated, including those created WITH NO DATA");

        var second = await CallRefreshAsAppRoleAsync();
        second.Select(r => r.ViewName).Should().Equal(ExpectedOrder);
        second.Should().OnlyContain(
            r => r.Ok && r.Concurrently,
            "every view is now populated and has a unique index, so each refresh is CONCURRENTLY; failures: " + Failures(second));
        second[0].RunId.Should().NotBe(runId, "each call is a new run");
        second.Select(r => r.RunId).Distinct().Should().ContainSingle();
    }

    // ═════════════════════════════════════════════════════════════════════════
    // (b) The app role still cannot refresh, rename or drop a view itself
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// The function gives the app role exactly one new power — to run the fixed refresh — and nothing over the views
    /// themselves. A direct REFRESH (plain or CONCURRENTLY), a RENAME and a DROP of a <c>mis</c> view all still
    /// fail with 42501, even on <c>mis.wvfd_weekly</c>, which the app role may read. The app role also cannot replace
    /// the function. Guards the premise the design rests on: passes before and after the fix.
    /// </summary>
    [Fact]
    public async Task The_app_role_still_cannot_refresh_rename_or_drop_a_mis_view_or_replace_the_function()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await AssertAppRoleIsNotVacuousAsync();

        foreach (var view in new[] { ProbeView, "mis.wvfd_weekly", "mis.dwc_score_per_farm_week" })
        {
            await AssertAppRoleRefusedAsync($"REFRESH MATERIALIZED VIEW {view};", "42501", $"refresh of {view} is owner-only");
            await AssertAppRoleRefusedAsync(
                $"REFRESH MATERIALIZED VIEW CONCURRENTLY {view};", "42501", $"concurrent refresh of {view} is owner-only");
            await AssertAppRoleRefusedAsync(
                $"ALTER MATERIALIZED VIEW {view} RENAME TO hijacked_{Guid.NewGuid():N};", "42501", $"{view} cannot be renamed by the app role");
            await AssertAppRoleRefusedAsync($"DROP MATERIALIZED VIEW {view};", "42501", $"{view} cannot be dropped by the app role");
        }

        await AssertAppRoleRefusedAsync(
            "CREATE OR REPLACE FUNCTION mis.refresh_views() RETURNS void LANGUAGE sql AS 'SELECT 1';",
            "42501",
            "the app role has no CREATE on schema mis, so it cannot replace the owner's function");

        (await ScalarAsync<long>(_scratchConn, "SELECT count(*) FROM pg_matviews WHERE schemaname = 'mis'"))
            .Should().Be(ExpectedOrder.Length + DeliberatelyNotRefreshed.Length, "every refused DDL left every view in place");
    }

    // ═════════════════════════════════════════════════════════════════════════
    // (c) Fixed search_path, SECURITY DEFINER, and who may call it / write the log
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// The function is <c>SECURITY DEFINER</c> with <c>search_path=mis, pg_temp</c> pinned (so no caller-made
    /// object can be found first), takes no arguments, and is owned by the role that owns the views. PUBLIC cannot
    /// execute it; the app role can. The app role may read <c>mis.view_refreshes</c> and may not write it — checked in
    /// the catalog and by trying.
    /// </summary>
    [Fact]
    public async Task The_function_is_security_definer_with_a_fixed_search_path_and_the_app_role_may_only_call_it_and_read_the_log()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await AssertAppRoleIsNotVacuousAsync();

        var fn = await ReadFunctionCatalogAsync();
        fn.Should().NotBeNull("migration " + RefreshMigration + " creates mis.refresh_views()");
        fn!.SecurityDefiner.Should().BeTrue("the function runs as its owner, the role that owns the views");
        fn.Config.Should().Contain("search_path=mis, pg_temp", "the search_path is pinned, pg_temp last");
        fn.ArgumentCount.Should().Be(0, "the caller chooses nothing: the list is fixed inside the function");
        fn.Owner.Should().Be(
            await ScalarAsync<string>(
                _scratchConn,
                "SELECT pg_get_userbyid(c.relowner)::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                + "WHERE n.nspname = 'mis' AND c.relname = 'wvfd_weekly'"),
            "the function is owned by the migrating role, which owns the views it refreshes");

        (await ScalarAsync<bool>(_scratchConn, "SELECT has_function_privilege('public', 'mis.refresh_views()', 'EXECUTE')"))
            .Should().BeFalse("EXECUTE is revoked from PUBLIC");
        (await ScalarAsync<bool>(_scratchConn, $"SELECT has_function_privilege('{AppRoleUser}', 'mis.refresh_views()', 'EXECUTE')"))
            .Should().BeTrue("the app role is the one role granted EXECUTE");

        (await ScalarAsync<bool>(_scratchConn, $"SELECT has_table_privilege('{AppRoleUser}', 'mis.view_refreshes', 'SELECT')"))
            .Should().BeTrue("the app role reads the refresh log");
        foreach (var privilege in new[] { "INSERT", "UPDATE", "DELETE", "TRUNCATE" })
        {
            (await ScalarAsync<bool>(_scratchConn, $"SELECT has_table_privilege('{AppRoleUser}', 'mis.view_refreshes', '{privilege}')"))
                .Should().BeFalse($"only the owner function writes the refresh log; the app role has no {privilege}");
        }

        await AssertAppRoleRefusedAsync(
            "INSERT INTO mis.view_refreshes (run_id, view_name, refreshed_at_utc, ok, elapsed_ms) "
            + "VALUES (gen_random_uuid(), 'mis.wvfd_weekly', now(), true, 0);",
            "42501",
            "a forged 'refreshed' row would make a stale number look current");
        await AssertAppRoleRefusedAsync("UPDATE mis.view_refreshes SET ok = true;", "42501", "the app role cannot rewrite the log");
        await AssertAppRoleRefusedAsync("DELETE FROM mis.view_refreshes;", "42501", "the app role cannot erase the log");
    }

    // ═════════════════════════════════════════════════════════════════════════
    // (d) One failing view is recorded and does not stop the others
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// Real bad data breaks one view's refresh: an <c>api.slow</c> event whose <c>latencyMs</c> is not a number makes
    /// <see cref="ProbeView"/>'s <c>::numeric</c> cast fail (22P02). The function itself is unchanged. That view gets
    /// <c>ok=false</c> with the error text; every other view — including the twelve listed after it — still refreshes.
    /// </summary>
    [Fact]
    public async Task One_failing_view_is_recorded_with_its_error_and_every_other_view_still_refreshes()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await AssertAppRoleIsNotVacuousAsync();
        await InsertApiSlowEventAsOwnerAsync($"/mis-refresh-bad/{Guid.NewGuid():N}", latencyMs: "not-a-number");
        var probeRowsBefore = await ScalarAsync<long>(_scratchConn, $"SELECT count(*) FROM {ProbeView}");

        var rows = await CallRefreshAsAppRoleAsync();

        rows.Select(r => r.ViewName).Should().Equal(ExpectedOrder, "the loop goes on past the failure, to the end of the list");
        var failed = rows.Where(r => !r.Ok).ToList();
        failed.Should().ContainSingle("only the probe view reads the bad row; failures: " + Failures(rows));
        failed[0].ViewName.Should().Be(ProbeView);
        failed[0].ErrorText.Should().Contain("22P02").And.Contain("invalid input syntax");

        var recorded = await ReadRecordedRunAsAppRoleAsync(rows[0].RunId);
        recorded.Should().HaveCount(ExpectedOrder.Length);
        var recordedFailure = recorded.Single(r => !r.Ok);
        recordedFailure.ViewName.Should().Be(ProbeView);
        recordedFailure.ErrorText.Should().Contain("22P02");
        recorded.Where(r => r.ViewName != ProbeView).Should().OnlyContain(r => r.Ok && r.ErrorText == null);

        (await ScalarAsync<long>(_scratchConn, $"SELECT count(*) FROM {ProbeView}")).Should().Be(
            probeRowsBefore, "the failed refresh rolled back to its own savepoint: the view keeps its previous content");
    }

    /// <summary>
    /// A listed view that no longer exists (dropped by hand, or by a later migration that forgot to recreate it) is
    /// recorded as failed with 42P01, and the rest of the list still refreshes.
    /// </summary>
    [Fact]
    public async Task A_listed_view_that_no_longer_exists_is_recorded_as_failed_and_the_rest_still_refresh()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await ExecAsync(_scratchConn, $"DROP MATERIALIZED VIEW {ProbeView};");

        var rows = await CallRefreshAsAppRoleAsync();

        rows.Select(r => r.ViewName).Should().Equal(ExpectedOrder);
        var failed = rows.Where(r => !r.Ok).ToList();
        failed.Should().ContainSingle("only the dropped view fails; failures: " + Failures(rows));
        failed[0].ViewName.Should().Be(ProbeView);
        failed[0].ErrorText.Should().Contain("42P01");
    }

    // ═════════════════════════════════════════════════════════════════════════
    // (e) No mis materialized view is left out
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// Every materialized view in schema <c>mis</c> is on the function's list (read by calling it), apart from the
    /// explicit <see cref="DeliberatelyNotRefreshed"/> exceptions, and every listed view exists. A future migration that
    /// adds a <c>mis</c> view without adding it to the function fails here instead of silently going stale.
    /// </summary>
    [Fact]
    public async Task Every_materialized_view_in_schema_mis_is_on_the_function_list()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);

        var inCatalog = new List<string>();
        await using (var conn = new NpgsqlConnection(_scratchConn))
        {
            await conn.OpenAsync();
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT 'mis.' || matviewname FROM pg_matviews WHERE schemaname = 'mis' ORDER BY 1";
            await using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                inCatalog.Add(reader.GetString(0));
            }
        }

        var listed = (await CallRefreshAsAppRoleAsync()).Select(r => r.ViewName).ToList();

        listed.Should().OnlyHaveUniqueItems();
        inCatalog.Except(DeliberatelyNotRefreshed).Should().BeEquivalentTo(
            listed,
            "every mis materialized view must be refreshed by mis.refresh_views() or be named, with a reason, in "
            + "DeliberatelyNotRefreshed. Missing from the function: "
            + string.Join(", ", inCatalog.Except(DeliberatelyNotRefreshed).Except(listed))
            + ". Listed but not in the catalog: " + string.Join(", ", listed.Except(inCatalog)));
    }

    // ═════════════════════════════════════════════════════════════════════════
    // The app-role job
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// The job as production runs it (app role, <c>ConnectionStrings:AnalyticsDb</c>), with one view broken by bad
    /// data: one Information line per refreshed view, exactly one Error naming the failed view, and an Information line
    /// with the run's total duration. The run's cost is also in the log table: the sum of <c>elapsed_ms</c> by run_id.
    /// </summary>
    [Fact]
    public async Task The_app_role_job_logs_each_refreshed_view_names_the_failed_one_and_logs_the_run_total()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await AssertAppRoleIsNotVacuousAsync();
        await InsertApiSlowEventAsOwnerAsync($"/mis-refresh-bad/{Guid.NewGuid():N}", latencyMs: "not-a-number");

        var logger = new ListLogger<MisRefreshJob>();
        var result = await JobAsAppRole(logger).RunOnceAsync(CancellationToken.None);

        result.RunId.Should().NotBeNull("the job reached the function");
        result.Views.Select(v => v.ViewName).Should().Equal(ExpectedOrder);
        result.FailedCount.Should().Be(1);
        result.Views.Select(v => v.RunId).Distinct().Should().ContainSingle();

        var errors = logger.Lines.Where(l => l.Level >= LogLevel.Error).ToList();
        errors.Should().ContainSingle("only the probe view failed; got: " + Dump(logger));
        errors[0].Text.Should().Contain(ProbeView).And.Contain("22P02");

        foreach (var view in ExpectedOrder.Where(v => v != ProbeView))
        {
            logger.Lines.Should().ContainSingle(
                l => l.Level == LogLevel.Information && l.Text.StartsWith($"Refreshed {view} ", StringComparison.Ordinal),
                $"each refreshed view gets one Information line; {view} had none. Log: " + Dump(logger));
        }

        var total = logger.Lines.Where(l => l.Text.StartsWith("Completed Company MIS refresh run", StringComparison.Ordinal)).ToList();
        total.Should().ContainSingle();
        total[0].Level.Should().Be(LogLevel.Information);
        total[0].Text.Should().Contain(result.RunId!.Value.ToString())
            .And.Contain($"{ExpectedOrder.Length - 1}/{ExpectedOrder.Length} views refreshed")
            .And.Contain($"in {result.ElapsedMilliseconds}ms");
        logger.Lines.Should().NotContain(l => l.Level == LogLevel.Warning);

        var recordedCost = await ScalarAsync<long>(
            _appConn, $"SELECT COALESCE(sum(elapsed_ms), -1)::bigint FROM mis.view_refreshes WHERE run_id = '{result.RunId}'");
        recordedCost.Should().Be(
            result.Views.Sum(v => (long)v.ElapsedMilliseconds), "a run's cost is the sum of elapsed_ms by run_id");
    }

    /// <summary>
    /// On a database where the owner migration has not run (the test server's state until it is deployed), the job
    /// refreshes nothing and raises one Error that names the migration and says the owner role must run it.
    /// </summary>
    [Fact]
    public async Task Without_the_owner_migration_the_app_role_job_raises_one_error_pointing_at_it()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn, analyticsFinalTarget: MigrationBefore);

        var logger = new ListLogger<MisRefreshJob>();
        var result = await JobAsAppRole(logger).RunOnceAsync(CancellationToken.None);

        result.Should().BeSameAs(MisRefreshRunResult.NotRun);
        var errors = logger.Lines.Where(l => l.Level >= LogLevel.Error).ToList();
        errors.Should().ContainSingle("got: " + Dump(logger));
        errors[0].Text.Should().Contain("NOT refreshed").And.Contain(RefreshMigration).And.Contain("owner role");
    }

    // ═════════════════════════════════════════════════════════════════════════
    // Down, and the views are never touched
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// The migration changes no view's owner or privileges (Up and Down both). Down drops the function and the log
    /// table (they hold no user data); re-applying brings them back and the app role can call the function again.
    /// </summary>
    [Fact]
    public async Task The_migration_never_touches_a_view_and_reverting_it_drops_only_the_function_and_the_log()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn, analyticsFinalTarget: MigrationBefore);
        var before = await ReadViewOwnersAndAclsAsync();
        before.Should().HaveCount(ExpectedOrder.Length);
        (await FunctionAndTableExistAsync()).Should().Be((false, false), "staging: before the migration neither exists");

        await MigrateAnalyticsAsync(target: null);
        (await ReadAppliedAnalyticsMigrationsAsync()).Should().Contain(RefreshMigration);
        (await FunctionAndTableExistAsync()).Should().Be((true, true));
        (await ReadViewOwnersAndAclsAsync()).Should().BeEquivalentTo(before, "Up changes no view's owner or privileges");

        await MigrateAnalyticsAsync(MigrationBefore);
        (await ReadAppliedAnalyticsMigrationsAsync()).Should().NotContain(RefreshMigration, "Down() ran");
        (await FunctionAndTableExistAsync()).Should().Be((false, false), "Down drops the function and the log table");
        (await ReadViewOwnersAndAclsAsync()).Should().BeEquivalentTo(before, "Down changes no view's owner or privileges");

        await MigrateAnalyticsAsync(target: null);
        (await FunctionAndTableExistAsync()).Should().Be((true, true));
        var rows = await CallRefreshAsAppRoleAsync();
        rows.Should().OnlyContain(r => r.Ok, "re-applied, the function works for the app role again; failures: " + Failures(rows));
    }

    // ═════════════════════════════════════════════════════════════════════════
    // Harness
    // ═════════════════════════════════════════════════════════════════════════

    private sealed record RefreshRow(
        string ViewName, bool Ok, string? ErrorText, int ElapsedMs, Guid RunId, DateTime RefreshedAtUtc, bool Concurrently);

    private sealed record RecordedRow(string ViewName, bool Ok, string? ErrorText, int ElapsedMs, DateTime RefreshedAtUtc);

    private sealed record FunctionCatalog(bool SecurityDefiner, string[] Config, int ArgumentCount, string Owner);

    private static string Failures(IEnumerable<RefreshRow> rows) =>
        string.Join(" | ", rows.Where(r => !r.Ok).Select(r => $"{r.ViewName}: {r.ErrorText}"));

    private static string Dump(ListLogger<MisRefreshJob> logger) =>
        string.Join(" | ", logger.Lines.Select(l => $"{l.Level}: {l.Text}"));

    private MisRefreshJob JobAsAppRole(ILogger<MisRefreshJob> logger)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:AnalyticsDb"] = _appConn })
            .Build();
        var provider = new ServiceCollection().AddSingleton<IConfiguration>(config).BuildServiceProvider();
        _providers.Add(provider);
        return new MisRefreshJob(provider, logger);
    }

    private async Task<List<RefreshRow>> CallRefreshAsAppRoleAsync()
    {
        await using var conn = new NpgsqlConnection(_appConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandTimeout = 300;
        cmd.CommandText = """
            SELECT r.view_name, r.ok, r.error_text, r.elapsed_ms, r.run_id, r.refreshed_at_utc, r.concurrent_refresh
            FROM mis.refresh_views() WITH ORDINALITY AS r(view_name, ok, error_text, elapsed_ms, run_id, refreshed_at_utc, concurrent_refresh, n)
            ORDER BY r.n;
            """;
        var rows = new List<RefreshRow>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            rows.Add(new RefreshRow(
                reader.GetString(0),
                reader.GetBoolean(1),
                reader.IsDBNull(2) ? null : reader.GetString(2),
                reader.GetInt32(3),
                reader.GetGuid(4),
                reader.GetDateTime(5),
                reader.GetBoolean(6)));
        }

        return rows;
    }

    private async Task<List<RecordedRow>> ReadRecordedRunAsAppRoleAsync(Guid runId)
    {
        await using var conn = new NpgsqlConnection(_appConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT view_name, ok, error_text, elapsed_ms, refreshed_at_utc
            FROM mis.view_refreshes WHERE run_id = @run;
            """;
        cmd.Parameters.AddWithValue("run", runId);
        var rows = new List<RecordedRow>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            rows.Add(new RecordedRow(
                reader.GetString(0),
                reader.GetBoolean(1),
                reader.IsDBNull(2) ? null : reader.GetString(2),
                reader.GetInt32(3),
                reader.GetDateTime(4)));
        }

        return rows;
    }

    private async Task<FunctionCatalog?> ReadFunctionCatalogAsync()
    {
        await using var conn = new NpgsqlConnection(_scratchConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT p.prosecdef, COALESCE(p.proconfig, ARRAY[]::text[]), p.pronargs::int, pg_get_userbyid(p.proowner)::text
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'mis' AND p.proname = 'refresh_views';
            """;
        await using var reader = await cmd.ExecuteReaderAsync();
        if (!await reader.ReadAsync())
        {
            return null;
        }

        return new FunctionCatalog(reader.GetBoolean(0), reader.GetFieldValue<string[]>(1), reader.GetInt32(2), reader.GetString(3));
    }

    private async Task<(bool Function, bool Table)> FunctionAndTableExistAsync()
    {
        var function = await ScalarAsync<bool>(_scratchConn, "SELECT to_regprocedure('mis.refresh_views()') IS NOT NULL");
        var table = await ScalarAsync<bool>(_scratchConn, "SELECT to_regclass('mis.view_refreshes') IS NOT NULL");
        return (function, table);
    }

    private async Task<List<string>> ReadViewOwnersAndAclsAsync()
    {
        await using var conn = new NpgsqlConnection(_scratchConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT c.relname || ' owner=' || pg_get_userbyid(c.relowner) || ' acl=' || COALESCE(c.relacl::text, '<default>')
            FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'mis' AND c.relkind = 'm'
            ORDER BY c.relname;
            """;
        var rows = new List<string>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            rows.Add(reader.GetString(0));
        }

        return rows;
    }

    private async Task<long> ProbeErrorCountAsync(string endpoint)
    {
        await using var conn = new NpgsqlConnection(_scratchConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"SELECT COALESCE((SELECT error_count FROM {ProbeView} WHERE endpoint = @endpoint), 0)::bigint";
        cmd.Parameters.AddWithValue("endpoint", endpoint);
        return (long)(await cmd.ExecuteScalarAsync())!;
    }

    private Task InsertApiSlowEventAsOwnerAsync(string endpoint, string latencyMs) => ExecAsync(
        _scratchConn,
        "INSERT INTO analytics.events (event_id, event_type, occurred_at_utc, actor_role, trigger, props) "
        + "VALUES (@id, 'api.slow', now(), 'system', 'system', jsonb_build_object('endpoint', @endpoint::text, 'latencyMs', @latency::text));",
        ("id", Guid.NewGuid()),
        ("endpoint", endpoint),
        ("latency", latencyMs));

    private async Task AssertAppRoleRefusedAsync(string sql, string expectedSqlState, string because)
    {
        var act = () => ExecAsync(_appConn, sql);
        (await act.Should().ThrowAsync<PostgresException>(because)).Which.SqlState.Should().Be(expectedSqlState, because);
    }

    private async Task AssertAppRoleIsNotVacuousAsync()
    {
        var privileged = await ScalarAsync<bool>(
            _appConn, "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user");
        privileged.Should().BeFalse("a superuser app role would make every privilege proof here vacuous");

        var ownsAView = await ScalarAsync<bool>(
            _scratchConn,
            "SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
            + $"WHERE n.nspname = 'mis' AND c.relkind = 'm' AND pg_has_role('{AppRoleUser}', c.relowner, 'USAGE'))");
        ownsAView.Should().BeFalse("the app role must not own (or be a member of the owner of) a mis view, as on the test server");
    }

    private async Task MigrateAnalyticsAsync(string? target)
    {
        await using var analytics = new AnalyticsDbContext(IntegrationMigrationChain.AnalyticsOptions(_scratchConn));
        await analytics.Database.GetService<IMigrator>().MigrateAsync(target);
    }

    private async Task<List<string>> ReadAppliedAnalyticsMigrationsAsync()
    {
        await using var analytics = new AnalyticsDbContext(IntegrationMigrationChain.AnalyticsOptions(_scratchConn));
        return (await analytics.Database.GetAppliedMigrationsAsync()).ToList();
    }

    private static async Task ExecAsync(string connectionString, string sql, params (string Name, object Value)[] parameters)
    {
        await using var conn = new NpgsqlConnection(connectionString);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<T> ScalarAsync<T>(string connectionString, string sql)
    {
        await using var conn = new NpgsqlConnection(connectionString);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        return (T)(await cmd.ExecuteScalarAsync())!;
    }

    private sealed class ListLogger<T> : ILogger<T>
    {
        public List<(LogLevel Level, string Text)> Lines { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Add((logLevel, formatter(state, exception)));
    }
}
