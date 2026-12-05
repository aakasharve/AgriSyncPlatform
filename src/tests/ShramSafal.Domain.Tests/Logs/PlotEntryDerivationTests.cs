// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205; doctrine P4, P10, E4) - writing each plot's own context
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;
using Xunit;
using World = ShramSafal.Domain.Tests.Logs.PlotEntryWorld;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class PlotEntryDerivationTests
{
    [Fact]
    public async Task Each_plot_gets_its_own_crop_day_and_stage_never_the_first_plots()
    {
        var w = new World();
        var grapes = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var pomegranate = w.Cycle(World.PlotB, "डाळिंब", World.Day.AddDays(-10));
        var grapesSchedule = w.Follows(grapes, World.Day.AddDays(-40), stage: "फुलोरा");
        var otherSchedule = w.Follows(pomegranate, World.Day.AddDays(-7), stage: "वाढ", source: "crop-cycle-start");
        var log = w.Shared(World.PlotA, World.PlotB);

        (await w.Derivation.DeriveForLogAsync(log.Id)).Should().BeTrue();

        w.Rows(log).Should().HaveCount(2);
        var a = w.Row(log, World.PlotA);
        var b = w.Row(log, World.PlotB);
        (a.CropCycleId, a.CropName, a.DayOfSeason, a.StageName, a.DayZeroSource, a.ScheduleTemplateId)
            .Should().Be((grapes.Id, "द्राक्ष", 40, "फुलोरा", "schedule", grapesSchedule));
        (b.CropCycleId, b.CropName, b.DayOfSeason, b.StageName, b.DayZeroSource, b.ScheduleTemplateId)
            .Should().Be((pomegranate.Id, "डाळिंब", 7, "वाढ", "crop-cycle-start", otherSchedule));
        w.Seasons.Asked.Should().OnlyContain(q => q.Farm == World.FarmId && q.Owner == World.Owner, "read as the farm's owner reads the plot");
    }

    [Fact]
    public async Task A_plot_with_no_season_covering_the_day_keeps_an_empty_row_beside_a_known_one()
    {
        var w = new World();
        w.Follows(w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40)), World.Day.AddDays(-40));
        w.Cycle(World.PlotB, "डाळिंब", World.Day.AddDays(-400), World.Day.AddDays(-100)); // over before the record's day
        var log = w.Shared(World.PlotA, World.PlotB);

        await w.Derivation.DeriveForLogAsync(log.Id);

        w.Row(log, World.PlotA).DayOfSeason.Should().Be(40);
        var unknown = w.Row(log, World.PlotB);
        unknown.CropCycleId.Should().BeNull();
        unknown.CropName.Should().BeNull();
        unknown.DayOfSeason.Should().BeNull();
        unknown.StageName.Should().BeNull();
        unknown.ScheduleChecks.Should().BeNull();
    }

    [Fact]
    public async Task Two_seasons_covering_the_day_are_never_guessed_between()
    {
        var w = new World();
        w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Follows(w.Cycle(World.PlotA, "कांदा", World.Day.AddDays(-5)), World.Day.AddDays(-5));
        var log = w.Shared(World.PlotA, World.PlotB);

        await w.Derivation.DeriveForLogAsync(log.Id);

        var row = w.Row(log, World.PlotA);
        row.CropCycleId.Should().BeNull();
        row.CropName.Should().BeNull();
        row.DayOfSeason.Should().BeNull();
    }

    [Fact]
    public async Task A_record_of_an_earlier_season_is_read_from_that_season_and_never_from_the_newer_one()
    {
        var w = new World();
        var old = w.Cycle(World.PlotA, "कांदा", World.Day.AddDays(-300), World.Day.AddDays(-200));
        var now = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Follows(now, World.Day.AddDays(-40), stage: "फुलोरा");
        var log = w.SharedOn(World.Day.AddDays(-250), World.PlotA, World.PlotB);

        await w.Derivation.DeriveForLogAsync(log.Id);

        var unknown = w.Row(log, World.PlotA);
        unknown.CropCycleId.Should().Be(old.Id);
        unknown.CropName.Should().Be("कांदा");
        unknown.DayZeroDate.Should().BeNull("nothing is stated about that season, and the newer season's day 0 is not its own");
        unknown.DayOfSeason.Should().BeNull();
        unknown.StageName.Should().BeNull();

        w.Follows(old, World.Day.AddDays(-300), stage: "काढणी");
        w.Clock.Tick();
        await w.Derivation.DeriveForLogAsync(log.Id);

        var known = w.Row(log, World.PlotA);
        (known.CropCycleId, known.DayOfSeason, known.StageName).Should().Be((old.Id, 50, "काढणी"));
    }

    [Fact]
    public async Task A_plot_of_another_farm_gets_no_row_at_all()
    {
        var w = new World();
        w.Cycle(World.ForeignPlot, "द्राक्ष", World.Day.AddDays(-40), farm: World.OtherFarmId);
        var log = w.Shared(World.PlotA, World.ForeignPlot);

        await w.Derivation.DeriveForLogAsync(log.Id);

        w.Rows(log).Select(r => r.PlotId).Should().Equal(World.PlotA);
        w.Seasons.Asked.Should().NotContain(q => q.Plot == World.ForeignPlot);
    }

    [Fact]
    public async Task Writing_again_when_nothing_changed_writes_nothing_and_leaves_the_records_clock()
    {
        var w = new World();
        w.Follows(w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40)), World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        await w.Derivation.DeriveForLogAsync(log.Id);
        var clockAfterFirst = log.ModifiedAtUtc;
        var versionAfterFirst = log.ContentVersion;
        var ids = w.Rows(log).Select(r => r.Id).ToList();
        w.Clock.Tick();

        (await w.Derivation.DeriveForLogAsync(log.Id)).Should().BeTrue();

        w.Repo.PlotEntryReplaces.Should().Be(1);
        w.Rows(log).Select(r => r.Id).Should().Equal(ids);
        log.ModifiedAtUtc.Should().Be(clockAfterFirst);
        log.ContentVersion.Should().Be(versionAfterFirst);
    }

    [Fact]
    public async Task New_rows_move_the_records_clock_forward_so_the_next_pull_carries_them_and_never_its_version()
    {
        var w = new World();
        var log = w.Shared(World.PlotA, World.PlotB);
        var version = log.ContentVersion;

        await w.Derivation.DeriveForLogAsync(log.Id);

        log.ModifiedAtUtc.Should().BeOnOrAfter(w.Clock.UtcNow).And.BeBefore(w.Clock.UtcNow.AddMilliseconds(1));
        (log.ModifiedAtUtc.Ticks % TimeSpan.TicksPerSecond).Should().NotBe(0, "a phone's whole-second cursor must not pass it");
        log.ContentVersion.Should().Be(version, "what he said did not change");
    }

    [Fact]
    public async Task The_rows_follow_the_record_to_another_day_and_other_plots_and_go_when_it_stops_being_shared()
    {
        var w = new World();
        var cycleA = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Follows(cycleA, World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        await w.Derivation.DeriveForLogAsync(log.Id);

        log.MoveTo(DailyLogScope.MultiPlot, [World.PlotA, World.PlotC], null, null, World.Day.AddDays(-1), w.Clock.UtcNow);
        w.Clock.Tick();
        await w.Derivation.DeriveForLogAsync(log.Id);

        w.Rows(log).Select(r => r.PlotId).Should().Equal(World.PlotA, World.PlotC);
        w.Row(log, World.PlotA).DayOfSeason.Should().Be(39);
        w.Row(log, World.PlotA).RecordDate.Should().Be(World.Day.AddDays(-1));

        log.MoveTo(DailyLogScope.Plot, [World.PlotA], World.PlotA, cycleA.Id, World.Day.AddDays(-1), w.Clock.UtcNow);
        w.Clock.Tick();
        await w.Derivation.DeriveForLogAsync(log.Id);

        w.Rows(log).Should().BeEmpty("a record of one plot carries its own context");
    }

    [Fact]
    public async Task A_record_of_one_plot_or_the_whole_farm_never_gets_a_row()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var single = DailyLog.Create(
            Guid.NewGuid(), new FarmId(World.FarmId), World.PlotA, cycle.Id, new UserId(World.Owner), World.Day, null, null, World.Start);
        var farmWide = DailyLog.CreateForFarm(Guid.NewGuid(), new FarmId(World.FarmId), new UserId(World.Owner), World.Day, null, null, World.Start);
        w.Repo.AddLog(single);
        w.Repo.AddLog(farmWide);

        await w.Derivation.DeriveForLogAsync(single.Id);
        await w.Derivation.DeriveForLogAsync(farmWide.Id);

        w.Repo.PlotEntries.Should().BeEmpty();
        w.Repo.PlotEntryReplaces.Should().Be(0);
        single.ModifiedAtUtc.Should().Be(World.Start);
    }

    [Fact]
    public async Task Each_live_work_line_gets_its_own_verdict_on_each_plot_that_has_a_season()
    {
        var w = new World();
        var a = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40), stage: "Flowering");
        var b = w.Cycle(World.PlotB, "डाळिंब", World.Day.AddDays(-10), stage: "Vegetative");
        w.Follows(a, World.Day.AddDays(-40));
        w.Follows(b, World.Day.AddDays(-7));
        var subscription = new ScheduleSubscriptionId(Guid.NewGuid());
        var prescribed = new PrescribedTaskId(Guid.NewGuid());
        w.Compliance.Answer = q => q.CropCycleId == a.Id
            ? ComplianceResult.Matched(subscription, prescribed, 0, 2)
            : ComplianceResult.Unscheduled();
        var log = w.Shared(World.PlotA, World.PlotB, World.PlotC);
        var line = log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);

        await w.Derivation.DeriveForLogAsync(log.Id);

        w.Row(log, World.PlotA).ScheduleChecks.Should().Equal(
            new PlotScheduleCheck(line.Id, ComplianceOutcome.OnTime, subscription.Value, prescribed.Value, 0));
        w.Row(log, World.PlotB).ScheduleChecks.Should().Equal(new PlotScheduleCheck(line.Id, ComplianceOutcome.Unscheduled, null, null, null));
        w.Row(log, World.PlotC).ScheduleChecks.Should().BeNull("no season there: nothing was checked");
        w.Compliance.Asked.Select(q => (q.CropCycleId, q.TaskType, q.Stage, q.LoggedOn, q.Against!.Following.PlotId, q.Against.DayZero))
            .Should().BeEquivalentTo(
                new[]
                {
                    (a.Id, "फवारणी", "Flowering", World.Day, World.PlotA, World.Day.AddDays(-40)),
                    (b.Id, "फवारणी", "Vegetative", World.Day, World.PlotB, World.Day.AddDays(-7)),
                },
                "once per plot, with its own season and against what that season followed on the record's day");
        line.Compliance.Should().BeNull("the line itself still carries no verdict: it belongs to no one plot (I-17, O-2)");
    }

    // ── R001: a verdict is given only when a person saves or changes the record ───────────────────

    // CTO ruling 5 Dec: where no following covers the record's date, a person's save is judged exactly as a one-plot save of that
    // record would be today - against what the plot's season follows now, else "Unscheduled".
    [Fact]
    public async Task With_nothing_covering_the_records_day_the_question_asked_is_the_one_a_one_plot_save_asks()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40), stage: "Flowering");
        var log = w.Shared(World.PlotA, World.PlotB);
        log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);

        await w.Derivation.DeriveForLogAsync(log.Id);

        w.Compliance.Asked.Should().ContainSingle()
            .Which.Should().Be(new ScheduleComplianceQuery(cycle.Id, "फवारणी", "Flowering", World.Day), "no following is named: the current one");
    }

    [Fact]
    public async Task With_nothing_covering_the_records_day_and_nothing_followed_now_a_line_is_unscheduled()
    {
        var w = new World();
        w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        var line = log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);

        await w.RealJudgement.DeriveForLogAsync(log.Id);

        w.Row(log, World.PlotA).ScheduleChecks.Should().Equal(new PlotScheduleCheck(line.Id, ComplianceOutcome.Unscheduled, null, null, null));
    }

    [Fact]
    public async Task With_nothing_covering_the_records_day_a_line_is_judged_against_what_the_plot_follows_now()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var now = w.Takes(cycle, w.Library("फुलोरा"), World.Day.AddDays(5), dayZero: World.Day.AddDays(-3)); // one work on day 3
        var log = w.Shared(World.PlotA, World.PlotB);
        var line = log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);

        await w.RealJudgement.DeriveForLogAsync(log.Id);

        var row = w.Row(log, World.PlotA);
        row.ScheduleTemplateId.Should().BeNull("no schedule was followed on that day, whatever the line is judged against");
        var check = row.ScheduleChecks!.Single();
        (check.TaskId, check.Outcome, check.ScheduleSubscriptionId, check.DeltaDays)
            .Should().Be((line.Id, ComplianceOutcome.OnTime, now.Id, 0));
    }

    [Fact]
    public async Task Working_a_record_out_again_without_a_person_never_gives_a_verdict()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Follows(cycle, World.Day.AddDays(-40));
        w.Compliance.Answer = _ => ComplianceResult.Matched(new ScheduleSubscriptionId(Guid.NewGuid()), new PrescribedTaskId(Guid.NewGuid()), 0, 2);
        var owed = w.Shared(World.PlotA, World.PlotB);
        owed.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);

        await w.Derivation.DeriveForSeasonAsync(World.FarmId, cycle);

        w.Row(owed, World.PlotA).DayOfSeason.Should().Be(40, "day and stage are derived data");
        w.Row(owed, World.PlotA).ScheduleChecks.Should().BeNull("nobody judged this record: unknown");

        await w.Derivation.RebuildFarmAsync(World.FarmId, null, null);

        w.Row(owed, World.PlotA).ScheduleChecks.Should().BeNull();
        w.Compliance.Asked.Should().BeEmpty();
    }

    [Fact]
    public async Task Working_a_record_out_again_keeps_the_verdicts_it_holds_and_adds_none()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Follows(cycle, World.Day.AddDays(-40));
        w.Compliance.Answer = _ => ComplianceResult.Matched(new ScheduleSubscriptionId(Guid.NewGuid()), new PrescribedTaskId(Guid.NewGuid()), 0, 2);
        var log = w.Shared(World.PlotA, World.PlotB);
        var first = log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);
        await w.Derivation.DeriveForLogAsync(log.Id);
        var given = w.Row(log, World.PlotA).ScheduleChecks!.Single();
        w.Compliance.Asked.Clear();
        log.AddTask(Guid.NewGuid(), "पाणी", null, World.Start.AddMinutes(5)); // its own write is still owed
        w.Follows(cycle, World.Day.AddDays(-30)); // the schedule changed since
        w.Clock.Tick();

        await w.Derivation.DeriveForSeasonAsync(World.FarmId, cycle);

        w.Row(log, World.PlotA).DayOfSeason.Should().Be(30);
        w.Row(log, World.PlotA).ScheduleChecks.Should().Equal(given);
        given.TaskId.Should().Be(first.Id);
        w.Compliance.Asked.Should().BeEmpty();
    }

    [Fact]
    public async Task A_line_is_judged_against_what_covered_the_records_day_even_after_it_was_left()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var schedule = w.Library("फुलोरा"); // one work, "फवारणी", on day 3
        var taken = w.Takes(cycle, schedule, World.Day.AddDays(-5), dayZero: World.Day.AddDays(-3));
        var log = w.Shared(World.PlotA, World.PlotB);
        var line = log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);
        taken.Abandon(World.Noon(World.Day.AddDays(2)));
        w.Takes(cycle, w.Library("काढणी"), World.Day.AddDays(2), dayZero: World.Day.AddDays(2));

        await w.RealJudgement.DeriveForLogAsync(log.Id); // a person corrects the record afterwards

        var check = w.Row(log, World.PlotA).ScheduleChecks!.Single();
        (check.TaskId, check.Outcome, check.ScheduleSubscriptionId, check.DeltaDays)
            .Should().Be((line.Id, ComplianceOutcome.OnTime, taken.Id, 0));
    }

    [Fact]
    public async Task A_verdict_once_given_stands_and_only_a_new_line_is_asked_about()
    {
        var w = new World();
        w.Follows(w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40)), World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        var first = log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);
        w.Compliance.Answer = _ => ComplianceResult.Matched(new ScheduleSubscriptionId(Guid.NewGuid()), new PrescribedTaskId(Guid.NewGuid()), 0, 2);
        await w.Derivation.DeriveForLogAsync(log.Id);
        var given = w.Row(log, World.PlotA).ScheduleChecks!.Single();

        w.Compliance.Answer = _ => ComplianceResult.Unscheduled(); // the schedule changed since
        w.Compliance.Asked.Clear();
        var second = log.AddTask(Guid.NewGuid(), "पाणी", null, World.Start.AddMinutes(5));
        w.Clock.Tick();
        await w.Derivation.DeriveForLogAsync(log.Id);

        var checks = w.Row(log, World.PlotA).ScheduleChecks!;
        checks.Should().HaveCount(2);
        checks.Single(c => c.TaskId == first.Id).Should().Be(given, "as on a one-plot record, a stamp is not re-made (I-17)");
        checks.Single(c => c.TaskId == second.Id).Outcome.Should().Be(ComplianceOutcome.Unscheduled);
        w.Compliance.Asked.Should().ContainSingle().Which.TaskType.Should().Be("पाणी");
    }

    [Fact]
    public async Task A_line_a_later_version_replaced_is_not_checked()
    {
        var w = new World();
        w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        var old = log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);
        var live = log.AddTask(Guid.NewGuid(), "पाणी", null, World.Start);
        log.NoteSupersededTasks([old.Id]);

        await w.Derivation.DeriveForLogAsync(log.Id);

        w.Row(log, World.PlotA).ScheduleChecks!.Select(c => c.TaskId).Should().Equal(live.Id);
    }

    [Fact]
    public async Task A_failure_is_reported_and_never_thrown_and_leaves_the_record_as_it_was()
    {
        var w = new World();
        w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Seasons.Fail = new InvalidOperationException("simulated read failure");
        var log = w.Shared(World.PlotA, World.PlotB);

        var written = await w.Derivation.DeriveForLogAsync(log.Id);

        written.Should().BeFalse();
        w.Repo.PlotEntries.Should().BeEmpty();
        log.ModifiedAtUtc.Should().Be(World.Start);
    }

    [Fact]
    public async Task A_record_that_does_not_exist_is_nothing_to_do()
    {
        var w = new World();

        (await w.Derivation.DeriveForLogAsync(Guid.NewGuid())).Should().BeTrue();

        w.Repo.PlotEntryReplaces.Should().Be(0);
    }
}
