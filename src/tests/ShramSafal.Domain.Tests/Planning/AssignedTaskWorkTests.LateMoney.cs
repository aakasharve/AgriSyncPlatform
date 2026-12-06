// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9; fix round 3, B014; doctrine P1, P3, P4, P9)
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.UseCases.Finance.AddCostEntry;
using ShramSafal.Application.UseCases.Logs.MoveDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Tests.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Planning;

/// <summary>
/// The phone keeps the money entry of a priced line a task let in, refused, and a retry sends the same bytes again. Under
/// that line's id it is accepted only while it still says what the record says now.
/// </summary>
public sealed partial class AssignedTaskWorkTests
{
    private const string OutOfDate = "ShramSafal.TaskLineMoneyOutOfDate.InvalidCommand";

    [Fact]
    public async Task His_kept_money_does_not_land_on_the_old_day_after_he_moves_the_record()
    {
        var repo = Seeded();
        repo.SetWorkKinds(FarmGuid, Worker, WorkKinds.CropActivities, WorkKinds.ActivityExpenses);
        var task = SeedTask(repo, title: "सल्फर फवारणी");
        var twoDaysAgo = Day.AddDays(-2);
        (await Create(repo).HandleAsync(Command(PricedSulphur, task.Id, day: twoDaysAgo))).IsSuccess.Should().BeTrue();
        var kept = SprayMoney(Worker, PlotA, CycleA, twoDaysAgo);
        (await AddMoney(repo, kept)).Error.Code.Should().Be(Refused);
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        var moved = await new MoveDailyLogHandler(
                repo, new Ids(), new FixedClock(Now.AddHours(2)), new AllowAll(), NullLogger<MoveDailyLogHandler>.Instance)
            .HandleAsync(new MoveDailyLogCommand(
                log.Id, log.ContentVersion, [PlotA], WholeFarm: false, NewLogDate: Day.AddDays(-1), Reason: null,
                RevisedAtUtc: Now.AddHours(2), ActorUserId: Worker));
        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");

        var again = await AddMoney(repo, kept);

        again.IsFailure.Should().BeTrue("the record is no longer on that day");
        again.Error.Code.Should().Be(OutOfDate);
        repo.Money.Should().BeEmpty();
    }

    [Fact]
    public async Task His_kept_money_does_not_land_on_the_plot_the_record_has_left()
    {
        var repo = await RecordedPricedSprayAsync();
        var kept = SprayMoney(Worker, PlotA, CycleA, Day);
        (await AddMoney(repo, kept)).Error.Code.Should().Be(Refused);
        (await MoveRecord(repo, PlotB)).IsSuccess.Should().BeTrue();
        LiftTheLimit(repo);

        var again = await AddMoney(repo, kept);

        again.IsFailure.Should().BeTrue("the record is on the other plot now");
        again.Error.Code.Should().Be(OutOfDate);
        repo.Money.Should().BeEmpty();

        var current = SprayMoney(Owner, PlotB, CycleB, Day);
        var added = await AddMoney(repo, current);
        added.IsSuccess.Should().BeTrue(added.IsFailure ? added.Error.Code : "");
        repo.Money.Should().ContainSingle().Which.PlotId.Should().Be(PlotB);
        (await AddMoney(repo, current)).IsSuccess.Should().BeTrue("a resend of money already saved is answered as saved");
        (await AddMoney(repo, kept)).Error.Code.Should().Be(ShramSafalErrors.CostEntryIdConflict.Code);
        repo.Money.Should().ContainSingle();
    }

