// spec: D-39 / D-205; doctrine P3, P4, P7 - a split the bill has left behind holds its record no more, and never comes back elsewhere
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.MoveDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// "Shared out across plots" holds a record only while the split counts. A split the bill has left behind lets the record be moved and
/// lets an edit say the true reason; and once the record has moved, shares stated about the place it left never stand again.
/// </summary>
public sealed class SplitLeftBehindAndTheRecordTests
{
    private static async Task<(World World, DailyLog Log, CostEntry Entry)> SplitSpray()
    {
        var w = new World();
        var (log, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();
        return (w, log, entry);
    }

    private static Task<Result<MoveDailyLogResultDto>> Move(World w, DailyLog log, DateOnly? day = null, params Guid[] plots)
    {
        w.Clock.Tick();
        return new MoveDailyLogHandler(
                Quiet.Over<IShramSafalRepository>(w.Repo), new Ids(), w.Clock, new AllowAll(), NullLogger<MoveDailyLogHandler>.Instance)
            .HandleAsync(new MoveDailyLogCommand(
                log.Id, log.ContentVersion, plots.Length == 0 ? null : plots, WholeFarm: false, NewLogDate: day,
                Reason: null, RevisedAtUtc: w.Clock.UtcNow, ActorUserId: World.Owner));
    }

    [Fact]
    public async Task A_split_that_counts_still_holds_its_record()
    {
        var (w, log, _) = await SplitSpray();

        var moved = await Move(w, log, day: World.Day.AddDays(-1));

        moved.Error.Code.Should().Be(ShramSafalErrors.LogMoveMoneyShared.Code);
        w.Repo.Ledgers.Single().LedgerDate.Should().Be(World.Day);
    }

    [Fact]
    public async Task A_split_the_bill_left_behind_lets_the_record_move_to_another_day_and_never_stands_on_the_old_one()
    {
        var (w, log, entry) = await SplitSpray();
        await w.Correct(entry, 2800m);
        var yesterday = World.Day.AddDays(-1);

        var moved = await Move(w, log, day: yesterday);

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Code : "");
        entry.EntryDate.Should().Be(yesterday);
        var row = w.Repo.Ledgers.Single();
        row.LedgerDate.Should().Be(yesterday, "the row follows its bill's day, so no report of the old day names it");
        row.Allocations.Select(a => a.AllocatedAmount).Should().BeEquivalentTo([2500m, 500m], "nothing is deleted or rewritten");
        w.Repo.Audit.Single(a => a.Action == MoveDailyLogHandler.MovedAction).Payload.Should().Contain(row.Id.ToString("D"));

        // Back to the sum the shares were made of: they were stated before the move, and stay history.
        await w.Correct(entry, 3000m);
        var a = await w.PlotSummary(World.PlotA);
        a.AllocatedCosts.Should().Be(0m);
        a.SharedUnsplitCosts.Should().Be(3000m);
    }

    [Fact]
    public async Task After_a_move_to_other_plots_the_old_shares_never_stand_and_a_new_split_counts_on_the_new_ones()
    {
        var (w, log, entry) = await SplitSpray();
        await w.Correct(entry, 2800m);

        var moved = await Move(w, log, plots: [World.PlotA, World.PlotC]);

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Code : "");
        await w.Correct(entry, 3000m);
        (await w.PlotSummary(World.PlotB)).TotalCosts.Should().Be(0m, "B is no plot of the record now");
        (await w.PlotSummary(World.PlotA)).AllocatedCosts.Should().Be(0m);

        (await w.Allocate(entry, "equal")).Error.Code.Should().Be("ShramSafal.SplitMustBeStated.InvalidCommand");
        var again = await w.Allocate(entry, "custom", (World.PlotA, 1000m), (World.PlotC, 2000m));

        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Code : "");
        again.Value!.AllocationBasis.Should().Be("custom");
        (await w.PlotSummary(World.PlotA)).TotalCosts.Should().Be(1000m);
        (await w.PlotSummary(World.PlotC)).TotalCosts.Should().Be(2000m);
    }

    [Fact]
    public async Task The_money_of_a_removed_line_with_a_split_left_behind_does_not_hold_the_record()
    {
        var (w, log, entry) = await SplitSpray();
        w.SetToNothing(entry);

        var moved = await Move(w, log, day: World.Day.AddDays(-1));

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Code : "");
    }

    [Fact]
    public async Task A_split_stated_again_takes_its_bills_day()
    {
        var (w, log, entry) = await SplitSpray();
        await w.Correct(entry, 2800m);
        (await Move(w, log, day: World.Day.AddDays(-2))).IsSuccess.Should().BeTrue();

        var again = await w.Allocate(entry, "custom", (World.PlotA, 2000m), (World.PlotB, 800m));

        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Code : "");
        again.Value!.LedgerDate.Should().Be(World.Day.AddDays(-2));
    }

    [Theory]
    [InlineData(false, EditMoneyNotFollowed.Shared)]
    [InlineData(true, EditMoneyNotFollowed.MoneyBook)]
    public async Task An_edit_says_shared_only_while_the_split_counts(bool correctedAfterTheSplit, EditMoneyNotFollowed said)
    {
        var (w, log, entry) = await SplitSpray();
        if (correctedAfterTheSplit)
        {
            await w.Correct(entry, 2800m);
        }

        var edited = w.Repo.Contents.Single().DocumentJson.Replace("\"cost\":3000", "\"cost\":2900", StringComparison.Ordinal);
        w.Clock.Tick();
        var staged = await new EditMoney(Quiet.Over<IShramSafalRepository>(w.Repo), new Ids(), new AllowAll(), NullLogger.Instance)
            .StageAsync(log, edited, new ContentAuditStamp(World.Owner, "primaryowner", null, "test", "test", "sha256:test"), w.Clock.UtcNow, default);

        // With no split that counts, the amount was last set in the money book (the correction above), and that is the reason said.
        var step = staged.Steps.Should().ContainSingle().Subject;
        step.Action.Should().Be(EditMoneyAction.NotFollowed);
        step.Reason.Should().Be(said);
        staged.Corrected.Should().BeEmpty();
    }

    private sealed class Ids : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default) =>
            Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }
}
