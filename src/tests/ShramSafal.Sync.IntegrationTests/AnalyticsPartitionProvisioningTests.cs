// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — P0 11 Dec 2026: analytics.events had no partition for the month.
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
/// The monthly partitions of <c>analytics.events</c> are made by the OWNER role (the analytics migration
/// <see cref="PartitionMigration"/>), and the app-role <see cref="PartitionMaintenanceJob"/> only checks them.
///
/// <para><b>The bug this guards (test server log, 11 Dec 2026).</b> <c>AnalyticsInitial</c> makes only the month it
/// ran in and the next one. The job that was meant to make the rest connects as the APP role, which has no CREATE on
/// schema <c>analytics</c>, so every cycle failed with 42501 and ensured 0/4 — and <c>CREATE TABLE IF NOT EXISTS</c>
/// fails that way even when the table exists, because Postgres checks the schema first. Once the month rolled past
/// the last partition, every insert failed with 23514 and <c>AnalyticsWriter</c> swallowed it: every analytics event
/// was silently lost.</para>
///
/// <para>Every privilege proof runs on the real <c>agrisync_app</c> connection, granted what production's app role
/// demonstrably holds (it reached the INSERT, so USAGE + INSERT) and nothing more. Each fact builds and drops its own
/// scratch database. <c>RequiresPostgres</c>: unreachable Postgres throws, never skips.</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class AnalyticsPartitionProvisioningTests : IAsyncLifetime
{
    private const string PartitionMigration = "20261211090000_ProvisionAnalyticsEventPartitions";
    private const string MigrationBefore = "20260817150453_WvfdWeekBoundaryToIst";

    /// <summary>The migration's promise, stated here independently of its SQL: this month through 24 months ahead.</summary>
    private const int OwnerHorizonMonthsAhead = 24;

    private const string AppRoleUser = TestRoleCredentials.AppRoleUser;

    private string _adminConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _scratchConn = string.Empty;
    private string _appConn = string.Empty;
    private readonly List<ServiceProvider> _providers = [];

    private static DateOnly TodayUtc => DateOnly.FromDateTime(DateTime.UtcNow);

    /// <summary>This month and next month: the windows live inserts land in.</summary>
    private static IReadOnlyList<AnalyticsPartitionSpec> LiveMonths => AnalyticsPartitionPlan.ForHorizon(TodayUtc, 1);

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();

        _scratchDbName = $"analytics_partitions_{Guid.NewGuid():N}";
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
                $"Analytics partitions: scratch database '{_scratchDbName}' is absent from pg_database "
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
    // The owner migration
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// The test server's state on 11 Dec: <c>AnalyticsInitial</c> ran in an earlier month, so neither this month's
    /// nor next month's partition exists. Staged by applying the chain up to the migration before the new one and
    /// dropping both live partitions as the owner; then the new migration runs. Fails while that migration is absent.
    /// </summary>
    [Fact]
    public async Task The_owner_migration_makes_this_month_and_next_month_when_the_database_has_neither()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn, analyticsFinalTarget: MigrationBefore);
        var live = LiveMonths;

        foreach (var spec in live)
        {
            await ExecAsync(_scratchConn, $"DROP TABLE IF EXISTS {spec.QualifiedName};");
        }

        (await ReadAttachedPartitionsAsync()).Should().NotContain(
            live.Select(s => s.TableName), "staging: the database must lack both live partitions, as the test server did");

        await MigrateAnalyticsAsync(target: null);

        var attached = await ReadAttachedPartitionsAsync();
        attached.Should().Contain(live[0].TableName,
            "this month's partition must exist after the analytics migrations, or every insert now fails with 23514");
        attached.Should().Contain(live[1].TableName,
            "next month's partition must exist after the analytics migrations, or every insert fails from the 1st");
        attached.Should().Contain(
            AnalyticsPartitionPlan.ForHorizon(TodayUtc, OwnerHorizonMonthsAhead).Select(s => s.TableName),
            $"{PartitionMigration} makes this month through {OwnerHorizonMonthsAhead} months ahead");

        // The symptom itself: the app role's insert for right now, and for the first instant of next UTC month, lands.
        await GrantAppRoleLikeProductionAsync();
        await AssertAppRoleIsNotVacuousAsync();
        await InsertEventAsAppRoleAsync(DateTime.UtcNow);
        await InsertEventAsAppRoleAsync(live[1].FromInclusive.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc));
    }

    /// <summary>
    /// After the full chain both live partitions exist, and the app role holds no CREATE on schema analytics — so a
    /// <c>CREATE TABLE IF NOT EXISTS</c> it issues fails with 42501 even for a partition that already exists. That
    /// premise is why the job must look before it creates.
    /// </summary>
    [Fact]
    public async Task After_the_full_chain_both_live_partitions_exist_and_the_app_role_cannot_create_in_analytics()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await GrantAppRoleLikeProductionAsync();
        await AssertAppRoleIsNotVacuousAsync();
        var live = LiveMonths;

        var attached = await ReadAttachedPartitionsAsync();
        attached.Should().Contain(live[0].TableName, "this month's partition must exist after migrations");
        attached.Should().Contain(live[1].TableName, "next month's partition must exist after migrations");

        var canCreate = await ScalarAsync<bool>(
            _scratchConn, $"SELECT has_schema_privilege('{AppRoleUser}', 'analytics', 'CREATE')");
        canCreate.Should().BeFalse("partitions are made by the owner role; the app role gets no CREATE on schema analytics");

        var existing = live[0];
        var create = () => ExecAsync(
            _appConn,
            $"CREATE TABLE IF NOT EXISTS {existing.QualifiedName} PARTITION OF analytics.events "
            + $"FOR VALUES FROM ('{existing.FromInclusive:yyyy-MM-dd}') TO ('{existing.ToExclusive:yyyy-MM-dd}');");
        (await create.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be(
            "42501", "Postgres checks the schema privilege before IF NOT EXISTS, so even an existing partition refuses");
    }

    /// <summary>
    /// Down() must not drop partitions: they hold the events. Reverting the migration leaves every partition in
    /// place, and applying it again over partitions that all exist is a clean no-op.
    /// </summary>
    [Fact]
    public async Task Reverting_the_partition_migration_keeps_every_partition_and_reapplying_it_is_clean()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        var before = await ReadAttachedPartitionsAsync();
        before.Should().Contain(AnalyticsPartitionPlan.ForHorizon(TodayUtc, OwnerHorizonMonthsAhead).Select(s => s.TableName));

        await MigrateAnalyticsAsync(MigrationBefore);
        (await ReadAppliedAnalyticsMigrationsAsync()).Should().NotContain(PartitionMigration, "Down() ran");
        (await ReadAttachedPartitionsAsync()).Should().BeEquivalentTo(before, "Down() must never drop a partition: it holds events");

        await MigrateAnalyticsAsync(target: null);
        (await ReadAppliedAnalyticsMigrationsAsync()).Should().Contain(PartitionMigration);
        (await ReadAttachedPartitionsAsync()).Should().BeEquivalentTo(before, "re-applying over existing partitions adds nothing");
    }

    // ═════════════════════════════════════════════════════════════════════════
    // The app-role job
    // ═════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// The job as production runs it (app role, <c>ConnectionStrings:AnalyticsDb</c>), all partitions present: every
    /// one counted as ensured, no CREATE attempted, nothing logged at Warning or above. Any CREATE this role issues
    /// fails with 42501 and is logged, so the silent log is itself evidence no CREATE was tried.
    /// </summary>
    [Fact]
    public async Task With_every_partition_present_the_app_role_job_ensures_all_attempts_no_create_and_logs_no_error()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await GrantAppRoleLikeProductionAsync();
        await AssertAppRoleIsNotVacuousAsync();

        var logger = new ListLogger<PartitionMaintenanceJob>();
        var result = await JobAsAppRole(logger).RunMaintenancePassAsync(TodayUtc, CancellationToken.None);

        result.Total.Should().BeGreaterThan(1, "the pass covers at least this month and next month");
        result.Ensured.Should().Be(result.Total, "every partition exists, so every one is ensured");
        result.AlreadyPresent.Should().Be(result.Total);
        result.CreateAttempts.Should().Be(0, "a partition that exists is never re-created by the app role");
        result.CriticalOk.Should().BeTrue();
        logger.Lines.Should().NotContain(
            l => l.Level >= LogLevel.Warning,
            "with every partition present the job has nothing to report; got: "
            + string.Join(" | ", logger.Lines.Select(l => $"{l.Level}: {l.Text}")));
    }

    /// <summary>
    /// The owner drops next month's partition. The app-role job cannot make it, so it must raise the CRITICAL error —
    /// naming that partition, saying inserts are silently dropped, and saying partitions are made by the owner role
    /// through the migration — and must not report this month, which exists.
    /// </summary>
    [Fact]
    public async Task With_next_month_missing_the_app_role_job_logs_the_critical_error_pointing_at_the_owner_migration()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await GrantAppRoleLikeProductionAsync();
        await AssertAppRoleIsNotVacuousAsync();
        var live = LiveMonths;
        await ExecAsync(_scratchConn, $"DROP TABLE {live[1].QualifiedName};");

        var logger = new ListLogger<PartitionMaintenanceJob>();
        var result = await JobAsAppRole(logger).RunMaintenancePassAsync(TodayUtc, CancellationToken.None);

        result.CriticalOk.Should().BeFalse("next month's partition is missing, so the job must retry on the short backoff");
        result.Ensured.Should().Be(result.Total - 1);
        result.CreateAttempts.Should().Be(1, "only the missing partition is attempted");

        var errors = logger.Lines.Where(l => l.Level >= LogLevel.Error).ToList();
        errors.Should().ContainSingle("exactly one live partition is missing; got: "
            + string.Join(" | ", logger.Lines.Select(l => $"{l.Level}: {l.Text}")));
        var critical = errors[0].Text;
        critical.Should().Contain("CRITICAL");
        critical.Should().Contain(live[1].QualifiedName);
        critical.Should().Contain("SILENTLY DROPPED");
        critical.Should().Contain("owner role", "the fix is to run the analytics migrations as the owner, not to grant the app role");
        critical.Should().Contain("migration");
        critical.Should().NotContain(live[0].TableName, "this month's partition exists and must not be reported");
    }

    /// <summary>
    /// A missing month beyond next month is not yet losing events: the job warns about it, and raises no CRITICAL
    /// error, so the 5-minute retry is reserved for the windows inserts land in now.
    /// </summary>
    [Fact]
    public async Task With_only_a_later_month_missing_the_app_role_job_warns_and_raises_no_critical_error()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
        await GrantAppRoleLikeProductionAsync();
        await AssertAppRoleIsNotVacuousAsync();
        var later = AnalyticsPartitionPlan.ForHorizon(TodayUtc, 2)[2];
        await ExecAsync(_scratchConn, $"DROP TABLE {later.QualifiedName};");

        var logger = new ListLogger<PartitionMaintenanceJob>();
        var result = await JobAsAppRole(logger).RunMaintenancePassAsync(TodayUtc, CancellationToken.None);

        result.CriticalOk.Should().BeTrue("this month and next month both exist");
        result.Ensured.Should().Be(result.Total - 1);
        logger.Lines.Should().NotContain(l => l.Level >= LogLevel.Error);
        logger.Lines.Should().ContainSingle(l => l.Level == LogLevel.Warning && l.Text.Contains(later.QualifiedName));
    }

    // ═════════════════════════════════════════════════════════════════════════
    // Harness
    // ═════════════════════════════════════════════════════════════════════════

    private PartitionMaintenanceJob JobAsAppRole(ILogger<PartitionMaintenanceJob> logger)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:AnalyticsDb"] = _appConn })
            .Build();
        var provider = new ServiceCollection().AddSingleton<IConfiguration>(config).BuildServiceProvider();
        _providers.Add(provider);
        return new PartitionMaintenanceJob(provider, logger);
    }

    /// <summary>
    /// Production's app role writes analytics.events (that is how the 23514 reached AnalyticsWriter), so it holds
    /// USAGE on the schema and INSERT on the table. It holds no CREATE; this grants none.
    /// </summary>
    private Task GrantAppRoleLikeProductionAsync() => ExecAsync(
        _scratchConn,
        $"GRANT USAGE ON SCHEMA analytics TO {AppRoleUser}; GRANT SELECT, INSERT ON analytics.events TO {AppRoleUser};");

    private async Task AssertAppRoleIsNotVacuousAsync()
    {
        var privileged = await ScalarAsync<bool>(
            _appConn, "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user");
        privileged.Should().BeFalse("a superuser app role would make every privilege proof here vacuous");
    }

    private Task InsertEventAsAppRoleAsync(DateTime occurredAtUtc) => ExecAsync(
        _appConn,
        "INSERT INTO analytics.events (event_id, event_type, occurred_at_utc, actor_role, trigger) "
        + "VALUES (@id, 'partition.proof', @at, 'system', 'system');",
        ("id", Guid.NewGuid()),
        ("at", occurredAtUtc));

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

    private async Task<List<string>> ReadAttachedPartitionsAsync()
    {
        await using var conn = new NpgsqlConnection(_scratchConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT c.relname
            FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE i.inhparent = 'analytics.events'::regclass AND n.nspname = 'analytics'
            ORDER BY c.relname;
            """;
        var names = new List<string>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            names.Add(reader.GetString(0));
        }

        return names;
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
