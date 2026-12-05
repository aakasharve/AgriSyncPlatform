// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205; CTO rulings 5 Dec; doctrine P4) - what one plot-season's
// followings say about ONE day: the schedule that covered it, and the day 0 stated for it
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Schedules;
using Xunit;

namespace ShramSafal.Domain.Tests.Schedules;

public sealed class ScheduleOnDayTests
{
    private static readonly Guid Farm = Guid.Parse("5f000000-0000-4000-8000-0000000000f1");
    private static readonly Guid Plot = Guid.Parse("5f000000-0000-4000-8000-0000000000a1");
    private static readonly Guid Season = Guid.Parse("5f000000-0000-4000-8000-0000000000c1");
    private static readonly Guid Owner = Guid.Parse("5f000000-0000-4000-8000-000000000001");
    private static readonly Guid First = Guid.Parse("5f000000-0000-4000-8000-0000000000d1");
    private static readonly Guid Second = Guid.Parse("5f000000-0000-4000-8000-0000000000d2");
    private static readonly DateOnly Day = new(2026, 12, 4);

    [Fact]
    public void Nothing_ever_followed_is_unknown() => On(Day, []).Should().BeNull();

    [Fact]
    public void A_schedule_left_after_the_day_still_answers_for_that_day()
    {
        var taken = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        taken.Abandon(Noon(Day.AddDays(3)));

        Says(Day, [taken]).Should().Be((taken, (DateOnly?)Day.AddDays(-40), false));
        On(Day.AddDays(3), [taken])!.Followed.Should().BeSameAs(taken, "it was followed on the day it was left");
    }

    [Fact]
    public void After_the_last_one_was_left_with_nothing_taken_up_since_the_day_is_unknown()
    {
        var taken = Taken(First, Day.AddDays(-30));
        taken.Complete(Noon(Day.AddDays(-5)));

        On(Day, [taken]).Should().BeNull();
    }

    [Fact]
    public void A_switch_after_the_day_keeps_the_schedule_followed_then_and_the_switch_day_takes_the_new_one()
    {
        var old = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        var next = Switched(old, Second, Day.AddDays(3));

        On(Day, [old, next])!.Followed.Should().BeSameAs(old);
        On(Day.AddDays(3), [old, next])!.Followed.Should().BeSameAs(next);
        On(Day.AddDays(9), [old, next])!.Followed.Should().BeSameAs(next);
    }

    // ── no following covered the day: no schedule, at most a day 0 stated since (R003) ─────────────

    [Fact]
    public void A_day_before_the_first_following_gets_no_schedule_only_a_day_zero_stated_since()
    {
        var old = Taken(First, Day.AddDays(2), Day.AddDays(-40));
        var next = Switched(old, Second, Day.AddDays(9));

        Says(Day, [next, old]).Should().Be(((ScheduleSubscription?)null, (DateOnly?)Day.AddDays(-40), true));
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData(-3, -3)]
    [InlineData(2, null)]
    public void A_day_between_two_followings_gets_no_schedule_and_only_a_later_day_zero_on_or_before_it(int? stated, int? counts)
    {
        var left = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        left.Abandon(Noon(Day.AddDays(-10)));
        var later = Taken(Second, Day.AddDays(5), stated is { } s ? Day.AddDays(s) : null);

        var on = On(Day, [left, later]);

        if (counts is { } c)
        {
            on.Should().Be(new ScheduleOnDay(null, Day.AddDays(c), true));
        }
        else
        {
            on.Should().BeNull("the day is unknown: no season-start fallback, and the day 0 of the one he had left does not apply");
        }
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData(-40, -40)]
    [InlineData(1, null)]
    public void A_day_before_the_first_following_has_a_day_zero_only_when_one_stated_since_reaches_it(int? stated, int? counts)
    {
        var first = Taken(First, Day.AddDays(2), stated is { } s ? Day.AddDays(s) : null);

        var on = On(Day, [first]);

        if (counts is { } c)
        {
            on.Should().Be(new ScheduleOnDay(null, Day.AddDays(c), true));
        }
        else
        {
            on.Should().BeNull();
        }
    }

    // ── a following taken and dropped the same day speaks for no day (R002) ────────────────────────

