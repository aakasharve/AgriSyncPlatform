// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T5)
using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Api;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.ControlRoom;

/// <summary>
/// <b>T5: the sample-plot marker reaches the record.</b> A phone that moved a record spoken or typed on one of its phone-only sample
/// plots to the whole farm sends <c>fromSamplePlot: true</c> on <c>create_daily_log</c>; the pilot then counts that ONE record as
/// practice. Proved through the PRODUCTION <see cref="PushSyncBatchHandler"/> as the non-superuser <c>agrisync_app</c> role under
/// FORCE-RLS (doctrine E3), on a scratch database built from the whole migration chain, so it also proves
/// <c>AddDailyLogFromSamplePlot</c> applies and the column is what the entity maps.
///
/// <para><b>What it pins.</b> (1) <c>true</c> is stored as true and <c>false</c> as false (what the phone said, as said); (2) a
/// string or number stand-in is refused whole, with the pinned sentence, and writes no record; (3) an old phone's payload with no key,
/// and a JSON null, store NULL ("not said", never a guessed "no", doctrine P4 and P11).</para>
///
/// <para>Tagged <c>RequiresPostgres</c>; every fact creates its OWN scratch <c>ssf_t5_sample_*</c> database and drops it on dispose; if
/// Postgres is unreachable it throws (a fact reports FAILED, never a silent pass).</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class DailyLogFromSamplePlotRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output) : IAsyncLifetime
{
    private const string AppRoleUser = TestRoleCredentials.AppRoleUser;
    private static string AppRolePassword => TestRoleCredentials.AppRolePassword;

    private static readonly Guid FarmId = Guid.Parse("75000000-0000-4000-8000-000000000001");
    private static readonly Guid OwnerUserId = Guid.Parse("75000000-0000-4000-8000-000000000002");
    private static readonly Guid OwnerAccountId = Guid.Parse("75000000-0000-4000-8000-000000000003");

    private string _adminConn = string.Empty;
    private string _superuserConn = string.Empty;
    private string _appConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private ServiceProvider? _rootProvider;

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();

        _scratchDbName = $"ssf_t5_sample_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(_adminConn))
        {
            await admin.OpenAsync();
            await ExecAsync(admin, $"CREATE DATABASE \"{_scratchDbName}\"");
        }

        _superuserConn = new NpgsqlConnectionStringBuilder(_adminConn) { Database = _scratchDbName }.ConnectionString;
        _appConn = new NpgsqlConnectionStringBuilder(_superuserConn) { Username = AppRoleUser, Password = AppRolePassword }.ConnectionString;

        await IntegrationMigrationChain.ApplyAsync(_superuserConn);

        await using (var raw = new NpgsqlConnection(_superuserConn))
        {
            await raw.OpenAsync();
            await ExecAsync(raw, $"""
                GRANT USAGE ON SCHEMA public, analytics TO {AppRoleUser};
                GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, analytics TO {AppRoleUser};
                GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public, analytics TO {AppRoleUser};
                """);
            await ExecAsync(raw, """
                INSERT INTO ssf.farms ("Id", name, owner_user_id, owner_account_id, created_at_utc, modified_at_utc, weather_radius_km, geo_validation_status)
                VALUES (@farm, 'Fake Sample Farm', @owner, @account, NOW(), NOW(), 3.0, 'Unchecked');
                INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status)
                VALUES (gen_random_uuid(), @farm, @owner, 'PrimaryOwner', NOW(), NOW(), @account, 3);
                """,
                ("farm", FarmId), ("owner", OwnerUserId), ("account", OwnerAccountId));
        }

        var services = new ServiceCollection();
        services.AddLogging();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ShramSafalDb"] = _appConn,
                ["ConnectionStrings:UserDb"] = _appConn,
            }!)
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddShramSafalApi(config);
        services.AddScoped<IIdGenerator, GuidIdGenerator>();
        services.AddScoped<IClock, SystemClock>();
        services.AddSingleton<IEntitlementPolicy, AllowAllEntitlementPolicy>();
        services.AddSingleton<IAnalyticsWriter, NoopAnalyticsWriter>();
        _rootProvider = services.BuildServiceProvider();
    }

    public async Task DisposeAsync()
    {
        if (_rootProvider is not null)
        {
            await _rootProvider.DisposeAsync();
        }

        if (string.IsNullOrEmpty(_scratchDbName) || string.IsNullOrEmpty(_adminConn))
        {
            return;
        }

        try
        {
            await using var admin = new NpgsqlConnection(_adminConn);
            await admin.OpenAsync();
            await ExecAsync(admin,
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = @db AND pid <> pg_backend_pid()",
                ("db", _scratchDbName));
            await ExecAsync(admin, $"DROP DATABASE IF EXISTS \"{_scratchDbName}\"");
        }
        catch
        {
            // Best-effort teardown of this fact's own scratch database; a leaked one is harmless.
        }
    }

    [Fact]
    public async Task Accepts_true()
    {
        await AssertRunsAsTheAppRoleOnItsOwnScratchDatabaseAsync();
        var log = Guid.NewGuid();

        var result = await PushAsync("req-t5-true", log, ("fromSamplePlot", true));

        result.Status.Should().Be("applied", "{0}", result.ErrorMessage ?? "-");
        (await StoredAsync(log)).Should().Be("true", "the phone said the record was made on a sample plot: the pilot counts it as practice");
        output.WriteLine($"[EVIDENCE] {log:N} from_sample_plot=true");
    }

    [Fact]
    public async Task Accepts_false_as_said()
    {
        await AssertRunsAsTheAppRoleOnItsOwnScratchDatabaseAsync();
        var log = Guid.NewGuid();

        var result = await PushAsync("req-t5-false", log, ("fromSamplePlot", false));

        result.Status.Should().Be("applied", "{0}", result.ErrorMessage ?? "-");
        (await StoredAsync(log)).Should().Be("false", "a stated 'not a sample plot' is kept as said, apart from 'not said'");
    }

    [Theory]
    [InlineData("true")]
    [InlineData(1)]
    [InlineData(0)]
    public async Task Rejects_non_boolean(object standIn)
    {
        await AssertRunsAsTheAppRoleOnItsOwnScratchDatabaseAsync();
        var log = Guid.NewGuid();

        var result = await PushAsync($"req-t5-refused-{standIn}", log, ("fromSamplePlot", standIn));

        result.Status.Should().Be("failed");
        result.ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
        result.ErrorMessage.Should().Be("create_daily_log fromSamplePlot must be a boolean.");
        (await CountAsync(log)).Should().Be(0, "a stand-in is never guessed: the record is refused whole and nothing is written");
    }

    [Fact]
    public async Task Old_payload_stays_null()
    {
        await AssertRunsAsTheAppRoleOnItsOwnScratchDatabaseAsync();
        var oldPhone = Guid.NewGuid();
        var jsonNull = Guid.NewGuid();

        var old = await PushAsync("req-t5-old", oldPhone);
        var nulled = await PushAsync("req-t5-null", jsonNull, ("fromSamplePlot", null));

        old.Status.Should().Be("applied", "{0}", old.ErrorMessage ?? "-");
        nulled.Status.Should().Be("applied", "{0}", nulled.ErrorMessage ?? "-");
        (await StoredAsync(oldPhone)).Should().Be("null", "an older phone never sends the key: not said, never a guessed 'no' (P4, P11)");
        (await StoredAsync(jsonNull)).Should().Be("null", "a JSON null says nothing either");
    }

    private async Task<SyncMutationResultDto> PushAsync(string clientRequestId, Guid dailyLogId, params (string Key, object? Value)[] extra)
    {
        await using var scope = _rootProvider!.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        sp.GetRequiredService<TenantContext>().ElevateToAdminCrossTenant();

        // A whole-farm record, the shape the phone sends after it moved a sample plot's record to the farm.
        var payload = new Dictionary<string, object?>
        {
            ["dailyLogId"] = dailyLogId,
            ["farmId"] = FarmId,
            ["scope"] = "Farm",
            ["plotIds"] = Array.Empty<Guid>(),
            ["operatorUserId"] = OwnerUserId,
            ["logDate"] = "2026-12-10",
        };
        foreach (var (key, value) in extra)
        {
            payload[key] = value;
        }

        var command = new PushSyncBatchCommand(
            DeviceId: "device-t5-sample",
            AuthenticatedUserId: OwnerUserId,
            ActorRole: "owner",
            Mutations: [new PushSyncMutationCommand(clientRequestId, "create_daily_log", JsonSerializer.SerializeToElement(payload))],
            AppVersion: "1.0.18");

        var push = await sp.GetRequiredService<PushSyncBatchHandler>().HandleAsync(command);
        push.IsSuccess.Should().BeTrue("the batch itself succeeds: {0}", push.Error?.ToString() ?? "-");
        return Assert.Single(push.Value!.Results);
    }

    /// <summary>The stored marker as text: "true", "false", or "null" for a row that says nothing.</summary>
    private async Task<string> StoredAsync(Guid dailyLogId)
    {
        await using var read = new NpgsqlConnection(_superuserConn);
        await read.OpenAsync();
        await using var cmd = read.CreateCommand();
        cmd.CommandText = """SELECT COALESCE(from_sample_plot::text, 'null') FROM ssf.daily_logs WHERE "Id" = @id""";
        cmd.Parameters.AddWithValue("id", dailyLogId);
        return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? "no row";
    }

    private async Task<long> CountAsync(Guid dailyLogId)
    {
        await using var read = new NpgsqlConnection(_superuserConn);
        await read.OpenAsync();
        await using var cmd = read.CreateCommand();
        cmd.CommandText = """SELECT COUNT(*) FROM ssf.daily_logs WHERE "Id" = @id""";
        cmd.Parameters.AddWithValue("id", dailyLogId);
        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    private async Task AssertRunsAsTheAppRoleOnItsOwnScratchDatabaseAsync()
    {
        await using var app = new NpgsqlConnection(_appConn);
        await app.OpenAsync();
        await using var cmd = app.CreateCommand();
        cmd.CommandText = "SELECT current_user, (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user), current_database()";
        await using var reader = await cmd.ExecuteReaderAsync();
        (await reader.ReadAsync()).Should().BeTrue();
        var role = reader.GetString(0);
        var canBypass = reader.GetBoolean(1);
        var database = reader.GetString(2);

        role.Should().Be(AppRoleUser);
        canBypass.Should().BeFalse("E3: row security must genuinely apply to every write in this suite");
        database.Should().Be(_scratchDbName, "the suite must run against its OWN scratch database");
        output.WriteLine($"[PROVISIONING] role={role} superuser_or_bypassrls={canBypass} database={database}");
    }

    private static async Task ExecAsync(NpgsqlConnection db, string sql, params (string Name, object Value)[] args)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        await cmd.ExecuteNonQueryAsync();
    }

    private sealed class AllowAllEntitlementPolicy : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoopAnalyticsWriter : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;

        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }
}
