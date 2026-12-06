// spec: plr-d10 register G37; D-18 / G2; doctrine P3, P4, P7 - after a "same purchase" answer, the edit that removes the surviving
// money's line without making new money keeps that money, as does every later change of the record that makes none; and the marked
// repeat standing at nothing is never offered again. Through the sync push and the REST duplicate check, on a real Postgres as
// agrisync_app (doctrine E3 first).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Domain.Finance;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Finance;

[Trait("Category", "RequiresPostgres")]
public sealed class SamePurchaseKeptByEditRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string Day = "2026-11-04";
    private const decimal Amount = 1861.37m;

    private static readonly Guid Record = Guid.Parse("b1370000-0000-4000-8000-000000000001");
    private static readonly Guid Typed = Guid.Parse("b1370000-0000-4000-8000-000000000002");
    private static readonly Guid LineMoney = MoneyEntryIdentity.ForRecordLine(Record, MoneyEntryIdentity.Input, "in-1");

    [Fact]
    public async Task The_survivor_whose_line_is_gone_is_left_alone_until_an_edit_makes_new_money()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await RecordWithItsRepeatAsync();

        var removed = await PushAppliedAsync(Owner, "revise_log_content", "g37-remove", Revise(1));

        NotFollowed(removed).Should().Equal("input:in-1:oldMoneyKept");
        (await DayTotalAsync()).Should().Be((Amount, 1), "the survivor is the spend");
        (await CorrectionsOfTheLineAsync()).Should().Be(0);
        (await CountAsync(
            "SELECT count(*) FROM ssf.audit_events WHERE entity_id = ANY(@ids) AND action = 'RecordMoneyFollowed' AND payload::text LIKE '%oldMoneyKept%'",
            Record)).Should().Be(1, "the record's history says what did not follow");

        // The document the record already holds, sent as a new change, is no edit: the handler returns before its money.
        var same = await PushAppliedAsync(Owner, "revise_log_content", "g37-same", Revise(2));

        NotFollowed(same).Should().BeEmpty("nothing is written and nothing is answered, as before");
        (await VersionsAsync()).Should().Be(2);
        (await CorrectionsOfTheLineAsync()).Should().Be(0);
        (await DayTotalAsync()).Should().Be((Amount, 1));

        var wordsOnly = Revise(2);
        wordsOnly["content"] = new { schema = 1, inputs = Array.Empty<object>(), fullTranscript = "आज काम झाले" };
        var noMoney = await PushAppliedAsync(Owner, "revise_log_content", "g37-no-money", wordsOnly);

        (await VersionsAsync()).Should().Be(3, "this one changes the record, so it reaches its money");
        NotFollowed(noMoney).Should().Equal("input:in-1:oldMoneyKept");
        (await CorrectionsOfTheLineAsync()).Should().Be(0, "a later edit that makes no new money leaves it alone too");
        (await DayTotalAsync()).Should().Be((Amount, 1));

        var later = await PushAppliedAsync(Owner, "revise_log_content", "g37-later", Revise(3, "in-2"));

        NotFollowed(later).Should().BeEmpty();
        (await CorrectionsOfTheLineAsync()).Should().Be(1, "its line is gone and this edit makes new money: as before");
        (await DayTotalAsync()).Should().Be((Amount, 1), "the new line's money is the spend now");
    }

    [Fact]
    public async Task An_edit_that_removes_the_survivors_line_and_makes_new_money_is_as_before()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await RecordWithItsRepeatAsync();

        var again = await PushAppliedAsync(Owner, "revise_log_content", "g37-again", Revise(1, "in-2"));

        NotFollowed(again).Should().BeEmpty();
        (await CorrectionsOfTheLineAsync()).Should().Be(1);
        (await DayTotalAsync()).Should().Be((Amount, 1), "the line said again counts once");
    }

    [Fact]
    public async Task The_marked_repeat_is_not_offered_and_a_repriced_entry_is_compared_as_before()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await RecordWithItsRepeatAsync();
        await PushAppliedAsync(Owner, "correct_cost_entry", "g37-reprice", new Dictionary<string, object?>
        {
            ["financeCorrectionId"] = Guid.NewGuid(),
            ["costEntryId"] = LineMoney,
            ["correctedAmount"] = 1700m,
            ["currencyCode"] = "INR",
            ["reason"] = "बिल पाहून",
        });

        (await AskDuplicateAsync(Amount)).Should().Be(
            (true, (Guid?)LineMoney), "the marked repeat is passed over; the entry kept is compared by what it was made with");
        (await AskDuplicateAsync(1700m)).Should().Be((false, (Guid?)null), "a new price with no mark changes nothing in the comparison");
    }

    private Task<long> CorrectionsOfTheLineAsync() =>
        CountAsync("SELECT count(*) FROM ssf.finance_corrections WHERE cost_entry_id = ANY(@ids)", LineMoney);

    private Task<long> VersionsAsync() =>
        CountAsync("SELECT count(*) FROM ssf.daily_log_contents WHERE daily_log_id = ANY(@ids)", Record);

    private async Task RecordWithItsRepeatAsync()
    {
        await RecordAndBillAsync();
        await MarkAsync(repeat: Typed, kept: LineMoney);
    }

    private async Task MarkAsync(Guid repeat, Guid kept)
    {
        await PushAppliedAsync(Owner, "correct_cost_entry", "g37-mark", new Dictionary<string, object?>
        {
            ["financeCorrectionId"] = Guid.NewGuid(),
            ["costEntryId"] = repeat,
            ["correctedAmount"] = 0,
            ["currencyCode"] = "INR",
            ["reason"] = "तीच खरेदी",
            ["duplicateOfCostEntryId"] = kept,
        });
        (await DayTotalAsync()).Should().Be((Amount, 1));
    }

    private async Task RecordAndBillAsync()
    {
        await PushAppliedAsync(Owner, "create_daily_log", "g37-record", new Dictionary<string, object?>
        {
            ["dailyLogId"] = Record,
            ["farmId"] = FarmA,
            ["plotId"] = PlotA,
            ["cropCycleId"] = CycleA,
            ["operatorUserId"] = Owner,
            ["logDate"] = Day,
            ["content"] = Content("in-1"),
        });
        await PushAppliedAsync(Owner, "add_cost_entry", "g37-line", Bill(LineMoney));
        await PushAppliedAsync(Owner, "add_cost_entry", "g37-typed", Bill(Typed));
    }

    private static object Content(params string[] lineIds) => new
    {
        schema = 1,
        inputs = lineIds.Select(id => new { id, productName = "युरिया", quantity = 2, unit = "kg", cost = Amount }).ToArray(),
    };

    private static Dictionary<string, object?> Revise(int baseVersion, params string[] lineIds) => new()
    {
        ["dailyLogId"] = Record,
        ["baseVersion"] = baseVersion,
        ["content"] = Content(lineIds),
        ["reason"] = "दुरुस्ती",
        ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
    };

    private static Dictionary<string, object?> Bill(Guid id)
    {
        var payload = CostPayload(id, FarmA, PlotA, CycleA, Amount);
        payload["entryDate"] = Day;
        return payload;
    }

    private static string[] NotFollowed(SyncMutationResultDto result) =>
        JsonSerializer.SerializeToElement(result.Data, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            .GetProperty("moneyNotFollowed").EnumerateArray()
            .Select(e => $"{e.GetProperty("kind").GetString()}:{e.GetProperty("lineId").GetString()}:{e.GetProperty("reason").GetString()}")
            .ToArray();

    private async Task<(bool IsDuplicate, Guid? Matched)> AskDuplicateAsync(decimal amount)
    {
        using var response = await SendAsync(HttpMethod.Post, "/shramsafal/finance/duplicate-check", Owner, new
        {
            farmId = FarmA,
            plotId = PlotA,
            cropCycleId = CycleA,
            categoryId = "fertilizer",
            description = "खत खरेदी",
            amount,
            currencyCode = "INR",
            entryDate = Day,
            windowMinutes = 120,
        });
        var text = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(HttpStatusCode.OK, text);
        var root = JsonDocument.Parse(text).RootElement;
        var matched = root.GetProperty("matchedEntryId");
        return (root.GetProperty("isDuplicate").GetBoolean(), matched.ValueKind == JsonValueKind.Null ? null : matched.GetGuid());
    }

    private async Task<(decimal Total, int Entries)> DayTotalAsync()
    {
        using var response = await SendAsync(
            HttpMethod.Get, $"/shramsafal/finance/summary?groupBy=day&fromDate={Day}&toDate={Day}", Owner);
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