    [Fact]
    public void A_following_taken_and_dropped_the_same_day_speaks_for_no_day_not_even_that_one()
    {
        var mistake = Taken(First, Day.AddDays(2), Day.AddDays(-40));
        mistake.Abandon(Noon(Day.AddDays(2)));
        var kept = Taken(Second, Day.AddDays(4));

        On(Day, [mistake, kept]).Should().BeNull();
        On(Day.AddDays(2), [mistake, kept]).Should().BeNull();
    }

    [Fact]
    public void Where_the_only_following_was_taken_and_dropped_the_same_day_the_schedule_fields_are_unknown()
    {
        var mistake = Taken(First, Day.AddDays(2), Day.AddDays(-40));
        mistake.Abandon(Noon(Day.AddDays(2)));

        On(Day, [mistake]).Should().BeNull();
        On(Day.AddDays(2), [mistake]).Should().BeNull();
        On(Day.AddDays(9), [mistake]).Should().BeNull();
    }

    [Fact]
    public void A_schedule_completed_the_day_it_was_taken_up_covers_that_day()
    {
        var done = Taken(First, Day, Day.AddDays(-40));
        done.Complete(Noon(Day).AddHours(1));

        Says(Day, [done]).Should().Be((done, (DateOnly?)Day.AddDays(-40), false));
        On(Day.AddDays(1), [done]).Should().BeNull();
    }

    [Fact]
    public void Two_switches_in_one_day_leave_the_one_held_at_the_days_end()
    {
        var before = Taken(First, Day.AddDays(-30));
        var between = Switched(before, Second, Day);
        var after = Switched(between, First, Day);

        On(Day, [before, between, after])!.Followed.Should().BeSameAs(after);
        On(Day.AddDays(-1), [before, between, after])!.Followed.Should().BeSameAs(before);
    }

    // ── a followed day: only a switch from the covering following puts its day 0 right ─────────────

    [Fact]
    public void A_corrected_day_zero_replaces_the_value_on_the_days_from_that_day_zero_on()
    {
        var wrong = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        var right = Switched(wrong, First, Day.AddDays(3), Day.AddDays(-33));

        Says(Day.AddDays(-20), [wrong, right]).Should().Be((wrong, (DateOnly?)Day.AddDays(-33), true));
    }

    [Fact]
    public void A_later_day_zero_reaches_back_only_to_the_days_from_it_on_whichever_schedule_he_switched_to()
    {
        var old = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        var other = Switched(old, Second, Day.AddDays(3), Day.AddDays(-5));

        Says(Day, [old, other]).Should().Be((old, (DateOnly?)Day.AddDays(-5), true), "the day 0 is the plot's");
        Says(Day.AddDays(-10), [old, other]).Should().Be((old, (DateOnly?)Day.AddDays(-40), false), "before the new one, nothing changes");
    }

    [Fact]
    public void Taking_a_schedule_again_with_a_day_zero_later_in_the_season_never_blanks_an_earlier_record()
    {
        var old = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        var again = Switched(old, First, Day.AddDays(10), Day.AddDays(8));

        Says(Day, [old, again]).Should().Be((old, (DateOnly?)Day.AddDays(-40), false));
        Says(Day.AddDays(9), [old, again]).Should().Be((old, (DateOnly?)Day.AddDays(8), true));
    }

    [Fact]
    public void A_following_that_names_no_day_zero_does_not_take_the_one_he_had_left()
    {
        var first = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        first.Abandon(Noon(Day.AddDays(2)));
        var silent = Taken(First, Day.AddDays(3));

        Says(Day, [first, silent]).Should().Be((first, (DateOnly?)Day.AddDays(-40), false));
        Says(Day.AddDays(5), [first, silent]).Should().Be(
            (silent, (DateOnly?)null, false), "the season's own start answers, as the plot page does for a following with no date");

        silent.Abandon(Noon(Day.AddDays(6)));
        var anew = Taken(First, Day.AddDays(7), Day.AddDays(-35));

        Says(Day, [first, silent, anew]).Should().Be((first, (DateOnly?)Day.AddDays(-40), false), "taking one up anew switches nothing");
        Says(Day.AddDays(5), [first, silent, anew]).Should().Be((silent, (DateOnly?)null, false));
        Says(Day.AddDays(-35), [first, silent, anew]).Should().Be(
            ((ScheduleSubscription?)null, (DateOnly?)Day.AddDays(-35), true), "a day nothing covered takes the latest one named since");
    }

