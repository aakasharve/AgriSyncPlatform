// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (review B006); doctrine P3, P7 - a split that stands is never answered with
// success to a DIFFERENT split: it is refused with ShramSafal.SplitAlreadyStands (push and REST 409) and the stored lines stay;
// the same split asked again still succeeds and writes nothing.
// On a real Postgres as agrisync_app (doctrine E3 first).
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Finance;

[Trait("Category", "RequiresPostgres")]
public sealed class SplitStandsRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string Allocate = "allocate_global_expense";
    private const string Stands = "ShramSafal.SplitAlreadyStands";
    private const decimal Amount = 5200.50m;

    private static readonly Guid Whole = Guid.Parse("b1190000-0000-4000-8000-000000000001");
    private static readonly Guid SecondPlot = Guid.Parse("b1190000-0000-4000-8000-000000000002");

    [Fact]
    public async Task A_different_split_of_a_standing_split_is_refused_and_the_same_one_is_answered()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await ExecOnSuperuserAsync("""
            INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
            VALUES (@plot, @farm, 'प्लॉट दोन', 1.0, NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day')
            """,
            ("plot", SecondPlot), ("farm", FarmA));
        await PushAppliedAsync(Owner, "add_cost_entry", "stands-bill", new Dictionary<string, object?>
        {
            ["costEntryId"] = Whole,
            ["farmId"] = FarmA,
            ["categoryId"] = "fertilizer",
            ["description"] = "सगळ्या शेतासाठी",
            ["amount"] = Amount,
            ["currencyCode"] = "INR",
            ["entryDate"] = WorkDay,
            ["direction"] = "Expense",
        });
        await PushAppliedAsync(Owner, Allocate, "stands-first", Equal());
        (await LinesAsync()).Should().Be("2600.25,2600.25");

        await PushAppliedAsync(Owner, Allocate, "stands-same-again", Equal());

        var different = await PushAsync(Owner, Allocate, "stands-different", new Dictionary<string, object?>
        {
            ["dayLedgerId"] = Guid.NewGuid(),
            ["costEntryId"] = Whole,
            ["allocationBasis"] = "custom",
            ["allocations"] = Custom(),
        });
        different.Status.Should().NotBe("applied");
        different.ErrorCode.Should().Be(Stands);

        var (restDifferent, restDifferentBody) = await AllocateOnRestAsync(
            new { costEntryId = Whole, allocationBasis = "custom", allocations = Custom() });
        restDifferent.Should().Be(HttpStatusCode.Conflict, restDifferentBody);
        restDifferentBody.Should().Contain(Stands);

        var (restSame, restSameBody) = await AllocateOnRestAsync(
            new { costEntryId = Whole, allocationBasis = "equal", allocations = Array.Empty<object>() });
        restSame.Should().Be(HttpStatusCode.OK, restSameBody);

        (await LinesAsync()).Should().Be("2600.25,2600.25", "nothing was changed");
        (await ScalarAsync("SELECT count(*)::text FROM ssf.day_ledgers WHERE source_cost_entry_id = @id")).Should().Be("1");
    }

    private static Dictionary<string, object?> Equal() => new()
    {
        ["dayLedgerId"] = Guid.NewGuid(),
        ["costEntryId"] = Whole,
        ["allocationBasis"] = "equal",
        ["allocations"] = Array.Empty<object>(),
    };

    private static object[] Custom() =>
    [
        new { plotId = PlotA, amount = 5000.00m },
        new { plotId = SecondPlot, amount = 200.50m },
    ];

    private async Task<(HttpStatusCode Status, string Body)> AllocateOnRestAsync(object body)
    {
        using var response = await SendAsync(HttpMethod.Post, "/shramsafal/finance/allocate", Owner, body);
        var text = await response.Content.ReadAsStringAsync();
        Output.WriteLine($"[REST] allocate -> {(int)response.StatusCode} {text}");
        return (response.StatusCode, text);
    }

    private Task<string> LinesAsync() => ScalarAsync("""
        SELECT coalesce(string_agg(a.allocated_amount::text, ',' ORDER BY a.allocated_amount), '')
        FROM ssf.day_ledger_allocations a JOIN ssf.day_ledgers l ON l."Id" = a.day_ledger_id
        WHERE l.source_cost_entry_id = @id
        """);

    private async Task<string> ScalarAsync(string sql)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("id", Whole);
        return (string)(await cmd.ExecuteScalarAsync())!;
    }
}
