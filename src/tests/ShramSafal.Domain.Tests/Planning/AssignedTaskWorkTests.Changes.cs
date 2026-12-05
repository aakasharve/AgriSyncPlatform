// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9; fix round 2, B009, B010, B012; doctrine P1, P3, P8, P9)
using System.Text.Json;
using FluentAssertions;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Application.UseCases.Planning.PlannedWork;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.RecordPrivacy;
using ShramSafal.Domain.Tests.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Planning;

/// <summary>
/// What happens to a task or a record afterwards. A reopen by someone who may hand the work over is a fresh handing (B009);
/// only a change of who, what or where counts against an opening (B010); the later-edit questions are for the person the task
/// was given to, and every other editor is treated as before there were openings (B012).
/// </summary>
public sealed partial class AssignedTaskWorkTests
{
    private const string Refused = "ShramSafal.WorkKind.Forbidden";

    // ── B009: reopen ────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_owners_reopen_hands_it_over_afresh_for_one_new_record_dated_no_earlier()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        task.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [LogGuid], somethingLeft: false, Now);
        var now = DateTime.UtcNow; // the history rows carry the server's real time
        var today = DateOnly.FromDateTime(now.AddHours(5.5));
        var reopened = await new ReopenPlannedWorkHandler(repo, new FixedClock(now)).HandleAsync(
            new ReopenPlannedWorkCommand(task.Id, FarmGuid, "पुन्हा करा", new PlannedWorkCaller(Owner)));
        reopened.IsSuccess.Should().BeTrue(reopened.IsFailure ? reopened.Error.Code : "");

        var dayBefore = await Create(repo, now: now).HandleAsync(Command(Water, task.Id, logId: SecondLog, day: today.AddDays(-1)));
        dayBefore.IsFailure.Should().BeTrue("the new record may not be dated before the reopen");
        dayBefore.Error.Code.Should().Be(Refused);

        var second = await Create(repo, now: now).HandleAsync(Command(Water, task.Id, logId: SecondLog, day: today));
        second.IsSuccess.Should().BeTrue(second.IsFailure ? second.Error.Code : "");

        var third = await Create(repo, now: now).HandleAsync(Command(Water, task.Id, logId: ThirdLog, day: today));
        third.IsFailure.Should().BeTrue("the reopen opens one new record, not any number");
        third.Error.Code.Should().Be(Refused);

