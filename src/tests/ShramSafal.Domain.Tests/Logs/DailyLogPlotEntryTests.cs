// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205; doctrine P4, P7) - one plot's own context of a shared record
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;
using Xunit;
using World = ShramSafal.Domain.Tests.Logs.PlotEntryWorld;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class DailyLogPlotEntryTests
{
    private static readonly Guid Cycle = Guid.Parse("5e000000-0000-4000-8000-0000000000c1");
    private static readonly Guid Template = Guid.Parse("5e000000-0000-4000-8000-0000000000d1");

    [Fact]
    public void The_row_keeps_this_plots_own_season_day_and_stage()
    {
        var log = Shared(World.Day);

        var entry = DailyLogPlotEntry.Derive(
            Guid.NewGuid(), log, World.PlotA,
            new PlotDaySeason(Cycle, "द्राक्ष", World.Day.AddDays(-40), DailyLogPlotEntry.DayZeroFromSchedule, Template, "फुलोरा"),
            [], World.Start);

        entry.DailyLogId.Should().Be(log.Id);
        ((Guid)entry.FarmId).Should().Be(World.FarmId, "the farm is read off the record, never taken from a caller (E4)");
        entry.PlotId.Should().Be(World.PlotA);
        entry.RecordDate.Should().Be(World.Day);
        entry.CropCycleId.Should().Be(Cycle);
        entry.CropName.Should().Be("द्राक्ष");
        entry.DayZeroDate.Should().Be(World.Day.AddDays(-40));
        entry.DayZeroSource.Should().Be("schedule");
        entry.ScheduleTemplateId.Should().Be(Template);
        entry.DayOfSeason.Should().Be(40);
        entry.StageName.Should().Be("फुलोरा");
        entry.ScheduleChecks.Should().NotBeNull().And.BeEmpty("checked: the record has no live work line");
        entry.DerivedAtUtc.Should().Be(World.Start);
    }

    [Fact]
    public void Day_zero_itself_is_day_0_the_same_count_the_product_facts_use()
    {
        Derived(World.Day, dayZero: World.Day).DayOfSeason.Should().Be(0);
        Derived(World.Day, dayZero: World.Day.AddDays(-1)).DayOfSeason.Should().Be(1);
    }

    [Fact]
    public void A_record_dated_before_day_zero_has_neither_a_day_nor_a_stage()
    {
        var entry = Derived(World.Day, dayZero: World.Day.AddDays(3), stage: "फुलोरा");

        entry.DayOfSeason.Should().BeNull("no day is counted backwards (P4)");
        entry.StageName.Should().BeNull();
        entry.DayZeroDate.Should().Be(World.Day.AddDays(3), "what the schedule says about the plot is still true");
    }

    [Fact]
    public void Where_nothing_is_known_about_the_plot_every_part_of_its_context_is_empty()
    {
        var entry = DailyLogPlotEntry.Derive(Guid.NewGuid(), Shared(World.Day), World.PlotB, season: null, checks: null, World.Start);

        entry.PlotId.Should().Be(World.PlotB);
        entry.CropCycleId.Should().BeNull();
        entry.CropName.Should().BeNull();
        entry.DayZeroDate.Should().BeNull();
        entry.DayZeroSource.Should().BeNull();
        entry.ScheduleTemplateId.Should().BeNull();
        entry.DayOfSeason.Should().BeNull();
        entry.StageName.Should().BeNull();
        entry.ScheduleChecks.Should().BeNull("nobody checked: an empty list would claim a check");
    }

    [Fact]
    public void A_row_is_only_ever_made_for_a_record_over_several_plots_and_only_for_a_plot_it_names()
    {
        var single = DailyLog.Create(
            Guid.NewGuid(), new FarmId(World.FarmId), World.PlotA, Cycle, new UserId(World.Owner), World.Day, null, null, World.Start);

        var onSingle = () => DailyLogPlotEntry.Derive(Guid.NewGuid(), single, World.PlotA, null, null, World.Start);
        var foreignPlot = () => DailyLogPlotEntry.Derive(Guid.NewGuid(), Shared(World.Day), World.PlotC, null, null, World.Start);

        onSingle.Should().Throw<InvalidOperationException>("a record of one plot carries its own context");
        foreignPlot.Should().Throw<InvalidOperationException>("a plot the record does not name gets nothing");
    }

    [Fact]
    public void A_day_cannot_be_stated_without_saying_where_it_counts_from_and_a_check_needs_a_season()
    {
        var log = Shared(World.Day);
        var noSource = () => DailyLogPlotEntry.Derive(
            Guid.NewGuid(), log, World.PlotA, new PlotDaySeason(Cycle, "द्राक्ष", World.Day, null, null, null), null, World.Start);
        var stageWithoutDayZero = () => DailyLogPlotEntry.Derive(
            Guid.NewGuid(), log, World.PlotA, new PlotDaySeason(Cycle, "द्राक्ष", null, null, null, "फुलोरा"), null, World.Start);
        var checkWithoutSeason = () => DailyLogPlotEntry.Derive(
            Guid.NewGuid(), log, World.PlotA, null, [], World.Start);

        noSource.Should().Throw<ArgumentException>();
        stageWithoutDayZero.Should().Throw<ArgumentException>();
        checkWithoutSeason.Should().Throw<ArgumentException>();
    }

    [Fact]
    public void The_row_has_no_place_for_a_quantity_labour_or_money()
    {
        var forbidden = new[] { "Quantity", "Qty", "Amount", "Cost", "Money", "Rupee", "Price", "Wage", "Worker", "Labour", "Split", "Share", "Area", "Dose", "Litre", "Hour" };

        var names = typeof(DailyLogPlotEntry).GetProperties().Select(p => p.Name).ToList();

        names.Should().NotContain(name => forbidden.Any(word => name.Contains(word, StringComparison.OrdinalIgnoreCase)),
            "the record's quantities exist once, on the record: a plot gets no part of them (P4, P7)");
    }

    [Fact]
    public void A_row_stands_for_its_record_only_while_the_record_is_where_it_was_derived()
    {
        var log = Shared(World.Day);
        var entry = DailyLogPlotEntry.Derive(Guid.NewGuid(), log, World.PlotB, null, null, World.Start);
        entry.IsFor(log).Should().BeTrue();

        log.MoveTo(DailyLogScope.MultiPlot, [World.PlotA, World.PlotC], null, null, World.Day, World.Start.AddMinutes(1));
        entry.IsFor(log).Should().BeFalse("the record left that plot");

        log.MoveTo(DailyLogScope.MultiPlot, [World.PlotA, World.PlotB], null, null, World.Day.AddDays(-1), World.Start.AddMinutes(2));
        entry.IsFor(log).Should().BeFalse("its day moved: the day and stage were counted for another date");

        log.MoveTo(DailyLogScope.MultiPlot, [World.PlotA, World.PlotB], null, null, World.Day, World.Start.AddMinutes(3));
        entry.IsFor(log).Should().BeTrue("same place and day again");

        log.MoveTo(DailyLogScope.Plot, [World.PlotB], World.PlotB, Cycle, World.Day, World.Start.AddMinutes(4));
        entry.IsFor(log).Should().BeFalse("a record of one plot carries its own context");

        entry.IsFor(Shared(World.Day)).Should().BeFalse("another record");
    }

    [Fact]
    public void The_current_rows_come_in_the_records_own_plot_order_one_per_plot_and_only_the_current_ones()
    {
        var log = DailyLog.CreateForMultiPlot(
            Guid.NewGuid(), new FarmId(World.FarmId), [World.PlotC, World.PlotA], new UserId(World.Owner), World.Day, null, null, World.Start);
        var a = DailyLogPlotEntry.Derive(Guid.NewGuid(), log, World.PlotA, null, null, World.Start);
        var c = DailyLogPlotEntry.Derive(Guid.NewGuid(), log, World.PlotC, null, null, World.Start);
        var stale = DailyLogPlotEntry.Derive(Guid.NewGuid(), Shared(World.Day), World.PlotB, null, null, World.Start);

        DailyLogPlotEntry.CurrentFor(log, [a, stale, c]).Should().Equal(c, a);
    }

    [Fact]
    public void Two_rows_that_say_the_same_thing_are_the_same_whatever_their_id_or_time_and_checks_survive_storage()
    {
        var log = Shared(World.Day);
        var season = new PlotDaySeason(Cycle, "द्राक्ष", World.Day.AddDays(-2), DailyLogPlotEntry.DayZeroFromCropCycleStart, Template, null);
        var task = Guid.NewGuid();
        var check = PlotScheduleCheck.Of(task, ComplianceResult.Matched(new ScheduleSubscriptionId(Guid.NewGuid()), new PrescribedTaskId(Guid.NewGuid()), 4, 2));

        var first = DailyLogPlotEntry.Derive(Guid.NewGuid(), log, World.PlotA, season, [check], World.Start);
        var again = DailyLogPlotEntry.Derive(Guid.NewGuid(), log, World.PlotA, season, [check], World.Start.AddDays(1));
        var other = DailyLogPlotEntry.Derive(Guid.NewGuid(), log, World.PlotA, season, [], World.Start);
        var unchecked_ = DailyLogPlotEntry.Derive(Guid.NewGuid(), log, World.PlotA, season, null, World.Start);

        first.SaysTheSameAs(again).Should().BeTrue();
        first.SaysTheSameAs(other).Should().BeFalse();
        other.SaysTheSameAs(unchecked_).Should().BeFalse("checked with nothing found is not the same statement as never checked");
        var held = first.ScheduleChecks!.Should().ContainSingle().Subject;
        held.Should().Be(check);
        held.Outcome.Should().Be(ComplianceOutcome.Late);
        held.DeltaDays.Should().Be(4);
        first.ScheduleChecksJson.Should().Contain("\"Late\"", "the verdict is stored by name, never by position");
    }

    // spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec, R003) - a day 0 stated after the record's day says that is where it came from.
    [Fact]
    public void A_day_count_with_no_schedule_or_stage_may_come_from_a_day_zero_stated_later()
    {
        var entry = DailyLogPlotEntry.Derive(
            Guid.NewGuid(), Shared(World.Day), World.PlotA,
            new PlotDaySeason(Cycle, "द्राक्ष", World.Day.AddDays(-9), DailyLogPlotEntry.DayZeroStatedLater, null, null), null, World.Start);

        (entry.DayZeroSource, entry.DayOfSeason, entry.ScheduleTemplateId, entry.StageName)
            .Should().Be(("stated-later", 9, null, null));
    }

    private static DailyLog Shared(DateOnly day) => DailyLog.CreateForMultiPlot(
        Guid.NewGuid(), new FarmId(World.FarmId), [World.PlotA, World.PlotB], new UserId(World.Owner), day, null, null, World.Start);

    private static DailyLogPlotEntry Derived(DateOnly day, DateOnly dayZero, string? stage = null) => DailyLogPlotEntry.Derive(
        Guid.NewGuid(), Shared(day), World.PlotA,
        new PlotDaySeason(Cycle, "द्राक्ष", dayZero, DailyLogPlotEntry.DayZeroFromSchedule, Template, stage), [], World.Start);
}
