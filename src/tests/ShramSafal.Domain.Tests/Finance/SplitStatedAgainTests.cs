// spec: D-39 / D-205; doctrine P3, P4, P7 - what the split door answers a bill that already has a split row
using FluentAssertions;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// One bill, one split row. While it stands, the same split sent again is answered as it stands and any OTHER split is refused (never
/// "done" for something that was not done). Once the bill has left it behind, it is stated again by amounts a person states: "equal" and
/// "by acreage" would write amounts nobody stated.
/// </summary>
public sealed class SplitStatedAgainTests
{
    private const string AlreadyStands = "ShramSafal.SplitAlreadyStands";
    private const string MustBeStated = "ShramSafal.SplitMustBeStated.InvalidCommand";

    private static async Task<(World World, ShramSafal.Domain.Finance.CostEntry Entry)> StandingCustom()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();
        return (w, entry);
    }

    private static void NothingChanged(World w)
    {
        w.Repo.Ledgers.Should().ContainSingle().Which.Allocations.Should().HaveCount(2);
        w.Repo.Audit.Where(a => a.EntityType == "DayLedger").Should().ContainSingle();
        w.Events.Written.Should().ContainSingle();
    }

    [Theory]
    [InlineData(1, 2999)]
    [InlineData(500, 2500)]
    public async Task Other_amounts_on_a_standing_split_are_refused_and_nothing_changes(int onA, int onB)
    {
        var (w, entry) = await StandingCustom();

        var second = await w.Allocate(entry, "custom", (World.PlotA, onA), (World.PlotB, onB));

        second.IsFailure.Should().BeTrue("answering success would tell the sender his split was made");
        second.Error.Code.Should().Be(AlreadyStands);
        second.Error.Description.Should().Contain("Nothing was changed");
        NothingChanged(w);
    }

    [Theory]
    [InlineData("equal")]
    [InlineData("by_acreage")]
    public async Task A_basis_that_would_write_other_shares_on_a_standing_split_is_refused(string basis)
    {
        var (w, entry) = await StandingCustom();

        (await w.Allocate(entry, basis)).Error.Code.Should().Be(AlreadyStands);

        NothingChanged(w);
    }

    [Fact]
    public async Task A_plot_outside_the_record_on_a_standing_split_is_answered_that_the_split_stands()
    {
        var (w, entry) = await StandingCustom();

        (await w.Allocate(entry, "custom", (World.PlotC, 3000m))).Error.Code.Should().Be(AlreadyStands);

        NothingChanged(w);
    }

    [Fact]
    public async Task A_basis_the_door_does_not_know_is_still_an_invalid_command_on_a_standing_split()
    {
        var (w, entry) = await StandingCustom();

        (await w.Allocate(entry, "halves")).Error.Code.Should().Be("ShramSafal.InvalidCommand");

        NothingChanged(w);
    }

    [Fact]
    public async Task The_same_plots_and_amounts_sent_again_are_answered_as_the_split_stands()
    {
        var (w, entry) = await StandingCustom();
        var held = w.Repo.Ledgers[0].Id;

        var again = await w.Allocate(entry, "custom", (World.PlotB, 500.001m), (World.PlotA, 2500m));

        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Code : "");
        again.Value!.Id.Should().Be(held);
        again.Value.Allocations.Select(a => (a.PlotId, a.AllocatedAmount))
            .Should().BeEquivalentTo([(World.PlotA, 2500m), (World.PlotB, 500m)]);
        NothingChanged(w);
    }

    [Theory]
    [InlineData("equal")]
    [InlineData("by_acreage")]
    public async Task A_split_made_by_equal_or_by_acreage_sent_again_as_the_phone_sends_it_is_answered_as_it_stands(string basis)
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        var first = await w.Allocate(entry, basis);

        var again = await w.Allocate(entry, basis);

        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Code : "");
        again.Value!.Allocations.Should().BeEquivalentTo(first.Value!.Allocations);
        NothingChanged(w);
    }

    [Fact]
    public async Task Stating_the_shares_an_equal_split_holds_is_the_same_split()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        await w.Allocate(entry, "equal");

        var again = await w.Allocate(entry, "custom", (World.PlotA, 1500m), (World.PlotB, 1500m));

        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Code : "");
        NothingChanged(w);
    }

    [Theory]
    [InlineData("custom", "equal")]
    [InlineData("custom", "by_acreage")]
    [InlineData("equal", "equal")]
    [InlineData("by_acreage", "by_acreage")]
    public async Task A_split_the_bill_left_behind_is_not_stated_again_by_equal_or_by_acreage(string first, string again)
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, first, (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();
        await w.Correct(entry, 2800m);

        var result = await w.Allocate(entry, again);

        result.IsFailure.Should().BeTrue("2,800 spread by the server is an amount per plot nobody stated");
        result.Error.Code.Should().Be(MustBeStated);
        result.Error.Description.Should().Contain("State each plot's amount").And.Contain("Nothing was changed");
        w.Repo.Ledgers.Should().ContainSingle().Which.Allocations.Should().HaveCount(2);
        w.Repo.Audit.Where(a => a.EntityType == "DayLedger").Should().ContainSingle();
        (await w.PlotSummary(World.PlotA)).SharedUnsplitCosts.Should().Be(2800m, "still split pending");
    }
}
