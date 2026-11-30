// spec: plr-d10-redesign-real-integration-2026-10-25 (lane L2b server; in-app test of 30 Nov, fault 2c; CTO ruling; doctrine P3)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Schedules;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Planning;

/// <summary>
/// "उद्या नाही, परवा खत द्यायचं": the speaker's own spoken correction re-dates his own open reminder. Through the REAL create and
/// revise handlers, the REAL <see cref="ShramSafalRepository"/> and the REAL EF model, on EF Core's in-memory provider (no database
/// of any kind is opened). The same story on a real Postgres is
/// <c>PlannedWorkFromVoiceLogRealPostgresTests.A_spoken_correction_of_the_day_re_dates_his_own_open_reminder_with_one_audit_row_and_never_makes_a_second</c>.
/// </summary>
public sealed class SpokenReminderRedateInMemoryTests
{
    private static readonly Guid Owner = Guid.Parse("b6000000-0000-4000-8000-000000000001");
    private static readonly Guid Other = Guid.Parse("b6000000-0000-4000-8000-000000000002");
    private static readonly Guid FarmGuid = Guid.Parse("b6000000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotGuid = Guid.Parse("b6000000-0000-4000-8000-0000000000a2");
    private static readonly Guid CycleGuid = Guid.Parse("b6000000-0000-4000-8000-0000000000a3");
    private static readonly DateOnly LogDay = new(2026, 11, 29);
    private static readonly DateOnly Tomorrow = new(2026, 11, 30);
    private static readonly DateOnly DayAfter = new(2026, 12, 1);
    private static readonly DateTime Seeded = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private const string Khat = "खत देणे";

    // ── the ruling ───────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_same_words_under_a_new_item_id_and_another_day_re_date_the_one_task_and_write_one_audit_row()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("old-1", Khat, "उद्या")));
        var made = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        made.PlannedDate.Should().Be(Tomorrow, "control: उद्या from the log's day");
        var stampBefore = made.ModifiedAtUtc;

        await ReviseAsync(db, log, 1, Content(Item("new-1", Khat, "परवा")));

        var task = (await TasksAsync(db, log)).Should().ContainSingle("the same words are the same reminder, never a second one").Subject;
        task.Id.Should().Be(PlannedWorkIds.ForSpokenItem(log, "old-1"), "the task he already has keeps its id");
        (await db.PlannedWork.AsNoTracking().CountAsync()).Should().Be(1);
        task.PlannedDate.Should().Be(DayAfter, "परवा = the log's day + 2");
        task.Status.Should().Be(PlannedWorkStatus.Open);
        task.Title.Should().Be(Khat);
        task.CreatedByUserId.Should().Be(Owner);
        task.AssigneeUserId.Should().BeNull();
        task.Scope.Should().Be(PlannedWorkScope.Unspecified);
        task.LooseWhen.Should().BeNull();
        task.ModifiedAtUtc.Should().BeAfter(stampBefore, "every phone's cursor must pass the re-dated task");

        var audit = await AuditAsync(db, task.Id);
        audit.Select(a => a.Action).Should().BeEquivalentTo(["PlannedWorkCreatedFromVoice", "PlannedWorkRedatedFromVoice"]);
        var row = audit.Single(a => a.Action == "PlannedWorkRedatedFromVoice");
        row.Actor.Should().Be(Owner, "who");
        row.OccurredAtUtc.Should().BeOnOrAfter(stampBefore, "when");
        Field(row.Payload, "wasPlannedDate").Should().Be("2026-11-30");
        Field(row.Payload, "isPlannedDate").Should().Be("2026-12-01");
        Field(row.Payload, "step").Should().Be("RedatedFromVoice");
        Field(row.Payload, "status").Should().Be("Open");
        row.Payload.Should().NotContain("खत", "days only, never the words (D-31)");
    }

