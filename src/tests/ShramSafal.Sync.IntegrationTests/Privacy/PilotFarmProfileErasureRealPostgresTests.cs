// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17; doctrine P6) - erasure of a farm owner
// whose farm has a starting profile, through the PRODUCTION entry point.
//
// The real ErasureWorker takes a request that has waited its 30 days and runs ProcessOneAsync, whose writes go through the admin factory (the
// migration role, the only role the append-only grants leave able to rewrite a row). Here: the owner of one farm is erased; the farmer's
// ANSWERS (all ten, the "why they tried it" words included) leave every starting profile row of his farm, the first one and its correction;
// the rows, their farm, day, yes, who entered them and the line stay, and another farm's profile keeps its answers. A test of the scrub alone
// cannot fail if the call is dead; this one can.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using ShramSafal.Application.Privacy.Ports;
using ShramSafal.Domain.Privacy;
using ShramSafal.Infrastructure;
using ShramSafal.Infrastructure.Privacy;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Privacy;

[Trait("Category", "RequiresPostgres")]
public sealed class PilotFarmProfileErasureRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output) : IAsyncLifetime
{
    private static readonly Guid HisFarm = Guid.Parse("7e17e000-0000-4000-8000-0000000000f1");
    private static readonly Guid OtherFarm = Guid.Parse("7e17e000-0000-4000-8000-0000000000f2");
    private static readonly Guid ErasedUser = Guid.Parse("7e17e000-0000-4000-8000-000000000002");
    private static readonly Guid OtherUser = Guid.Parse("7e17e000-0000-4000-8000-000000000003");
    private static readonly Guid Staff = Guid.Parse("7e17e000-0000-4000-8000-000000000004");
    private static readonly Guid First = Guid.Parse("7e17e000-0000-4000-8000-000000000021");
    private static readonly Guid Correction = Guid.Parse("7e17e000-0000-4000-8000-000000000022");
    private static readonly Guid OtherFarmRow = Guid.Parse("7e17e000-0000-4000-8000-000000000023");

    private static readonly string[] AnswerColumns =
    [
        "age_group", "phone_comfort", "reading_comfort_and_language", "main_crop_and_stage", "plots_used", "labour_dependency",
        "records_kept_before", "who_manages_the_farm", "network_at_the_farm", "why_they_tried_it",
    ];

    private string _adminConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _superuserConn = string.Empty;
    private ServiceProvider _provider = default!;

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();
        _scratchDbName = $"ssf_t17_erasure_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(_adminConn))
        {
            await admin.OpenAsync();
            await ExecAsync(admin, $"CREATE DATABASE \"{_scratchDbName}\"");
        }

        _superuserConn = new NpgsqlConnectionStringBuilder(_adminConn) { Database = _scratchDbName }.ConnectionString;
        await IntegrationMigrationChain.ApplyAsync(_superuserConn);

        await using (var db = new NpgsqlConnection(_superuserConn))
        {
            await db.OpenAsync();
            var columns = string.Join(", ", AnswerColumns);
            await ExecAsync(db, $"""
                INSERT INTO ssf.farms ("Id", name, owner_user_id, owner_account_id, created_at_utc, modified_at_utc, weather_radius_km, geo_validation_status)
                VALUES (@his, 'Example: His Farm', @erased, gen_random_uuid(), NOW(), NOW(), 3.0, 'Unchecked'),
                       (@other, 'Example: Other Farm', @otherUser, gen_random_uuid(), NOW(), NOW(), 3.0, 'Unchecked');
                INSERT INTO ssf.pilot_farm_profiles (id, farm_id, recorded_on, farmer_said_yes, {columns}, entered_by_user_id, entered_at_utc,
                                                     replaces_profile_id)
                VALUES (@a, @his, DATE '2026-12-10', true, 'Example: 40 to 50', 'Example: calls only', 'Example: reads Marathi slowly',
                        'Example: grapes, pruning', 'Example: 2 of 3', 'Example: 6 workers in season', 'Example: a notebook',
                        'Example: he and his son', 'Example: weak in the plot', 'Example: his son wanted it.', @staff, NOW() - INTERVAL '2 days', NULL),
                       (@b, @his, DATE '2026-12-11', true, 'Example: 50 to 60', 'Example: calls and texts', 'Example: reads Marathi',
                        'Example: grapes, flowering', 'Example: 3 of 3', 'Example: 8 workers in season', 'Example: a notebook and memory',
                        'Example: he alone', 'Example: good at the house', 'Example: to pay workers right.', @staff, NOW() - INTERVAL '1 days', @a),
                       (@c, @other, DATE '2026-12-11', true, 'Example: 30 to 40', NULL, NULL, 'Example: onion', NULL, NULL, NULL, NULL, NULL,
                        'Example: the dealer told her.', @staff, NOW(), NULL);
                """,
                ("his", HisFarm), ("other", OtherFarm), ("erased", ErasedUser), ("otherUser", OtherUser), ("staff", Staff),
                ("a", First), ("b", Correction), ("c", OtherFarmRow));
        }

