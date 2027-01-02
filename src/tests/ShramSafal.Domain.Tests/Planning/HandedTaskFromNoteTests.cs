// spec: r18-build-plan-2026-12-31 (F9 "the work given to him, marked done from his note"; doctrine P3, P4, P6)
// The server's side of F9 on an in-memory repository (no database): one clear match is marked done BY THE SPEAKER, linked to his
// note, with one history row that keeps what the task stood at; doubt marks nothing and only names the candidates; the speaker's
// "नाही, हे काम अजून बाकी आहे" takes the mark back exactly (and nobody else's mark); and "होय" on an asked task closes handed-out
// work through the real complete door with the note.
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Planning.PlannedWork;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using Xunit;
using static ShramSafal.Domain.Tests.Planning.PlannedWorkTests;

namespace ShramSafal.Domain.Tests.Planning;

public sealed class HandedTaskFromNoteTests
{
    private static readonly Guid Santosh = Guid.Parse("8c900000-0000-4000-8000-000000000031");
    private static readonly DateOnly NoteDay = new(2026, 11, 10);
    private static readonly DateTime SavedAt = new(2026, 11, 10, 9, 0, 0, DateTimeKind.Utc);

    private sealed class FixedClock(DateTime utcNow) : IClock
    {
        public DateTime UtcNow => utcNow;
    }

    private sealed class Repo : Work.Handlers.StubShramSafalRepository, IShramSafalRepository
    {
        private readonly List<PlannedWork> tasks = [];
        private readonly Dictionary<Guid, DailyLog> logs = [];
        public List<AuditEvent> Audit { get; } = [];

        public Repo Hold(params PlannedWork[] work)
        {
            tasks.AddRange(work);
            return this;
        }

        public DailyLog Note(Guid? by = null, params Guid[] plots)
        {
            var id = Guid.NewGuid();
            var on = plots.Length == 0 ? [PlotA] : plots;
            var log = on.Length == 1
                ? DailyLog.Create(id, new FarmId(PlannedWorkTests.Farm), on[0], Guid.NewGuid(), new UserId(by ?? Raju), NoteDay, null, null, SavedAt)
                : DailyLog.CreateForMultiPlot(id, new FarmId(PlannedWorkTests.Farm), on, new UserId(by ?? Raju), NoteDay, null, null, SavedAt);
            logs[id] = log;
            return log;
        }

        public override Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default)
        {
            Audit.Add(auditEvent);
            return Task.CompletedTask;
        }