    [Theory]
    [InlineData(-33, -33, true)]
    [InlineData(1, -40, false)]
    public void Down_a_chain_of_switches_the_latest_day_zero_counts_and_one_put_right_at_once_does_not(int second, int counts, bool later)
    {
        var held = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        var slip = Switched(held, Second, Day.AddDays(3), Day.AddDays(-5));
        var putRight = Switched(slip, First, Day.AddDays(3), Day.AddDays(second), hour: 1);

        Says(Day, [putRight, slip, held]).Should().Be((held, (DateOnly?)Day.AddDays(counts), later));
    }

    [Fact]
    public void A_day_zero_named_two_switches_on_still_puts_the_covering_ones_right()
    {
        var held = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        var carriedOn = Switched(held, Second, Day.AddDays(3));
        var named = Switched(carriedOn, First, Day.AddDays(9), Day.AddDays(-35));

        Says(Day, [named, carriedOn, held]).Should().Be((held, (DateOnly?)Day.AddDays(-35), true));
        Says(Day.AddDays(5), [named, carriedOn, held]).Should().Be((carriedOn, (DateOnly?)Day.AddDays(-35), true));
    }

    [Fact]
    public void A_day_zero_named_by_switching_an_added_schedule_never_moves_the_followed_ones()
    {
        var main = Taken(First, Day.AddDays(-30), Day.AddDays(-40), slot: 1);
        var added = Taken(Second, Day.AddDays(-25), Day.AddDays(-20), slot: 2);
        var swapped = Switched(added, Guid.NewGuid(), Day.AddDays(3), Day.AddDays(-35));

        Says(Day, [main, added, swapped]).Should().Be((main, (DateOnly?)Day.AddDays(-40), false));
    }

    // ── put right at once: switched away the same day by a switch naming another day 0 ──────────────

    [Fact]
    public void A_day_zero_put_right_the_same_day_leaves_nothing_of_the_wrong_one()
    {
        var wrong = Taken(First, Day, Day.AddDays(-40));
        var right = Switched(wrong, First, Day, Day.AddDays(-2), hour: 1);

        On(Day.AddDays(-10), [wrong, right]).Should().BeNull("the wrong one speaks for no day, and the right one is later than this day");
        Says(Day.AddDays(-1), [wrong, right]).Should().Be(((ScheduleSubscription?)null, (DateOnly?)Day.AddDays(-2), true));
        Says(Day, [wrong, right]).Should().Be((right, (DateOnly?)Day.AddDays(-2), false));
    }

    [Theory]
    [InlineData(null)]
    [InlineData(-40)]
    public void A_switch_the_same_day_that_names_no_other_day_zero_silences_nothing(int? named)
    {
        var first = Taken(First, Day, Day.AddDays(-40));
        var next = Switched(first, Second, Day, named is { } n ? Day.AddDays(n) : null, hour: 1);

        Says(Day.AddDays(-10), [first, next]).Should().Be(((ScheduleSubscription?)null, (DateOnly?)Day.AddDays(-40), true));
    }

    [Fact]
    public void A_switch_that_names_no_day_zero_states_nothing_about_the_records_before_it()
    {
        var old = Taken(First, Day.AddDays(-30), Day.AddDays(-40));
        var next = Switched(old, Second, Day.AddDays(3));

        Says(Day, [old, next]).Should().Be((old, (DateOnly?)Day.AddDays(-40), false));
        Says(Day.AddDays(5), [old, next]).Should().Be((next, (DateOnly?)Day.AddDays(-40), false), "the day 0 was carried onto the new one");
    }

    [Fact]
    public void Switching_an_added_schedule_without_naming_a_day_zero_never_moves_the_main_ones()
    {
        var main = Taken(First, Day.AddDays(-30), Day.AddDays(-40), slot: 1);
        var added = Taken(Second, Day.AddDays(-25), Day.AddDays(-20), slot: 2);
        var swapped = Switched(added, Guid.NewGuid(), Day.AddDays(3));

        Says(Day, [main, added, swapped]).Should().Be((main, (DateOnly?)Day.AddDays(-40), false));
    }

