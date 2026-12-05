// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9; fix round 1 after the independent review; doctrine P1, P3, P4, P9, P11, E4)
using System.Globalization;
using FluentAssertions;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Finance.AddCostEntry;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Application.UseCases.Planning.PlannedWork;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.RecordPrivacy;
using ShramSafal.Domain.Tests.Logs;
using Xunit;
using FarmId = AgriSync.SharedKernel.Contracts.Ids.FarmId;

namespace ShramSafal.Domain.Tests.Planning;

/// <summary>
/// The review's inputs. A task lets the work be recorded and nothing more: no money (B002), no later change into something
/// else (B003), one record per plot and never before the day it was handed over (B004), and nothing the person does to a task
/// himself may open anything (B005). The worker here may record crop work only unless a test says otherwise.
/// </summary>
public sealed partial class AssignedTaskWorkTests
{
    private static readonly Guid SecondLog = Guid.Parse("59000000-0000-4000-8000-0000000000d2");
    private static readonly Guid ThirdLog = Guid.Parse("59000000-0000-4000-8000-0000000000d3");

    private const string Sulphur = """{"schema":1,"inputs":[{"id":"in-1","type":"fungicide","method":"Spray","productName":"सल्फर"}]}""";
    private const string PricedSulphur = """{"schema":1,"inputs":[{"id":"in-1","type":"fungicide","method":"Spray","productName":"सल्फर","cost":500}]}""";
    private const string Weeding = """{"schema":1,"cropActivities":[{"id":"ca-1","title":"तण काढणे"}]}""";
    private const string LongerWater = """{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip","durationHours":5,"sourceText":"पाणी दिलं"}]}""";

    // ── B002: money ─────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_task_never_opens_the_money_door_for_the_line_it_let_him_record()
    {
        var repo = Seeded();
        var task = SeedTask(repo, title: "सल्फर फवारणी");
        (await Create(repo).HandleAsync(Command(PricedSulphur, task.Id))).IsSuccess.Should().BeTrue();

        var money = await new AddCostEntryHandler(
                repo, new Ids(), new FixedClock(Now.AddHours(1)), new AllowAll(), new NoAnalytics(), new Common.NullAiJobRepository())
            .HandleAsync(new AddCostEntryCommand(
                FarmGuid, PlotA, CycleA, "other", "सल्फर", 500m, "INR", Day, Worker,
                CostEntryId: MoneyEntryIdentity.ForRecordLine(LogGuid, MoneyEntryIdentity.Input, "in-1")));

        money.IsFailure.Should().BeTrue("a task lets the work be recorded, nothing more");
        money.Error.Code.Should().Be("ShramSafal.WorkKind.Forbidden");
    }

    // ── B003: a later change ────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("तण काढणे", Weeding, """{"schema":1,"cropActivities":[{"id":"ca-1","title":"द्राक्ष काढणी"}]}""")]
    [InlineData("सल्फर फवारणी", Sulphur, """{"schema":1,"inputs":[{"id":"in-1","type":"fertilizer","method":"Spray","productName":"युरिया"}]}""")]
    [InlineData("सल्फर फवारणी", Sulphur, PricedSulphur)]
    public async Task A_correction_that_turns_the_line_into_other_work_or_prices_it_is_refused(string title, string made, string revised)
    {
        var repo = Seeded();
        repo.SetWorkKinds(FarmGuid, Worker, WorkKinds.Irrigation);
        var task = SeedTask(repo, title: title);
        var created = await Create(repo).HandleAsync(Command(made, task.Id));
        created.IsSuccess.Should().BeTrue(created.IsFailure ? created.Error.Code : "");

        await ShouldRefuseRevision(repo, revised);
    }

    [Theory]
    [InlineData("cancelled")]
    [InlineData("given-to-another")]
    [InlineData("retitled-by-him")]
    public async Task A_changed_line_is_asked_the_same_questions_as_at_create(string since)
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        switch (since)
        {
            case "cancelled":
                task.Cancel(Owner, null, Now);
                break;
            case "given-to-another":
                task.Edit(Details("पाणी द्या", Other), Now);
                History(repo, task, "Reassigned", Owner, Now);
                break;
            default:
                History(repo, task, "Edited", Worker, Now);
                break;
        }

