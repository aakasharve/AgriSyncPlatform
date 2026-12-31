// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T21)
//
// "Events are not being recorded": on when no part of analytics.events covers the current month; while it is on, every
// number fed by app events is not measured with its reason, never a zero. Parts are named and bounded as the partition job
// makes them (events_p_YYYY_MM, a UTC month).

using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotEventStoreTests
{
    private static readonly DateTime Now = new(2026, 12, 11, 6, 30, 0, DateTimeKind.Utc);

    [Fact]
    public void No_current_month_part_turns_alert_on()
    {
        var state = PilotEventStore.State([Part(2026, 10), Part(2026, 11)], Now);

        state.AlertOn.Should().BeTrue("December 2026 has no part: every app event of the month is thrown away");
        state.CurrentMonth.Should().Be(new DateOnly(2026, 12, 1));
        state.NotMeasuredReason.Should().Be("events_not_recorded");
        state.NextMonthCovered.Should().BeFalse();
        PilotEventStore.State([], Now).AlertOn.Should().BeTrue("no part at all is the same");
    }

    [Fact]
    public void Part_present_alert_off()
    {
        var state = PilotEventStore.State([Part(2026, 11), Part(2026, 12), Part(2027, 1)], Now);

        state.AlertOn.Should().BeFalse();
        state.NotMeasuredReason.Should().BeNull();
        state.NextMonthCovered.Should().BeTrue("release gate item 11 also needs next month's part");
        state.Parts.Should().Equal("events_p_2026_11", "events_p_2026_12", "events_p_2027_01");
    }

    [Fact]
    public void Event_fed_boxes_blank_never_zero()
    {
        var off = PilotEventStore.State([Part(2026, 11)], Now);
        var on = PilotEventStore.State([Part(2026, 12)], Now);

        PilotEventStore.EventFedParts.Should().Contain(
            ["pilot.realWorkDays.typedTries", "pilot.lookedBack.openedPastRecord", "alert.crash", "alert.startedNotSaved.typed"],
            "the four event-fed parts the plan names");
        foreach (var part in PilotEventStore.EventFedParts)
        {
            var blank = PilotEventStore.EventFed(off, () => 0);
            blank.Count.Should().BeNull($"{part}: no events recorded is not zero events");
            blank.NotMeasuredReason.Should().Be(PilotEventStore.EventsNotRecorded, part);
        }

        var counted = PilotEventStore.EventFed(on, () => 0);
        counted.Count.Should().Be(0, "with the part present, a real zero is a zero");
        counted.NotMeasuredReason.Should().BeNull();
    }

    [Fact]
    public void A_part_that_covers_only_half_the_month_does_not_count()
    {
        var half = new PilotEventPart(
            "events_half", "FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2026-12-15 00:00:00+00')",
            new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2026, 12, 15, 0, 0, 0, DateTimeKind.Utc));
        var rest = new PilotEventPart(
            "events_rest", "FOR VALUES FROM ('2026-12-15 00:00:00+00') TO (MAXVALUE)",
            new DateTime(2026, 12, 15, 0, 0, 0, DateTimeKind.Utc), null);

        PilotEventStore.State([half], Now).AlertOn.Should().BeTrue("the second half of the month would be thrown away");
        PilotEventStore.State([half, rest], Now).AlertOn.Should().BeFalse("two parts together cover the month");
        PilotEventStore.State([new PilotEventPart("events_default", "DEFAULT", null, null)], Now).AlertOn
            .Should().BeFalse("a default part takes every row no other part takes");
        PilotEventStore.State([new PilotEventPart("events_odd", "FOR VALUES IN ('x')", null, null)], Now).AlertOn
            .Should().BeTrue("a bound that gives no instants covers nothing; it is never assumed");
    }

    private static PilotEventPart Part(int year, int month)
    {
        var from = new DateTime(year, month, 1, 0, 0, 0, DateTimeKind.Utc);
        var to = from.AddMonths(1);
        return new PilotEventPart(
            $"events_p_{year:D4}_{month:D2}",
            $"FOR VALUES FROM ('{from:yyyy-MM-dd} 05:30:00+05:30') TO ('{to:yyyy-MM-dd} 05:30:00+05:30')",
            from,
            to);
    }
}
