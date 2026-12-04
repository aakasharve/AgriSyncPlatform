// spec: D-39 / D-205; doctrine P3, P4, P7 - the shares of a split never add up to anything but what the bill says now
using FluentAssertions;
using ShramSafal.Domain.Finance;
using ShramSafal.Infrastructure.Reports;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// "₹3,000 split A 2,500 / B 500, then the bill is corrected to ₹2,800": the old shares count nowhere, the money is split-pending again, nothing
/// is deleted and no share of 2,800 is invented. Stating the split again counts by the new lines only; the old lines stay on the row.
/// </summary>
public sealed class SplitAfterTheBillChangesTests
{
    [Fact]
    public async Task A_corrected_bill_counts_on_no_plot_by_its_old_shares_and_is_split_pending_again()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();

        await w.Correct(entry, 2800m);

        foreach (var plot in new[] { World.PlotA, World.PlotB })
        {
            var summary = await w.PlotSummary(plot);
            summary.AllocatedCosts.Should().Be(0m, "shares of 3,000 are not shares of 2,800");
            summary.TotalCosts.Should().Be(0m);
            summary.SharedUnsplitCosts.Should().Be(2800m, "split pending, whole, at what the bill says now");
        }

        (await w.FarmSummary()).GrandTotal.Should().Be(2800m);
        w.Repo.Ledgers.Should().ContainSingle().Which.Allocations.Select(a => a.AllocatedAmount)
            .Should().BeEquivalentTo([2500m, 500m], "the old split is history, never rewritten");
    }

    [Fact]
    public async Task A_split_farm_bill_set_to_nothing_leaves_no_share_on_any_plot()
    {
        var w = new World();
        var entry = w.FarmBill(900m);
        (await w.Allocate(entry, "equal")).IsSuccess.Should().BeTrue();
        (await w.PlotSummary(World.PlotA)).AllocatedCosts.Should().Be(225m);

        w.SetToNothing(entry);

        foreach (var plot in new[] { World.PlotA, World.PlotB, World.PlotC, World.PlotD })
        {
            (await w.PlotSummary(plot)).TotalCosts.Should().Be(0m);
        }

        (await w.FarmSummary()).GrandTotal.Should().Be(0m);
    }

    [Fact]
    public async Task Corrected_back_to_the_sum_the_split_was_made_of_the_split_stands_again()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();

        await w.Correct(entry, 2800m);
        await w.Correct(entry, 3000m);

        var a = await w.PlotSummary(World.PlotA);
        a.TotalCosts.Should().Be(2500m);
        a.SharedUnsplitCosts.Should().Be(0m);
    }

    [Fact]
    public async Task A_seat_on_chosen_plots_adds_no_share_of_a_split_the_bill_has_left_behind()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();
        w.SeatOnChosenPlots(World.Other, World.PlotA);
        (await w.FarmSummary(World.Other)).GrandTotal.Should().Be(2500m);

        await w.Correct(entry, 2800m);

        (await w.FarmSummary(World.Other)).GrandTotal.Should().Be(0m);
        (await w.PlotSummary(World.PlotA, World.Other)).TotalCosts.Should().Be(0m);
    }

    [Fact]
    public async Task A_report_is_built_from_no_split_the_bill_has_left_behind()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();
        var reports = new PdfReportExportService(w.Repo, w.Clock);
        (await reports.LedgersForAsync(World.Farm, World.Day, World.Day, World.Owner)).Shown.Should().ContainSingle();

        await w.Correct(entry, 2800m);

        (await reports.LedgersForAsync(World.Farm, World.Day, World.Day, World.Owner)).Shown.Should().BeEmpty();
    }

    [Fact]
    public async Task Stated_again_after_a_correction_the_new_lines_alone_count_and_the_old_ones_stay()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        var first = await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m));
        await w.Correct(entry, 2800m);

        var again = await w.Allocate(entry, "custom", (World.PlotA, 2000m), (World.PlotB, 800m));

        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Code : "");
        again.Value!.Id.Should().Be(first.Value!.Id, "one bill, one split row");
        again.Value.Allocations.Select(a => (a.PlotId, a.AllocatedAmount))
            .Should().BeEquivalentTo([(World.PlotA, 2000m), (World.PlotB, 800m)]);
        again.Value.ModifiedAtUtc.Should().BeAfter(again.Value.CreatedAtUtc, "the pull sends it again");

        (await w.PlotSummary(World.PlotA)).TotalCosts.Should().Be(2000m);
        (await w.PlotSummary(World.PlotB)).TotalCosts.Should().Be(800m);
        (await w.PlotSummary(World.PlotA)).SharedUnsplitCosts.Should().Be(0m);
        (await w.FarmSummary()).GrandTotal.Should().Be(2800m);

        var report = await new PdfReportExportService(w.Repo, w.Clock).LedgersForAsync(World.Farm, World.Day, World.Day, World.Owner);
        report.Shown.Should().ContainSingle().Which.Allocations.Sum(a => a.AllocatedAmount).Should().Be(2800m);

        w.Repo.Ledgers.Should().ContainSingle().Which.Allocations.Select(a => a.AllocatedAmount)
            .Should().BeEquivalentTo([2500m, 500m, 2000m, 800m], "nothing is deleted");
        w.Repo.Audit.Where(a => a.EntityType == "DayLedger").Select(a => a.Action).Should().Equal("Allocated", "Reallocated");
        w.Repo.Audit.Last(a => a.Action == "Reallocated").Payload.Should().Contain("2500").And.Contain("2800");
        w.Events.Written.Last().PropsJson.Should().Contain("\"plotCount\":2").And.Contain("\"totalAllocated\":2800");
    }

    [Fact]
    public async Task Split_a_third_time_only_the_newest_lines_count()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        await w.Allocate(entry, "equal");
        await w.Correct(entry, 2800m);
        await w.Allocate(entry, "custom", (World.PlotA, 1400m), (World.PlotB, 1400m));
        await w.Correct(entry, 2000m);

        (await w.PlotSummary(World.PlotA)).TotalCosts.Should().Be(0m);
        var third = await w.Allocate(entry, "custom", (World.PlotB, 2000m));

        third.IsSuccess.Should().BeTrue(third.IsFailure ? third.Error.Code : "");
        third.Value!.Allocations.Should().ContainSingle().Which.PlotId.Should().Be(World.PlotB);
        (await w.PlotSummary(World.PlotA)).TotalCosts.Should().Be(0m);
        (await w.PlotSummary(World.PlotB)).TotalCosts.Should().Be(2000m);
    }

    [Fact]
    public async Task While_the_split_stands_the_same_split_asked_again_changes_nothing()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        var first = await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m));

        // Another split is refused with its own code (SplitStatedAgainTests).
        var again = await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m));

        again.Value!.Allocations.Should().BeEquivalentTo(first.Value!.Allocations);
        w.Repo.Ledgers.Should().ContainSingle().Which.Allocations.Should().HaveCount(2);
        w.Repo.Audit.Where(a => a.EntityType == "DayLedger").Should().ContainSingle();
    }

    [Fact]
    public async Task Shares_that_do_not_add_up_once_each_is_kept_to_the_paisa_are_refused()
    {
        var w = new World();
        var entry = w.FarmBill(100m);

        var result = await w.Allocate(entry, "custom", (World.PlotA, 33.333m), (World.PlotB, 33.333m), (World.PlotC, 33.334m));

        result.IsFailure.Should().BeTrue("kept to the paisa these are 33.33 + 33.33 + 33.33 = 99.99");
        result.Error.Code.Should().Be("ShramSafal.InvalidCommand");
        w.Repo.Ledgers.Should().BeEmpty();
    }

    [Fact]
    public async Task A_share_that_is_nothing_to_the_paisa_is_refused_not_thrown()
    {
        var w = new World();
        var entry = w.FarmBill(100m);

        var result = await w.Allocate(entry, "custom", (World.PlotA, 100m), (World.PlotB, 0.001m));

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("ShramSafal.InvalidCommand");
        w.Repo.Ledgers.Should().BeEmpty();
    }
}
