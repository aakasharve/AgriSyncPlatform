// spec: r18-build-plan-2026-12-31 (F9 "the work given to him, marked done from his note"; doctrine P3, P4)
// The match rule: which task handed to the speaker a note of his tells of, when the server may mark it done by itself (exactly one,
// certain), and every way it must mark nothing. Then the domain's exact undo of such a mark. Pure: no database, no clock.
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using Xunit;
using static ShramSafal.Domain.Tests.Planning.PlannedWorkTests;

namespace ShramSafal.Domain.Tests.Planning;

public sealed class HandedTaskMatchTests
{
    private static readonly Guid Santosh = Guid.Parse("8c900000-0000-4000-8000-000000000021");
    private static readonly DateOnly NoteDay = new(2026, 11, 10);

    internal static PlannedWork Given(
        string title = "छाटणी करा", Guid? to = null, Guid[]? plots = null, DateOnly? due = null, Guid? by = null, bool undated = false)
    {
        var onPlots = plots ?? [PlotA];
        return PlannedWork.Create(
            Guid.NewGuid(),
            new FarmId(PlannedWorkTests.Farm),
            new PlannedWorkDetails(
                title,
                onPlots.Length > 1 ? PlannedWorkScope.MultiPlot : PlannedWorkScope.Plot,
                onPlots,
                undated ? null : due ?? NoteDay,
                null,
                null,
                to ?? Raju,
                null,
                null,
                QuantityText: null,
                PayMode: null,
                Note: null),
            PlannedWorkSource.Planning,
            PlannedWorkSourceKind.PlanForm,
            new DateOnly(2026, 11, 8),
            by ?? Creator,
            Now);
    }

    internal const string Pruned = """{"schema":1,"cropActivities":[{"id":"a1","title":"छाटणी"}]}""";

    private static HandedTaskFinding Find(string content, params PlannedWork[] tasks) => FindOn(content, [PlotA], DailyLogScope.Plot, tasks);

    private static HandedTaskFinding FindOn(string content, Guid[] notePlots, DailyLogScope scope, params PlannedWork[] tasks)
    {
        using var document = JsonDocument.Parse(content);
        return HandedTaskMatch.Find(tasks, Raju, NoteDay, scope, notePlots, document.RootElement.Clone());
    }

    [Fact]
    public void One_clear_match_is_the_one_task_the_server_may_mark_done()
    {
        var task = Given();

        var found = Find(Pruned, task);

        found.Clear.Should().BeSameAs(task);
        found.Candidates.Should().ContainSingle().Which.Should().BeSameAs(task);
    }

    [Theory]
    [InlineData("पाणी द्या", """{"cropActivities":[],"irrigation":[{"id":"w1","method":"Drip"}]}""")]
    [InlineData("फवारणी करा", """{"inputs":[{"id":"i1","type":"fungicide","method":"Spray"}]}""")]
    public void Water_and_spray_notes_match_their_own_work(string title, string content)
    {
        var task = Given(title);

        Find(content, task).Clear.Should().BeSameAs(task);
    }

    [Fact]
    public void Two_candidates_mark_nothing_and_both_are_only_asked_about_the_closest_day_first()
    {
        var older = Given(due: NoteDay.AddDays(-2));
        var today = Given();

        var found = Find(Pruned, older, today);

        found.Clear.Should().BeNull("two tasks fit the note: which one he did is a guess (P4)");
        found.Candidates.Should().Equal(today, older);
    }

    [Fact]
    public void A_task_on_another_plot_is_not_the_notes_work()
    {
        Find(Pruned, Given(plots: [PlotB])).Candidates.Should().BeEmpty();
        // A task on two plots is the note's only when the note is on both.
        Find(Pruned, Given(plots: [PlotA, PlotB])).Candidates.Should().BeEmpty();
        FindOn(Pruned, [PlotA, PlotB], DailyLogScope.MultiPlot, Given(plots: [PlotA, PlotB])).Clear.Should().NotBeNull();
    }

    [Fact]
    public void A_whole_farm_note_closes_no_plot_task()
    {
        FindOn(Pruned, [PlotA], DailyLogScope.Farm, Given()).Candidates.Should().BeEmpty();
    }

    [Theory]
    [InlineData("पाणी द्या")]
    [InlineData("फवारणी करा")]
    public void Other_work_on_the_same_plot_is_not_the_notes_work(string title)
    {
        Find(Pruned, Given(title)).Candidates.Should().BeEmpty();
    }

    [Fact]
    public void Work_not_given_to_him_is_never_his_to_close()
    {
        // Given to someone else.
        Find(Pruned, Given(to: Santosh)).Candidates.Should().BeEmpty();
        // His own reminder (he made it for himself): not "given to him"; the phone's own question handles it.
        Find(Pruned, Given(to: Raju, by: Raju)).Candidates.Should().BeEmpty();
    }

    [Fact]
    public void Work_already_done_or_cancelled_is_not_closed_again()
    {
        var done = Given();
        done.Complete(Raju, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>> { [PlotA] = [Guid.NewGuid()] }, [], false, Now);
        done.Status.Should().Be(PlannedWorkStatus.Done);
        var cancelled = Given();
        cancelled.Cancel(Creator, "नको", Now);

        Find(Pruned, done, cancelled).Candidates.Should().BeEmpty();
    }