        var log = (await repo.GetDailyLogByIdAsync(SecondLog))!;
        ((await AssignedTaskWork.RefuseMoveAsync(repo, log, Worker, DailyLogScope.Plot, [PlotA], today.AddDays(-1), now))?.Code).Should().Be(Refused, "nor may a move date it before the reopen");
    }

    // ── B015: an old record gains no plot after a reopen ───────────────────────────────────────────

    [Fact]
    public async Task A_record_opened_before_a_reopen_gains_no_plot_through_the_task()
    {
        var repo = Seeded();
        var task = SeedTask(repo, scope: PlannedWorkScope.MultiPlot, plots: [PlotA, PlotB]);
        (await Create(repo).HandleAsync(Command(Water, task.Id, plot: PlotB, cycle: CycleB))).IsSuccess.Should().BeTrue();
        await CompleteAndReopen(repo, task, LogGuid);
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now.AddHours(5.5));
        var old = (await repo.GetDailyLogByIdAsync(LogGuid))!;

        foreach (var (scope, plots) in new[]
                 {
                     (DailyLogScope.Plot, new[] { PlotA }), (DailyLogScope.MultiPlot, new[] { PlotA, PlotB }),
                     (DailyLogScope.Farm, Array.Empty<Guid>()),
                 })
        {
            ((await AssignedTaskWork.RefuseMoveAsync(repo, old, Worker, scope, plots, today, now))?.Code).Should().Be(Refused);
        }

        (await AssignedTaskWork.RefuseMoveAsync(repo, old, Worker, DailyLogScope.Plot, [PlotB], today, now))
            .Should().BeNull("its day may still change on the plot it holds");
        var fresh = await Create(repo, now: now).HandleAsync(Command(Water, task.Id, logId: SecondLog, day: today));
        fresh.IsSuccess.Should().BeTrue(fresh.IsFailure ? fresh.Error.Code : "");
    }

    [Fact]
    public async Task A_record_opened_after_the_reopen_may_still_gain_a_waiting_plot()
    {
        var repo = Seeded();
        var task = SeedTask(repo, scope: PlannedWorkScope.MultiPlot, plots: [PlotA, PlotB]);
        (await Create(repo).HandleAsync(Command(Water, task.Id, plot: PlotB, cycle: CycleB))).IsSuccess.Should().BeTrue();
        await CompleteAndReopen(repo, task, LogGuid);
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now.AddHours(5.5));
        (await Create(repo, now: now).HandleAsync(Command(Water, task.Id, logId: SecondLog, day: today))).IsSuccess.Should().BeTrue();
        var fresh = (await repo.GetDailyLogByIdAsync(SecondLog))!;

        (await AssignedTaskWork.RefuseMoveAsync(repo, fresh, Worker, DailyLogScope.MultiPlot, [PlotA, PlotB], today, now))
            .Should().BeNull("the old record no longer counts and this one was opened after the reopen");
    }

    // ── B016: a reopen raises no floor under an old record ─────────────────────────────────────────

    [Fact]
    public async Task A_reopen_does_not_raise_the_floor_of_a_record_opened_before_it()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
        History(repo, task, "Reassigned", Owner, DateTime.UtcNow.AddDays(-10));
        (await Create(repo, now: DateTime.UtcNow).HandleAsync(Command(Water, task.Id, day: today.AddDays(-3))))
            .IsSuccess.Should().BeTrue();
        await CompleteAndReopen(repo, task, LogGuid);
        var old = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        var now = DateTime.UtcNow;

        (await AssignedTaskWork.RefuseMoveAsync(repo, old, Worker, DailyLogScope.Plot, [PlotA], today.AddDays(-8), now))
            .Should().BeNull("it was opened under the handing of ten days ago");
        ((await AssignedTaskWork.RefuseMoveAsync(repo, old, Worker, DailyLogScope.Plot, [PlotA], today.AddDays(-12), now))?.Code).Should().Be(Refused, "the floor of that handing still holds");
    }

    [Fact]
    public async Task A_record_opened_under_a_reopen_keeps_that_reopens_floor_after_the_next_one()
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
        History(repo, task, "Reopened", Owner, DateTime.UtcNow.AddDays(-5));
        (await Create(repo, now: DateTime.UtcNow).HandleAsync(Command(Water, task.Id, day: today.AddDays(-2))))
            .IsSuccess.Should().BeTrue();
        await CompleteAndReopen(repo, task, LogGuid);
        var old = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        var now = DateTime.UtcNow;

        (await AssignedTaskWork.RefuseMoveAsync(repo, old, Worker, DailyLogScope.Plot, [PlotA], today.AddDays(-4), now))
            .Should().BeNull();
        ((await AssignedTaskWork.RefuseMoveAsync(repo, old, Worker, DailyLogScope.Plot, [PlotA], today.AddDays(-7), now))?.Code).Should().Be(Refused, "before the reopen it was opened under");
    }

    /// <summary>The record completes the whole task, then the owner reopens it through the real door.</summary>
    private static async Task CompleteAndReopen(InMemoryShramSafalRepository repo, PlannedWork task, Guid logId)
    {
        task.Complete(Worker, task.LivePlots.Select(p => p.PlotId).ToList(), new Dictionary<Guid, IReadOnlyList<Guid>>(), [logId], somethingLeft: false, Now);
        var reopened = await new ReopenPlannedWorkHandler(repo, new FixedClock(DateTime.UtcNow)).HandleAsync(
            new ReopenPlannedWorkCommand(task.Id, FarmGuid, "पुन्हा करा", new PlannedWorkCaller(Owner)));
        reopened.IsSuccess.Should().BeTrue(reopened.IsFailure ? reopened.Error.Code : "");
    }

    [Theory]
    [InlineData("the-assignee-himself")]
    [InlineData("someone-who-may-not-give-work")]
    [InlineData("someone-who-may-not-record-that-work")]
    [InlineData("the-owner-after-the-assignee-reworded-it")]
    public async Task A_reopen_that_hands_nothing_over_opens_nothing(string how)
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();
        task.Complete(Worker, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>>(), [LogGuid], somethingLeft: false, Now);
        task.Reopen("पुन्हा करा", Now);
        var actor = how switch
        {
            "the-assignee-himself" => Worker,
            "the-owner-after-the-assignee-reworded-it" => Owner,
            _ => Other,
        };
        if (how == "someone-who-may-not-record-that-work")
        {
            repo.SetPermissions(FarmGuid, Other, FarmPermission.AssignWork);
            repo.SetWorkKinds(FarmGuid, Other, WorkKinds.CropActivities);
        }

        if (how == "the-owner-after-the-assignee-reworded-it")
        {
            History(repo, task, "Edited", Worker, SeedAt.AddDays(1));
        }

        History(repo, task, "Reopened", actor, DateTime.UtcNow);
        var now = DateTime.UtcNow;

        var second = await Create(repo, now: now)
            .HandleAsync(Command(Water, task.Id, logId: SecondLog, day: DateOnly.FromDateTime(now.AddHours(5.5))));

        second.IsFailure.Should().BeTrue();
        second.Error.Code.Should().Be(Refused);
    }

    // ── B010: only who, what and where ──────────────────────────────────────────────────────────────

    [Fact]
    public async Task Through_the_real_doors_a_change_of_only_the_day_or_the_note_leaves_the_opening()
    {
        var repo = Seeded();
        repo.SetPermissions(FarmGuid, Worker, FarmPermission.PlanWork | FarmPermission.AssignWork | FarmPermission.SeeAllTasks);
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now.AddHours(5.5));
        var clock = new FixedClock(now);
        var edit = new EditPlannedWorkHandler(repo, clock);
        var taskId = Guid.NewGuid();
        var made = await new CreatePlannedWorkHandler(repo, clock).HandleAsync(
            new CreatePlannedWorkCommand(taskId, FarmGuid, Details("पाणी द्या", Worker), null, null, new PlannedWorkCaller(Owner)));
        made.IsSuccess.Should().BeTrue(made.IsFailure ? made.Error.Code : "");

        var noted = Details("पाणी द्या", Worker) with { Note = "सकाळी" };
        (await edit.HandleAsync(new EditPlannedWorkCommand(taskId, FarmGuid, noted, new PlannedWorkCaller(Worker)))).IsSuccess.Should().BeTrue();
        ChangedFieldsOfLastEdit(repo).Should().Equal("note");
        var redated = noted with { PlannedDate = today.AddDays(1) };
        (await edit.HandleAsync(new EditPlannedWorkCommand(taskId, FarmGuid, redated, new PlannedWorkCaller(Worker)))).IsSuccess.Should().BeTrue();
        ChangedFieldsOfLastEdit(repo).Should().Equal("plannedDate");

        var result = await Create(repo, now: now).HandleAsync(Command(Water, taskId, day: today));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
    }

    [Fact]
    public async Task Through_the_real_doors_the_history_names_a_new_title_and_a_new_place()
    {
        var repo = Seeded();
        var clock = new FixedClock(DateTime.UtcNow);
        var edit = new EditPlannedWorkHandler(repo, clock);
        var taskId = Guid.NewGuid();
        (await new CreatePlannedWorkHandler(repo, clock).HandleAsync(
            new CreatePlannedWorkCommand(taskId, FarmGuid, Details("पाणी द्या", Worker), null, null, new PlannedWorkCaller(Owner)))).IsSuccess.Should().BeTrue();

        var changed = Details("पाणी सोडा", Worker) with { Scope = PlannedWorkScope.MultiPlot, PlotIds = [PlotA, PlotB] };
        (await edit.HandleAsync(new EditPlannedWorkCommand(taskId, FarmGuid, changed, new PlannedWorkCaller(Owner)))).IsSuccess.Should().BeTrue();

        ChangedFieldsOfLastEdit(repo).Should().Equal("title", "scope", "plotIds");
    }

    [Theory]
    [InlineData("plannedDate,looseWhen,plannedTime", true)]
    [InlineData("note,quantityText,crewText,expectedHeadcount,payMode", true)]
    [InlineData("title", false)]
    [InlineData("note,plotIds", false)]
    [InlineData("scope", false)]
    [InlineData("assigneeUserId", false)]
    public async Task His_own_edit_counts_only_when_it_touched_who_what_or_where(string changed, bool stillOpens)
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        Row(repo, RecordKinds.PlannedWork, task.Id, "PlannedWorkEdited", Worker,
            new { PlannedWorkId = task.Id, ChangedFields = changed.Split(',') }, FarmGuid, SeedAt.AddDays(1));

        var result = await Create(repo).HandleAsync(Command(Water, task.Id));

        result.IsSuccess.Should().Be(stillOpens, result.IsFailure ? result.Error.Code : "");
    }

    [Theory]
    [InlineData("quantityText", true)]
    [InlineData("", true)]
    [InlineData("title,quantityText", false)]
    public async Task An_owners_message_he_decided_counts_only_when_it_reworded_the_job(string changed, bool stillOpens)
    {
        var repo = Seeded();
        var task = SeedTask(repo);
        Row(repo, "ScheduleOwnerMessage", Guid.NewGuid(), "ScheduleOwnerMessageDecided", Worker,
            new { jobId = task.Id, jobChangedFields = changed.Split(',', StringSplitOptions.RemoveEmptyEntries) }, FarmGuid, SeedAt.AddDays(1));

        var result = await Create(repo).HandleAsync(Command(Water, task.Id));

        result.IsSuccess.Should().Be(stillOpens, result.IsFailure ? result.Error.Code : "");
    }

    // ── B012: whose later edit is asked ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task Another_limited_editor_is_treated_as_before_there_were_openings()
    {
        var repo = Seeded();
        repo.SetWorkKinds(FarmGuid, Other, WorkKinds.CropActivities);
        repo.SetLabourGrant(FarmGuid, Other); // he may edit records others made
        var task = SeedTask(repo);
        (await Create(repo).HandleAsync(Command(Water, task.Id))).IsSuccess.Should().BeTrue();

        var corrected = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, LongerWater, null, Other));

        corrected.IsSuccess.Should().BeTrue("changing a line the record already holds was always allowed: " + (corrected.IsFailure ? corrected.Error.Code : ""));
        const string oneMore = """{"schema":1,"irrigation":[{"id":"ir-1","method":"Drip","durationHours":5,"sourceText":"पाणी दिलं"},{"id":"ir-2","method":"Drip","durationHours":1}]}""";
        var added = await Revise(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 2, oneMore, null, Other));
        added.IsFailure.Should().BeTrue("a NEW line of a kind he does not hold was always refused");
        added.Error.Code.Should().Be(Refused);
    }

    private static List<string?> ChangedFieldsOfLastEdit(InMemoryShramSafalRepository repo)
    {
        using var payload = JsonDocument.Parse(repo.AuditEvents.Last(a => a.Action == "PlannedWorkEdited").Payload);
        return payload.RootElement.GetProperty("changedFields").EnumerateArray().Select(f => f.GetString()).ToList();
    }
}