        var services = new ServiceCollection();
        services.AddLogging();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ShramSafalDb"] = _superuserConn,
                // The production admin factory's connection: the migration role.
                ["ConnectionStrings:ShramSafalDb_Migration"] = _superuserConn,
                ["ConnectionStrings:UserDb"] = _superuserConn,
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddShramSafalInfrastructure(config);
        services.AddSingleton<IRetainedBlobStore, InMemoryRetainedBlobStore>();
        _provider = services.BuildServiceProvider();
    }

    public async Task DisposeAsync()
    {
        await _provider.DisposeAsync();
        try
        {
            await using var admin = new NpgsqlConnection(_adminConn);
            await admin.OpenAsync();
            await ExecAsync(admin,
                $"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{_scratchDbName}' AND pid <> pg_backend_pid()");
            await ExecAsync(admin, $"DROP DATABASE IF EXISTS \"{_scratchDbName}\"");
        }
        catch
        {
            // Best-effort teardown; a leaked scratch DB is harmless.
        }
    }

    [Fact]
    public async Task Erasure_clears_answers_keeps_farm_and_date()
    {
        await RunOneErasurePassAsync();

        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        var rows = await ReadAsync(db);
        rows.Should().HaveCount(3, "no row is removed (P6: anonymise the person, never the work)");
        foreach (var (id, day) in new[] { (First, new DateOnly(2026, 12, 10)), (Correction, new DateOnly(2026, 12, 11)) })
        {
            var row = rows.Single(r => r.Id == id);
            row.Answers.Should().OnlyContain(a => a == null, $"every answer of {id} leaves, the why words included");
            row.ErasedAt.Should().NotBeNull("the row says its answers were erased");
            row.FarmId.Should().Be(HisFarm, "the farm stays");
            row.RecordedOn.Should().Be(day, "the day stays");
            row.Yes.Should().BeTrue("the farmer's yes stays: the profile was taken");
            row.EnteredBy.Should().Be(Staff, "who of the team entered it stays");
        }

        rows.Single(r => r.Id == Correction).Replaces.Should().Be(First, "the line stays");

        var other = rows.Single(r => r.Id == OtherFarmRow);
        other.Answers[0].Should().Be("Example: 30 to 40", "another farm's profile is not his to erase");
        other.Answers[^1].Should().Be("Example: the dealer told her.");
        other.ErasedAt.Should().BeNull();

        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT count(*) FROM ssf.audit_events WHERE entity_type = 'ErasureAnonymize' AND payload::text LIKE '%pilot_farm_profiles%'";
        Convert.ToInt64(await cmd.ExecuteScalarAsync()).Should().Be(1, "the erasure's own audit row names the table and its scrubbed columns");
        cmd.CommandText = "SELECT count(*) FROM ssf.audit_events WHERE entity_type = 'ErasureAnonymize' AND payload::text LIKE '%why_they_tried_it%'";
        Convert.ToInt64(await cmd.ExecuteScalarAsync()).Should().Be(1, "the audit row names the scrubbed answer columns");
    }

    private sealed record Row(
        Guid Id, Guid FarmId, DateOnly RecordedOn, bool Yes, IReadOnlyList<string?> Answers, Guid EnteredBy, Guid? Replaces, DateTime? ErasedAt);

    private static async Task<List<Row>> ReadAsync(NpgsqlConnection db)
    {
        var rows = new List<Row>();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = $"""
            SELECT id, farm_id, recorded_on, farmer_said_yes, entered_by_user_id, replaces_profile_id, answers_erased_at_utc,
                   {string.Join(", ", AnswerColumns)}
            FROM ssf.pilot_farm_profiles ORDER BY entered_at_utc, id
            """;
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            var answers = Enumerable.Range(7, AnswerColumns.Length).Select(i => reader.IsDBNull(i) ? null : reader.GetString(i)).ToList();
            rows.Add(new Row(
                reader.GetGuid(0), reader.GetGuid(1), reader.GetFieldValue<DateOnly>(2), reader.GetBoolean(3), answers, reader.GetGuid(4),
                reader.IsDBNull(5) ? null : reader.GetGuid(5), reader.IsDBNull(6) ? null : reader.GetDateTime(6)));
        }

        return rows;
    }

    private async Task RunOneErasurePassAsync()
    {
        var requestId = Guid.NewGuid();
        await using (var seed = new NpgsqlConnection(_superuserConn))
        {
            await seed.OpenAsync();
            await ExecAsync(seed, $"""
                -- a request that has already waited its 30 days, so the worker takes it.
                INSERT INTO ssf.erasure_requests (id, requested_by_user_id, on_behalf_of_user_id, status, requested_at_utc)
                VALUES ('{requestId}', '{ErasedUser}', NULL, 0, NOW() - INTERVAL '31 days');
                """);
        }

        var worker = new ErasureWorker(_provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<ErasureWorker>.Instance);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var workerTask = worker.StartAsync(cts.Token);

        var status = (int)ErasureStatus.Requested;
        var deadline = DateTime.UtcNow.AddSeconds(60);
        await using var raw = new NpgsqlConnection(_superuserConn);
        await raw.OpenAsync();
        while (DateTime.UtcNow < deadline)
        {
            await using var cmd = raw.CreateCommand();
            cmd.CommandText = $"SELECT status FROM ssf.erasure_requests WHERE id = '{requestId}'";
            status = (int)(await cmd.ExecuteScalarAsync())!;
            if (status == (int)ErasureStatus.Completed || status == (int)ErasureStatus.Failed)
            {
                break;
            }

            await Task.Delay(TimeSpan.FromMilliseconds(200), CancellationToken.None);
        }

        cts.Cancel();
        try { await workerTask; } catch (OperationCanceledException) { }

        output.WriteLine($"[EVIDENCE] erasure request status = {(ErasureStatus)status}");
        status.Should().Be((int)ErasureStatus.Completed, "ErasureWorker must complete the request within one pass");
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
}
