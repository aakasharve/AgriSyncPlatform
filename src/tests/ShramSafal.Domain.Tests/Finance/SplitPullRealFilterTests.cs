// spec: D-39 / D-205; doctrine P3, P7 - what a seat on chosen plots is told through the REAL pull once a split it holds stops counting
using FluentAssertions;
using ShramSafal.Domain.Finance;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// The bill is one money record with no plot, made by the owner: a seat on chosen plots is never sent it, nor its corrections. What he
/// holds is his share line of its split. When the bill is corrected, the split row itself does not change, so the pull must bring the row
/// again on the strength of a correction he is not allowed to read - with no line, and nothing of anybody else's.
/// </summary>
public sealed class SplitPullRealFilterTests
{
    private static async Task<(World World, CostEntry Entry)> SplitAcrossAAndB()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();
        w.SeatOnChosenPlots(World.Other, World.PlotA);
        return (w, entry);
    }

    [Fact]
    public async Task A_seat_on_chosen_plots_is_told_his_share_is_gone_after_the_bill_is_corrected_and_told_once()
    {
        var (w, entry) = await SplitAcrossAAndB();
        var held = await SplitPullDoor.Pull(w, World.Other);
        held.DayLedgers.Should().ContainSingle().Which.Allocations.Should().ContainSingle()
            .Which.AllocatedAmount.Should().Be(2500m);
        held.CostEntries.Should().BeEmpty("the whole bill is on no plot of his");

        await w.Correct(entry, 2800m);
        var told = await SplitPullDoor.Pull(w, World.Other, SplitPullDoor.AsThePhoneKeepsIt(held.NextCursorUtc));

        var row = told.DayLedgers.Should().ContainSingle().Subject;
        row.SourceCostEntryId.Should().Be(entry.Id);
        row.Allocations.Should().BeEmpty("the row without lines is what makes his phone drop the share it holds");
        told.CostEntries.Should().BeEmpty("the bill is still not his");
        told.FinanceCorrections.Should().BeEmpty("nor what it was corrected to");

        var after = await SplitPullDoor.Pull(w, World.Other, SplitPullDoor.AsThePhoneKeepsIt(told.NextCursorUtc));
        after.DayLedgers.Should().BeEmpty("the cursor passed the correction that brought the row");
    }

    [Fact]
    public async Task Corrected_back_to_the_sum_of_the_split_he_is_sent_his_share_again()
    {
        var (w, entry) = await SplitAcrossAAndB();
        var held = await SplitPullDoor.Pull(w, World.Other);
        await w.Correct(entry, 2800m);
        var told = await SplitPullDoor.Pull(w, World.Other, SplitPullDoor.AsThePhoneKeepsIt(held.NextCursorUtc));

        await w.Correct(entry, 3000m);
        var back = await SplitPullDoor.Pull(w, World.Other, SplitPullDoor.AsThePhoneKeepsIt(told.NextCursorUtc));

        back.DayLedgers.Should().ContainSingle().Which.Allocations.Should().ContainSingle()
            .Which.PlotId.Should().Be(World.PlotA);
    }

    [Fact]
    public async Task A_seat_whose_plot_never_had_a_share_is_told_nothing_of_the_correction()
    {
        var (w, entry) = await SplitAcrossAAndB();
        w.SeatOnChosenPlots(World.Other, World.PlotC);
        var before = await SplitPullDoor.Pull(w, World.Other);
        before.DayLedgers.Should().BeEmpty();

        await w.Correct(entry, 2800m);
        var after = await SplitPullDoor.Pull(w, World.Other, SplitPullDoor.AsThePhoneKeepsIt(before.NextCursorUtc));

        after.DayLedgers.Should().BeEmpty();
        after.FinanceCorrections.Should().BeEmpty();
        after.NextCursorUtc.Should().Be(SplitPullDoor.AsThePhoneKeepsIt(before.NextCursorUtc), "nothing was sent, so nothing moves the cursor");
    }

    [Fact]
    public async Task The_owner_is_sent_the_correction_and_the_row_without_lines()
    {
        var (w, entry) = await SplitAcrossAAndB();
        var held = await SplitPullDoor.Pull(w, World.Owner);

        await w.Correct(entry, 2800m);
        var told = await SplitPullDoor.Pull(w, World.Owner, SplitPullDoor.AsThePhoneKeepsIt(held.NextCursorUtc));

        told.FinanceCorrections.Should().ContainSingle().Which.CorrectedAmount.Should().Be(2800m);
        told.DayLedgers.Should().ContainSingle().Which.Allocations.Should().BeEmpty();
    }
}