    [Fact]
    public async Task His_kept_money_does_not_double_a_line_the_owner_said_again_under_a_new_id()
    {
        var repo = await RecordedPricedSprayAsync();
        var kept = SprayMoney(Worker, PlotA, CycleA, Day);
        (await AddMoney(repo, kept)).Error.Code.Should().Be(Refused);
        var saidAgain = PricedSulphur.Replace("in-1", "in-2", StringComparison.Ordinal);
        (await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, saidAgain, null, Owner))).IsSuccess.Should().BeTrue();
        repo.Money.Should().ContainSingle("the owner's line makes its money");
        LiftTheLimit(repo);

        var again = await AddMoney(repo, kept);

        again.IsFailure.Should().BeTrue("that line is no longer on the record");
        again.Error.Code.Should().Be(OutOfDate);
        repo.Money.Should().ContainSingle();
    }

    [Theory]
    [InlineData("another-amount")]
    [InlineData("another-day")]
    [InlineData("another-plot")]
    [InlineData("no-plot")]
    [InlineData("the-record-is-gone")]
    public async Task Anyone_adding_under_the_lines_id_must_say_what_the_record_says_now(string differs)
    {
        var repo = await RecordedPricedSprayAsync();
        var money = differs switch
        {
            "another-amount" => SprayMoney(Owner, PlotA, CycleA, Day) with { Amount = 400m },
            "another-day" => SprayMoney(Owner, PlotA, CycleA, Day.AddDays(-1)),
            "another-plot" => SprayMoney(Owner, PlotB, CycleB, Day),
            "no-plot" => SprayMoney(Owner, null, null, Day),
            _ => SprayMoney(Owner, PlotA, CycleA, Day),
        };
        if (differs == "the-record-is-gone")
        {
            repo.RemoveLog(LogGuid);
        }

        var result = await AddMoney(repo, money);

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be(OutOfDate);
        repo.Money.Should().BeEmpty();
    }

    [Fact]
    public async Task A_record_on_two_plots_names_no_plot_in_its_lines_money()
    {
        var repo = await RecordedPricedSprayAsync();
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        var moved = await new MoveDailyLogHandler(
                repo, new Ids(), new FixedClock(Now.AddHours(2)), new AllowAll(), NullLogger<MoveDailyLogHandler>.Instance)
            .HandleAsync(new MoveDailyLogCommand(
                log.Id, log.ContentVersion, [PlotA, PlotB], WholeFarm: false, NewLogDate: null, Reason: null,
                RevisedAtUtc: Now.AddHours(2), ActorUserId: Owner));
        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");

        (await AddMoney(repo, SprayMoney(Owner, PlotA, CycleA, Day))).Error.Code.Should().Be(OutOfDate);
        var added = await AddMoney(repo, SprayMoney(Owner, null, null, Day));

        added.IsSuccess.Should().BeTrue(added.IsFailure ? added.Error.Code : "");
    }

    [Fact]
    public async Task While_which_plot_is_unanswered_the_lines_money_names_no_plot()
    {
        var repo = await RecordedPricedSprayAsync();
        // The record as stored with its place unanswered (a task itself never lets such a line in; a revision cannot open a line
        // already stored - register G59).
        var unanswered = PricedSulphur.Replace("\"cost\":500", $"\"cost\":500,\"placeKind\":\"unclear\",\"placeAnchor\":[\"{PlotA}\"]", StringComparison.Ordinal);
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        log.NoteContentChanged();
        await repo.AddDailyLogContentAsync(DailyLogContent.Create(
            Guid.NewGuid(), log, 1, unanswered, DailyLogContent.OriginRevision, 1, log.OperatorUserId, Now, null, null));

        (await AddMoney(repo, SprayMoney(Owner, PlotA, CycleA, Day))).Error.Code.Should().Be(OutOfDate);
        var added = await AddMoney(repo, SprayMoney(Owner, null, null, Day));

        added.IsSuccess.Should().BeTrue(added.IsFailure ? added.Error.Code : "");
    }

    [Fact]
    public async Task Money_under_any_other_id_is_asked_nothing_new()
    {
        var repo = Seeded();
        repo.SetWorkKinds(FarmGuid, Worker, WorkKinds.CropActivities, WorkKinds.ActivityExpenses);
        var task = SeedTask(repo, title: "सल्फर फवारणी");
        (await Create(repo).HandleAsync(Command(SprayAndDiesel(500, 200), task.Id))).IsSuccess.Should().BeTrue();
        var elsewhere = SprayMoney(Owner, PlotB, CycleB, Day.AddDays(-9));

        var anyOtherId = await AddMoney(repo, elsewhere with { CostEntryId = Guid.NewGuid() });
        // The diesel is a kind he holds: its line was never left without money by the task.
        var dieselsId = await AddMoney(repo, elsewhere with { CostEntryId = MoneyOf(MoneyEntryIdentity.ActivityExpense, "ex-1") });

        anyOtherId.IsSuccess.Should().BeTrue(anyOtherId.IsFailure ? anyOtherId.Error.Code : "");
        dieselsId.IsSuccess.Should().BeTrue(dieselsId.IsFailure ? dieselsId.Error.Code : "");
    }

    private static AddCostEntryCommand SprayMoney(Guid actor, Guid? plot, Guid? cycle, DateOnly day) => new(
        FarmGuid, plot, cycle, "other", "सल्फर", 500m, "INR", day, actor,
        CostEntryId: MoneyOf(MoneyEntryIdentity.Input, "in-1"));

    private static Task<Result<AddCostEntryResultDto>> AddMoney(InMemoryShramSafalRepository repo, AddCostEntryCommand command) =>
        new AddCostEntryHandler(
                repo, new Ids(), new FixedClock(Now.AddHours(3)), new AllowAll(), new NoAnalytics(), new Common.NullAiJobRepository())
            .HandleAsync(command);

    private static void LiftTheLimit(InMemoryShramSafalRepository repo) =>
        repo.SetWorkKinds(FarmGuid, Worker, [.. WorkKinds.All]);
}
