// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9; founder 27 Nov "kinds of work he may record"; D-24, D-77; doctrine P1, P3, P4, P9, P11, E4)
using System.Globalization;
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Application;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Schedules;
using ShramSafal.Domain.Tests.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Planning;

/// <summary>
/// S9, server half. A person limited to some kinds of work records the done-record of a task ANOTHER person handed to him, even
/// when that work's kind is closed to him. The server checks the task itself; any check failing is exactly the refusal he got
/// before. Here the worker may record crop work only; water, medicine, labour, machinery and money are closed to him.
/// </summary>
public sealed partial class AssignedTaskWorkTests
{
    private static readonly Guid Owner = Guid.Parse("59000000-0000-4000-8000-000000000001");
    private static readonly Guid Worker = Guid.Parse("59000000-0000-4000-8000-000000000002");
    private static readonly Guid Other = Guid.Parse("59000000-0000-4000-8000-000000000003");
    private static readonly Guid FarmGuid = Guid.Parse("59000000-0000-4000-8000-0000000000f1");
    private static readonly Guid OtherFarm = Guid.Parse("59000000-0000-4000-8000-0000000000f2");
    private static readonly Guid PlotA = Guid.Parse("59000000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotB = Guid.Parse("59000000-0000-4000-8000-0000000000a2");
    private static readonly Guid CycleA = Guid.Parse("59000000-0000-4000-8000-0000000000c1");
    private static readonly Guid CycleB = Guid.Parse("59000000-0000-4000-8000-0000000000c2");
    private static readonly Guid LogGuid = Guid.Parse("59000000-0000-4000-8000-0000000000d1");
    private static readonly DateOnly Day = new(2026, 11, 29);
    private static readonly DateTime Now = new(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime SeedAt = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    private const string Water = """{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip","durationHours":2,"sourceText":"पाणी दिलं"}]}""";

    // ── which line is the task's work ───────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("पाणी द्या", "irrigation", """{"id":"1","method":"Drip"}""", true)]
    [InlineData("पाणी द्या", "inputs", """{"id":"1","productName":"सल्फर"}""", false)]
    [InlineData("पाणी द्या", "cropActivities", """{"id":"1","title":"छाटणी"}""", false)]
    [InlineData("सल्फर फवारणी", "inputs", """{"id":"1","productName":"सल्फर"}""", true)]
    [InlineData("सल्फर फवारणी", "irrigation", """{"id":"1","method":"Drip"}""", false)]
    [InlineData("युरिया खत द्या", "inputs", """{"id":"1","productName":"युरिया"}""", true)]
    [InlineData("छाटणी करा", "inputs", """{"id":"1","productName":"सल्फर"}""", false)]
    [InlineData("छाटणी करा", "cropActivities", """{"id":"1","title":"छाटणी"}""", true)]
    [InlineData("छाटणी करा", "cropActivities", """{"id":"1","workTypes":["Pruning"]}""", true)]
    [InlineData("छाटणी करा", "cropActivities", """{"id":"1","workTypes":["Pruning","Weeding"]}""", false)]
    [InlineData("छाटणी करा", "cropActivities", """{"id":"1","title":"खुरपणी","workTypes":["Pruning"]}""", false)]
    [InlineData("छाटणी करा", "cropActivities", """{"id":"1","title":"खुरपणी"}""", false)]
    [InlineData("छाटणी करा", "cropActivities", """{"id":"1"}""", false)]
    [InlineData("कुंपण लावणे", "cropActivities", """{"id":"1","title":"कुंपण लावणे"}""", true)]
    [InlineData("कुंपण लावणे", "cropActivities", """{"id":"1","title":"कुंपण"}""", false)]
    [InlineData("कुंपण लावणे", "cropActivities", """{"id":"1","title":"छाटणी"}""", false)]
    [InlineData("पाणी द्या", "labour", """{"id":"1"}""", false)]
    [InlineData("पाणी द्या", "machinery", """{"id":"1"}""", false)]
    [InlineData("पाणी द्या", "activityExpenses", """{"id":"1"}""", false)]
    [InlineData("पाणी द्या", "irrigation", """{"id":"1","placeKind":"otherPlace"}""", false)]
    [InlineData("पाणी द्या", "irrigation", """{"id":"1","placeKind":"otherPlace","placeAnswered":true}""", true)]
    // fix round 1 - spraying and fertiliser are two works (WorkPart.Spray / Nutrition) although they share one kind of the limit
    [InlineData("फवारणी करा", "inputs", """{"id":"1","type":"fungicide","method":"Spray"}""", true)]
    [InlineData("फवारणी करा", "inputs", """{"id":"1","type":"fertilizer","productName":"19:19:19","method":"Drip"}""", false)]
    [InlineData("फवारणी करा", "inputs", """{"id":"1","type":"fertilizer","productName":"युरिया"}""", false)]
    [InlineData("फवारणी करा", "inputs", """{"id":"1","productName":"युरिया"}""", false)]
    [InlineData("फवारणी करा", "inputs", """{"id":"1","method":"Spray","mix":[{"productName":"सल्फर"},{"productName":"युरिया"}]}""", false)]
    [InlineData("फवारणी करा", "inputs", """{"id":"1","method":"Drip"}""", false)]
    [InlineData("खत द्या", "inputs", """{"id":"1","type":"fertilizer","method":"Soil"}""", true)]
    [InlineData("खत द्या", "inputs", """{"id":"1","type":"fungicide","method":"Spray"}""", false)]
    [InlineData("खत द्या", "inputs", """{"id":"1","method":"Drip"}""", false)]
    [InlineData("सल्फर फवारणी", "inputs", """{"id":"1","type":"fungicide","method":"Spray","productName":"सल्फर"}""", true)]
    [InlineData("सल्फर फवारणी", "inputs", """{"id":"1","type":"fertilizer","method":"Spray","productName":"युरिया"}""", false)]
    [InlineData("सल्फर फवारणी", "inputs", """{"id":"1","method":"Soil","productName":"सल्फर"}""", false)]
    // sulphur is sprayed against mildew and also told apart as a nutrient: a line that says it is a medicine stays a spray;
    // one that says nothing but the name shows neither, so it opens nothing
    [InlineData("फवारणी करा", "inputs", """{"id":"1","type":"fungicide","method":"Spray","productName":"सल्फर"}""", true)]
    [InlineData("फवारणी करा", "inputs", """{"id":"1","method":"Spray","productName":"सल्फर"}""", false)]
    [InlineData("फवारणी करा", "inputs", """{"id":"1","type":"fungicide","method":"Spray","productName":"युरिया"}""", false)]
    [InlineData("खत द्या", "inputs", """{"id":"1","type":"fungicide","method":"Spray","productName":"सल्फर"}""", false)]
    public void A_line_is_the_tasks_work_only_when_it_names_that_work(string title, string kind, string line, bool expected)
    {
        using var document = JsonDocument.Parse(line);

        AssignedTaskKinds.Covers(title, kind, document.RootElement).Should().Be(expected);
    }

    [Fact]
    public void Only_open_work_standing_on_him_is_an_open_assignment()
    {
        var repo = new InMemoryShramSafalRepository();

        SeedTask(repo).IsOpenAssignmentTo(Worker).Should().BeTrue();
        SeedTask(repo).IsOpenAssignmentTo(Other).Should().BeFalse();
        SeedTask(repo).IsOpenAssignmentTo(Guid.Empty).Should().BeFalse();
        SeedTask(repo, by: Worker).IsOpenAssignmentTo(Worker).Should().BeTrue("who handed it to him is read from its history, at the door");

        var done = SeedTask(repo);
        done.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [], somethingLeft: false, Now);
        done.IsOpenAssignmentTo(Worker).Should().BeFalse();

        var cancelled = SeedTask(repo);
        cancelled.Cancel(Owner, null, Now);
        cancelled.IsOpenAssignmentTo(Worker).Should().BeFalse();
    }

    [Fact]
    public void A_record_lies_inside_the_tasks_place_only_when_every_plot_of_it_is_a_plot_of_the_task()
    {
        var repo = new InMemoryShramSafalRepository();
        var one = SeedTask(repo);
        one.CoversRecordPlace(DailyLogScope.Plot, [PlotA]).Should().BeTrue();
        one.CoversRecordPlace(DailyLogScope.Plot, [PlotB]).Should().BeFalse();
        one.CoversRecordPlace(DailyLogScope.MultiPlot, [PlotA, PlotB]).Should().BeFalse();
        one.CoversRecordPlace(DailyLogScope.Farm, []).Should().BeFalse();

        var two = SeedTask(repo, scope: PlannedWorkScope.MultiPlot, plots: [PlotA, PlotB]);
        two.CoversRecordPlace(DailyLogScope.Plot, [PlotB]).Should().BeTrue();
        two.CoversRecordPlace(DailyLogScope.MultiPlot, [PlotA, PlotB]).Should().BeTrue();
        two.CoversRecordPlace(DailyLogScope.Farm, []).Should().BeFalse();

        var wholeFarm = SeedTask(repo, scope: PlannedWorkScope.Farm, plots: []);
        wholeFarm.CoversRecordPlace(DailyLogScope.Farm, []).Should().BeTrue();
        wholeFarm.CoversRecordPlace(DailyLogScope.Plot, [PlotB]).Should().BeTrue();

        var unsaid = SeedTask(repo, scope: PlannedWorkScope.Unspecified, plots: []);
        unsaid.CoversRecordPlace(DailyLogScope.Plot, [PlotA]).Should().BeFalse("a task whose place was not said holds nothing to check against");
    }

    // ── the create door ─────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_task_handed_to_a_limited_seat_lets_him_record_that_work_and_the_record_keeps_the_link()
    {
        var repo = Seeded();
        var task = SeedTask(repo);

        var result = await Create(repo).HandleAsync(Command(Water, task.Id));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        repo.CapturedIrrigations.Should().ContainSingle("the kind the task opened is derived like any other");
        var link = repo.AuditEvents.Should().ContainSingle(a => a.Action == AssignedTaskWork.OpenedAction).Subject;
        link.EntityId.Should().Be(LogGuid);
        link.FarmId.Should().Be(FarmGuid);
        link.ActorUserId.Value.Should().Be(Worker);
        using var payload = JsonDocument.Parse(link.Payload);
        payload.RootElement.GetProperty("plannedWorkId").GetGuid().Should().Be(task.Id);
        payload.RootElement.GetProperty("kinds").EnumerateArray().Select(k => k.GetString()).Should().Equal("irrigation");
    }

    [Fact]
    public async Task Without_naming_the_task_the_same_record_is_refused_as_before()
    {
        var repo = Seeded();
        SeedTask(repo);

        var result = await Create(repo).HandleAsync(Command(Water, taskId: null));

        ShouldBeRefused(repo, result);
    }

    [Theory]
    [InlineData("unknown-task")]
    [InlineData("another-farms-task")]
    [InlineData("done")]
    [InlineData("cancelled")]
    [InlineData("someone-elses")]
    [InlineData("his-own-reminder")]
    [InlineData("another-plot")]
    [InlineData("another-work")]
    public async Task Any_check_failing_is_exactly_the_refusal_he_got_before(string failing)
    {
        var repo = Seeded();
        var task = failing switch
        {
            "another-farms-task" => SeedTask(repo, farm: OtherFarm),
            "someone-elses" => SeedTask(repo, assignee: Other),
            "his-own-reminder" => SeedTask(repo, by: Worker),
            "another-work" => SeedTask(repo, title: "सल्फर फवारणी"),
            _ => SeedTask(repo),
        };
        if (failing == "done")
        {
            task.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [], somethingLeft: false, Now);
        }
        else if (failing == "cancelled")
        {
            task.Cancel(Owner, null, Now);
        }

        var command = Command(
            Water,
            failing == "unknown-task" ? Guid.NewGuid() : task.Id,
            plot: failing == "another-plot" ? PlotB : PlotA,
            cycle: failing == "another-plot" ? CycleB : CycleA);

        ShouldBeRefused(repo, await Create(repo).HandleAsync(command));
    }