        await ShouldRefuseRevision(repo, LongerWater);
    }

    [Fact]
    public async Task A_line_he_adds_after_retitling_the_task_himself_is_refused()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        History(repo, task, "Edited", Worker, Now);

        await ShouldRefuseRevision(
            repo, """{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip","durationHours":2,"sourceText":"पाणी दिलं"},{"id":"ir-2","method":"Drip"}]}""");
    }

    [Fact]
    public async Task A_change_that_is_still_the_tasks_work_is_accepted_after_the_task_is_done()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        task.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [LogGuid], somethingLeft: false, Now);

        var result = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, LongerWater, null, Worker));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        repo.AuditEvents.Count(a => a.Action == AssignedTaskWork.OpenedAction).Should().Be(1, "no further kind was opened");
    }

    [Fact]
    public async Task Untouched_lines_stay_a_line_may_be_removed_and_a_kind_he_holds_may_change()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        const string made = """{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"}],"cropActivities":[{"id":"ca-1","title":"छाटणी"}]}""";
        const string heldKindChanged = """{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip"}],"cropActivities":[{"id":"ca-1","title":"खुरपणी"}]}""";
        const string removed = """{"schema":1,"cropActivities":[{"id":"ca-1","title":"खुरपणी"}]}""";
        (await Create(repo).HandleAsync(Command(made, task.Id))).IsSuccess.Should().BeTrue();
        task.Cancel(Owner, null, Now);

        var changed = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, heldKindChanged, null, Worker));
        changed.IsSuccess.Should().BeTrue(changed.IsFailure ? changed.Error.Code : "");
        var taken = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 2, removed, null, Worker));
        taken.IsSuccess.Should().BeTrue(taken.IsFailure ? taken.Error.Code : "");
    }

    // ── B004: one task, one record per plot ─────────────────────────────────────────────────────────

    [Fact]
    public async Task One_plot_of_a_task_takes_one_record()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();

        var second = await Create(repo).HandleAsync(Command(Water, task.Id, logId: SecondLog));

        second.IsFailure.Should().BeTrue();
        second.Error.Code.Should().Be("ShramSafal.WorkKind.Forbidden");
        repo.CapturedIrrigations.Should().ContainSingle();
    }

    [Fact]
    public async Task The_other_plot_of_a_task_takes_its_own_record_and_then_no_more()
    {
        var repo = Seeded();
        var task = SeedTask(repo, scope: PlannedWorkScope.MultiPlot, plots: [PlotA, PlotB]);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();

        var other = await Create(repo).HandleAsync(Command(Water, task.Id, plot: PlotB, cycle: CycleB, logId: SecondLog));
        other.IsSuccess.Should().BeTrue(other.IsFailure ? other.Error.Code : "");

        var third = await Create(repo).HandleAsync(Command(Water, task.Id, plot: PlotB, cycle: CycleB, logId: ThirdLog));
        third.IsFailure.Should().BeTrue();
        third.Error.Code.Should().Be("ShramSafal.WorkKind.Forbidden");
    }

    [Fact]
    public async Task A_plot_already_done_takes_no_opening_and_the_plot_still_pending_does()
    {
        var repo = Seeded();
        var task = SeedTask(repo, scope: PlannedWorkScope.MultiPlot, plots: [PlotA, PlotB]);
        task.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [], somethingLeft: true, Now);

        var done = await Create(repo).HandleAsync(Command(Water, task.Id));
        done.IsFailure.Should().BeTrue();
        done.Error.Code.Should().Be("ShramSafal.WorkKind.Forbidden");

        var pending = await Create(repo).HandleAsync(Command(Water, task.Id, plot: PlotB, cycle: CycleB, logId: SecondLog));
        pending.IsSuccess.Should().BeTrue(pending.IsFailure ? pending.Error.Code : "");
    }

    [Theory]
    [InlineData("2026-11-29T20:00:00Z", false)] // 30 November 01:30 in India: after the record's day
    [InlineData("2026-11-28T20:00:00Z", true)] // 29 November 01:30 in India: the record's day
    public async Task The_record_may_not_be_dated_before_the_farms_day_the_task_was_given(string givenAt, bool accepted)
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        History(repo, task, "Reassigned", Owner, DateTimeOffset.Parse(givenAt, CultureInfo.InvariantCulture).UtcDateTime);

        var result = await Create(repo).HandleAsync(Command(Water, task.Id));

        result.IsSuccess.Should().Be(accepted, result.IsFailure ? result.Error.Code : "accepted");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_resend_of_the_accepted_record_under_another_device_id_is_answered_as_saved(bool taskDone)
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        var command = Command(Water, task.Id);
        (await Create(repo).HandleAsync(command)).IsSuccess.Should().BeTrue();
        if (taskDone)
        {
            task.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [LogGuid], somethingLeft: false, Now);
        }

        var resent = await Create(repo).HandleAsync(command with { DeviceId = "device-new" });

        resent.IsSuccess.Should().BeTrue(resent.IsFailure ? resent.Error.Code : "");
        resent.Value!.Id.Should().Be(LogGuid);
        repo.AuditEvents.Count(a => a.Action == AssignedTaskWork.OpenedAction).Should().Be(1);
        repo.AuditEvents.Count(a => a.EntityId == LogGuid && a.Action == "Created").Should().Be(1, "nothing was written again");
        repo.CapturedIrrigations.Should().ContainSingle();
    }

    [Fact]
    public async Task A_record_that_is_gone_frees_the_task()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        repo.RemoveLog(LogGuid);

        var again = await Create(repo).HandleAsync(Command(Water, task.Id, logId: SecondLog));

        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Code : "");
    }

    // ── B005: who put it in his hands ───────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("he-took-it")]
    [InlineData("he-retitled-it")]
    [InlineData("he-retitled-it-and-another-edited-it-after")]
    [InlineData("he-decided-the-owners-message-that-changed-it")]
    [InlineData("given-by-someone-who-may-not-give-work")]
    [InlineData("given-by-someone-who-may-not-record-that-work")]
    [InlineData("nothing-says-who-gave-it")]
    public async Task Only_what_someone_else_with_the_right_handed_him_opens_anything(string how)
    {
        var repo = Seeded();
        var later = SeedAt.AddDays(1);
        PlannedWork task;
        switch (how)
        {
            case "he-took-it":
                task = SeedTask(repo);
                History(repo, task, "Reassigned", Worker, later);
                break;
            case "he-retitled-it":
                task = SeedTask(repo);
                History(repo, task, "Edited", Worker, later);
                break;
            case "he-retitled-it-and-another-edited-it-after":
                task = SeedTask(repo);
                History(repo, task, "Edited", Worker, later);
                History(repo, task, "Edited", Owner, later.AddHours(1));
                break;
            case "he-decided-the-owners-message-that-changed-it":
                task = SeedTask(repo);
                MessageDecision(repo, task, Worker, later);
                break;
            case "given-by-someone-who-may-not-give-work":
                task = SeedTask(repo, by: Other);
                break;
            case "given-by-someone-who-may-not-record-that-work":
                repo.SetPermissions(FarmGuid, Other, FarmPermission.AssignWork);
                repo.SetWorkKinds(FarmGuid, Other, WorkKinds.CropActivities);
                task = SeedTask(repo, by: Other);
                break;
            default:
                task = SeedTask(repo, history: false);
                break;
        }

        ShouldBeRefused(repo, await Create(repo).HandleAsync(Command(Water, task.Id)));
    }

    [Theory]
    [InlineData("he-made-it-and-the-owner-gave-it-back")]
    [InlineData("given-by-a-person-who-may-give-work")]
    [InlineData("he-only-answered-it")]
    [InlineData("the-owner-decided-the-owners-message-that-changed-it")]
    public async Task What_the_right_person_handed_him_opens_its_work(string how)
    {
        var repo = Seeded();
        var later = SeedAt.AddDays(1);
        PlannedWork task;
        switch (how)
        {
            case "he-made-it-and-the-owner-gave-it-back":
                task = SeedTask(repo, by: Worker);
                History(repo, task, "Reassigned", Owner, later);
                break;
            case "given-by-a-person-who-may-give-work":
                repo.SetPermissions(FarmGuid, Other, FarmPermission.AssignWork);
                task = SeedTask(repo, by: Other);
                break;
            case "he-only-answered-it":
                task = SeedTask(repo);
                History(repo, task, "Seen", Worker, later);
                History(repo, task, "Accepted", Worker, later.AddHours(1));
                break;
            default:
                task = SeedTask(repo);
                MessageDecision(repo, task, Owner, later);
                break;
        }

        var result = await Create(repo).HandleAsync(Command(Water, task.Id));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
    }

    [Fact]
    public async Task Through_the_real_planned_work_doors_a_task_he_takes_himself_opens_nothing_until_the_owner_gives_it()
    {
        var repo = Seeded();
        repo.SetPermissions(FarmGuid, Worker, FarmPermission.PlanWork | FarmPermission.AssignWork | FarmPermission.SeeAllTasks);
        var now = DateTime.UtcNow; // the history rows carry the server's real time
        var today = DateOnly.FromDateTime(now.AddHours(5.5));
        var clock = new FixedClock(now);
        var edit = new EditPlannedWorkHandler(repo, clock);
        var taskId = Guid.NewGuid();
        var made = await new CreatePlannedWorkHandler(repo, clock).HandleAsync(
            new CreatePlannedWorkCommand(taskId, FarmGuid, Details("पाणी द्या", null), null, null, new PlannedWorkCaller(Owner)));
        made.IsSuccess.Should().BeTrue(made.IsFailure ? made.Error.Code : "");
        var taken = await edit.HandleAsync(new EditPlannedWorkCommand(taskId, FarmGuid, Details("पाणी द्या", Worker), new PlannedWorkCaller(Worker)));
        taken.IsSuccess.Should().BeTrue(taken.IsFailure ? taken.Error.Code : "");

        ShouldBeRefused(repo, await Create(repo, now: now).HandleAsync(Command(Water, taskId, day: today)));

        (await edit.HandleAsync(new EditPlannedWorkCommand(taskId, FarmGuid, Details("पाणी द्या", Other), new PlannedWorkCaller(Owner)))).IsSuccess.Should().BeTrue();
        (await edit.HandleAsync(new EditPlannedWorkCommand(taskId, FarmGuid, Details("पाणी द्या", Worker), new PlannedWorkCaller(Owner)))).IsSuccess.Should().BeTrue();
        var given = await Create(repo, now: now).HandleAsync(Command(Water, taskId, day: today));
        given.IsSuccess.Should().BeTrue(given.IsFailure ? given.Error.Code : "");
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────────

    private static async Task ShouldRefuseRevision(InMemoryShramSafalRepository repo, string revised)
    {
        var result = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, revised, null, Worker));

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("ShramSafal.WorkKind.Forbidden");
        (await repo.GetDailyLogByIdAsync(LogGuid))!.ContentVersion.Should().Be(1);
    }

    private static PlannedWorkDetails Details(string title, Guid? assignee) =>
        new(title, PlannedWorkScope.Plot, [PlotA], null, null, null, assignee, null, null, null, null, null);

    private static void History(InMemoryShramSafalRepository repo, PlannedWork task, string step, Guid actor, DateTime at) =>
        Row(repo, RecordKinds.PlannedWork, task.Id, $"PlannedWork{step}", actor, new { PlannedWorkId = task.Id }, (Guid)task.FarmId, at);

    private static void MessageDecision(InMemoryShramSafalRepository repo, PlannedWork task, Guid actor, DateTime at) =>
        Row(repo, "ScheduleOwnerMessage", Guid.NewGuid(), "ScheduleOwnerMessageDecided", actor, new { jobId = task.Id }, (Guid)task.FarmId, at);

    private static void Row(
        InMemoryShramSafalRepository repo, string entity, Guid entityId, string action, Guid actor, object payload, Guid farm, DateTime at)
    {
        var row = AuditEventFactory.Create(
            entityType: entity,
            entityId: entityId,
            action: action,
            actorUserId: actor,
            actorRole: "unknown",
            payload: payload,
            farmId: farm,
            clientCommandId: null,
            appVersion: "1.0.18",
            deviceId: "seed",
            ipHash: "sha256:seed",
            sourceAiJobId: null);
        typeof(AuditEvent).GetProperty(nameof(AuditEvent.OccurredAtUtc))!.SetValue(row, at);
        repo.AddAuditEventAsync(row).GetAwaiter().GetResult();
    }
}
