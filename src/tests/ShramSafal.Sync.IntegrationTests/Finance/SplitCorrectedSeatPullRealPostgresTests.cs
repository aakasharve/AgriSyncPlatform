// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (review M1); doctrine P3, P7, MU-4 - a seat on chosen plots holds only HIS
// line of a bill split across plots. When the bill is corrected the split stops counting: his next pull (the cursor rounded down
// to the whole second, as every phone sends it) hands him that ledger again with no lines, which is what makes his phone drop the
// old share - and still nothing of the bill, its correction or another plot's share.
// On a real Postgres as agrisync_app (doctrine E3 first).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using ShramSafal.Domain.Farms;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Finance;

[Trait("Category", "RequiresPostgres")]
public sealed class SplitCorrectedSeatPullRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const decimal Amount = 7351.82m;
    private const decimal Share = 3675.91m;
    private const decimal Corrected = 8642.46m;

    private static readonly Guid Whole = Guid.Parse("b11a0000-0000-4000-8000-000000000001");
    private static readonly Guid SecondPlot = Guid.Parse("b11a0000-0000-4000-8000-000000000002");
    private static readonly Guid SplitLedger = Guid.Parse("b11a0000-0000-4000-8000-000000000003");

    [Fact]
    public async Task A_chosen_plots_seat_is_handed_the_emptied_ledger_after_the_bill_is_corrected()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await ExecOnSuperuserAsync("""
            INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
            VALUES (@plot, @farm, 'प्लॉट दोन', 1.0, NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day')
            """,
            ("plot", SecondPlot), ("farm", FarmA));
        await SetAuthoritiesAsync(FarmA, Mukadam, FarmAuthority.TakeAttendance, FarmAuthority.SeeMoney);
        using (var scoped = await SendAsync(HttpMethod.Put, $"/shramsafal/farms/{FarmA}/memberships/{Mukadam}/plot-scope", Owner,
                   new { plotScope = "ChosenPlots", plotIds = new[] { PlotA } }))
        {
            scoped.StatusCode.Should().Be(HttpStatusCode.OK, await scoped.Content.ReadAsStringAsync());
        }

        await PushAppliedAsync(Owner, "add_cost_entry", "seatpull-bill", new Dictionary<string, object?>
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
        await PushAppliedAsync(Owner, "allocate_global_expense", "seatpull-split", new Dictionary<string, object?>
        {
            ["dayLedgerId"] = SplitLedger,
            ["costEntryId"] = Whole,
            ["allocationBasis"] = "equal",
            ["allocations"] = Array.Empty<object>(),
        });
        await PastTheSecondAsync();

        var (_, first) = await PullAsync(Mukadam);
        var held = LinesOf(first);
        held.Should().ContainSingle("only his plot's line of the split");
        held[0].GetProperty("plotId").GetGuid().Should().Be(PlotA);
        held[0].GetProperty("allocatedAmount").GetDecimal().Should().Be(Share);

        await PastTheSecondAsync();
        await PushAppliedAsync(Owner, "correct_cost_entry", "seatpull-correct", new Dictionary<string, object?>
        {
            ["financeCorrectionId"] = Guid.NewGuid(),
            ["costEntryId"] = Whole,
            ["correctedAmount"] = Corrected,
            ["currencyCode"] = "INR",
            ["reason"] = "रक्कम चुकली होती",
        });

        var (body, after) = await PullAsync(Mukadam, Cursor(first));
        LinesOf(after).Should().BeEmpty("the ledger comes again with no lines: his phone drops the old share");
        IdsOf(after, "costEntries").Should().NotContain(Whole, "the whole-farm bill is not his");
        IdsOf(after, "financeCorrections", "costEntryId").Should().NotContain(Whole);
        body.Should().NotContain("8642.46").And.NotContain("7351.82").And.NotContain("4321.23");

        // The cursor moves up to what was sent; once a newer change has moved it on, the ledger is not sent again.
        await PastTheSecondAsync();
        await PushAppliedAsync(Owner, "create_daily_log", "seatpull-later", LogPayload(
            Guid.Parse("b11a0000-0000-4000-8000-000000000004"), Owner, Guid.Parse("b11a0000-0000-4000-8000-000000000005"), 1, null, null,
            [], null));
        var (_, later) = await PullAsync(Mukadam, Cursor(after));
        var (_, quiet) = await PullAsync(Mukadam, Cursor(later));
        IdsOf(quiet, "dayLedgers").Should().NotContain(SplitLedger, "handed over, never a loop");
    }

    /// <summary>The lines of the split's ledger as this answer sends it; the ledger itself must be in the answer.</summary>
    private static List<JsonElement> LinesOf(JsonElement root)
    {
        var sent = ArrayOf(root, "dayLedgers").Where(l => l.GetProperty("id").GetGuid() == SplitLedger).ToList();
        sent.Should().ContainSingle("the split's ledger must be in this answer");
        return sent[0].GetProperty("allocations").EnumerateArray().ToList();
    }

    private static DateTime Cursor(JsonElement root) => root.GetProperty("nextCursorUtc").GetDateTime();

    /// <summary>Past the whole second, so a cursor rounded down to the second stands strictly between the two steps.</summary>
    private static Task PastTheSecondAsync() => Task.Delay(TimeSpan.FromMilliseconds(1150));
}
