// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2)
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Domain.Crops;
using Xunit;

namespace ShramSafal.Domain.Tests.Crops;

/// <summary>
/// R16 L5 - a crop season may begin with land preparation (तयारी) before its day 1. The season's first day
/// (<see cref="CropCycle.StartDate"/>) is then the preparation day and never moves; day 1 is told at creation or once later.
/// No day 1 is ever invented (P4): while the plot is in तयारी, <see cref="CropCycle.DayOne"/> is null.
/// </summary>
public sealed class CropCyclePreparationTests
{
    // 10:00 UTC on 16 Dec 2026 = 15:30 in India: the farm's today is 16 Dec.
    private static readonly DateTime Now = new(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 12, 16);

    private static CropCycle Make(DateOnly start, DateOnly? prep = null, DateOnly? dayOne = null, DateOnly? end = null) =>
        CropCycle.Create(Guid.NewGuid(), new FarmId(Guid.NewGuid()), Guid.NewGuid(), "Sugarcane", CropCycle.UnstatedStage,
            start, end, Now, prep, dayOne);

    [Fact]
    public void An_ordinary_season_has_its_start_as_day_one_and_no_preparation()
    {
        var cycle = Make(Today.AddDays(-10));

        cycle.PreparationStartedOn.Should().BeNull();
        cycle.DayOneOn.Should().BeNull();
        cycle.DayOne.Should().Be(Today.AddDays(-10));
        cycle.InPreparation.Should().BeFalse();
    }

    [Fact]
    public void A_season_added_in_preparation_starts_on_the_preparation_day_and_has_no_day_one()
    {
        var prep = Today.AddDays(-4);
        var cycle = Make(prep, prep);

        cycle.StartDate.Should().Be(prep, "the season's window begins with the preparation");
        cycle.PreparationStartedOn.Should().Be(prep);
        cycle.DayOne.Should().BeNull("no day 1 is invented while the land is being made ready (P4)");
        cycle.InPreparation.Should().BeTrue();
    }

    [Fact]
    public void A_season_told_with_both_days_has_day_one_after_the_preparation()
    {
        var prep = Today.AddDays(-22);
        var cycle = Make(prep, prep, Today.AddDays(-14));

        cycle.DayOne.Should().Be(Today.AddDays(-14));
        cycle.InPreparation.Should().BeFalse();
    }

    [Fact]
    public void The_preparation_day_must_be_the_season_start()
    {
        var act = () => Make(Today.AddDays(-3), Today.AddDays(-5));

        act.Should().Throw<ArgumentException>().WithMessage("*Preparation*start*");
    }

    [Fact]
    public void A_day_one_without_a_preparation_day_is_refused()
    {
        var act = () => Make(Today.AddDays(-3), null, Today.AddDays(-1));

        act.Should().Throw<ArgumentException>().WithMessage("*Day 1*preparation*");
    }

    [Fact]
    public void A_preparation_day_on_the_farms_tomorrow_is_kept_as_a_record_dated_tomorrow_is()
    {
        // R17 review item 21: a phone whose clock runs a few minutes ahead near midnight dates the season tomorrow. A record
        // dated tomorrow is kept (LogDayRule), so the season it belongs to must be kept too, or every record on the plot is refused.
        var tomorrow = Today.AddDays(1);

        var cycle = Make(tomorrow, tomorrow);

        cycle.PreparationStartedOn.Should().Be(tomorrow);
        cycle.InPreparation.Should().BeTrue();
    }

    [Fact]
    public void A_preparation_day_after_the_farms_tomorrow_is_refused()
    {
        var dayAfterTomorrow = Today.AddDays(2);
        var act = () => Make(dayAfterTomorrow, dayAfterTomorrow);

        act.Should().Throw<ArgumentException>().WithMessage("Preparation day cannot be after the farm's tomorrow.*");
    }

    [Fact]
    public void A_preparation_day_is_read_on_the_farms_india_day_not_utc()
    {
        // 20:00 UTC on 16 Dec = 01:30 on 17 Dec in India: the farmer's today is 17 Dec, so 17 Dec is not in the future.
        var lateUtc = new DateTime(2026, 12, 16, 20, 0, 0, DateTimeKind.Utc);
        var prep = new DateOnly(2026, 12, 17);

        var cycle = CropCycle.Create(Guid.NewGuid(), new FarmId(Guid.NewGuid()), Guid.NewGuid(), "Sugarcane", "unstated", prep, null, lateUtc, prep);

        cycle.PreparationStartedOn.Should().Be(prep);
    }

    [Fact]
    public void A_day_one_before_the_preparation_day_is_refused()
    {
        var prep = Today.AddDays(-4);
        var act = () => Make(prep, prep, prep.AddDays(-1));

        act.Should().Throw<ArgumentException>().WithMessage("*Day 1*before*preparation*");
    }

    [Fact]
    public void A_day_one_on_the_farms_tomorrow_is_kept_as_a_record_dated_tomorrow_is()
    {
        var prep = Today.AddDays(-4);

        var cycle = Make(prep, prep, Today.AddDays(1));

        cycle.DayOne.Should().Be(Today.AddDays(1));
    }