        public override Task<List<AuditEvent>> GetAuditEventsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default) =>
            Task.FromResult(Audit.Where(a => a.EntityId == entityId && a.EntityType == entityType).ToList());

        public override Task<FarmAccess?> GetFarmAccessForUserAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult<FarmAccess?>(farmId != PlannedWorkTests.Farm
                ? null
                : userId == Creator
                    ? new FarmAccess(AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, null)
                    : userId == Raju || userId == Santosh
                        ? new FarmAccess(AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, null)
                        : null);

        public Task<List<PlannedWork>> GetOpenPlannedWorkGivenToAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(tasks.Where(t => (Guid)t.FarmId == farmId && t.AssigneeUserId == userId && !t.IsClosed).ToList());

        public Task<PlannedWork?> GetPlannedWorkByIdAsync(Guid id, CancellationToken ct = default) =>
            Task.FromResult(tasks.FirstOrDefault(t => t.Id == id));

        public Task<bool> TrySavePlannedWorkChangeAsync(CancellationToken ct = default) => Task.FromResult(true);

        public Task<IReadOnlyList<DailyLog>> GetDailyLogsForFarmByIdsAsync(FarmId farmId, IReadOnlyCollection<Guid> ids, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<DailyLog>>(logs.Values.Where(l => l.FarmId == farmId && ids.Contains(l.Id)).ToList());
    }

    private static PlannedWorkCaller By(Guid user, string role = "Worker") => new(user, role, "req-f9", "1.0.18", "device-f9");

    private static Task<HandedTaskAnswerDto?> Answer(Repo repo, DailyLog note, string content = HandedTaskMatchTests.Pruned) =>
        new HandedTaskFromNote(repo).AnswerAsync(note, content, By((Guid)note.OperatorUserId.Value), SavedAt);

    private static string? Field(AuditEvent row, string name)
    {
        using var payload = JsonDocument.Parse(row.Payload);
        return payload.RootElement.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    }

    // ── the close ───────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task One_clear_match_is_marked_done_by_the_speaker_linked_to_his_note_with_one_history_row()
    {
        var task = HandedTaskMatchTests.Given();
        var repo = new Repo().Hold(task);
        var note = repo.Note();

        var answer = await Answer(repo, note);

        answer.Should().NotBeNull();
        answer!.Outcome.Should().Be(HandedTaskAnswerDto.Closed);
        var said = answer.Tasks.Should().ContainSingle().Subject;
        said.PlannedWorkId.Should().Be(task.Id);
        said.Title.Should().Be("छाटणी करा");
        said.PlotIds.Should().Equal(PlotA);
        said.Source.Should().Be("planning");
        said.DueDate.Should().Be(NoteDay);
        said.DaysLate.Should().Be(0);
        said.Status.Should().Be("Done");

        task.Status.Should().Be(PlannedWorkStatus.Done);
        task.DoneByUserId.Should().Be(Raju, "he did the work and said so; the server only read his note");
        task.DoneAtUtc.Should().Be(SavedAt);
        task.LinkedDailyLogIds.Should().Equal(note.Id);
        task.LivePlots.Should().ContainSingle().Which.LinkedDailyLogIds.Should().Equal(note.Id);

        var row = repo.Audit.Should().ContainSingle().Subject;
        row.Action.Should().Be("PlannedWorkCompletedFromNote");
        row.EntityId.Should().Be(task.Id);
        row.ActorUserId.Value.Should().Be(Raju);
        Field(row, "dailyLogId").Should().Be(note.Id.ToString());
        Field(row, "wasStatus").Should().Be("Assigned");
        row.Payload.Should().NotContain("छाटणी", "the history keeps no words of the task (P6)");
    }

    [Fact]
    public async Task Work_due_two_days_before_the_note_says_how_late_it_was()
    {
        var task = HandedTaskMatchTests.Given(due: NoteDay.AddDays(-2));
        var repo = new Repo().Hold(task);

        var answer = await Answer(repo, repo.Note());

        answer!.Tasks.Single().DaysLate.Should().Be(2);
    }

    [Fact]
    public async Task Two_candidates_mark_nothing_write_nothing_and_are_only_named_to_be_asked()
    {
        var first = HandedTaskMatchTests.Given();
        var second = HandedTaskMatchTests.Given(due: NoteDay.AddDays(-1));
        var repo = new Repo().Hold(first, second);

        var answer = await Answer(repo, repo.Note());

        answer!.Outcome.Should().Be(HandedTaskAnswerDto.Ask);
        answer.Tasks.Select(t => t.PlannedWorkId).Should().Equal(first.Id, second.Id);
        answer.Tasks.Should().OnlyContain(t => t.Status == "Assigned");
        first.Status.Should().Be(PlannedWorkStatus.Assigned);
        second.Status.Should().Be(PlannedWorkStatus.Assigned);
        repo.Audit.Should().BeEmpty("nothing was marked, so nothing is written");
    }

    [Fact]
    public async Task Nothing_matched_is_no_answer_at_all()
    {
        var elsewhere = HandedTaskMatchTests.Given(plots: [PlotB]);
        var otherWork = HandedTaskMatchTests.Given("पाणी द्या");
        var someoneElses = HandedTaskMatchTests.Given(to: Santosh);
        var repo = new Repo().Hold(elsewhere, otherWork, someoneElses);

        (await Answer(repo, repo.Note())).Should().BeNull();
        repo.Audit.Should().BeEmpty();
        new[] { elsewhere, otherWork, someoneElses }.Should().OnlyContain(t => t.Status == PlannedWorkStatus.Assigned);
    }

    [Fact]
    public async Task A_note_with_no_content_or_a_whole_farm_note_reads_nothing()
    {
        var task = HandedTaskMatchTests.Given();
        var repo = new Repo().Hold(task);
        var note = repo.Note();

        (await new HandedTaskFromNote(repo).AnswerAsync(note, null, By(Raju), SavedAt)).Should().BeNull();
        var wholeFarm = DailyLog.CreateForFarm(Guid.NewGuid(), new FarmId(PlannedWorkTests.Farm), new UserId(Raju), NoteDay, null, null, SavedAt);
        (await new HandedTaskFromNote(repo).AnswerAsync(wholeFarm, HandedTaskMatchTests.Pruned, By(Raju), SavedAt)).Should().BeNull();
        task.Status.Should().Be(PlannedWorkStatus.Assigned);
    }

    // ── the undo ────────────────────────────────────────────────────────────────────────────────────────────────────

    private static ReopenPlannedWorkHandler Reopen(Repo repo) => new(repo, new FixedClock(SavedAt.AddMinutes(3)));

    [Fact]
    public async Task The_speaker_takes_the_mark_back_and_the_task_is_pending_again_with_the_undo_in_its_history()
    {
        var task = HandedTaskMatchTests.Given();
        var repo = new Repo().Hold(task);
        var note = repo.Note();
        await Answer(repo, note);

        var undone = await Reopen(repo).HandleAsync(new ReopenPlannedWorkCommand(task.Id, PlannedWorkTests.Farm, "नाही, हे काम अजून बाकी आहे", By(Raju)));

        undone.IsSuccess.Should().BeTrue(undone.IsSuccess ? "" : undone.Error.Code);
        undone.Value!.Status.Should().Be("Assigned");
        task.Status.Should().Be(PlannedWorkStatus.Assigned);
        task.SeenAtUtc.Should().BeNull();
        task.AcceptedAtUtc.Should().BeNull();
        task.LinkedDailyLogIds.Should().BeEmpty();
        task.LivePlots.Should().OnlyContain(p => p.Status == PlannedWorkPlotStatus.Pending);

        repo.Audit.Select(a => a.Action).Should().Equal("PlannedWorkCompletedFromNote", "PlannedWorkNoteCloseUndone");
        var row = repo.Audit[1];
        row.ActorUserId.Value.Should().Be(Raju);
        Field(row, "reason").Should().Be("नाही, हे काम अजून बाकी आहे");
        Field(row, "dailyLogId").Should().Be(note.Id.ToString());

        // A second tap finds nothing to take back.
        (await Reopen(repo).HandleAsync(new ReopenPlannedWorkCommand(task.Id, PlannedWorkTests.Farm, "नाही, हे काम अजून बाकी आहे", By(Raju))))
            .Error.Code.Should().Be(ShramSafalErrors.Forbidden.Code, "the task is not done: there is no mark of his to take back");
    }

    [Fact]
    public async Task A_task_he_had_accepted_goes_back_to_accepted()
    {
        var task = HandedTaskMatchTests.Given();
        task.Accept(Raju, SavedAt.AddHours(-2));
        var accepted = task.AcceptedAtUtc;
        var repo = new Repo().Hold(task);
        await Answer(repo, repo.Note());

        (await Reopen(repo).HandleAsync(new ReopenPlannedWorkCommand(task.Id, PlannedWorkTests.Farm, "नाही, हे काम अजून बाकी आहे", By(Raju)))).IsSuccess.Should().BeTrue();

        task.Status.Should().Be(PlannedWorkStatus.Accepted);
        task.AcceptedAtUtc.Should().Be(accepted);
    }

    [Fact]
    public async Task Nobody_else_takes_back_his_mark_and_he_takes_back_no_other_close()
    {
        var task = HandedTaskMatchTests.Given();
        var repo = new Repo().Hold(task);
        await Answer(repo, repo.Note());

        (await Reopen(repo).HandleAsync(new ReopenPlannedWorkCommand(task.Id, PlannedWorkTests.Farm, "नाही", By(Santosh))))
            .Error.Code.Should().BeOneOf([ShramSafalErrors.PlannedWorkNotFound.Code, ShramSafalErrors.Forbidden.Code], "the mark is not his");
        task.Status.Should().Be(PlannedWorkStatus.Done);

        // A task he closed himself through the complete door is no server mark: only the owner reopens it.
        var own = HandedTaskMatchTests.Given();
        repo.Hold(own);
        var log = repo.Note();
        (await new CompletePlannedWorkHandler(repo, new FixedClock(SavedAt)).HandleAsync(
            new CompletePlannedWorkCommand(own.Id, PlannedWorkTests.Farm, [PlotA], [log.Id], false, By(Raju)))).IsSuccess.Should().BeTrue();
        (await Reopen(repo).HandleAsync(new ReopenPlannedWorkCommand(own.Id, PlannedWorkTests.Farm, "नाही", By(Raju))))
            .Error.Code.Should().Be(ShramSafalErrors.Forbidden.Code);
        own.Status.Should().Be(PlannedWorkStatus.Done);
    }

    [Fact]
    public async Task The_owner_may_still_reopen_a_task_marked_from_a_note()
    {
        var task = HandedTaskMatchTests.Given();
        var repo = new Repo().Hold(task);
        await Answer(repo, repo.Note());

        var reopened = await Reopen(repo).HandleAsync(new ReopenPlannedWorkCommand(task.Id, PlannedWorkTests.Farm, "काम नीट नाही", By(Creator, "PrimaryOwner")));

        reopened.IsSuccess.Should().BeTrue();
        repo.Audit.Select(a => a.Action).Should().Equal("PlannedWorkCompletedFromNote", "PlannedWorkReopened");
    }

    [Fact]
    public async Task An_undo_needs_its_reason()
    {
        var task = HandedTaskMatchTests.Given();
        var repo = new Repo().Hold(task);
        await Answer(repo, repo.Note());

        (await Reopen(repo).HandleAsync(new ReopenPlannedWorkCommand(task.Id, PlannedWorkTests.Farm, "  ", By(Raju))))
            .Error.Code.Should().Be(ShramSafalErrors.PlannedWorkInvalid.Code);
        task.Status.Should().Be(PlannedWorkStatus.Done);
    }

    // ── "होय" on an asked task ───────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Yes_on_an_asked_handed_out_task_closes_it_through_the_complete_door_with_the_note()
    {
        var first = HandedTaskMatchTests.Given();
        var second = HandedTaskMatchTests.Given(due: NoteDay.AddDays(-1));
        var repo = new Repo().Hold(first, second);
        var note = repo.Note();
        var asked = (await Answer(repo, note))!.Tasks[0];

        // The phone sends what it was told: the task, its plots, and the note (plannedwork.complete).
        var done = await new CompletePlannedWorkHandler(repo, new FixedClock(SavedAt.AddMinutes(1))).HandleAsync(
            new CompletePlannedWorkCommand(asked.PlannedWorkId, PlannedWorkTests.Farm, [.. asked.PlotIds], [note.Id], false, By(Raju)));

        done.IsSuccess.Should().BeTrue(done.IsSuccess ? "" : done.Error.Code);
        first.Status.Should().Be(PlannedWorkStatus.Done);
        first.DoneByUserId.Should().Be(Raju);
        first.LinkedDailyLogIds.Should().Equal(note.Id);
        second.Status.Should().Be(PlannedWorkStatus.Assigned, "only the one he said yes to");
        repo.Audit.Select(a => a.Action).Should().Equal("PlannedWorkCompleted");
    }

    [Fact]
    public async Task An_asked_task_partly_done_names_only_its_waiting_plots_and_yes_closes_it()
    {
        var task = HandedTaskMatchTests.Given(plots: [PlotA, PlotB]);
        var repo = new Repo().Hold(task);
        var earlier = repo.Note(Raju, PlotB);
        task.Complete(Raju, [PlotB], new Dictionary<Guid, IReadOnlyList<Guid>> { [PlotB] = [earlier.Id] }, [earlier.Id], true, SavedAt.AddHours(-3));
        var note = repo.Note(Raju, PlotA);

        var asked = (await Answer(repo, note))!;

        asked.Outcome.Should().Be(HandedTaskAnswerDto.Ask, "part of it was already done: not certain enough to mark by itself");
        asked.Tasks.Single().PlotIds.Should().Equal(PlotA);
        var done = await new CompletePlannedWorkHandler(repo, new FixedClock(SavedAt.AddMinutes(1))).HandleAsync(
            new CompletePlannedWorkCommand(task.Id, PlannedWorkTests.Farm, [.. asked.Tasks[0].PlotIds], [note.Id], false, By(Raju)));
        done.IsSuccess.Should().BeTrue(done.IsSuccess ? "" : done.Error.Code);
        task.Status.Should().Be(PlannedWorkStatus.Done);
    }
}