    [Theory]
    [InlineData(0, true)]
    [InlineData(-1, true)]
    [InlineData(-HandedTaskMatch.MaxDaysLate, true)]
    [InlineData(-HandedTaskMatch.MaxDaysLate - 1, false)]
    [InlineData(1, false)]
    public void Only_work_due_that_day_or_a_few_days_late_is_matched(int dueOffset, bool matched)
    {
        var task = Given(due: NoteDay.AddDays(dueOffset));

        Find(Pruned, task).Candidates.Should().HaveCount(matched ? 1 : 0);
    }

    [Fact]
    public void The_window_is_three_days()
    {
        HandedTaskMatch.MaxDaysLate.Should().Be(3);
    }

    [Fact]
    public void Undated_work_is_never_matched()
    {
        Find(Pruned, Given(undated: true)).Candidates.Should().BeEmpty();
    }

    [Theory]
    [InlineData("""{"cropActivities":[{"id":"a1","title":"छाटणी","plannedOnly":true}]}""")]
    [InlineData("""{"cropActivities":[{"id":"a1","title":"छाटणी","status":"pending"}]}""")]
    [InlineData("""{"cropActivities":[{"id":"a1","title":"छाटणी","status":"partial"}]}""")]
    [InlineData("""{"cropActivities":[{"id":"a1","title":"छाटणी","placeKind":"otherPlace"}]}""")]
    [InlineData("""{"labour":[{"id":"l1","count":3}]}""")]
    public void A_line_that_does_not_say_the_work_was_done_here_matches_nothing(string content)
    {
        Find(content, Given()).Candidates.Should().BeEmpty();
    }

    [Fact]
    public void A_completed_line_is_work_done()
    {
        Find("""{"cropActivities":[{"id":"a1","title":"छाटणी","status":"completed"}]}""", Given()).Clear.Should().NotBeNull();
    }

    [Fact]
    public void Words_the_table_does_not_know_are_doubt_asked_about_never_marked()
    {
        var task = Given("कुंपण लावणे");

        var found = Find("""{"cropActivities":[{"id":"a1","title":"कुंपण लावणे"}]}""", task);

        found.Candidates.Should().ContainSingle().Which.Should().BeSameAs(task);
        found.Clear.Should().BeNull("only the same words inside the line: not certain enough to mark by itself");
    }

    [Fact]
    public void A_task_partly_done_already_is_asked_about_never_marked()
    {
        var task = Given(plots: [PlotA, PlotB]);
        task.Complete(Raju, [PlotB], new Dictionary<Guid, IReadOnlyList<Guid>> { [PlotB] = [Guid.NewGuid()] }, [], false, Now);

        var found = Find(Pruned, task);

        found.Candidates.Should().ContainSingle();
        found.Clear.Should().BeNull();
    }

    // ── the undo ──────────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Taking_back_a_mark_from_a_note_restores_the_task_exactly_as_it_stood()
    {
        var task = Given();
        var note = Guid.NewGuid();
        task.Status.Should().Be(PlannedWorkStatus.Assigned);
        task.Complete(Raju, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>> { [PlotA] = [note] }, [note], false, Now.AddHours(1));
        task.Status.Should().Be(PlannedWorkStatus.Done);

        task.UndoCloseFromNote(seenAtBefore: null, acceptedAtBefore: null, Now.AddHours(2)).Should().Be(PlannedWorkStep.Applied);

        task.Status.Should().Be(PlannedWorkStatus.Assigned, "he had not even seen it: the mark itself stamped seen and accepted");
        task.SeenAtUtc.Should().BeNull();
        task.AcceptedAtUtc.Should().BeNull();
        task.DoneAtUtc.Should().BeNull();
        task.DoneByUserId.Should().BeNull();
        task.LinkedDailyLogIds.Should().BeEmpty();
        task.LivePlots.Should().OnlyContain(p => p.Status == PlannedWorkPlotStatus.Pending && p.LinkedDailyLogIds.Count == 0);
    }

    [Fact]
    public void A_task_he_had_seen_or_accepted_goes_back_to_seen_or_accepted()
    {
        var seen = Given();
        seen.MarkSeen(Raju, Now.AddMinutes(1));
        var seenAt = seen.SeenAtUtc;
        seen.Complete(Raju, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>> { [PlotA] = [Guid.NewGuid()] }, [], false, Now.AddHours(1));
        seen.UndoCloseFromNote(seenAt, null, Now.AddHours(2));
        seen.Status.Should().Be(PlannedWorkStatus.Seen);
        seen.SeenAtUtc.Should().Be(seenAt);

        var accepted = Given();
        accepted.Accept(Raju, Now.AddMinutes(1));
        var (s, a) = (accepted.SeenAtUtc, accepted.AcceptedAtUtc);
        accepted.Complete(Raju, [PlotA], new Dictionary<Guid, IReadOnlyList<Guid>> { [PlotA] = [Guid.NewGuid()] }, [], false, Now.AddHours(1));
        accepted.UndoCloseFromNote(s, a, Now.AddHours(2));
        accepted.Status.Should().Be(PlannedWorkStatus.Accepted);
        accepted.AcceptedAtUtc.Should().Be(a);
    }

    [Fact]
    public void A_task_that_is_not_done_has_no_mark_to_take_back()
    {
        var open = Given();
        open.UndoCloseFromNote(null, null, Now).Should().Be(PlannedWorkStep.NotDone);
        var cancelled = Given();
        cancelled.Cancel(Creator, "नको", Now);
        cancelled.UndoCloseFromNote(null, null, Now).Should().Be(PlannedWorkStep.Closed);
    }
}
