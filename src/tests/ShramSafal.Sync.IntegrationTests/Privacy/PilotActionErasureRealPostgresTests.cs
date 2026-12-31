// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15; doctrine P6) - erasure of a farm owner
// whose farm has Today action rows, through the PRODUCTION entry point.
//
// The real ErasureWorker takes a request that has waited its 30 days and runs ProcessOneAsync, whose writes go through the admin factory (the
// migration role, the only role the append-only grants leave able to rewrite a row). Here: the owner of one farm is erased; the team's WORDS
// (what happened) leave every action row of his farm, the rows, their items, owners, dates, statuses and line stay, and another farm's row and
// a row about the whole system keep their words. A test of the scrub alone cannot fail if the call is dead; this one can.
using System;
using System.Collections.Generic;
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
public sealed class PilotActionErasureRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output) : IAsyncLifetime
{
    private static readonly Guid HisFarm = Guid.Parse("7e15e000-0000-4000-8000-0000000000f1");
    private static readonly Guid OtherFarm = Guid.Parse("7e15e000-0000-4000-8000-0000000000f2");
    private static readonly Guid ErasedUser = Guid.Parse("7e15e000-0000-4000-8000-000000000002");
    private static readonly Guid OtherUser = Guid.Parse("7e15e000-0000-4000-8000-000000000003");
    private static readonly Guid Staff = Guid.Parse("7e15e000-0000-4000-8000-000000000004");
    private static readonly Guid Person = Guid.Parse("7e15e000-0000-4000-8000-000000000005");
    private static readonly Guid Taken = Guid.Parse("7e15e000-0000-4000-8000-000000000021");
    private static readonly Guid Closed = Guid.Parse("7e15e000-0000-4000-8000-000000000022");
    private static readonly Guid OtherFarmRow = Guid.Parse("7e15e000-0000-4000-8000-000000000023");
    private static readonly Guid SystemRow = Guid.Parse("7e15e000-0000-4000-8000-000000000024");

    private string _adminConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _superuserConn = string.Empty;
    private ServiceProvider _provider = default!;

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();
        _scratchDbName = $"ssf_t15_erasure_{Guid.NewGuid():N}";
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
            await ExecAsync(db, """
                INSERT INTO ssf.farms ("Id", name, owner_user_id, owner_account_id, created_at_utc, modified_at_utc, weather_radius_km, geo_validation_status)
                VALUES (@his, 'Example: His Farm', @erased, gen_random_uuid(), NOW(), NOW(), 3.0, 'Unchecked'),
                       (@other, 'Example: Other Farm', @otherUser, gen_random_uuid(), NOW(), NOW(), 3.0, 'Unchecked');
                INSERT INTO ssf.pilot_actions (id, item_key, farm_id, owner_person_id, due_date, status, resolution, entered_by_user_id,
                                               entered_at_utc, replaces_action_id)
                VALUES (@a, 'visit/' || @his::text, @his, @person, DATE '2026-12-14', 'open', 'Example: his son will be there.', @staff,
                        NOW() - INTERVAL '2 days', NULL),
                       (@b, 'visit/' || @his::text, @his, @person, DATE '2026-12-14', 'done', 'Example: watched him and his wife record.', @staff,
                        NOW() - INTERVAL '1 days', @a),
                       (@c, 'visit/' || @other::text, @other, @person, DATE '2026-12-14', 'dropped', 'Example: farm closed this week.', @staff,
                        NOW(), NULL),
                       (@d, 'alert.eventsNotRecorded/all', NULL, @person, DATE '2026-12-14', 'open', 'Example: asked the orchestrator.', @staff,
                        NOW(), NULL);
                """,
                ("his", HisFarm), ("other", OtherFarm), ("erased", ErasedUser), ("otherUser", OtherUser), ("staff", Staff),
                ("person", Person), ("a", Taken), ("b", Closed), ("c", OtherFarmRow), ("d", SystemRow));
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
    public async Task Erasure_scrubs_resolutions_keeps_rows()
    {
        await RunOneErasurePassAsync();

        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        var rows = await ReadAsync(db);
        rows.Should().HaveCount(4, "no row is removed (P6: anonymise the person, never the work)");
        foreach (var id in new[] { Taken, Closed })
        {
            var row = rows.Find(r => r.Id == id)!;
            row.Resolution.Should().BeNull($"the team's words leave {id}");
            row.ErasedAt.Should().NotBeNull("the row says its words were erased");
            row.Owner.Should().Be(Person, "the owner is staff and stays");
        }

        var closed = rows.Find(r => r.Id == Closed)!;
        closed.Status.Should().Be("done", "the item's status stays");
        closed.Replaces.Should().Be(Taken, "the line stays");
        closed.ItemKey.Should().Be("visit/" + HisFarm.ToString("D"));

        var other = rows.Find(r => r.Id == OtherFarmRow)!;
        other.Resolution.Should().Be("Example: farm closed this week.", "another farm's row is not his to erase");
        other.ErasedAt.Should().BeNull();
        rows.Find(r => r.Id == SystemRow)!.Resolution.Should().Be("Example: asked the orchestrator.", "a row about no farm is not his");

        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT count(*) FROM ssf.audit_events WHERE entity_type = 'ErasureAnonymize' AND payload::text LIKE '%pilot_actions%'";
        Convert.ToInt64(await cmd.ExecuteScalarAsync()).Should().Be(1, "the erasure's own audit row names the table and its scrubbed column");
    }

    private sealed record Row(Guid Id, string ItemKey, string Status, string? Resolution, Guid Owner, Guid? Replaces, DateTime? ErasedAt);

    private static async Task<List<Row>> ReadAsync(NpgsqlConnection db)
    {
        var rows = new List<Row>();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = """
            SELECT id, item_key, status, resolution, owner_person_id, replaces_action_id, resolution_erased_at_utc
            FROM ssf.pilot_actions ORDER BY entered_at_utc, id
            """;
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            rows.Add(new Row(
                reader.GetGuid(0), reader.GetString(1), reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetString(3),
                reader.GetGuid(4), reader.IsDBNull(5) ? null : reader.GetGuid(5), reader.IsDBNull(6) ? null : reader.GetDateTime(6)));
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