    [Fact]
    public void A_new_version_of_his_own_schedule_states_nothing_about_the_records_before_it()
    {
        var own = new MainScheduleFacts(null, false, TenantScope.Team, Owner, HasStages: true);
        var first = Taken(First, Day.AddDays(-30), Day.AddDays(-40), ScheduleOrigin.Own, 0);
        var version = Taken(Second, Day.AddDays(3), Day.AddDays(-40), ScheduleOrigin.Own, 0, carried: true);
        first.Migrate(version.SubscriptionId, ScheduleMigrationReason.Other, Noon(Day.AddDays(3)));

        ScheduleOnDay.Pick([first, version], Day, _ => own, Owner).Should().Be(new ScheduleOnDay(first, Day.AddDays(-40), false));
    }

    [Fact]
    public void An_added_schedule_that_was_never_main_never_overrides_the_main_ones_day_zero()
    {
        var main = Taken(First, Day.AddDays(-30), Day.AddDays(-40), slot: 1);
        var added = Taken(Second, Day.AddDays(3), Day.AddDays(-20), slot: 2);

        Says(Day, [main, added]).Should().Be((main, (DateOnly?)Day.AddDays(-40), false));
        Says(Day.AddDays(5), [main, added]).Should().Be((main, (DateOnly?)Day.AddDays(-40), false));
    }

    [Fact]
    public void An_added_schedule_that_was_main_when_taken_up_dates_only_the_days_nothing_covered()
    {
        var outside = Taken(First, Day.AddDays(-30), Day.AddDays(-40), slot: 1);
        var checkedOne = Taken(Second, Day.AddDays(3), Day.AddDays(-33), slot: 2, check: ScheduleCheckState.Checked);
        ScheduleOnDay? OnWithCheck(DateOnly day) => ScheduleOnDay.Pick(
            [outside, checkedOne], day,
            id => id.Value == Second ? new MainScheduleFacts(ScheduleOwnerType.Institution, true) : null,
            Owner);

        OnWithCheck(Day).Should().Be(new ScheduleOnDay(outside, Day.AddDays(-40), false), "an addition never moves a followed day");
        OnWithCheck(Day.AddDays(-31)).Should().Be(new ScheduleOnDay(null, Day.AddDays(-33), true));
        OnWithCheck(Day.AddDays(-35)).Should().Be(new ScheduleOnDay(null, Day.AddDays(-40), true), "the later one is after this day");
    }

    [Fact]
    public void An_added_schedule_that_becomes_main_when_the_other_is_left_moves_nothing_earlier()
    {
        var main = Taken(First, Day.AddDays(-30), Day.AddDays(-40), slot: 1);
        var added = Taken(Second, Day.AddDays(3), Day.AddDays(-33), slot: 2);
        main.Abandon(Noon(Day.AddDays(8)));

        Says(Day, [main, added]).Should().Be((main, (DateOnly?)Day.AddDays(-40), false));
        Says(Day.AddDays(-31), [main, added]).Should().Be(
            ((ScheduleSubscription?)null, (DateOnly?)Day.AddDays(-40), true), "when the added one named its date it was not the main one");
    }

    [Fact]
    public void The_version_followed_that_day_names_the_schedule_whatever_a_later_version_corrected()
    {
        var first = Taken(First, Day.AddDays(-30), Day.AddDays(-40), ScheduleOrigin.Own, 0);
        var newer = Switched(first, Second, Day.AddDays(3), Day.AddDays(-33));

        Says(Day, [first, newer]).Should().Be((first, (DateOnly?)Day.AddDays(-33), true));
    }

    [Fact]
    public void A_following_that_states_no_day_zero_leaves_it_empty_for_the_seasons_start_to_answer()
    {
        var taken = Taken(First, Day.AddDays(-30));

        Says(Day, [taken]).Should().Be((taken, (DateOnly?)null, false));
    }

    [Fact]
    public void A_day_before_the_day_zero_its_own_following_states_keeps_that_day_zero()
    {
        var taken = Taken(First, Day.AddDays(-30), Day.AddDays(5));

        Says(Day, [taken]).Should().Be((taken, (DateOnly?)Day.AddDays(5), false), "the record is before day 0: no day is counted");
    }

    // ── which of several (R005) ────────────────────────────────────────────────────────────────────

