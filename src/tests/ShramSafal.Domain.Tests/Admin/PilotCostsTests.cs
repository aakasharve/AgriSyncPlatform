// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T13)
//
// Tile 12, "Cost per pilot farm", pure. Three pilot farms: A started 2026-12-01, B 2026-12-05, C 2026-12-10. Counted Monday
// 2026-12-14 11:30 India time, so the month is December 2026. Made-up GUIDs, rupees and words only.

using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotCostsTests
{
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Dec = new(2026, 12, 1);
    private static readonly DateOnly Nov = new(2026, 11, 1);
    private static readonly Guid Staff = G("5a01");
    private static readonly PilotFarm A = new(G("f00a"), G("0a01"), G("ac0a"), new DateOnly(2026, 12, 1));
    private static readonly PilotFarm B = new(G("f00b"), G("0b01"), G("ac0b"), new DateOnly(2026, 12, 5));
    private static readonly PilotFarm C = new(G("f00c"), G("0c01"), G("ac0c"), new DateOnly(2026, 12, 10));
    private static readonly IReadOnlyList<PilotFarm> Farms = [A, B, C];

    /// <summary>Technology 3,000 + team time 5,000 + visits and travel 1,000 = 9,000 rupees for December.</summary>
    private static IReadOnlyList<PilotMonthlyCost> December() =>
    [
        Cost(PilotCostKind.Technology, 3000),
        Cost(PilotCostKind.TeamTime, 5000),
        Cost(PilotCostKind.VisitsAndTravel, 1000),
    ];

    [Fact]
    public void Costs_per_pilot_farm_per_active_farm_and_per_active_acre()
    {
        var tile = Tile(
            December(),
            [Used(A, 3), Used(B, 12)],
            Plots((A, 2.5m), (A, 1.5m), (B, 2m), (C, 10m)));

        tile.Count.Should().Be(3000, "9,000 rupees over 3 pilot farms");
        tile.NotMeasuredReason.Should().BeNull();
        Value(tile, PilotCosts.MonthCosts).Should().Be(9000);
        Value(tile, PilotCosts.PilotFarms).Should().Be(3);
        Value(tile, PilotCosts.PerActiveFarm).Should().Be(4500, "A and B used the app this month; C did not");
        Line(tile, PilotCosts.ActiveFarms).Should().Be(new PilotLine(PilotCosts.ActiveFarms, 2, 3, null));
        Value(tile, PilotCosts.ActiveAcres).Should().Be(6m, "the active farms' plots only: C's 10 acres are not active acres");
        Value(tile, PilotCosts.PerActiveAcre).Should().Be(1500);
        Value(tile, PilotCosts.PlotsWithoutArea).Should().Be(0);
    }

    [Fact]
    public void Research_cost_kept_apart()
    {
        var withResearch = December().Append(Cost(PilotCostKind.TeamTime, 20000, research: true)).ToList();
        var tile = Tile(withResearch, [Used(A, 3), Used(B, 12)], Plots((A, 4m), (B, 2m)));

        tile.Count.Should().Be(3000, "one-off research never enters the cost per farm");
        Value(tile, PilotCosts.MonthCosts).Should().Be(9000);
        Value(tile, PilotCosts.PerActiveFarm).Should().Be(4500);
        Value(tile, PilotCosts.PerActiveAcre).Should().Be(1500);
        Value(tile, PilotCosts.ResearchCosts).Should().Be(20000, "shown apart");

        // Only research entered: the research total is counted, the cost per farm is not (and never 0).
        var researchOnly = Tile([Cost(PilotCostKind.Technology, 7000, research: true)], [Used(A, 3)], Plots((A, 4m)));
        researchOnly.Count.Should().BeNull();
        researchOnly.NotMeasuredReason.Should().Be(PilotOverview.CostsNotEntered);
        Value(researchOnly, PilotCosts.ResearchCosts).Should().Be(7000);
        Reason(researchOnly, PilotCosts.PerActiveFarm).Should().Be(PilotOverview.CostsNotEntered);

        // No research entered: a reason, never a zero.
        Reason(Tile(December(), [Used(A, 3)], Plots((A, 4m))), PilotCosts.ResearchCosts).Should().Be(PilotOverview.NoResearchCostThisMonth);
    }

    [Fact]
    public void No_entry_this_month_gives_reason()
    {
        foreach (var (why, costs) in new (string, IReadOnlyList<PilotMonthlyCost>)[]
                 {
                     ("nothing entered at all", []),
                     ("only last month entered", [Cost(PilotCostKind.Technology, 3000, month: Nov), Cost(PilotCostKind.TeamTime, 1000, month: Nov)]),
                     ("this month's row entered after the counting instant", [Cost(PilotCostKind.Technology, 3000, enteredAt: Now.AddMinutes(1))]),
                 })
        {
            var tile = Tile(costs, [Used(A, 3), Used(B, 12)], Plots((A, 4m), (B, 2m)));

            tile.Count.Should().BeNull(why);
            tile.NotMeasuredReason.Should().Be(PilotOverview.CostsNotEntered, why);
            foreach (var key in new[] { PilotCosts.MonthCosts, PilotCosts.PerActiveFarm, PilotCosts.PerActiveAcre })
            {
                Reason(tile, key).Should().Be(PilotOverview.CostsNotEntered, $"{why}: {key} says why, never 0");
            }

            Reason(tile, PilotCosts.ResearchCosts).Should().Be(PilotOverview.NoResearchCostThisMonth, why);
            Value(tile, PilotCosts.ActiveFarms).Should().Be(2, "the farms are still counted");
        }
    }

    [Fact]
    public void No_active_farm_gives_reason_not_zero()
    {
        var records = new[]
        {
            Used(A, 28, month: 11),                            // last month
            Used(B, 12) with { Saved = false, Practice = true }, // practice only (a sample plot or a demo)
            Used(B, 13) with { Saved = false },                // tried, never saved
            Used(C, 9),                                         // before C's pilot start (10 Dec)
            Used(A, 15),                                        // after the counting instant's day (cannot be, still ignored)
        };
        var tile = Tile(December(), records, Plots((A, 4m), (B, 2m), (C, 1m)));

        tile.Count.Should().Be(3000, "the cost per pilot farm does not need an active farm");
        Line(tile, PilotCosts.ActiveFarms).Should().Be(new PilotLine(PilotCosts.ActiveFarms, 0, 3, null), "a real count of farms");
        Reason(tile, PilotCosts.PerActiveFarm).Should().Be(PilotOverview.NoActiveFarmThisMonth);
        Reason(tile, PilotCosts.PerActiveAcre).Should().Be(PilotOverview.NoActiveFarmThisMonth);
        Value(tile, PilotCosts.ActiveAcres).Should().Be(0m);
    }

    [Fact]
    public void Correction_replaces_keeps_old()
    {
        var first = Cost(PilotCostKind.Technology, 3000, enteredAt: Now.AddHours(-3));
        var correction = Cost(PilotCostKind.Technology, 6000, enteredAt: Now.AddHours(-2), replaces: first.Id);
        var later = Cost(PilotCostKind.TeamTime, 2000, enteredAt: Now.AddHours(-2));
        var notYet = Cost(PilotCostKind.TeamTime, 9000, enteredAt: Now.AddHours(1), replaces: later.Id);
        var movedFromNovember = Cost(PilotCostKind.VisitsAndTravel, 500, month: Nov, enteredAt: Now.AddHours(-4));
        var movedToDecember = Cost(PilotCostKind.VisitsAndTravel, 1000, enteredAt: Now.AddHours(-1), replaces: movedFromNovember.Id);
        IReadOnlyList<PilotMonthlyCost> rows = [first, correction, later, notYet, movedFromNovember, movedToDecember];

        PilotMonthlyCost.Current(rows, Now).Should().BeEquivalentTo(
            new[] { correction, later, movedToDecember }, "a replaced row is history; a correction after the counting instant is not known yet");
        rows.Should().Contain(first, "the old row stays");

        var tile = Tile(rows, [Used(A, 3)], Plots((A, 3m)));
        Value(tile, PilotCosts.MonthCosts).Should().Be(9000, "6,000 replaces 3,000; 2,000 stands; 1,000 moved into December");
        tile.Count.Should().Be(3000);
    }

    [Fact]
    public void Sample_plot_acres_never_counted()
    {
        // Sample plots live only on the phone and never reach ssf.plots: B's only use this month was on a sample plot (practice), so B
        // is not active and its real plot is not an active acre; A is active and only A's real plots count.
        var tile = Tile(
            December(),
            [Used(A, 3), Used(B, 12) with { Saved = false, Practice = true }],
            Plots((A, 2m), (A, 1m), (B, 10m)));

        Value(tile, PilotCosts.ActiveFarms).Should().Be(1);
        Value(tile, PilotCosts.ActiveAcres).Should().Be(3m);
        Value(tile, PilotCosts.PerActiveAcre).Should().Be(3000, "9,000 rupees over A's 3 acres");
    }

    [Fact]
    public void Plot_without_area_is_listed_not_guessed()
    {
        var tile = Tile(December(), [Used(A, 3), Used(B, 12)], Plots((A, 2.5m), (A, 0m), (B, 0.5m), (B, -1m)));

        Value(tile, PilotCosts.ActiveAcres).Should().Be(3m, "a plot with no area adds nothing");
        Value(tile, PilotCosts.PlotsWithoutArea).Should().Be(2, "listed in its own line");
        Value(tile, PilotCosts.PerActiveAcre).Should().Be(3000);

        var noArea = Tile(December(), [Used(A, 3)], Plots((A, 0m)));
        Value(noArea, PilotCosts.PlotsWithoutArea).Should().Be(1);
        Reason(noArea, PilotCosts.PerActiveAcre).Should().Be(PilotOverview.NoPlotArea, "never divided by a guessed area");
        Value(noArea, PilotCosts.PerActiveFarm).Should().Be(9000);

        var noPlot = Tile(December(), [Used(A, 3)], Plots());
        Reason(noPlot, PilotCosts.PerActiveAcre).Should().Be(PilotOverview.NoPlotArea);
        Value(noPlot, PilotCosts.ActiveAcres).Should().Be(0m);
    }

    [Fact]
    public void Unread_parts_say_why_never_zero()
    {
        var noFarm = PilotCosts.Tile(12, "pilot.costPerFarm", new PilotCostInputs([], [], null, December(), Plots(), Now));
        noFarm.NotMeasuredReason.Should().Be(PilotOverview.NoPilotFarmYet);
        noFarm.Lines.Should().OnlyContain(l => l.Value == null && l.NotMeasuredReason == PilotOverview.NoPilotFarmYet);

        var costsUnread = Tile(null, [Used(A, 3)], Plots((A, 1m)));
        costsUnread.Count.Should().BeNull();
        costsUnread.NotMeasuredReason.Should().Be(PilotOverview.CostsNotReadable);
        costsUnread.Lines.Should().OnlyContain(l => l.Value == null && l.NotMeasuredReason == PilotOverview.CostsNotReadable);

        var workUnread = PilotCosts.Tile(12, "pilot.costPerFarm",
            new PilotCostInputs(Farms, null, PilotOverview.WorkRowsNotReadable, December(), Plots((A, 1m)), Now));
        workUnread.Count.Should().Be(3000, "the cost per pilot farm needs no records");
        foreach (var key in new[] { PilotCosts.PerActiveFarm, PilotCosts.ActiveFarms, PilotCosts.PerActiveAcre, PilotCosts.ActiveAcres, PilotCosts.PlotsWithoutArea })
        {
            Reason(workUnread, key).Should().Be(PilotOverview.WorkRowsNotReadable, key);
        }

        var someFarmsUnread = PilotCosts.Tile(12, "pilot.costPerFarm",
            new PilotCostInputs(Farms, [Used(A, 3)], PilotOverview.FarmsNotReadable, December(), Plots((A, 1m)), Now));
        Reason(someFarmsUnread, PilotCosts.ActiveFarms).Should().Be(PilotOverview.FarmsNotReadable);

        var plotsUnread = Tile(December(), [Used(A, 3)], null);
        Value(plotsUnread, PilotCosts.PerActiveFarm).Should().Be(9000);
        Reason(plotsUnread, PilotCosts.PerActiveAcre).Should().Be(PilotOverview.PlotsNotReadable);
        Reason(plotsUnread, PilotCosts.ActiveAcres).Should().Be(PilotOverview.PlotsNotReadable);

        var activeFarmUnread = Tile(December(), [Used(A, 3)], new PilotPlotRows([new PilotPlotRow(A.FarmId, G("9001"), 4m)], new HashSet<Guid> { A.FarmId }));
        Reason(activeFarmUnread, PilotCosts.PerActiveAcre).Should().Be(PilotOverview.FarmsNotReadable);

        var quietFarmUnread = Tile(December(), [Used(A, 3)], new PilotPlotRows([new PilotPlotRow(A.FarmId, G("9001"), 4m)], new HashSet<Guid> { C.FarmId }));
        Value(quietFarmUnread, PilotCosts.PerActiveAcre).Should().Be(2250, "a farm that is not active adds no acres, read or not");
    }

    [Fact]
    public void Rupee_figures_are_whole_rupees()
    {
        PilotCosts.Rupees(1000, 3).Should().Be(333);
        PilotCosts.Rupees(1001, 2).Should().Be(501, "half a rupee rounds up");
        PilotCosts.Rupees(9000, 2.5m).Should().Be(3600);
        var act = () => PilotCosts.Rupees(100, 0);
        act.Should().Throw<ArgumentOutOfRangeException>();
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private static PilotTileDto Tile(IReadOnlyList<PilotMonthlyCost>? costs, IReadOnlyList<PilotRecord> records, PilotPlotRows? plots) =>
        PilotCosts.Tile(12, "pilot.costPerFarm", new PilotCostInputs(Farms, records, null, costs, plots, Now));

    private static PilotLine Line(PilotTileDto tile, string key) => tile.Lines.Single(l => l.Key == key);

    private static decimal? Value(PilotTileDto tile, string key)
    {
        var line = Line(tile, key);
        line.NotMeasuredReason.Should().BeNull($"{key} is counted");
        return line.Value;
    }

    private static string? Reason(PilotTileDto tile, string key)
    {
        var line = Line(tile, key);
        line.Value.Should().BeNull($"{key} says why instead of a number");
        return line.NotMeasuredReason;
    }

    private static PilotMonthlyCost Cost(
        PilotCostKind kind, long rupees, bool research = false, DateOnly? month = null, DateTime? enteredAt = null, Guid? replaces = null) =>
        PilotMonthlyCost.Record(
            Guid.NewGuid(),
            new PilotMonthlyCostDraft(month ?? Dec, kind, rupees, research, "Example: made-up cost."),
            enteredAt ?? Now.AddHours(-1),
            Staff,
            replaces);

    /// <summary>A real saved record of the farm, made on the phone on that India day.</summary>
    private static PilotRecord Used(PilotFarm farm, int day, int month = 12)
    {
        var phoneDay = new DateOnly(2026, month, day);
        return new PilotRecord(
            farm.FarmId, Guid.NewGuid(), phoneDay, null, phoneDay, PilotPhoneTimeSource.Phone, null, Now.AddDays(-1),
            Tried: true, Saved: true, ConfirmedSelf: false, ConfirmedOther: false, Practice: false, NoFarmWork: false, SourceAiJobId: null);
    }

    private static PilotPlotRows Plots(params (PilotFarm Farm, decimal Acres)[] plots) =>
        new(plots.Select((p, i) => new PilotPlotRow(p.Farm.FarmId, G($"91{i:D2}"), p.Acres)).ToList(), new HashSet<Guid>());

    private static Guid G(string tail) => Guid.Parse($"7e130000-0000-4000-8000-{tail.PadLeft(12, '0')}");
}
