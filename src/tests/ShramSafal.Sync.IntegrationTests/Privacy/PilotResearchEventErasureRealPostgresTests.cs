// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3) - erasure of a person
// the team's research events are about, through the PRODUCTION entry point.
//
// The real ErasureWorker takes a request that has waited its 30 days and runs ProcessOneAsync, whose writes go through the admin factory (the
// migration role, the only role the append-only grants leave able to rewrite a row). Here: a farm owner who is also named as the person involved
// in an event on another farm is erased; the team's WORDS leave every event of his farm (a correction too) and the event naming him, the event
// and every closed answer stay, and another farm's event that does not name him keeps its words. A test of the scrub alone cannot fail if the
// call is dead; this one can.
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
public sealed class PilotResearchEventErasureRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output) : IAsyncLifetime
{
    private static readonly Guid HisFarm = Guid.Parse("7e3e0000-0000-4000-8000-0000000000f1");
    private static readonly Guid OtherFarm = Guid.Parse("7e3e0000-0000-4000-8000-0000000000f2");
    private static readonly Guid ErasedUser = Guid.Parse("7e3e0000-0000-4000-8000-000000000002");
    private static readonly Guid OtherUser = Guid.Parse("7e3e0000-0000-4000-8000-000000000003");
    private static readonly Guid Staff = Guid.Parse("7e3e0000-0000-4000-8000-000000000004");
    private static readonly Guid OnHisFarm = Guid.Parse("7e3e0000-0000-4000-8000-000000000021");
    private static readonly Guid Correction = Guid.Parse("7e3e0000-0000-4000-8000-000000000022");
    private static readonly Guid NamingHim = Guid.Parse("7e3e0000-0000-4000-8000-000000000023");
    private static readonly Guid NotHis = Guid.Parse("7e3e0000-0000-4000-8000-000000000024");

    private string _adminConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _superuserConn = string.Empty;
    private ServiceProvider _provider = default!;

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();
        _scratchDbName = $"ssf_t3_erasure_{Guid.NewGuid():N}";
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
                INSERT INTO ssf.pilot_research_events (id, farm_id, event_date, kind, about_use, work_day, trigger, assistance, part, reason, helped,
                                                       what_happened, follow_up, person_role, person_user_id, entered_by_user_id, entered_at_utc,
                                                       replaces_event_id)
                VALUES (@a, @his, DATE '2026-12-09', 'visit', true, DATE '2026-12-08', 'they_did', 'small_tip', 'attendance', 'not_established',
                        'yes', 'Example: he showed us his notebook.', 'Ask about his brother.', 'owner', @erased, @staff, NOW() - INTERVAL '2 days', NULL),
                       (@b, @his, DATE '2026-12-09', 'call', false, NULL, NULL, NULL, 'attendance', 'farmer_forgot', 'not_seen',
                        'Example: a call, not a visit.', NULL, NULL, NULL, @staff, NOW() - INTERVAL '1 days', @a),
                       (@c, @other, DATE '2026-12-10', 'watched_use', true, DATE '2026-12-10', 'family_or_mukadam', 'step_by_step', 'voice_diary',
                        'voice_misunderstood', 'yes', 'Example: the worker spoke for the owner.', NULL, 'worker', @erased, @staff, NOW(), NULL),
                       (@d, @other, DATE '2026-12-10', 'call', false, NULL, NULL, NULL, 'none', 'not_established', 'not_seen',
                        'Example: nobody else is named here.', 'Visit next week.', NULL, NULL, @staff, NOW(), NULL);
                """,
                ("his", HisFarm), ("other", OtherFarm), ("erased", ErasedUser), ("otherUser", OtherUser), ("staff", Staff),
                ("a", OnHisFarm), ("b", Correction), ("c", NamingHim), ("d", NotHis));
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
    public async Task Erasure_scrubs_text_keeps_event()
    {
        await RunOneErasurePassAsync();

        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        var rows = await ReadAsync(db);
        rows.Should().HaveCount(4, "no row is removed (P6: anonymise the person, never the work)");
        foreach (var id in new[] { OnHisFarm, Correction, NamingHim })
        {
            var row = rows.Find(r => r.Id == id)!;
            row.WhatHappened.Should().BeNull($"the team's words leave {id}");
            row.FollowUp.Should().BeNull();
            row.ErasedAt.Should().NotBeNull("the row says its words were erased");
        }

        var first = rows.Find(r => r.Id == OnHisFarm)!;
        first.Kind.Should().Be("visit");
        first.Assistance.Should().Be("small_tip");
        first.Person.Should().Be(ErasedUser, "his opaque id stays, as on every other append-only table");
        rows.Find(r => r.Id == Correction)!.Replaces.Should().Be(OnHisFarm, "the chain stays");
        rows.Find(r => r.Id == Correction)!.Reason.Should().Be("farmer_forgot");
        rows.Find(r => r.Id == NamingHim)!.Assistance.Should().Be("step_by_step");

        var notHis = rows.Find(r => r.Id == NotHis)!;
        notHis.WhatHappened.Should().Be("Example: nobody else is named here.", "an event of another farm that does not name him is not his to erase");
        notHis.FollowUp.Should().Be("Visit next week.");
        notHis.ErasedAt.Should().BeNull();

        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT count(*) FROM ssf.audit_events WHERE entity_type = 'ErasureAnonymize' AND payload::text LIKE '%pilot_research_events%'";
        Convert.ToInt64(await cmd.ExecuteScalarAsync()).Should().Be(1, "the erasure's own audit row names the table and its scrubbed columns");
    }

    private sealed record Row(Guid Id, string Kind, string? Assistance, string Reason, string? WhatHappened, string? FollowUp, Guid? Person, Guid? Replaces, DateTime? ErasedAt);

    private static async Task<List<Row>> ReadAsync(NpgsqlConnection db)
    {
        var rows = new List<Row>();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = """
            SELECT id, kind, assistance, reason, what_happened, follow_up, person_user_id, replaces_event_id, words_erased_at_utc
            FROM ssf.pilot_research_events ORDER BY entered_at_utc, id
            """;
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            rows.Add(new Row(
                reader.GetGuid(0), reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetString(2), reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetString(4), reader.IsDBNull(5) ? null : reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetGuid(6), reader.IsDBNull(7) ? null : reader.GetGuid(7),
                reader.IsDBNull(8) ? null : reader.GetDateTime(8)));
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
