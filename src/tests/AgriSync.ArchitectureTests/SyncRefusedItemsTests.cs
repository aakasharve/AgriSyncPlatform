// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T8, D-154)

using System.Text.Json;
using AgriSync.BuildingBlocks.Analytics;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using ShramSafal.Api.Endpoints;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// What <c>POST /sync/push</c> records about each refused change (T8): its client request id, the farm its payload names, and
/// its error code. Nothing else: <c>analytics.events</c> is append-only, so a farmer's words written there could never be
/// scrubbed. The route's part is the pure function <see cref="SyncEndpoints.RefusedItems"/>; the row's part is
/// <see cref="RequestObservabilityProps.Build"/>; <c>RequestObservabilityMiddlewareTests</c> proves the middleware carries
/// what was stamped into the row.
/// </summary>
public sealed class SyncRefusedItemsTests
{
    private static readonly Guid FarmA = Guid.Parse("8c8c0000-0000-0000-0000-00000000fa01");

    [Fact]
    public void Ids_and_codes_only()
    {
        const string words = "आज ८ मजूर होते, Fake Name 9999999999";
        var mutations = new[]
        {
            Sent("req-1", $$"""{"farmId":"{{FarmA}}","notes":"{{words}}","workerName":"Fake Name"}"""),
            Sent("req-2", """{"logId":"8c8c0000-0000-0000-0000-000000000002","notes":"secret words"}"""),
            Sent("req-3", $$"""{"farmId":"{{FarmA}}"}"""),
        };
        var results = new[]
        {
            Result("req-1", PushSyncBatchHandler.RejectedStatus, "ShramSafal.SyncInvalidPayload", $"farmer said: {words}"),
            Result("req-2", PushSyncBatchHandler.RejectedStatus, "ShramSafal.DailyLogNotFound", "secret words"),
            Result("req-3", "applied", null, null),
        };

        var items = SyncEndpoints.RefusedItems(mutations, results);

        items.Should().Equal(
            new RejectedWorkItem("req-1", FarmA, "ShramSafal.SyncInvalidPayload"),
            new RejectedWorkItem("req-2", null, "ShramSafal.DailyLogNotFound"));

        var props = RequestObservabilityProps.Build(
            new DefaultHttpContext(), AnalyticsEventType.SyncMutationRejected, 200, 1, 2, "sync.mutation_rejected", null, "t",
            null, personId: null, routeFarmId: null, routePattern: null, serverBuild: null, rejectedWorkCodes: null,
            rejectedItems: items);
        var json = JsonSerializer.Serialize(props["rejectedItems"]);

        using var doc = JsonDocument.Parse(json);
        doc.RootElement.GetArrayLength().Should().Be(2);
        doc.RootElement[0].EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo(["clientRequestId", "farmId", "code"]);
        doc.RootElement[0].GetProperty("farmId").GetString().Should().Be(FarmA.ToString("D"));
        doc.RootElement[1].EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo(
            ["clientRequestId", "code"], "the second change named no farm: the key is absent, never a placeholder (P4)");
        JsonSerializer.Serialize(props).Should().NotContain("मजूर").And.NotContain("Fake Name").And.NotContain("secret")
            .And.NotContain("notes").And.NotContain("logId", "only the payload's farmId is read, never another field");
    }

    [Fact]
    public void A_phone_id_that_is_not_id_shaped_is_not_kept()
    {
        var mutations = new[] { Sent("नोंद आज\nforged line", $$"""{"farmId":"{{FarmA}}"}""") };
        var results = new[] { Result("नोंद आज\nforged line", PushSyncBatchHandler.RejectedStatus, "ShramSafal.InvalidCommand", null) };

        var items = SyncEndpoints.RefusedItems(mutations, results);

        items.Should().ContainSingle().Which.Should().Be(new RejectedWorkItem(null, FarmA, "ShramSafal.InvalidCommand"));
        RequestObservabilityProps.RejectedItemsProp([new RejectedWorkItem("free text with spaces", null, "a b")])
            .Should().ContainSingle().Which.Should().BeEmpty("free text never passes the shape check at the last step either");
    }

    [Fact]
    public void Results_that_do_not_line_up_name_no_farm()
    {
        var mutations = new[] { Sent("req-1", $$"""{"farmId":"{{FarmA}}"}"""), Sent("req-2", $$"""{"farmId":"{{FarmA}}"}""") };
        var results = new[] { Result("req-9", PushSyncBatchHandler.RejectedStatus, "ShramSafal.InvalidCommand", null) };

        SyncEndpoints.RefusedItems(mutations, results).Should().ContainSingle()
            .Which.FarmId.Should().BeNull("a farm is never guessed from another change");
    }

    [Fact]
    public void At_most_200_items_and_only_on_a_refused_sync_row()
    {
        var many = Enumerable.Range(0, 250).Select(i => new RejectedWorkItem($"req-{i}", FarmA, "ShramSafal.InvalidCommand")).ToList();

        RequestObservabilityProps.RejectedItemsProp(many).Should().HaveCount(RejectedWorkItem.MaxPerRequest);

        var slow = RequestObservabilityProps.Build(
            new DefaultHttpContext(), AnalyticsEventType.ApiSlow, 200, 3000, null, null, null, "t", null,
            personId: null, routeFarmId: null, routePattern: null, serverBuild: null, rejectedWorkCodes: null,
            rejectedItems: many);
        slow.Should().NotContainKey("rejectedItems");
    }

    private static SyncPushMutationRequest Sent(string id, string payloadJson)
    {
        using var doc = JsonDocument.Parse(payloadJson);
        return new SyncPushMutationRequest(id, null, "create_daily_log", doc.RootElement.Clone());
    }

    private static SyncMutationResultDto Result(string id, string status, string? code, string? message) =>
        new(id, "create_daily_log", status, null, code, message);
}