    [Fact]
    public async Task The_same_item_id_with_the_same_words_and_another_day_re_dates_it_too()
    {
        // The phone lane keeps the OLD item id when the words match: the correction then arrives under the task's own id.
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("t1", Khat, "उद्या")));

        await ReviseAsync(db, log, 1, Content(Item("t1", Khat, "परवा")));

        var task = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        task.PlannedDate.Should().Be(DayAfter);
        (await AuditAsync(db, task.Id)).Count(a => a.Action == "PlannedWorkRedatedFromVoice").Should().Be(1);
    }

    [Fact]
    public async Task Saying_it_again_changes_nothing_and_writes_no_second_audit_row()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("old-1", Khat, "उद्या")));
        await ReviseAsync(db, log, 1, Content(Item("new-1", Khat, "परवा")));
        var once = (await TasksAsync(db, log)).Single();

        await ReviseAsync(db, log, 2, Content(Item("new-2", Khat, "परवा")));

        var again = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        again.PlannedDate.Should().Be(DayAfter);
        again.ModifiedAtUtc.Should().Be(once.ModifiedAtUtc, "the same day is no change: the task is not touched");
        (await AuditAsync(db, again.Id)).Count(a => a.Action == "PlannedWorkRedatedFromVoice").Should().Be(1);
    }

    // ── what is left alone ───────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_same_day_or_no_clear_day_leaves_the_task_exactly_as_it_was()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("old-1", Khat, "उद्या")));
        var before = (await TasksAsync(db, log)).Single();

        await ReviseAsync(db, log, 1, Content(Item("new-1", Khat, "उद्या")));
        await ReviseAsync(db, log, 2, Content(Item("new-2", Khat, null)));
        await ReviseAsync(db, log, 3, Content(Item("new-3", Khat, "नंतर")));

        var after = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        after.PlannedDate.Should().Be(Tomorrow, "a correction that names no clear day never takes his day away");
        after.ModifiedAtUtc.Should().Be(before.ModifiedAtUtc);
        (await AuditAsync(db, after.Id)).Select(a => a.Action).Should().Equal("PlannedWorkCreatedFromVoice");
    }

    [Fact]
    public async Task A_done_task_and_a_cancelled_task_are_not_re_dated_and_no_second_task_is_made()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("d", Khat, "उद्या"), Item("c", "औषध घ्यायचं", "उद्या")));
        var now = DateTime.UtcNow;
        var done = await db.PlannedWork.SingleAsync(w => w.Id == PlannedWorkIds.ForSpokenItem(log, "d"));
        done.Complete(Owner, [], new Dictionary<Guid, IReadOnlyList<Guid>>(), [], somethingLeft: false, now).Should().Be(PlannedWorkStep.Applied);
        var cancelled = await db.PlannedWork.SingleAsync(w => w.Id == PlannedWorkIds.ForSpokenItem(log, "c"));
        cancelled.Cancel(Owner, null, now).Should().Be(PlannedWorkStep.Applied);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var before = (await TasksAsync(db, log)).ToDictionary(t => t.Id, t => (t.Status, t.PlannedDate, t.ModifiedAtUtc));

        await ReviseAsync(db, log, 1, Content(Item("d2", Khat, "परवा"), Item("c2", "औषध घ्यायचं", "परवा")));

        var after = await TasksAsync(db, log);
        after.Should().HaveCount(2, "never a second task for the same words");
        after.ToDictionary(t => t.Id, t => (t.Status, t.PlannedDate, t.ModifiedAtUtc)).Should().BeEquivalentTo(before);
        after.Single(t => t.Title == Khat).Status.Should().Be(PlannedWorkStatus.Done);
        after.Single(t => t.Title == "औषध घ्यायचं").Status.Should().Be(PlannedWorkStatus.Cancelled);
        after.Should().OnlyContain(t => t.PlannedDate == Tomorrow);
        (await db.AuditEvents.AsNoTracking().CountAsync(a => a.Action == "PlannedWorkRedatedFromVoice")).Should().Be(0);
    }

    [Fact]
    public async Task Someone_elses_reminder_is_not_re_dated_by_another_persons_correction()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("old-1", Khat, "उद्या")));
        var before = (await TasksAsync(db, log)).Single();

        // A later version of the SAME log written by ANOTHER person, staged through the one place both paths use.
        var repo = new ShramSafalRepository(db);
        var record = (await repo.GetDailyLogByIdAsync(log))!;
        // The version before is given, and THIS version does change the item's day: only the ownership rule can hold it back.
        using (var before0 = JsonDocument.Parse(Content(Item("old-1", Khat, "उद्या"))))
        using (var content = JsonDocument.Parse(Content(Item("new-1", Khat, "परवा"))))
        {
            await SpokenReminders.StageFromContentAsync(
                repo, record, content.RootElement, isRevision: true, DateTime.UtcNow,
                new ContentAuditStamp(Other, "SecondaryOwner", "cmd-other", "1.0.18", "device-other", "iphash"), CancellationToken.None,
                before0.RootElement);
        }

        await repo.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var after = (await TasksAsync(db, log)).Should().ContainSingle("and it is still never doubled").Subject;
        after.PlannedDate.Should().Be(Tomorrow, "the reminder is its maker's: only his own correction moves it");
        after.ModifiedAtUtc.Should().Be(before.ModifiedAtUtc);
        (await db.AuditEvents.AsNoTracking().CountAsync(a => a.Action == "PlannedWorkRedatedFromVoice")).Should().Be(0);
    }

    [Fact]
    public async Task A_reworded_item_keeps_its_task_as_it_was()
    {
        // Unchanged rule (P3): other words are not "the same reminder said for another day"; he edits or cancels that one himself.
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("t1", Khat, "उद्या")));

        await ReviseAsync(db, log, 1, Content(Item("t1", "खत आणायचं", "परवा")));

        var task = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        task.Title.Should().Be(Khat);
        task.PlannedDate.Should().Be(Tomorrow);
    }

    [Fact]
    public async Task Two_reminders_with_the_same_words_on_two_days_each_stay_on_their_own_day_under_fresh_ids()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("a", Khat, "उद्या"), Item("b", Khat, "परवा")));
        var before = (await TasksAsync(db, log)).ToDictionary(t => t.Id, t => (t.PlannedDate, t.ModifiedAtUtc));
        before.Values.Select(v => v.PlannedDate).Should().BeEquivalentTo(new DateOnly?[] { Tomorrow, DayAfter });

        await ReviseAsync(db, log, 1, Content(Item("a2", Khat, "उद्या"), Item("b2", Khat, "परवा")));

        (await TasksAsync(db, log)).ToDictionary(t => t.Id, t => (t.PlannedDate, t.ModifiedAtUtc)).Should().BeEquivalentTo(before,
            "each item is the task already on its day; neither is moved onto the other's");
        (await db.AuditEvents.AsNoTracking().CountAsync(a => a.Action == "PlannedWorkRedatedFromVoice")).Should().Be(0);
    }

    // ── round 2, review H1: only when THIS revision changed that item's day ───────────────────────────

    [Theory]
    [InlineData("t1")]    // the phone kept the item's id
    [InlineData("new-1")] // the phone's correction flow minted a fresh id for the same words
    public async Task A_day_he_chose_in_the_planner_survives_a_later_correction_of_something_else(string itemIdInTheRevision)
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("t1", Khat, "उद्या")));
        var taskId = PlannedWorkIds.ForSpokenItem(log, "t1");
        await PlannerMovesAsync(db, taskId, Friday);
        var moved = (await TasksAsync(db, log)).Single();
        moved.PlannedDate.Should().Be(Friday, "control: the planner's day is stored");

        // He corrects the spray product: the reminder's item says exactly what it said before ("उद्या").
        await ReviseAsync(db, log, 1, ContentSaying("आज मॅन्कोझेब मारलं, उद्या खत द्यायचं", Item(itemIdInTheRevision, Khat, "उद्या")));

        var after = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        after.PlannedDate.Should().Be(Friday, "the item's day did not change in this version: his own planner day stays");
        after.ModifiedAtUtc.Should().Be(moved.ModifiedAtUtc, "the task is not touched at all");
        (await db.AuditEvents.AsNoTracking().CountAsync(a => a.Action == "PlannedWorkRedatedFromVoice")).Should().Be(0,
            "no row may claim he re-dated it by voice");
    }

    [Fact]
    public async Task A_spoken_re_date_then_a_planner_re_date_then_an_unrelated_correction_keeps_the_planners_day()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("old-1", Khat, "उद्या")));
        var taskId = PlannedWorkIds.ForSpokenItem(log, "old-1");
        await ReviseAsync(db, log, 1, Content(Item("new-1", Khat, "परवा")));
        (await TasksAsync(db, log)).Single().PlannedDate.Should().Be(DayAfter, "control: the spoken re-date happened");
        await PlannerMovesAsync(db, taskId, Friday);
        var moved = (await TasksAsync(db, log)).Single();

        // An unrelated correction; the item still says "परवा", under yet another fresh id.
        await ReviseAsync(db, log, 2, ContentSaying("आज मॅन्कोझेब मारलं, परवा खत द्यायचं", Item("new-2", Khat, "परवा")));

        var after = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        after.PlannedDate.Should().Be(Friday);
        after.ModifiedAtUtc.Should().Be(moved.ModifiedAtUtc);
        (await AuditAsync(db, taskId)).Count(a => a.Action == "PlannedWorkRedatedFromVoice").Should().Be(1, "only the one real spoken re-date");
    }

    [Fact]
    public async Task After_a_planner_re_date_a_correction_that_does_change_the_day_still_re_dates()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("t1", Khat, "उद्या")));
        var taskId = PlannedWorkIds.ForSpokenItem(log, "t1");
        await PlannerMovesAsync(db, taskId, Friday);

        await ReviseAsync(db, log, 1, Content(Item("new-1", Khat, "परवा")));

        var after = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        after.PlannedDate.Should().Be(DayAfter, "this version changed the item's day: the latest thing he said wins");
        var row = (await AuditAsync(db, taskId)).Single(a => a.Action == "PlannedWorkRedatedFromVoice");
        Field(row.Payload, "wasPlannedDate").Should().Be("2026-12-04", "the history keeps the planner's day it replaced");
        Field(row.Payload, "isPlannedDate").Should().Be("2026-12-01");
    }

    [Fact]
    public async Task Moving_the_log_to_another_day_never_re_dates_its_reminders()
    {
        await using var db = await SeededAsync();
        var log = await CreateAsync(db, Content(Item("t1", Khat, "उद्या")));
        var before = (await TasksAsync(db, log)).Single();
        before.PlannedDate.Should().Be(Tomorrow);

        var repo = new ShramSafalRepository(db);
        var record = (await repo.GetDailyLogForChangeAsync(log))!;
        record.MoveTo(record.Scope, record.PlotIds.ToList(), record.PlotId, record.CropCycleId, LogDay.AddDays(-3), DateTime.UtcNow);
        await repo.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var movedRecord = (await new ShramSafalRepository(db).GetDailyLogByIdAsync(log))!;
        movedRecord.LogDate.Should().Be(LogDay.AddDays(-3), "control: the log is on another day now, so \"उद्या\" resolves to another day");

        await ReviseAsync(db, log, movedRecord.ContentVersion, ContentSaying("आज मॅन्कोझेब मारलं, उद्या खत द्यायचं", Item("t1", Khat, "उद्या")));

        var after = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        after.PlannedDate.Should().Be(Tomorrow, "the item says what it said before: the reminder stays where it was");
        after.ModifiedAtUtc.Should().Be(before.ModifiedAtUtc);
        (await db.AuditEvents.AsNoTracking().CountAsync(a => a.Action == "PlannedWorkRedatedFromVoice")).Should().Be(0);
    }

    // ── round 2, review M2: a planner edit landing at the same moment never breaks his correction ──────

    [Fact]
    public async Task A_planner_edit_that_wins_the_race_for_the_task_leaves_the_correction_saved_and_the_re_date_skipped()
    {
        var name = $"spoken-reminder-race-{Guid.NewGuid()}";
        var root = new InMemoryDatabaseRoot();
        var race = new PlannerWinsTheRaceOnce(() => NewContext(name, root), Friday);
        await using var db = await SeededAsync(name, root, race);
        var log = await CreateAsync(db, Content(Item("old-1", Khat, "उद्या")));
        var taskId = PlannedWorkIds.ForSpokenItem(log, "old-1");
        race.Fired.Should().BeFalse("control: nothing raced the create");

        // His correction would re-date the task; at the moment of its save the planner's edit of the same task is saved first.
        await ReviseAsync(db, log, 1, Content(Item("new-1", Khat, "परवा")));

        race.Fired.Should().BeTrue("control: the save really met a concurrency conflict on the task");
        var versions = await new ShramSafalRepository(db).GetDailyLogContentVersionsAsync(log);
        versions.Should().HaveCount(2, "the correction itself is saved");
        versions.Last().DocumentJson.Should().Contain("new-1");
        var task = (await TasksAsync(db, log)).Should().ContainSingle().Subject;
        task.Id.Should().Be(taskId);
        task.PlannedDate.Should().Be(Friday, "the planner's edit won; the spoken re-date was skipped, not forced over it");
        (await db.AuditEvents.AsNoTracking().CountAsync(a => a.Action == "PlannedWorkRedatedFromVoice")).Should().Be(0,
            "a re-date that did not happen is not claimed in the ledger");
        (await db.AuditEvents.AsNoTracking().CountAsync(a => a.EntityId == log && a.Action == "ContentRevised")).Should().Be(1);
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────────────

    private static readonly DateOnly Friday = new(2026, 12, 4);

    /// <summary>The planner's own edit of the day (the record's <see cref="PlannedWork.Edit"/>, as the edit door calls it).</summary>
    private static async Task PlannerMovesAsync(ShramSafalDbContext db, Guid taskId, DateOnly day)
    {
        var task = await db.PlannedWork.Include(w => w.Plots).SingleAsync(w => w.Id == taskId);
        task.Edit(
            new PlannedWorkDetails(task.Title, task.Scope, [], day, null, null, null, null, null, null, null, null),
            DateTime.UtcNow).Should().Be(PlannedWorkStep.Applied);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
    }

    /// <summary>
    /// Stands in for Postgres' row version (<c>xmin</c>), which the in-memory provider does not have: at the first save that
    /// carries a changed task, another unit of work saves the planner's edit of that task, and this save is told it lost.
    /// </summary>
    private sealed class PlannerWinsTheRaceOnce(Func<ShramSafalDbContext> another, DateOnly day) : SaveChangesInterceptor
    {
        public bool Fired { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            var changed = eventData.Context!.ChangeTracker.Entries<PlannedWork>().FirstOrDefault(e => e.State == EntityState.Modified);
            if (Fired || changed is null)
            {
                return result;
            }

            Fired = true;
            await using (var rival = another())
            {
                await PlannerMovesAsync(rival, changed.Entity.Id, day);
            }

#pragma warning disable EF1001 // the entry of the row that lost, exactly as the provider reports it
            throw new DbUpdateConcurrencyException("simulated: the planner's edit of this task was saved first", [changed.GetInfrastructure()]);
#pragma warning restore EF1001
        }
    }

    private static string ContentSaying(string said, params string[] planned) =>
        "{\"schema\":1,\"fullTranscript\":\"" + said + "\",\"plannedTasks\":[" + string.Join(',', planned) + "]}";

    private static string Item(string id, string title, string? dueHint) => JsonSerializer.Serialize(new Dictionary<string, object?>
    {
        ["id"] = id,
        ["title"] = title,
        ["dueHint"] = dueHint,
        ["status"] = "pending",
        ["priority"] = "normal",
        ["sourceType"] = "ai_extracted",
        ["plotId"] = "FARM_GLOBAL",
        ["cropId"] = "FARM_GLOBAL",
        ["createdAt"] = "2026-11-29T05:00:00.000Z",
    });

    private static string Content(params string[] planned) =>
        "{\"schema\":1,\"fullTranscript\":\"उद्या नाही, परवा खत द्यायचं\",\"plannedTasks\":[" + string.Join(',', planned) + "]}";

    private static async Task<Guid> CreateAsync(ShramSafalDbContext db, string content)
    {
        var logId = Guid.NewGuid();
        var created = await CreateHandler(db).HandleAsync(new CreateDailyLogCommand(
            FarmId: FarmGuid,
            PlotId: PlotGuid,
            CropCycleId: CycleGuid,
            RequestedByUserId: Owner,
            OperatorUserId: Owner,
            LogDate: LogDay,
            Location: null,
            DeviceId: "device-l2b",
            ClientRequestId: $"req-{Guid.NewGuid():N}",
            DailyLogId: logId,
            ActorRole: "PrimaryOwner",
            SourceAiJobId: null,
            ClientAppVersion: "1.0.18",
            ContentJson: content));
        created.IsSuccess.Should().BeTrue(created.IsSuccess ? "" : $"{created.Error.Code}: {created.Error.Description}");
        db.ChangeTracker.Clear();
        return logId;
    }

    private static async Task ReviseAsync(ShramSafalDbContext db, Guid logId, int baseVersion, string content)
    {
        var revised = await ReviseHandler(db).HandleAsync(
            new ReviseLogContentCommand(logId, BaseVersion: baseVersion, ContentJson: content, Reason: null, ActorUserId: Owner));
        revised.IsSuccess.Should().BeTrue(revised.IsSuccess ? "" : $"{revised.Error.Code}: {revised.Error.Description}");
        db.ChangeTracker.Clear();
    }

    private static Task<List<PlannedWork>> TasksAsync(ShramSafalDbContext db, Guid logId) =>
        db.PlannedWork.AsNoTracking().Where(w => w.SourceDailyLogId == logId).OrderBy(w => w.CreatedAtUtc).ToListAsync();

    private static async Task<List<(string Action, Guid Actor, string Payload, DateTime OccurredAtUtc)>> AuditAsync(ShramSafalDbContext db, Guid taskId) =>
        (await db.AuditEvents.AsNoTracking().Where(a => a.EntityType == "PlannedWork" && a.EntityId == taskId).ToListAsync())
            .Select(a => (a.Action, a.ActorUserId.Value, a.Payload, a.OccurredAtUtc))
            .ToList();

    private static string? Field(string payload, string name)
    {
        using var parsed = JsonDocument.Parse(payload);
        return parsed.RootElement.EnumerateObject()
            .Where(p => p.Name.Equals(name, StringComparison.OrdinalIgnoreCase) && p.Value.ValueKind == JsonValueKind.String)
            .Select(p => p.Value.GetString())
            .SingleOrDefault();
    }

    private static ShramSafalDbContext NewContext(string name, InMemoryDatabaseRoot root, params IInterceptor[] interceptors)
    {
        var options = new DbContextOptionsBuilder<ShramSafalDbContext>().UseInMemoryDatabase(name, root);
        if (interceptors.Length > 0)
        {
            options.AddInterceptors(interceptors);
        }

        return new ShramSafalDbContext(options.Options);
    }

    private static async Task<ShramSafalDbContext> SeededAsync(string? name = null, InMemoryDatabaseRoot? root = null, params IInterceptor[] interceptors)
    {
        var db = NewContext(name ?? $"spoken-reminder-redate-{Guid.NewGuid()}", root ?? new InMemoryDatabaseRoot(), interceptors);
        db.Add(Farm.Create(FarmGuid, "Patil Farm", Owner, Seeded));
        db.Add(FarmMembership.Create(Guid.NewGuid(), new FarmId(FarmGuid), new UserId(Owner), AppRole.PrimaryOwner, Seeded));
        db.Add(Plot.Create(PlotGuid, FarmGuid, "द्राक्ष 1", 1.0m, Seeded));
        db.Add(CropCycle.Create(CycleGuid, new FarmId(FarmGuid), PlotGuid, "Grapes", "Vegetative", new DateOnly(2026, 1, 1), null, Seeded));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private static CreateDailyLogHandler CreateHandler(ShramSafalDbContext db)
    {
        var repo = new ShramSafalRepository(db);
        return new CreateDailyLogHandler(
            repo,
            new GuidIdGenerator(),
            new SystemClock(),
            new AllowAll(),
            new NoAnalytics(),
            new NoJobs(),
            NullLogger<CreateDailyLogHandler>.Instance,
            new LedgerDerivationService(repo),
            new DailyRichnessDerivationService(repo, new NoJobs(), new GuidIdGenerator(), new SystemClock()),
            dbContext: db);
    }

    private static ReviseLogContentHandler ReviseHandler(ShramSafalDbContext db)
    {
        var repo = new ShramSafalRepository(db);
        return new ReviseLogContentHandler(
            repo,
            new GuidIdGenerator(),
            new SystemClock(),
            new AllowAll(),
            new Unscheduled(),
            NullLogger<ReviseLogContentHandler>.Instance,
            new DailyRichnessDerivationService(repo, new NoJobs(), new GuidIdGenerator(), new SystemClock()),
            logVerificationChanged: null,
            ledgerDerivation: new LedgerDerivationService(repo));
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

    private sealed class NoJobs : IAiJobRepository
    {
        public Task<AiJob?> GetByIdAsync(Guid jobId, CancellationToken ct = default) => Task.FromResult<AiJob?>(null);
        public Task<AiJob?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default) => Task.FromResult<AiJob?>(null);
        public Task AddAsync(AiJob job, CancellationToken ct = default) => Task.CompletedTask;
        public Task UpdateAsync(AiJob job, CancellationToken ct = default) => Task.CompletedTask;
        public Task<AiProviderConfig> GetProviderConfigAsync(CancellationToken ct = default) => Task.FromResult(AiProviderConfig.CreateDefault());
        public Task SaveProviderConfigAsync(AiProviderConfig config, CancellationToken ct = default) => Task.CompletedTask;
        public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;
        public Task<List<AiJob>> GetRecentJobsAsync(int limit, AiOperationType? operationType, CancellationToken ct = default) => Task.FromResult(new List<AiJob>());
        public Task<Dictionary<AiProviderType, int>> GetSuccessCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
        public Task<Dictionary<AiProviderType, int>> GetFailureCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
    }
}
