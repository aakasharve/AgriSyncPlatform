// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T8, D-154)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// Refused uploads per farm read from a real database as <c>agrisync_app</c> (E3 first): the items the server wrote on its
/// <c>sync.mutation_rejected</c> rows, and the client request ids <c>ssf.sync_mutations</c> accepted.
///
/// <para>Seeded (made-up GUIDs; countedAt = 11 Dec 12:00 India time):</para>
/// <list type="bullet">
/// <item>Server rows (no actor, role <c>system</c>): 9 Dec, owner O, items req-1 on P (accepted later) and req-2 on P;
/// 10 Dec, O, req-2 on P again (a retry) and an item that names no farm; 10 Dec, a row whose items are not a list; a row
/// after the counting instant.</item>
/// <item>Not server rows: a <c>sync.mutation_rejected</c> row WITH an actor (the client ingest shape) and a
/// <c>client.error</c> row with the same key. Neither is read.</item>
/// <item><c>ssf.sync_mutations</c>: req-1 accepted on 10 Dec; req-9 (never refused).</item>
/// </list>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotRefusedUploadsRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid O = G("7801");
    private static readonly Guid P = G("f78a");
    private static readonly Guid Q = G("f78b");

    private static readonly DateTime CountedAt = Ist(12, 11, 12);
    private static readonly DateTime Since = Ist(12, 1, 0);

    protected override string ScratchPrefix => "ssf_t8_refused";

    protected override async Task SeedAsync(NpgsqlConnection db)
    {
        await SeedServerRowAsync(db, Ist(12, 9, 9), O, $$"""[{"clientRequestId":"req-1","farmId":"{{P}}","code":"ShramSafal.SyncInvalidPayload"},{"clientRequestId":"req-2","farmId":"{{P}}","code":"ShramSafal.CropCycleOverlap"}]""");
        await SeedServerRowAsync(db, Ist(12, 10, 9), O, $$"""[{"clientRequestId":"req-2","farmId":"{{P}}","code":"ShramSafal.CropCycleOverlap"},{"clientRequestId":"req-3","code":"ShramSafal.DailyLogNotFound"},"not an object"]""");
        await SeedServerRowAsync(db, Ist(12, 10, 10), O, """{"clientRequestId":"req-4"}""");
        await SeedServerRowAsync(db, CountedAt.AddMinutes(5), O, $$"""[{"clientRequestId":"req-5","farmId":"{{P}}"}]""");

        await ExecAsync(db, """
            INSERT INTO analytics.events
                (event_id, event_type, occurred_at_utc, actor_user_id, farm_id, actor_role, trigger, schema_version, props)
            VALUES (@id1, 'sync.mutation_rejected', @at, @actor, NULL, 'operator', 'manual', 'v1', @props::jsonb),
                   (@id2, 'client.error', @at, NULL, NULL, 'system', 'middleware', 'v1', @props::jsonb);
            """,
            ("id1", Guid.NewGuid()), ("id2", Guid.NewGuid()), ("at", Ist(12, 10, 11)), ("actor", O),
            ("props", $$"""{"rejectedItems":[{"clientRequestId":"req-forged","farmId":"{{Q}}"}]}"""));

        await SeedAcceptedAsync(db, "req-1", Ist(12, 10, 8));
        await SeedAcceptedAsync(db, "req-9", Ist(12, 10, 8));
    }

    [SkippableFact]
    public async Task Reads_the_servers_refused_items_and_the_accepted_ids_as_the_app_role()
    {
        await GuardAsync();

        var rows = await ReadAsync(analyticsConn: null);
        Output.WriteLine(
            "[EVIDENCE] refusals=" + string.Join(",", rows.Refusals.Select(r => $"{r.ClientRequestId}@{r.FarmId}:{r.Code}"))
            + " accepted=" + string.Join(",", rows.AcceptedRequestIds) + $" reason={rows.NotReadableReason}");

        rows.NotReadableReason.Should().BeNull();
        rows.Refusals.Select(r => r.ClientRequestId).Should().BeEquivalentTo(
            ["req-1", "req-2", "req-2", "req-3"],
            "only the server's own rows, only entries that are objects, only before the counting instant");
        rows.Refusals.Should().OnlyContain(r => r.PersonId == O);
        rows.Refusals.Single(r => r.ClientRequestId == "req-3").FarmId.Should().BeNull("that change named no farm");
        rows.AcceptedRequestIds.Should().BeEquivalentTo(["req-1"], "only ids that were refused are looked up");

        var counted = PilotRefusedUploads.Count(
            rows, [new PilotFarm(P, O, G("acc1"), new DateOnly(2026, 12, 1))], new HashSet<Guid> { O }, new HashSet<Guid>(),
            CountedAt);
        counted.Uploads!.Select(u => (u.ClientRequestId, u.Accepted, u.RefusedAtUtc.Count)).Should().BeEquivalentTo(
            new[] { ("req-1", true, 1), ("req-2", false, 2) });
        counted.FarmsWaiting(CountedAt).Should().BeEquivalentTo([P], "req-2 was first refused more than 24 hours ago");
        counted.RefusalsNamingNoFarm.Should().Be(1);
    }

    [SkippableFact]
    public async Task A_refused_read_is_a_reason_never_no_refusals()
    {
        await GuardAsync();

        var missing = new NpgsqlConnectionStringBuilder(AppConn) { Database = ScratchDbName + "_absent" }.ConnectionString;
        var rows = await ReadAsync(missing);

        rows.NotReadableReason.Should().Be(PilotRefusedUploads.RefusedUploadsNotReadable);
        rows.Refusals.Should().BeEmpty();
        PilotRefusedUploads.Count(rows, [], new HashSet<Guid>(), new HashSet<Guid>(), CountedAt).Uploads.Should().BeNull();
    }

    private async Task<PilotRefusedRows> ReadAsync(string? analyticsConn)
    {
        var provider = BuildProvider(None, analyticsConn);
        await using var scope = AdminScope(provider);
        return await scope.ServiceProvider.GetRequiredService<IPilotRefusedUploadsReader>().ReadAsync(Since, CountedAt);
    }

    private static Task SeedServerRowAsync(NpgsqlConnection db, DateTime at, Guid person, string itemsJson) =>
        ExecAsync(db, """
            INSERT INTO analytics.events
                (event_id, event_type, occurred_at_utc, actor_user_id, farm_id, actor_role, trigger, schema_version, props)
            VALUES (@id, 'sync.mutation_rejected', @at, NULL, NULL, 'system', 'middleware', 'v1', @props::jsonb);
            """,
            ("id", Guid.NewGuid()), ("at", at),
            ("props", $$"""{"rejectedWorkItems":2,"personId":"{{person}}","rejectedItems":{{itemsJson}}}"""));

    private static Task SeedAcceptedAsync(NpgsqlConnection db, string clientRequestId, DateTime at) =>
        ExecAsync(db, """
            INSERT INTO ssf.sync_mutations ("Id", device_id, client_request_id, mutation_type, response_payload_json, processed_at_utc)
            VALUES (@id, 'fake-device', @req, 'create_daily_log', '{}', @at);
            """,
            ("id", Guid.NewGuid()), ("req", clientRequestId), ("at", at));
}
