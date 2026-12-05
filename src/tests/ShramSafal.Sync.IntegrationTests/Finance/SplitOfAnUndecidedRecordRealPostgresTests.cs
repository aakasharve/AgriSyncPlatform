// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3; founder D-204, D-205; doctrine P4, P7, E4)
//
// The money of a record whose "which plot" is not answered is split onto no plot, on the push and on REST, and splits once he
// answers. On a real Postgres as agrisync_app under forced row security (doctrine E3 first): the refusal rests on reading the
// record and its stored mark inside the split door's own tenant scope, which only a real provider proves.
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Domain.Finance;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Finance;

[Trait("Category", "RequiresPostgres")]
public sealed class SplitOfAnUndecidedRecordRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string Allocate = "allocate_global_expense";
    private const string NotDecided = "ShramSafal.SplitPlotNotDecided.InvalidCommand";

    private static readonly Guid SecondPlot = Guid.Parse("b11a0000-0000-4000-8000-000000000002");
    private static readonly Guid Record = Guid.Parse("b11a0000-0000-4000-8000-000000000010");

    [Fact]
    public async Task The_money_of_an_undecided_record_is_split_onto_no_plot_until_he_answers()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await ExecOnSuperuserAsync("""
            INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
            VALUES (@plot, @farm, 'प्लॉट दोन', 1.0, NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day')
            """,
            ("plot", SecondPlot), ("farm", FarmA));
        await PushAppliedAsync(Owner, "create_daily_log", "undecided-split-log", new Dictionary<string, object?>
        {
            ["dailyLogId"] = Record,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = new[] { PlotA, SecondPlot },
            ["operatorUserId"] = Owner,
            ["logDate"] = WorkDay,
            ["content"] = Content(answered: false),
        });
        var money = MoneyEntryIdentity.ForRecordLine(Record, MoneyEntryIdentity.Input, "in-1");
        await PushAppliedAsync(Owner, "add_cost_entry", "undecided-split-money", new Dictionary<string, object?>
        {
            ["costEntryId"] = money,
            ["farmId"] = FarmA,
            ["categoryId"] = "fertilizer",
            ["description"] = "सल्फर",
            ["amount"] = 900m,
            ["currencyCode"] = "INR",
            ["entryDate"] = WorkDay,
            ["direction"] = "Expense",
        });

        var pushed = await PushAsync(Owner, Allocate, "undecided-split-push", Equal(money));
        pushed.Status.Should().NotBe("applied");
        pushed.ErrorCode.Should().Be(NotDecided);

        using (var response = await SendAsync(HttpMethod.Post, "/shramsafal/finance/allocate", Owner,
                   new { costEntryId = money, allocationBasis = "equal", allocations = Array.Empty<object>() }))
        {
            var body = await response.Content.ReadAsStringAsync();
            response.StatusCode.Should().Be(HttpStatusCode.BadRequest, body);
            body.Should().Contain(NotDecided);
        }

        (await LedgerCountAsync(money)).Should().Be(0, "nothing was written, in whole or in part");

        await PushAppliedAsync(Owner, "revise_log_content", "undecided-split-answer", new Dictionary<string, object?>
        {
            ["dailyLogId"] = Record,
            ["baseVersion"] = 1,
            ["content"] = Content(answered: true),
            ["reason"] = "प्लॉट सांगितला",
            ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
        });
        await PushAppliedAsync(Owner, Allocate, "undecided-split-after", Equal(money));

        (await LedgerCountAsync(money)).Should().Be(1);
    }

    private static Dictionary<string, object?> Content(bool answered)
    {
        var line = new Dictionary<string, object?>
        {
            ["id"] = "in-1",
            ["productName"] = "सल्फर",
            ["cost"] = 900m,
            ["placeSaid"] = "वरच्या रानात",
            ["placeKind"] = "otherPlace",
            ["placeAnchor"] = new[] { PlotA, SecondPlot },
        };
        if (answered)
        {
            line["placeAnswered"] = true;
        }

        return new Dictionary<string, object?> { ["schema"] = 1, ["inputs"] = new object[] { line } };
    }

    private static Dictionary<string, object?> Equal(Guid money) => new()
    {
        ["dayLedgerId"] = Guid.NewGuid(),
        ["costEntryId"] = money,
        ["allocationBasis"] = "equal",
        ["allocations"] = Array.Empty<object>(),
    };

    private async Task<long> LedgerCountAsync(Guid money)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT count(*) FROM ssf.day_ledgers WHERE source_cost_entry_id = @id";
        cmd.Parameters.AddWithValue("id", money);
        return (long)(await cmd.ExecuteScalarAsync())!;
    }
}
