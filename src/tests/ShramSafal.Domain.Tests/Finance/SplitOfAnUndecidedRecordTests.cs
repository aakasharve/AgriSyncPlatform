// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3; founder D-204, D-205; doctrine P4, P7) - the
// money of an entry whose "which plot" is not answered cannot be split onto any plot
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Dfes;
using Xunit;
using static ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// While the record's place is not decided, its plots are only where it is KEPT. A split would put an amount on a plot nobody
/// named as the place of that spend, so the split door refuses every kind of split, with its own code, and writes nothing.
/// </summary>
public sealed class SplitOfAnUndecidedRecordTests
{
    private const string Code = "ShramSafal.SplitPlotNotDecided.InvalidCommand";

    [Theory]
    [InlineData("equal")]
    [InlineData("by_acreage")]
    [InlineData("custom")]
    public async Task No_kind_of_split_is_accepted_over_the_plots_the_record_is_only_kept_on(string basis)
    {
        var world = new SplitDoorWorld();
        var (_, entry) = Undecided(world, 900m, PlotA, PlotB);

        var result = await world.Allocate(entry, basis, basis == "custom" ? [(PlotA, 450m), (PlotB, 450m)] : []);

        AssertRefused(world, result.IsSuccess, result.Error.Code, result.Error.Description);
    }

    [Fact]
    public async Task A_share_put_on_another_plot_is_told_to_answer_the_plot_first()
    {
        var world = new SplitDoorWorld();
        var (_, entry) = Undecided(world, 900m, PlotA, PlotB);

        var result = await world.Allocate(entry, "custom", (PlotC, 900m));

        AssertRefused(world, result.IsSuccess, result.Error.Code, result.Error.Description);
    }

    [Theory]
    [InlineData("equal")]
    [InlineData("custom")]
    public async Task The_money_of_a_one_plot_record_that_is_not_decided_is_not_spread_either(string basis)
    {
        var world = new SplitDoorWorld();
        var log = DailyLog.Create(
            Guid.NewGuid(), new FarmId(Farm), PlotA, Guid.NewGuid(), new UserId(Owner), Day, null, null, Start);
        var entry = world.RecordMoney(log, 900m, SaidElsewhere(PlotA));

        var result = await world.Allocate(entry, basis, basis == "custom" ? [(PlotA, 900m)] : []);

        AssertRefused(world, result.IsSuccess, result.Error.Code, result.Error.Description);
    }

    [Fact]
    public async Task Once_he_has_answered_the_plot_the_money_splits_as_before()
    {
        var world = new SplitDoorWorld();
        var (log, entry) = Undecided(world, 900m, PlotA, PlotB);
        Revise(world, log, SaidElsewhere(PlotA, PlotB) + ",\"placeAnswered\":true");

        var result = await world.Allocate(entry, "equal");

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        world.Repo.Ledgers.Single().CurrentAllocations().Select(a => (a.PlotId, a.AllocatedAmount))
            .Should().BeEquivalentTo(new[] { (PlotA, 450m), (PlotB, 450m) });
    }

    [Fact]
    public async Task A_split_already_stored_is_answered_as_it_stands_and_never_rewritten()
    {
        var world = new SplitDoorWorld();
        var (log, entry) = world.SharedSpray(900m, PlotA, PlotB);
        (await world.Allocate(entry, "custom", (PlotA, 450m), (PlotB, 450m))).IsSuccess.Should().BeTrue();
        Revise(world, log, SaidElsewhere(PlotA, PlotB));
        var stored = Lines(world);
        var audited = world.Repo.Audit.Count;

        var same = await world.Allocate(entry, "custom", (PlotA, 450m), (PlotB, 450m));
        var another = await world.Allocate(entry, "custom", (PlotA, 400m), (PlotB, 500m));
        await world.Correct(entry, 1000m);
        var afterTheBillChanged = await world.Allocate(entry, "custom", (PlotA, 500m), (PlotB, 500m));

        same.IsSuccess.Should().BeTrue("the same split sent again is answered as it stands and writes nothing");
        another.Error.Should().Be(ShramSafalErrors.SplitAlreadyStands);
        afterTheBillChanged.Error.Code.Should().Be(Code);
        Lines(world).Should().BeEquivalentTo(stored);
        world.Repo.Audit.Count(a => a.EntityType == "DayLedger").Should().Be(audited);
    }

    [Fact]
    public async Task A_farms_own_bill_of_the_same_day_splits_as_before()
    {
        var world = new SplitDoorWorld();
        Undecided(world, 900m, PlotA, PlotB);

        var result = await world.Allocate(world.FarmBill(1400m), "equal");

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        world.Repo.Ledgers.Single().CurrentAllocations().Should().HaveCount(4);
    }

    private static (DailyLog Log, ShramSafal.Domain.Finance.CostEntry Entry) Undecided(
        SplitDoorWorld world, decimal amount, params Guid[] plots)
    {
        var log = DailyLog.CreateForMultiPlot(
            Guid.NewGuid(), new FarmId(Farm), plots, new UserId(Owner), Day, null, null, Start);
        return (log, world.RecordMoney(log, amount, SaidElsewhere(plots)));
    }

    /// <summary>The record's next content version: one line carrying <paramref name="marks"/>.</summary>
    private static void Revise(SplitDoorWorld world, DailyLog log, string marks)
    {
        log.NoteContentChanged();
        world.Repo.Contents.Add(ProductDay.ContentOf(log, "{\"schema\":1,\"inputs\":[{\"id\":\"i1\"" + marks + "}]}", version: log.ContentVersion));
    }

    /// <summary>The mark the phone saves on a line said as another place than the plots the record is kept on.</summary>
    private static string SaidElsewhere(params Guid[] anchor) =>
        ",\"placeKind\":\"otherPlace\",\"placeAnchor\":[" + string.Join(",", anchor.Select(p => "\"" + p + "\"")) + "]";

    private static void AssertRefused(SplitDoorWorld world, bool succeeded, string code, string words)
    {
        succeeded.Should().BeFalse();
        code.Should().Be(Code);
        words.Should().Contain("Answer which plot first").And.Contain("Nothing was changed.");
        world.Repo.Ledgers.Should().BeEmpty();
        world.Repo.Audit.Should().BeEmpty();
        world.Events.Written.Should().BeEmpty();
    }

    private static List<(Guid Plot, decimal Amount)> Lines(SplitDoorWorld world) =>
        world.Repo.Ledgers.Single().CurrentAllocations().Select(a => (a.PlotId, a.AllocatedAmount)).ToList();
}