    [Theory]
    // another closed kind smuggled in beside the task's work
    [InlineData("""{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"}],"activityExpenses":[{"id":"ex-1","reason":"डिझेल"}]}""")]
    [InlineData("""{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"}],"inputs":[{"id":"in-1","productName":"Sulphur"}]}""")]
    [InlineData("""{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"}],"machinery":[{"id":"ma-1","type":"tractor"}]}""")]
    // a line of the task's own kind that was said to be another place
    [InlineData("""{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"},{"id":"ir-2","placeKind":"otherPlace"}]}""")]
    public async Task Nothing_but_the_tasks_own_work_rides_on_the_task(string content)
    {
        var repo = Seeded();
        var task = SeedTask(repo);

        ShouldBeRefused(repo, await Create(repo).HandleAsync(Command(content, task.Id)));
    }

    [Fact]
    public async Task A_kind_he_may_already_record_stays_beside_the_tasks_work()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        const string both = """{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"}],"cropActivities":[{"id":"ca-1","title":"छाटणी"}]}""";

        var result = await Create(repo).HandleAsync(Command(both, task.Id));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        repo.CapturedIrrigations.Should().ContainSingle();
    }

    [Fact]
    public async Task A_record_he_may_make_without_the_task_gets_no_opening()
    {
        var repo = Seeded();
        var task = SeedTask(repo, title: "छाटणी करा");
        const string pruning = """{"schema":1,"cropActivities":[{"id":"ca-1","title":"छाटणी"}]}""";

        (await Create(repo).HandleAsync(Command(pruning, task.Id))).IsSuccess.Should().BeTrue();

        repo.AuditEvents.Should().NotContain(a => a.Action == AssignedTaskWork.OpenedAction);
    }

    [Fact]
    public async Task A_replay_of_the_accepted_record_stays_accepted_after_the_task_is_done()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        var command = Command(Water, task.Id);
        (await Create(repo).HandleAsync(command)).IsSuccess.Should().BeTrue();
        task.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [LogGuid], somethingLeft: false, Now);
        task.Status.Should().Be(PlannedWorkStatus.Done);

        var replay = await Create(repo).HandleAsync(command);

        replay.IsSuccess.Should().BeTrue(replay.IsFailure ? replay.Error.Code : "");
        repo.AuditEvents.Count(a => a.Action == AssignedTaskWork.OpenedAction).Should().Be(1);
        repo.CapturedIrrigations.Should().ContainSingle();
    }

    // ── the later doors ─────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task He_may_correct_the_record_with_more_of_the_tasks_work_after_the_task_is_done()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        task.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [LogGuid], somethingLeft: false, Now);
        const string second = """{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip","durationHours":2},{"id":"ir-2","method":"Drip","durationHours":1}]}""";

        var result = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, second, null, Worker));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
    }

    [Theory]
    [InlineData("""{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"}],"inputs":[{"id":"in-1","productName":"Sulphur"}]}""", false)]
    [InlineData("""{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"}],"activityExpenses":[{"id":"ex-1","reason":"डिझेल"}]}""", false)]
    [InlineData("""{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"},{"id":"ir-2","method":"Drip"}]}""", true)]
    public async Task A_correction_may_not_add_other_closed_work_and_a_cancelled_task_opens_nothing_more(string revised, bool taskCancelled)
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        if (taskCancelled)
        {
            task.Cancel(Owner, null, Now);
        }

        var result = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, revised, null, Worker));

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("ShramSafal.WorkKind.Forbidden");
        (await repo.GetDailyLogByIdAsync(LogGuid))!.ContentVersion.Should().Be(1);
    }

    [Fact]
    public async Task A_record_that_stands_on_an_opening_stays_inside_the_tasks_place_while_he_is_still_limited()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();

        (await Move(repo, Worker, DailyLogScope.Plot, [PlotB])).Should().Be("ShramSafal.WorkKind.Forbidden");
        (await Move(repo, Worker, DailyLogScope.Farm, [])).Should().Be("ShramSafal.WorkKind.Forbidden");
        (await Move(repo, Worker, DailyLogScope.Plot, [PlotA])).Should().BeNull();
        (await Move(repo, Owner, DailyLogScope.Plot, [PlotB])).Should().BeNull("the owner is not limited");
    }

    [Theory]
    [InlineData("the-other-plot-is-waiting", null)]
    [InlineData("the-other-plot-is-done", "ShramSafal.WorkKind.Forbidden")]
    [InlineData("another-record-holds-the-other-plot", "ShramSafal.WorkKind.Forbidden")]
    [InlineData("he-reworded-it-himself", "ShramSafal.WorkKind.Forbidden")]
    public async Task A_move_gains_a_plot_only_as_a_new_record_could(string since, string? refusal)
    {
        var repo = Seeded();
        var task = SeedTask(repo, scope: PlannedWorkScope.MultiPlot, plots: [PlotA, PlotB]);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        switch (since)
        {
            case "the-other-plot-is-done":
                task.Complete(Worker, [PlotB], new Dictionary<Guid, IReadOnlyList<Guid>>(), [], somethingLeft: true, Now);
                break;
            case "another-record-holds-the-other-plot":
                var other = await Create(repo).HandleAsync(Command(Water, task.Id, plot: PlotB, cycle: CycleB, logId: SecondLog));
                other.IsSuccess.Should().BeTrue(other.IsFailure ? other.Error.Code : "");
                break;
            case "he-reworded-it-himself":
                History(repo, task, "Edited", Worker, Now);
                break;
        }

        (await Move(repo, Worker, DailyLogScope.Plot, [PlotB])).Should().Be(refusal);
        (await Move(repo, Worker, DailyLogScope.MultiPlot, [PlotA, PlotB])).Should().Be(refusal);
    }

    [Theory]
    [InlineData("2026-11-28T20:00:00Z", 28, "ShramSafal.WorkKind.Forbidden")] // given 29 November in India
    [InlineData("2026-11-28T20:00:00Z", 30, null)]
    [InlineData("2026-11-27T20:00:00Z", 28, null)] // given 28 November in India
    public async Task A_move_may_not_date_the_record_before_the_farms_day_the_task_was_given(string givenAt, int toDay, string? refusal)
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        History(repo, task, "Reassigned", Owner, DateTimeOffset.Parse(givenAt, CultureInfo.InvariantCulture).UtcDateTime);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();

        (await Move(repo, Worker, DailyLogScope.Plot, [PlotA], new DateOnly(2026, 11, toDay))).Should().Be(refusal);
    }

    [Fact]
    public async Task A_repair_of_the_record_derives_the_kind_the_task_opened()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo, new ThrowingDerivation()).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        repo.CapturedIrrigations.Should().BeEmpty();
        var repair = new TypedLedgerRederivation(repo, new LedgerDerivationService(repo), new Ids(), new FixedClock(Now.AddHours(2)), NullLogger.Instance);

        var outcome = await repair.RepairIfOwedAsync(
            LogGuid, new TypedLedgerStamp(Worker, "Worker", null, "1.0.18", "device-w", "sha256:test"), CancellationToken.None);

        outcome.Should().Be(TypedLedgerRepair.Repaired);
        repo.CapturedIrrigations.Should().ContainSingle();
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────────

    /// <summary>What a move of the first record is told: the refusal's code, or null.</summary>
    private static async Task<string?> Move(
        InMemoryShramSafalRepository repo, Guid actor, DailyLogScope scope, Guid[] plots, DateOnly? day = null)
    {
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        return (await AssignedTaskWork.RefuseMoveAsync(repo, log, actor, scope, plots, day ?? log.LogDate, Now))?.Code;
    }

    private static void ShouldBeRefused(InMemoryShramSafalRepository repo, AgriSync.BuildingBlocks.Results.Result<ShramSafal.Application.Contracts.Dtos.DailyLogDto> result)
    {
        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("ShramSafal.WorkKind.Forbidden");
        repo.AuditEvents.Should().NotContain(a => a.EntityType == "DailyLog", "a refused record leaves nothing behind");
        repo.CapturedIrrigations.Should().BeEmpty();
    }

    private static InMemoryShramSafalRepository Seeded()
    {
        var repo = new InMemoryShramSafalRepository();
        repo.AddFarm(Farm.Create(FarmGuid, "Patil Farm", Owner, SeedAt));
        repo.AddPlot(Plot.Create(PlotA, FarmGuid, "द्राक्ष 1", 1.0m, SeedAt));
        repo.AddPlot(Plot.Create(PlotB, FarmGuid, "द्राक्ष 2", 1.0m, SeedAt));
        repo.AddCropCycle(CropCycle.Create(CycleA, new FarmId(FarmGuid), PlotA, "Grapes", "Vegetative", new DateOnly(2026, 1, 1), null, SeedAt));
        repo.AddCropCycle(CropCycle.Create(CycleB, new FarmId(FarmGuid), PlotB, "Grapes", "Vegetative", new DateOnly(2026, 1, 1), null, SeedAt));
        repo.SetMembership(FarmGuid, Owner, AppRole.PrimaryOwner);
        repo.SetMembership(FarmGuid, Worker, AppRole.Worker);
        repo.SetMembership(FarmGuid, Other, AppRole.Worker);
        repo.SetWorkKinds(FarmGuid, Worker, WorkKinds.CropActivities);
        return repo;
    }

    private static PlannedWork SeedTask(
        InMemoryShramSafalRepository repo,
        string title = "पाणी द्या",
        Guid? assignee = null,
        Guid? by = null,
        PlannedWorkScope scope = PlannedWorkScope.Plot,
        Guid[]? plots = null,
        Guid? farm = null,
        bool history = true)
    {
        var task = PlannedWork.Create(
            Guid.NewGuid(),
            new FarmId(farm ?? FarmGuid),
            new PlannedWorkDetails(title, scope, plots ?? [PlotA], null, null, null, assignee ?? Worker, null, null, null, null, null),
            PlannedWorkSource.Planning,
            PlannedWorkSourceKind.PlanForm,
            Day,
            by ?? Owner,
            SeedAt);
        repo.SeedTask(task);
        if (history)
        {
            // The row the planned-work door writes when a task is made: it is how the server knows who handed it over.
            History(repo, task, "Created", by ?? Owner, SeedAt);
        }

        return task;
    }

    private static CreateDailyLogCommand Command(
        string content, Guid? taskId, Guid? plot = null, Guid? cycle = null, Guid? logId = null, DateOnly? day = null) => new(
        FarmId: FarmGuid,
        PlotId: plot ?? PlotA,
        CropCycleId: cycle ?? CycleA,
        RequestedByUserId: Worker,
        OperatorUserId: Worker,
        LogDate: day ?? Day,
        Location: null,
        DeviceId: "device-w",
        ClientRequestId: $"req-{Guid.NewGuid():N}",
        DailyLogId: logId ?? LogGuid,
        ActorRole: "Worker",
        ClientAppVersion: "1.0.18",
        ContentJson: content,
        CompletesPlannedTaskId: taskId);

    private static CreateDailyLogHandler Create(
        InMemoryShramSafalRepository repo, ILedgerDerivationService? derivation = null, DateTime? now = null) => new(
        repo,
        new Ids(),
        new FixedClock(now ?? Now),
        new AllowAll(),
        new NoAnalytics(),
        new Common.NullAiJobRepository(),
        NullLogger<CreateDailyLogHandler>.Instance,
        derivation ?? new LedgerDerivationService(repo),
        new Common.NullDailyRichnessDerivationService(),
        dbContext: null);

    private static ReviseLogContentHandler Revise(InMemoryShramSafalRepository repo) => new(
        repo,
        new Ids(),
        new FixedClock(Now.AddHours(1)),
        new AllowAll(),
        new Unscheduled(),
        NullLogger<ReviseLogContentHandler>.Instance,
        new Common.NullDailyRichnessDerivationService(),
        logVerificationChanged: null,
        ledgerDerivation: new LedgerDerivationService(repo));

    private sealed class ThrowingDerivation : ILedgerDerivationService
    {
        public Task<DerivationOutcome> DeriveAsync(
            DailyLog log, AiJob sourceJob, IIdGenerator ids, IClock clock, bool deriveLabour = true, bool labourOnly = false,
            CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
            => throw new InvalidOperationException("forced derivation failure");

        public Task<DerivationOutcome> DeriveFromManualDraftAsync(
            DailyLog log, string manualWireJson, string? appVersion, IIdGenerator ids, IClock clock, bool deriveLabour,
            bool labourOnly = false, CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
            => throw new InvalidOperationException("forced derivation failure");

        public Task<DerivationOutcome> DeriveFromContentAsync(
            DailyLog log, string contentJson, AiJob? sourceJob, IIdGenerator ids, IClock clock, bool deriveLabour,
            bool labourOnly = false, bool revision = false, CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
            => throw new InvalidOperationException("forced derivation failure");
    }

    private sealed class Ids : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class FixedClock(DateTime utcNow) : IClock
    {
        public DateTime UtcNow { get; } = utcNow;
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoAnalytics : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class Unscheduled : IScheduleComplianceService
    {
        public Task<ComplianceResult> EvaluateAsync(ScheduleComplianceQuery query, CancellationToken ct = default)
            => Task.FromResult(ComplianceResult.Unscheduled());
    }
}
