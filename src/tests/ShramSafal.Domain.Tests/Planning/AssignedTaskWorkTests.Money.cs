// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9; fix round 2, B008; doctrine P3, P4, P9)
using System.Globalization;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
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
/// A task never opens money, so a priced line it let in may have none. That line then states no money: it holds nothing else
/// back, no edit ever makes money from it, and a new price for it is answered "its money was not found" for that line only.
/// </summary>
public sealed partial class AssignedTaskWorkTests
{
    private static string SprayAndDiesel(int spray, int diesel) =>
        $$"""{"schema":1,"inputs":[{"id":"in-1","type":"fungicide","method":"Spray","productName":"सल्फर","cost":{{spray}}}],"activityExpenses":[{"id":"ex-1","reason":"डिझेल","totalAmount":{{diesel}}}]}""";

    private static Guid MoneyOf(string kind, string lineId) => MoneyEntryIdentity.ForRecordLine(LogGuid, kind, lineId);

    [Fact]
    public async Task A_priced_task_line_with_no_money_blocks_nothing_else()
    {
        var repo = await RecordedPricedSprayAsync();

        var added = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, SprayAndDiesel(500, 200), null, Owner));

        added.IsSuccess.Should().BeTrue(added.IsFailure ? added.Error.Code : "");
        added.Value!.MoneyNotFollowed.Should().BeEmpty("nothing of the task's line changed");
        var diesel = repo.Money.Should().ContainSingle("the other line's money follows, and the task's line makes none").Subject;
        diesel.Id.Should().Be(MoneyOf(MoneyEntryIdentity.ActivityExpense, "ex-1"));
        diesel.Amount.Should().Be(200m);

        var moved = await MoveRecord(repo, PlotB);

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        diesel.PlotId.Should().Be(PlotB);
        repo.Money.Should().ContainSingle();
    }

    [Fact]
    public async Task A_new_price_for_the_task_line_is_not_found_for_that_line_only()
    {
        var repo = await RecordedPricedSprayAsync();
        (await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, SprayAndDiesel(500, 200), null, Owner)))
            .IsSuccess.Should().BeTrue();

        var repriced = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 2, SprayAndDiesel(600, 250), null, Owner));

        repriced.IsSuccess.Should().BeTrue(repriced.IsFailure ? repriced.Error.Code : "");
        var said = repriced.Value!.MoneyNotFollowed.Should().ContainSingle().Subject;
        said.LineId.Should().Be("in-1");
        said.CostEntryId.Should().Be(MoneyOf(MoneyEntryIdentity.Input, "in-1"));
        said.Reason.Should().Be("notFound");
        repo.Money.Should().ContainSingle("no money is made for the task's line");
        repo.Corrections.Should().ContainSingle("the other line is corrected as usual").Which.CorrectedAmount.Should().Be(250m);
    }

    [Fact]
    public async Task His_own_later_edit_never_makes_money_from_the_task_line()
    {
        var repo = await RecordedPricedSprayAsync();
        const string andWeeding = """{"schema":1,"inputs":[{"id":"in-1","type":"fungicide","method":"Spray","productName":"सल्फर","cost":500}],"cropActivities":[{"id":"ca-1","title":"तण काढणे"}]}""";

        var result = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, andWeeding, null, Worker));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        result.Value!.MoneyNotFollowed.Should().BeEmpty();
        repo.Money.Should().BeEmpty();
        (await repo.GetDailyLogContentVersionsAsync(LogGuid)).OrderBy(v => v.ContentVersion).Last().DocumentJson
            .Should().Contain("500", "what he said is never stripped");
    }

    [Fact]
    public async Task Money_an_unlimited_owner_added_under_its_id_follows_the_record_as_any_money()
    {
        var repo = await RecordedPricedSprayAsync();
        await repo.AddCostEntryAsync(CostEntry.Create(
            MoneyOf(MoneyEntryIdentity.Input, "in-1"), new FarmId(FarmGuid), PlotA, CycleA, "other", "सल्फर", 500m, "INR", Day,
            new UserId(Owner), null, SeedAt));
        const string dearer = """{"schema":1,"inputs":[{"id":"in-1","type":"fungicide","method":"Spray","productName":"सल्फर","cost":600}]}""";

        var repriced = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, dearer, null, Owner));

        repriced.IsSuccess.Should().BeTrue(repriced.IsFailure ? repriced.Error.Code : "");
        repriced.Value!.MoneyNotFollowed.Should().BeEmpty();
        repo.Corrections.Should().ContainSingle().Which.CorrectedAmount.Should().Be(600m);
        (await MoveRecord(repo, PlotB)).IsSuccess.Should().BeTrue();
        repo.Money.Should().ContainSingle().Which.PlotId.Should().Be(PlotB);
    }

    [Fact]
    public async Task Only_the_line_the_task_let_in_is_excused()
    {
        var repo = Seeded();
        repo.SetWorkKinds(FarmGuid, Worker, WorkKinds.CropActivities, WorkKinds.ActivityExpenses);
        var task = SeedTask(repo, title: "सल्फर फवारणी", scope: PlannedWorkScope.MultiPlot, plots: [PlotA, PlotB]);
        // Both lines are priced at create. The task let the spray in; the diesel is a kind he holds, and its money never arrived.
        var created = await Create(repo).HandleAsync(Command(SprayAndDiesel(500, 200), task.Id));
        created.IsSuccess.Should().BeTrue(created.IsFailure ? created.Error.Code : "");

        var moved = await MoveRecord(repo, PlotB);

        moved.IsFailure.Should().BeTrue();
        moved.Error.Code.Should().Be(ShramSafalErrors.LogMoveMoneyNotFound.Code);
        moved.Error.Description.Should().Contain(MoneyOf(MoneyEntryIdentity.ActivityExpense, "ex-1").ToString("D", CultureInfo.InvariantCulture))
            .And.NotContain(MoneyOf(MoneyEntryIdentity.Input, "in-1").ToString("D", CultureInfo.InvariantCulture));
        var edited = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, SprayAndDiesel(500, 250), null, Owner));
        edited.Value!.MoneyNotFollowed.Should().ContainSingle().Which.LineId.Should().Be("ex-1");
        repo.Money.Should().BeEmpty();
    }

    private static async Task<InMemoryShramSafalRepository> RecordedPricedSprayAsync()
    {
        var repo = Seeded();
        var task = SeedTask(repo, title: "सल्फर फवारणी", scope: PlannedWorkScope.MultiPlot, plots: [PlotA, PlotB]);
        var created = await Create(repo).HandleAsync(Command(PricedSulphur, task.Id));
        created.IsSuccess.Should().BeTrue(created.IsFailure ? created.Error.Code : "");
        repo.Money.Should().BeEmpty("a task never makes money, whatever price the line states");
        return repo;
    }

    /// <summary>The owner moves the first record onto another plot, through the real move.</summary>
    private static async Task<Result<MoveDailyLogResultDto>> MoveRecord(InMemoryShramSafalRepository repo, Guid plot)
    {
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        return await new MoveDailyLogHandler(
                repo, new Ids(), new FixedClock(Now.AddHours(2)), new AllowAll(), NullLogger<MoveDailyLogHandler>.Instance)
            .HandleAsync(new MoveDailyLogCommand(
                log.Id, log.ContentVersion, [plot], WholeFarm: false, NewLogDate: null, Reason: null,
                RevisedAtUtc: Now.AddHours(2), ActorUserId: Owner));
    }
}