    [Fact]
    public void A_day_one_after_the_farms_tomorrow_is_refused()
    {
        var prep = Today.AddDays(-4);
        var act = () => Make(prep, prep, Today.AddDays(2));

        act.Should().Throw<ArgumentException>().WithMessage("Day 1 cannot be after the farm's tomorrow.*");
    }

    [Fact]
    public void The_preparation_rule_and_the_record_rule_refuse_the_same_days()
    {
        // The one rule both sides follow: LogDayRule.IsAfterFarmTomorrow, on the farm's India day.
        for (var offset = -3; offset <= 3; offset++)
        {
            var day = Today.AddDays(offset);
            var recordRefused = ShramSafal.Domain.Logs.LogDayRule.IsAfterFarmTomorrow(day, Now);
            var seasonRefused = CropCycle.PreparationProblem(day, null, day, null, Now) is not null;

            seasonRefused.Should().Be(recordRefused, $"a season prepared on today{offset:+#;-#;+0} is refused exactly when a record on it is");
        }
    }

    [Fact]
    public void Recording_day_one_later_sets_it_once_and_never_moves_the_season_start()
    {
        var prep = Today.AddDays(-4);
        var cycle = Make(prep, prep);
        var later = Now.AddHours(1);

        var outcome = cycle.RecordDayOne(Today.AddDays(-1), later);

        outcome.Should().Be(DayOneOutcome.Recorded);
        cycle.DayOneOn.Should().Be(Today.AddDays(-1));
        cycle.DayOne.Should().Be(Today.AddDays(-1));
        cycle.InPreparation.Should().BeFalse();
        cycle.StartDate.Should().Be(prep, "the season's window never moves: records already placed in it stay");
        cycle.PreparationStartedOn.Should().Be(prep);
        cycle.ModifiedAtUtc.Should().Be(later);
    }

    [Fact]
    public void Recording_the_same_day_again_changes_nothing()
    {
        var prep = Today.AddDays(-4);
        var cycle = Make(prep, prep);
        cycle.RecordDayOne(Today, Now);
        var modified = cycle.ModifiedAtUtc;

        var outcome = cycle.RecordDayOne(Today, Now.AddHours(2));

        outcome.Should().Be(DayOneOutcome.AlreadyThisDay);
        cycle.ModifiedAtUtc.Should().Be(modified);
    }

    [Fact]
    public void A_different_day_after_one_was_recorded_is_refused_and_the_first_stays()
    {
        var prep = Today.AddDays(-4);
        var cycle = Make(prep, prep);
        cycle.RecordDayOne(Today.AddDays(-2), Now);

        var outcome = cycle.RecordDayOne(Today, Now);

        outcome.Should().Be(DayOneOutcome.AlreadyRecorded);
        cycle.DayOneOn.Should().Be(Today.AddDays(-2));
    }

    [Fact]
    public void A_season_with_no_preparation_cannot_be_given_a_day_one()
    {
        var cycle = Make(Today.AddDays(-10));

        cycle.RecordDayOne(Today, Now).Should().Be(DayOneOutcome.NoPreparation);
        cycle.DayOneOn.Should().BeNull();
        cycle.DayOne.Should().Be(Today.AddDays(-10));
    }

    [Fact]
    public void Recording_a_day_one_on_the_preparation_day_is_allowed()
    {
        var prep = Today.AddDays(-4);
        var cycle = Make(prep, prep);

        cycle.RecordDayOne(prep, Now).Should().Be(DayOneOutcome.Recorded);
    }

    [Fact]
    public void Recording_a_day_one_before_the_preparation_or_after_the_farms_tomorrow_is_refused()
    {
        var prep = Today.AddDays(-4);
        var cycle = Make(prep, prep);

        cycle.RecordDayOne(prep.AddDays(-1), Now).Should().Be(DayOneOutcome.BeforePreparation);
        cycle.RecordDayOne(Today.AddDays(2), Now).Should().Be(DayOneOutcome.AfterFarmTomorrow);
        cycle.DayOneOn.Should().BeNull();
        cycle.InPreparation.Should().BeTrue();
    }

    [Fact]
    public void Recording_a_day_one_on_the_farms_tomorrow_is_kept_as_a_record_dated_tomorrow_is()
    {
        var prep = Today.AddDays(-4);
        var cycle = Make(prep, prep);

        cycle.RecordDayOne(Today.AddDays(1), Now).Should().Be(DayOneOutcome.Recorded);
        cycle.DayOneOn.Should().Be(Today.AddDays(1));
    }

    [Fact]
    public void Recording_a_day_one_after_the_season_ended_is_refused()
    {
        var prep = Today.AddDays(-20);
        var cycle = Make(prep, prep, end: Today.AddDays(-5));

        cycle.RecordDayOne(Today.AddDays(-2), Now).Should().Be(DayOneOutcome.AfterSeasonEnd);
        cycle.DayOneOn.Should().BeNull();
    }
}
