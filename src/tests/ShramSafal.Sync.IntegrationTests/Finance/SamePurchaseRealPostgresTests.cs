// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (D-18 / G2); doctrine P3, P4, P7 - "the same purchase" through the sync push
// and the REST door: one of two entries stops counting, nothing is deleted, the audit names the other, and the two can never
// both be dropped - not even by two phones answering at once (both bills are held in id order, then read again).
// On a real Postgres as agrisync_app (doctrine E3 first).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Finance;

[Trait("Category", "RequiresPostgres")]
public sealed class SamePurchaseRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string Correct = "correct_cost_entry";
    private const string NotCounted = "ShramSafal.DuplicateOfNotCounted.InvalidCommand";
    private const string BillDay = "2026-11-04";
    private const decimal Amount = 1861.37m;

    private static readonly Guid First = Guid.Parse("b1180000-0000-4000-8000-000000000001");
    private static readonly Guid Second = Guid.Parse("b1180000-0000-4000-8000-000000000002");

    [Fact]
    public async Task The_repeat_stops_counting_on_the_push_and_the_two_can_never_both_be_marked()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Owner, "add_cost_entry", "same-first", Bill(First));
        await PushAppliedAsync(Owner, "add_cost_entry", "same-second", Bill(Second));
        (await DayTotalAsync()).Should().Be((Amount * 2, 2));

        // Without the other entry named, nothing stays refused, as before.
        var bare = await PushAsync(Owner, Correct, "same-bare", RepeatOf(First, of: null));
        bare.Status.Should().NotBe("applied");
        bare.ErrorCode.Should().Be("ShramSafal.InvalidAmount");

        await PushAppliedAsync(Owner, Correct, "same-mark", RepeatOf(First, Second));

        var back = await PushAsync(Owner, Correct, "same-back", RepeatOf(Second, First));
        back.Status.Should().NotBe("applied");
        back.ErrorCode.Should().Be(NotCounted);

        (await CountAsync("SELECT count(*) FROM ssf.cost_entries WHERE \"Id\" = ANY(@ids)", First, Second)).Should().Be(2, "nothing is deleted");
        (await CountAsync("SELECT count(*) FROM ssf.finance_corrections WHERE cost_entry_id = ANY(@ids)", First, Second)).Should().Be(1);
        (await CountAsync("SELECT count(*) FROM ssf.finance_corrections WHERE cost_entry_id = ANY(@ids) AND corrected_amount = 0", First)).Should().Be(1);
        (await CountAsync(
            $"SELECT count(*) FROM ssf.audit_events WHERE entity_id = ANY(@ids) AND action = 'Corrected' AND payload::text LIKE '%duplicateOfCostEntryId%{Second:D}%'",
            First)).Should().Be(1, "the trail names the entry that was kept");
        (await DayTotalAsync()).Should().Be((Amount, 1), "the repeat is in no total and in no count");
    }

    [Fact]
    public async Task The_REST_door_marks_a_repeat_and_refuses_the_way_back()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Owner, "add_cost_entry", "same-rest-first", Bill(First));
        await PushAppliedAsync(Owner, "add_cost_entry", "same-rest-second", Bill(Second));

        var (marked, markedBody) = await CorrectOnRestAsync(First, Second);
        marked.Should().Be(HttpStatusCode.OK, markedBody);

        var (back, backBody) = await CorrectOnRestAsync(Second, First);
        back.Should().Be(HttpStatusCode.BadRequest, backBody);
        backBody.Should().Contain(NotCounted);

        // Another farm's entry is not there to be kept.
        var (elsewhere, elsewhereBody) = await CorrectOnRestAsync(Second, CostB);
        elsewhere.Should().Be(HttpStatusCode.NotFound, elsewhereBody);
        elsewhereBody.Should().NotContain("5555.67");

        (await CountAsync("SELECT count(*) FROM ssf.finance_corrections WHERE cost_entry_id = ANY(@ids)", First, Second, CostB)).Should().Be(1);
        (await DayTotalAsync()).Should().Be((Amount, 1));
    }

    [Fact]
    public async Task Two_answers_sent_at_once_the_two_ways_round_drop_only_one_of_the_two()
    {
        await AssertAppRoleIsNotVacuousAsync();

        for (var round = 0; round < 8; round++)
        {
            var one = Guid.NewGuid();
            var two = Guid.NewGuid();
            await PushAppliedAsync(Owner, "add_cost_entry", $"race-{round}-one", Bill(one));
            await PushAppliedAsync(Owner, "add_cost_entry", $"race-{round}-two", Bill(two));

            var answers = await Task.WhenAll(
                Task.Run(() => PushAsync(Owner, Correct, $"race-{round}-a", RepeatOf(one, two))),
                Task.Run(() => PushAsync(Owner, Correct, $"race-{round}-b", RepeatOf(two, one))));

            answers.Count(a => a.Status == "applied").Should().Be(
                1, "round {0}: {1} / {2}", round, answers[0].ErrorCode, answers[1].ErrorCode);
            answers.Single(a => a.Status != "applied").ErrorCode.Should().Be(NotCounted);
            (await CountAsync("SELECT count(*) FROM ssf.finance_corrections WHERE cost_entry_id = ANY(@ids)", one, two))
                .Should().Be(1, "one of the two still counts");
        }
    }

    private static Dictionary<string, object?> Bill(Guid id)
    {
        var payload = CostPayload(id, FarmA, PlotA, CycleA, Amount);
        payload["entryDate"] = BillDay;
        return payload;
    }

    private static Dictionary<string, object?> RepeatOf(Guid repeat, Guid? of)
    {
        var payload = new Dictionary<string, object?>
        {
            ["financeCorrectionId"] = Guid.NewGuid(),
            ["costEntryId"] = repeat,
            ["correctedAmount"] = 0,
            ["currencyCode"] = "INR",
            ["reason"] = "तीच खरेदी",
        };
        if (of is { } kept)
        {
            payload["duplicateOfCostEntryId"] = kept;
        }

        return payload;
    }

    private async Task<(HttpStatusCode Status, string Body)> CorrectOnRestAsync(Guid repeat, Guid of)
    {
        using var response = await SendAsync(HttpMethod.Post, $"/shramsafal/finance/cost-entry/{repeat}/correct", Owner,
            new { correctedAmount = 0, currencyCode = "INR", reason = "तीच खरेदी", duplicateOfCostEntryId = of });
        var text = await response.Content.ReadAsStringAsync();
        Output.WriteLine($"[REST] correct {repeat} as repeat of {of} -> {(int)response.StatusCode} {text}");
        return (response.StatusCode, text);
    }

    /// <summary>The owner's money total of the bills' own day, and how many entries it counts.</summary>
    private async Task<(decimal Total, int Entries)> DayTotalAsync()
    {
        using var response = await SendAsync(
            HttpMethod.Get, $"/shramsafal/finance/summary?groupBy=day&fromDate={BillDay}&toDate={BillDay}", Owner);
        var text = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(HttpStatusCode.OK, text);
        var root = JsonDocument.Parse(text).RootElement;
        return (root.GetProperty("grandTotal").GetDecimal(), ArrayOf(root, "items").Sum(i => i.GetProperty("entriesCount").GetInt32()));
    }

    private async Task<long> CountAsync(string sql, params Guid[] ids)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("ids", ids);
        return (long)(await cmd.ExecuteScalarAsync())!;
    }
}
