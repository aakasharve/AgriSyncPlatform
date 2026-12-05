// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205; CTO rulings 5 Dec; doctrine P4, P10) - a shared record's
// day and stage follow what was true of ITS date, whatever the plot's season or followed schedule became later
using FluentAssertions;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;
using Xunit;
using World = ShramSafal.Domain.Tests.Logs.PlotEntryWorld;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class PlotEntryByDateTests
{
    // ── B001: a later season or a later abandonment never makes a known value unknown ──────────────

    [Fact]
    public async Task A_later_season_on_the_plot_never_turns_an_earlier_records_day_and_stage_unknown()
    {
        var w = new World();
        var first = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40), World.Day.AddDays(1));
        var schedule = w.Library("फुलोरा");
        w.Takes(first, schedule, World.Day.AddDays(-40), dayZero: World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        await w.RealDerivation.DeriveForLogAsync(log.Id);
        Known(w, log, schedule.Id);

        w.Cycle(World.PlotA, "कांदा", World.Day.AddDays(2));
        w.Clock.Tick();
        var clock = log.ModifiedAtUtc;
        (await w.RealDerivation.DeriveForLogAsync(log.Id)).Should().BeTrue();

        Known(w, log, schedule.Id);
        log.ModifiedAtUtc.Should().Be(clock, "nothing about this record's date changed");
    }

    [Fact]
    public async Task A_later_abandonment_never_turns_an_earlier_records_day_and_stage_unknown()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var schedule = w.Library("फुलोरा");
        var taken = w.Takes(cycle, schedule, World.Day.AddDays(-40), dayZero: World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        await w.RealDerivation.DeriveForLogAsync(log.Id);
        Known(w, log, schedule.Id);

        taken.Abandon(World.Noon(World.Day.AddDays(3)));
        w.Clock.Tick();
        (await w.RealDerivation.DeriveForLogAsync(log.Id)).Should().BeTrue();

        Known(w, log, schedule.Id);
    }

    // ── B002: a corrected truth replaces the value, and every re-derivation walks the season's records ──

    [Fact]
    public async Task A_day_zero_corrected_later_replaces_the_value_on_the_records_it_reaches_and_moves_their_clock()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var taken = w.Takes(cycle, w.Library("फुलोरा"), World.Day.AddDays(-40), dayZero: World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle);
        w.Row(log, World.PlotA).DayOfSeason.Should().Be(40);

        w.Switches(taken, World.Day.AddDays(2), dayZero: World.Day.AddDays(-30));
        w.Clock.Tick();
        var clock = log.ModifiedAtUtc;
        (await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle)).Should().BeTrue();

        var row = w.Row(log, World.PlotA);
        (row.DayZeroDate, row.DayOfSeason, row.DayZeroSource)
            .Should().Be((World.Day.AddDays(-30), 30, DailyLogPlotEntry.DayZeroStatedLater));
        log.ModifiedAtUtc.Should().BeAfter(clock);
    }

    [Fact]
    public async Task A_schedule_taken_up_after_the_records_day_gives_that_record_a_day_count_and_no_schedule_or_stage()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        await w.RealDerivation.DeriveForLogAsync(log.Id);
        w.Row(log, World.PlotA).DayOfSeason.Should().BeNull("no schedule was ever followed on this season");

        w.Takes(cycle, w.Library("फुलोरा"), World.Day.AddDays(5), dayZero: World.Day.AddDays(-30));
        w.Clock.Tick();
        await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle);

        var row = w.Row(log, World.PlotA);
        (row.CropName, row.DayZeroDate, row.DayZeroSource, row.ScheduleTemplateId, row.DayOfSeason, row.StageName)
            .Should().Be(("द्राक्ष", World.Day.AddDays(-30), DailyLogPlotEntry.DayZeroStatedLater, null, 30, null));
    }

    [Fact]
    public async Task A_later_following_whose_day_zero_is_after_the_record_leaves_the_records_day_unknown()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Takes(cycle, w.Library("फुलोरा"), World.Day.AddDays(5), dayZero: World.Day.AddDays(2));
        var log = w.Shared(World.PlotA, World.PlotB);

        await w.RealDerivation.DeriveForLogAsync(log.Id);

        var row = w.Row(log, World.PlotA);
        (row.CropName, row.DayZeroDate, row.DayZeroSource, row.ScheduleTemplateId, row.DayOfSeason, row.StageName)
            .Should().Be(("द्राक्ष", null, null, null, null, null), "nothing covered the day: the season's start is not its day 0");
    }

    // ── G001: leaving or completing a schedule never changes an earlier record ─────────────────────

    [Theory]
    [InlineData(false, 1)]
    [InlineData(false, 3)]
    [InlineData(true, 1)]
    [InlineData(true, 3)]
    public async Task Leaving_or_completing_the_main_schedule_never_changes_an_earlier_records_day_template_or_stage(
        bool completed, short additionPlace)
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var followed = w.Library("फुलोरा");
        var added = w.Library("काढणी");
        var main = w.Takes(cycle, followed, World.Day.AddDays(-20), dayZero: World.Day.AddDays(-30), slot: 2);
        w.Takes(cycle, added, World.Day.AddDays(1), dayZero: World.Day.AddDays(-10), slot: additionPlace);
        var uncovered = w.SharedOn(World.Day.AddDays(-25), World.PlotA, World.PlotB);
        var covered = w.Shared(World.PlotA, World.PlotB);
        var besideTheAddition = w.SharedOn(World.Day.AddDays(2), World.PlotA, World.PlotB);
        DailyLog[] records = [uncovered, covered, besideTheAddition];
        await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle);
        var before = records.Select(log => Read(w, log)).ToList();
        before[0].Should().Be((null, World.Day.AddDays(-30), DailyLogPlotEntry.DayZeroStatedLater, 5, null));
        before[1].Should().Be((followed.Id, World.Day.AddDays(-30), DailyLogPlotEntry.DayZeroFromSchedule, 30, "फुलोरा"));
        before[2].Should().Be(
            additionPlace == 1
                ? (added.Id, World.Day.AddDays(-10), DailyLogPlotEntry.DayZeroFromSchedule, 12, "काढणी")
                : (followed.Id, World.Day.AddDays(-30), DailyLogPlotEntry.DayZeroFromSchedule, 32, "फुलोरा"));

        if (completed)
        {
            main.Complete(World.Noon(World.Day.AddDays(3)));
        }
        else
        {
            main.Abandon(World.Noon(World.Day.AddDays(3)));
        }

        w.Clock.Tick();
        var clocks = records.Select(log => log.ModifiedAtUtc).ToList();
        (await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle)).Should().BeTrue();

        records.Select(log => Read(w, log)).Should().Equal(before);
        records.Select(log => log.ModifiedAtUtc).Should().Equal(clocks);
    }

    // ── G003: "schedule" only ever means the followed schedule's own date ──────────────────────────

    [Fact]
    public async Task A_record_says_schedule_only_for_the_followed_schedules_own_date_and_stated_later_for_a_switchs()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var followed = w.Library("फुलोरा");
        var main = w.Takes(cycle, followed, World.Day.AddDays(-20), dayZero: World.Day.AddDays(-30), slot: 2);
        var tried = w.Takes(cycle, w.Library("काढणी"), World.Day.AddDays(-15), dayZero: World.Day.AddDays(-25), slot: 1);
        tried.Abandon(World.Noon(World.Day.AddDays(-5)));
        var log = w.Shared(World.PlotA, World.PlotB);

        await w.RealDerivation.DeriveForLogAsync(log.Id);

        Read(w, log).Should().Be((followed.Id, World.Day.AddDays(-30), DailyLogPlotEntry.DayZeroFromSchedule, 30, "फुलोरा"));

        w.Switches(main, World.Day.AddDays(2), dayZero: World.Day.AddDays(-27));
        await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle);

        Read(w, log).Should().Be((followed.Id, World.Day.AddDays(-27), DailyLogPlotEntry.DayZeroStatedLater, 27, "फुलोरा"));
    }

    [Fact]
    public async Task Re_deriving_a_season_walks_only_its_own_shared_records_and_moves_no_clock_when_nothing_changed()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40), World.Day.AddDays(1));
        w.Takes(cycle, w.Library("फुलोरा"), World.Day.AddDays(-40), World.Day.AddDays(-40));
        var onA = w.Shared(World.PlotA, World.PlotB);
        var elsewhere = w.Shared(World.PlotB, World.PlotC);
        var beforeTheSeason = w.SharedOn(World.Day.AddDays(-41), World.PlotA, World.PlotB);
        var afterTheSeason = w.SharedOn(World.Day.AddDays(2), World.PlotA, World.PlotB);

        (await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle)).Should().BeTrue();

        w.Rows(onA).Should().HaveCount(2);
        w.Rows(elsewhere).Should().BeEmpty();
        w.Rows(beforeTheSeason).Should().BeEmpty("the season cannot change a record dated outside it");
        w.Rows(afterTheSeason).Should().BeEmpty();
        var clock = onA.ModifiedAtUtc;
        w.Clock.Tick();

        await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle);

        onA.ModifiedAtUtc.Should().Be(clock);
        w.Repo.PlotEntryReplaces.Should().Be(1);
    }

    [Fact]
    public async Task The_rebuild_writes_the_rows_a_failed_write_left_owed_within_the_dates_asked()
    {
        var w = new World();
        w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var old = w.SharedOn(World.Day.AddDays(-20), World.PlotA, World.PlotB);
        var recent = w.Shared(World.PlotA, World.PlotB);

        (await w.RealDerivation.RebuildFarmAsync(World.FarmId, World.Day.AddDays(-5), null)).Should().Be(0);

        w.Rows(recent).Should().HaveCount(2);
        w.Rows(old).Should().BeEmpty();

        await w.RealDerivation.RebuildFarmAsync(World.FarmId, null, null);

        w.Rows(old).Should().HaveCount(2);
    }

    // ── R009: the rebuild says what it could not write ─────────────────────────────────────────────

    [Fact]
    public async Task The_rebuild_answers_how_many_records_it_could_not_write_and_null_when_it_could_not_even_list_them()
    {
        var w = new World();
        w.Takes(w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40)), w.Library("फुलोरा"), World.Day.AddDays(-40));
        w.Shared(World.PlotA, World.PlotB);
        w.Shared(World.PlotA, World.PlotC);
        w.Repo.LibraryFails = new InvalidOperationException("simulated");

        (await w.RealDerivation.RebuildFarmAsync(World.FarmId, null, null)).Should().Be(2);

        w.Repo.SharedListFails = new InvalidOperationException("simulated");

        (await w.RealDerivation.RebuildFarmAsync(World.FarmId, null, null)).Should().BeNull();
    }

    [Fact]
    public async Task The_schedule_library_is_read_once_per_derivation_call_however_many_plots_and_records()
    {
        var w = new World();
        foreach (var plot in new[] { World.PlotA, World.PlotB, World.PlotC })
        {
            w.Takes(w.Cycle(plot, "द्राक्ष", World.Day.AddDays(-40)), w.Library("फुलोरा"), World.Day.AddDays(-40));
        }

        var one = w.Shared(World.PlotA, World.PlotB);
        var before = w.Repo.LibraryReads;
        await w.RealDerivation.DeriveForLogAsync(one.Id);
        var forOneRecord = w.Repo.LibraryReads - before;
        w.Shared(World.PlotA, World.PlotB, World.PlotC);
        w.Shared(World.PlotB, World.PlotC);
        before = w.Repo.LibraryReads;

        await w.RealDerivation.RebuildFarmAsync(World.FarmId, null, null);

        forOneRecord.Should().BeInRange(1, 2, "one listing, and at most its followed extras");
        (w.Repo.LibraryReads - before).Should().Be(forOneRecord);
        w.Repo.PlotEntries.Should().HaveCount(7).And.OnlyContain(row => row.DayOfSeason == 40);
    }

    [Fact]
    public async Task A_library_that_cannot_be_read_leaves_every_row_as_it_was_and_throws_nothing()
    {
        var w = new World();
        var schedule = w.Library("फुलोरा");
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Takes(cycle, schedule, World.Day.AddDays(-40), dayZero: World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        await w.RealDerivation.DeriveForLogAsync(log.Id);
        w.Repo.LibraryFails = new InvalidOperationException("simulated");
        w.Clock.Tick();
        var clock = log.ModifiedAtUtc;

        (await w.RealDerivation.DeriveForSeasonAsync(World.FarmId, cycle)).Should().BeFalse();

        Known(w, log, schedule.Id);
        log.ModifiedAtUtc.Should().Be(clock);
    }

    private static (Guid? Template, DateOnly? DayZero, string? Source, int? DayOfSeason, string? Stage) Read(World w, DailyLog log)
    {
        var row = w.Row(log, World.PlotA);
        return (row.ScheduleTemplateId, row.DayZeroDate, row.DayZeroSource, row.DayOfSeason, row.StageName);
    }

    private static void Known(World w, DailyLog log, Guid template)
    {
        var row = w.Row(log, World.PlotA);
        (row.CropName, row.DayZeroDate, row.DayZeroSource, row.ScheduleTemplateId, row.DayOfSeason, row.StageName)
            .Should().Be(("द्राक्ष", World.Day.AddDays(-40), DailyLogPlotEntry.DayZeroFromSchedule, template, 40, "फुलोरा"));
    }
}
