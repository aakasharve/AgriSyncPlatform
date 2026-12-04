// spec: D-205 / D-39 - money of a record over several plots is split among the plots that record names, never the rest of the farm
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Domain.Logs;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// The farm has plots A, B, C and D; one record names A and B. "Equal" and "by acreage" spread over A and B only, an amount put on C is refused
/// with its own code, and a farm bill no record made keeps the whole farm.
/// </summary>
public sealed class SplitOfARecordsMoneyTests
{
    private const string NotInRecord = "ShramSafal.SplitPlotNotInRecord.InvalidCommand";

    [Fact]
    public async Task Equal_spreads_a_records_money_over_that_records_plots_only()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);

        // The released contract sends at least one line even for "equal": the lines are not read for it.
        var result = await w.Allocate(
            entry, "equal", (World.PlotA, 750m), (World.PlotB, 750m), (World.PlotC, 750m), (World.PlotD, 750m));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        result.Value!.Allocations.Select(a => (a.PlotId, a.AllocatedAmount))
            .Should().BeEquivalentTo([(World.PlotA, 1500m), (World.PlotB, 1500m)]);
        (await w.PlotSummary(World.PlotC)).TotalCosts.Should().Be(0m);
    }

    [Fact]
    public async Task By_acreage_spreads_a_records_money_by_the_areas_of_that_records_plots_only()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);

        var result = await w.Allocate(entry, "by_acreage");

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        result.Value!.Allocations.Select(a => (a.PlotId, a.AllocatedAmount))
            .Should().BeEquivalentTo([(World.PlotA, 750m), (World.PlotB, 2250m)], "1 acre and 3 acres; the 10 acres of C are not in it");
    }

    [Fact]
    public async Task An_amount_put_on_a_plot_outside_the_record_is_refused_and_says_why()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);

        var result = await w.Allocate(entry, "custom", (World.PlotA, 2000m), (World.PlotC, 1000m));

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be(NotInRecord);
        result.Error.Description.Should().Contain("not in the entry").And.Contain("Nothing was changed");
        w.Repo.Ledgers.Should().BeEmpty();
        w.Repo.Audit.Should().BeEmpty();
        (await w.PlotSummary(World.PlotA)).SharedUnsplitCosts.Should().Be(3000m, "still split pending");
    }

    [Fact]
    public async Task Amounts_on_the_records_own_plots_are_kept_as_stated()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB, World.PlotC);

        var result = await w.Allocate(entry, "custom", (World.PlotA, 2000m), (World.PlotC, 1000m));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        (await w.PlotSummary(World.PlotA)).TotalCosts.Should().Be(2000m);
        (await w.PlotSummary(World.PlotB)).TotalCosts.Should().Be(0m);
        (await w.PlotSummary(World.PlotC)).TotalCosts.Should().Be(1000m);
    }

    [Fact]
    public async Task The_record_is_told_by_the_entry_not_by_the_day()
    {
        var w = new World();
        w.SharedSpray(500m, World.PlotC, World.PlotD);
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);

        var result = await w.Allocate(entry, "equal");

        result.Value!.Allocations.Select(a => a.PlotId).Should().BeEquivalentTo([World.PlotA, World.PlotB]);
    }

    [Fact]
    public async Task Stated_again_after_a_correction_it_is_still_the_records_plots_only()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        await w.Allocate(entry, "equal");
        await w.Correct(entry, 2800m);

        (await w.Allocate(entry, "custom", (World.PlotD, 2800m))).Error.Code.Should().Be(NotInRecord);
        var again = await w.Allocate(entry, "custom", (World.PlotA, 1400m), (World.PlotB, 1400m));

        again.Value!.Allocations.Select(a => (a.PlotId, a.AllocatedAmount))
            .Should().BeEquivalentTo([(World.PlotA, 1400m), (World.PlotB, 1400m)]);
    }

    [Fact]
    public async Task A_farm_bill_no_record_made_is_still_spread_over_the_whole_farm()
    {
        var w = new World();
        w.SharedSpray(500m, World.PlotA, World.PlotB);
        var entry = w.FarmBill(900m);

        var result = await w.Allocate(entry, "equal");

        result.Value!.Allocations.Select(a => (a.PlotId, a.AllocatedAmount))
            .Should().BeEquivalentTo([(World.PlotA, 225m), (World.PlotB, 225m), (World.PlotC, 225m), (World.PlotD, 225m)]);
    }

    [Fact]
    public async Task Money_of_a_record_of_the_whole_farm_is_still_spread_over_the_whole_farm()
    {
        var w = new World();
        var wholeFarm = DailyLog.CreateForFarm(
            Guid.NewGuid(), new FarmId(World.Farm), new UserId(World.Owner), World.Day, null, null, World.Start);
        var entry = w.RecordMoney(wholeFarm, 800m);

        var result = await w.Allocate(entry, "equal");

        result.Value!.Allocations.Should().HaveCount(4);
    }
}