    [Fact]
    public void Several_followed_that_day_are_ranked_by_what_the_check_said_when_each_was_taken_up()
    {
        var uncheckedThen = Taken(First, Day.AddDays(-30), slot: 1, check: ScheduleCheckState.NotChecked);
        var checkedThen = Taken(Second, Day.AddDays(-20), slot: 2, check: ScheduleCheckState.Checked);
        checkedThen.Abandon(Noon(Day.AddDays(4)));

        // today's facts say the opposite: the first was checked since, the second withdrawn
        var on = ScheduleOnDay.Pick(
            [uncheckedThen, checkedThen], Day,
            id => new MainScheduleFacts(ScheduleOwnerType.Institution, id.Value == First),
            Owner)!;

        on.Followed.Should().BeSameAs(checkedThen);
    }

    // ── the farmer's own time of a choice (R006) ───────────────────────────────────────────────────

    [Fact]
    public void The_day_a_following_began_and_ended_is_the_day_the_farmer_decided_it()
    {
        var taken = Taken(First, Day.AddDays(3), decided: Noon(Day.AddDays(-1)));

        On(Day, [taken])!.Followed.Should().BeSameAs(taken, "he decided it the day before, though it reached the server later");

        taken.Abandon(Noon(Day.AddDays(9)), Noon(Day.AddDays(1)));

        On(Day.AddDays(1), [taken])!.Followed.Should().BeSameAs(taken);
        On(Day.AddDays(2), [taken]).Should().BeNull("he had left it by then");
    }

    [Fact]
    public void An_added_schedule_that_was_main_for_a_while_never_puts_its_date_on_the_covering_ones_days()
    {
        var kept = Taken(First, Day.AddDays(-30), Day.AddDays(-40), slot: 2);
        var tried = Taken(Second, Day.AddDays(-20), Day.AddDays(-33), slot: 1);
        tried.Abandon(Noon(Day.AddDays(-10)));

        Says(Day, [kept, tried]).Should().Be((kept, (DateOnly?)Day.AddDays(-40), false));
        Says(Day.AddDays(-15), [kept, tried]).Should().Be((tried, (DateOnly?)Day.AddDays(-33), false), "its own days keep its own date");
    }

    [Fact]
    public void Day_zeros_are_ordered_as_the_farmer_decided_them_not_as_they_arrived()
    {
        var arrivedFirstDecidedLast = Taken(Second, Day.AddDays(5), Day.AddDays(-36), slot: 1, decided: Noon(Day.AddDays(4)));
        var arrivedLastDecidedFirst = Taken(First, Day.AddDays(8), Day.AddDays(-31), slot: 2, decided: Noon(Day.AddDays(2)));

        Says(Day, [arrivedFirstDecidedLast, arrivedLastDecidedFirst]).Should().Be(
            ((ScheduleSubscription?)null, (DateOnly?)Day.AddDays(-36), true));
    }

    private static ScheduleOnDay? On(DateOnly day, IReadOnlyList<ScheduleSubscription> ofSeason) =>
        ScheduleOnDay.Pick(ofSeason, day, _ => null, Owner);

    private static (ScheduleSubscription? Followed, DateOnly? DayZero, bool StatedLater) Says(
        DateOnly day, IReadOnlyList<ScheduleSubscription> ofSeason)
    {
        var on = On(day, ofSeason);
        on.Should().NotBeNull();
        return (on!.Followed, on.ReferenceDate, on.StatedLater);
    }

    private static DateTime Noon(DateOnly day) => day.ToDateTime(new TimeOnly(6, 30), DateTimeKind.Utc);

    private static ScheduleSubscription Taken(
        Guid template, DateOnly on, DateOnly? dayZero = null, ScheduleOrigin origin = ScheduleOrigin.Outside, short slot = 1,
        ScheduleCheckState? check = null, DateTime? decided = null, bool carried = false, int hour = 0) =>
        ScheduleSubscription.Adopt(
            Guid.NewGuid(), new FarmId(Farm), Plot, Season, "grape", new ScheduleTemplateId(template), "v1", Noon(on).AddHours(hour),
            dayZero, origin, check, slot, decided, carried);

    private static ScheduleSubscription Switched(
        ScheduleSubscription from, Guid to, DateOnly on, DateOnly? dayZero = null, int hour = 0)
    {
        var next = Taken(to, on, dayZero ?? from.ReferenceDate, from.Origin!.Value, from.Slot!.Value, carried: dayZero is null, hour: hour);
        from.Migrate(next.SubscriptionId, ScheduleMigrationReason.Other, Noon(on).AddHours(hour));
        return next;
    }
}
