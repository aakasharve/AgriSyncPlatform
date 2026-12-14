// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T7, D-213)
//
// The main number: days we know farmers did it on their own, per eligible farm, inactive farms included; the estimate beside it;
// settling Wednesday 00:00 India time and "changed since settled". Made-up GUIDs and dates only. The week is Monday 2026-11-30
// to Sunday 2026-12-06; it settles Wednesday 2026-12-09 00:00 India time (2026-12-08 18:30 UTC). India is UTC+05:30.

using FluentAssertions;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotMainNumberTests
{
    private static readonly Guid Owner = G("0a01");
    private static readonly Guid Helper = G("0a02");
    private static readonly Guid Staff = G("5a01");
    private static readonly DateOnly Monday = new(2026, 11, 30);
    private static readonly DateOnly StartDay = new(2026, 11, 25);
    private static readonly DateTime Now = new(2026, 12, 11, 12, 0, 0, DateTimeKind.Utc);
    private static readonly IReadOnlySet<Guid> NoneExcluded = new HashSet<Guid>();

    [Fact]
    public void Inactive_farms_in_the_average()
    {
        var farms = Enumerable.Range(0, 10).Select(i => Farm(G($"f{i:D3}"), StartDay)).ToList();
        var rows = new List<PilotLogRow>();
        var events = new List<PilotResearchEvent>();
        foreach (var (farm, f) in farms.Take(2).Select((farm, f) => (farm, f)))
        {
            for (var d = 0; d < 5; d++)
            {
                var day = Monday.AddDays(d);
                var id = G($"10{f}{d}");
                rows.Add(Row(farm.FarmId, id, day, Ist(day, 19)));
                events.Add(Answer(farm.FarmId, day, PilotTrigger.TheyDid, PilotAssistance.Alone, PilotEvidence.FarmerReport, record: id));
            }
        }

        var week = PilotMainNumber.Week(rows, farms, NoneExcluded, events, Monday, Now);

        week.Live.EligibleFarms.Should().Be(10, "the 8 farms that recorded nothing are still pilot farms");
        week.Live.FarmDaysWeKnow.Should().Be(10);
        week.Live.Strict.Should().Be(1.0m, "2 of 10 farms active, 5 we-know days each: 10 days over 10 farms");
        week.Live.Estimate.Should().Be(1.0m);
        week.Live.FarmsChecked.Should().Be(2);
        week.NoFarmsReason.Should().BeNull();
        week.TestGoalDays.Should().Be(4);
    }

    [Fact]
    public void Estimate_never_below_strict()
    {
        Guid a = G("fa01"), b = G("fb01"), c = G("fc01");
        var farms = new[] { Farm(a, StartDay), Farm(b, StartDay), Farm(c, StartDay) };
        var tue = Monday.AddDays(1);
        var wed = Monday.AddDays(2);
        Guid aMon = G("1001"), aTue = G("1002"), aTueHelped = G("1003"), cMon = G("1006"), cTue = G("1007");
        var rows = new[]
        {
            Row(a, aMon, Monday, Ist(Monday, 19)),
            Row(a, aTue, tue, Ist(tue, 19)),
            Row(a, aTueHelped, tue, Ist(tue, 8)), // a morning entry we guided: the day still has a we-know record
            Row(b, G("1004"), Monday, Ist(Monday, 19)),
            Row(b, G("1005"), tue, Ist(tue, 19)),
            Row(b, G("1008"), wed, Ist(wed, 19)),
            Row(c, cMon, Monday, Ist(Monday, 19)),
            Row(c, cTue, tue, Ist(tue, 19)),
            Row(c, G("1009"), wed, Ist(wed, 19), confirmed: false), // saved, never confirmed: no class at all
        };
        var events = new[]
        {
            Answer(a, Monday, PilotTrigger.TheyDid, PilotAssistance.Alone, PilotEvidence.Observed, record: aMon),
            Answer(a, tue, PilotTrigger.TheyDid, PilotAssistance.Alone, PilotEvidence.FarmerReport, record: aTue),
            Answer(a, tue, PilotTrigger.TheyDid, PilotAssistance.StepByStep, PilotEvidence.Observed, record: aTueHelped),
            Answer(c, Monday, PilotTrigger.TheyDid, PilotAssistance.SmallTip, PilotEvidence.Observed, record: cMon),
            Answer(c, tue, PilotTrigger.DontKnow, PilotAssistance.Alone, PilotEvidence.FarmerReport, record: cTue),
        };

        var live = PilotMainNumber.Week(rows, farms, NoneExcluded, events, Monday, Now).Live;

        live.FarmDaysWeKnow.Should().Be(2, "farm A's Tuesday takes its best class once");
        live.FarmDaysWeKnowOrSeems.Should().Be(5, "farm B's three days with no help recorded only seem so");
        live.Strict.Should().Be(2m / 3);
        live.Estimate.Should().Be(5m / 3);
        live.Estimate.Should().BeGreaterThanOrEqualTo(live.Strict!.Value);
        live.FarmerLedDays.Should().Be(1);
        live.NotKnownDays.Should().Be(1);
        live.StepByStepDays.Should().Be(0, "the guided entry's day also has a we-know entry");
        live.FarmsChecked.Should().Be(2, "farms A and C have answers the team saw or was told; B has none");
    }

    [Fact]
    public void Joined_mid_week_shown_apart()
    {
        Guid a = G("fa01"), joined = G("fd01"), nextWeek = G("fe01");
        var farms = new[] { Farm(a, StartDay), Farm(joined, Monday.AddDays(2)), Farm(nextWeek, Monday.AddDays(7)) };
        var rows = new List<PilotLogRow> { Row(a, G("1101"), Monday, Ist(Monday, 19)) };
        var events = new List<PilotResearchEvent> { Answer(a, Monday, PilotTrigger.TheyDid, PilotAssistance.Alone, PilotEvidence.Observed, record: G("1101")) };
        for (var d = 2; d < 5; d++)
        {
            var day = Monday.AddDays(d);
            var id = G($"110{d}");
            rows.Add(Row(joined, id, day, Ist(day, 19)));
            events.Add(Answer(joined, day, PilotTrigger.TheyDid, PilotAssistance.Alone, PilotEvidence.Observed, record: id));
        }

        var week = PilotMainNumber.Week(rows, farms, NoneExcluded, events, Monday, Now);

        week.JoinedThisWeek.Should().Equal(joined);
        week.Live.EligibleFarms.Should().Be(1, "a farm that started inside the week is never averaged in");
        week.Live.FarmDaysWeKnow.Should().Be(1, "the new farm's 3 days are not in the figure");
        week.Live.Strict.Should().Be(1m);
        week.Live.FarmsChecked.Should().Be(1);
    }

    [Fact]
    public void Settling_until_wednesday()
    {
        var farms = new[] { Farm(G("fa01"), StartDay) };
        var rows = new[] { Row(G("fa01"), G("1201"), Monday, Ist(Monday, 19)) };
        var settlesAt = new DateTime(2026, 12, 8, 18, 30, 0, DateTimeKind.Utc);
        PilotMainNumber.SettlesAtUtc(Monday).Should().Be(settlesAt, "Wednesday 00:00 India time after the week");

        var tuesdayNight = PilotMainNumber.Week(rows, farms, NoneExcluded, [], Monday, settlesAt.AddSeconds(-1));
        tuesdayNight.Settled.Should().BeFalse();
        tuesdayNight.AtSettling.Should().BeNull();
        tuesdayNight.ChangedSinceSettledWeKnowDays.Should().BeNull("nothing has settled yet, so nothing changed since");
        tuesdayNight.ChangedSinceSettledEstimateDays.Should().BeNull();
        tuesdayNight.Live.FarmDaysWeKnowOrSeems.Should().Be(1);

        var wednesday = PilotMainNumber.Week(rows, farms, NoneExcluded, [], Monday, settlesAt);
        wednesday.Settled.Should().BeTrue();
        wednesday.AtSettling!.FarmDaysWeKnowOrSeems.Should().Be(1);
        wednesday.ChangedSinceSettledWeKnowDays.Should().Be(0);
        wednesday.ChangedSinceSettledEstimateDays.Should().Be(0);
    }

    [Fact]
    public void Late_entry_shows_plus_one()
    {
        var a = G("fa01");
        var farms = new[] { Farm(a, StartDay) };
        var sunday = Monday.AddDays(6);
        // Made offline on Sunday 18:00 and seen by our team at 18:10 (no record yet on the server to name); the phone reached
        // the network on Thursday, after the week settled. It lands on Sunday, its phone day.
        var late = Row(a, G("1301"), sunday, Ist(sunday, 18), received: Ist(Monday.AddDays(10), 10));
        var onTime = Row(a, G("1302"), Monday, Ist(Monday, 19));
        var watched = Answer(a, sunday, PilotTrigger.TheyDid, PilotAssistance.Alone, PilotEvidence.Observed, at: Ist(sunday, 18, 10));

        var week = PilotMainNumber.Week([late, onTime], farms, NoneExcluded, [watched], Monday, Now);

        week.AtSettling!.FarmDaysWeKnow.Should().Be(0, "at settling the server had not received Sunday's entry");
        week.AtSettling.FarmDaysWeKnowOrSeems.Should().Be(1);
        week.Live.FarmDaysWeKnow.Should().Be(1);
        week.Live.FarmDaysWeKnowOrSeems.Should().Be(2);
        week.ChangedSinceSettledWeKnowDays.Should().Be(1, "changed since settled: +1");
        week.ChangedSinceSettledEstimateDays.Should().Be(1);
    }

    [Fact]
    public void No_farms_gives_reason_not_zero()
    {
        var startedInside = Farm(G("fa01"), Monday.AddDays(3));
        var week = PilotMainNumber.Week([], [startedInside], NoneExcluded, [], Monday, Now);

        week.Live.EligibleFarms.Should().Be(0);
        week.Live.Strict.Should().BeNull("no farm, no number: never zero");
        week.Live.Estimate.Should().BeNull();
        week.NoFarmsReason.Should().Be(PilotMainNumber.NoEligibleFarmsReason);
        week.JoinedThisWeek.Should().Equal(G("fa01"));

        var none = PilotMainNumber.Week([], [], NoneExcluded, [], Monday, Now);
        none.Live.Strict.Should().BeNull();
        none.NoFarmsReason.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public void Lines_count_each_farm_day_by_its_best_class()
    {
        Guid a = G("fa01"), b = G("fb01");
        var farms = new[] { Farm(a, StartDay), Farm(b, StartDay) };
        DateOnly tue = Monday.AddDays(1), wed = Monday.AddDays(2), thu = Monday.AddDays(3);
        var rows = new[]
        {
            Row(a, G("1401"), Monday, Ist(Monday, 19), otherChecker: Helper),
            Row(a, G("1402"), tue, Ist(tue, 19), sample: true),
            Row(a, G("1403"), wed, Ist(wed, 19), lines: 0, dayOutcome: "rest"),
            Row(a, G("1404"), thu, phone: null, received: Ist(thu, 20)),
            Row(b, G("1405"), Monday, Ist(Monday, 19)),
            Row(b, G("1406"), tue, Ist(tue, 19)),
        };
        var events = new[]
        {
            Answer(a, Monday, PilotTrigger.AppReminder, PilotAssistance.Alone, PilotEvidence.Observed, record: G("1401")),
            Answer(b, Monday, PilotTrigger.OurReminder, PilotAssistance.TeamCompleted, null, record: G("1405")),
            Answer(b, tue, PilotTrigger.TheyDid, PilotAssistance.StepByStep, null, record: G("1406")),
        };

        var live = PilotMainNumber.Week(rows, farms, NoneExcluded, events, Monday, Now).Live;

        live.FarmDaysWeKnow.Should().Be(1);
        live.WeKnowAfterAppReminder.Should().Be(1);
        live.WeKnowConfirmedByAnotherPerson.Should().Be(1);
        live.PracticeOnlyDays.Should().Be(1, "a sample-plot day is practice, in no level");
        live.NoFarmWorkDays.Should().Be(1);
        live.PhoneTimeMissingOrDoubtful.Should().Be(1);
        live.FarmDaysWeKnowOrSeems.Should().Be(2, "Thursday's entry has no help recorded: it seems");
        live.EnteredByOurTeamDays.Should().Be(1);
        live.StepByStepDays.Should().Be(1);
        live.FarmsChecked.Should().Be(1, "farm B's answers give no evidence");
    }

    private static PilotFarm Farm(Guid id, DateOnly startDay) => new(id, Owner, G("ac01"), startDay);

    private static PilotLogRow Row(
        Guid farm,
        Guid id,
        DateOnly workDay,
        DateTime? phone,
        DateTime? received = null,
        int lines = 1,
        string? dayOutcome = null,
        bool? sample = null,
        bool confirmed = true,
        Guid? otherChecker = null)
    {
        var receipt = received ?? phone!.Value.AddMinutes(1);
        var checks = new List<PilotCheckRow>();
        if (confirmed && lines > 0)
        {
            checks.Add(new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, Owner, receipt));
        }

        if (otherChecker is { } checker)
        {
            checks.Add(new PilotCheckRow(VerificationStatus.Verified, null, checker, receipt.AddHours(1)));
        }

        return new PilotLogRow(farm, id, Owner, workDay, receipt, phone, lines, dayOutcome, sample, null, checks);
    }

    /// <summary>A research answer about a use, entered at the end of its own India day.</summary>
    private static PilotResearchEvent Answer(
        Guid farm,
        DateOnly workDay,
        PilotTrigger trigger,
        PilotAssistance assistance,
        PilotEvidence? evidence,
        Guid? record = null,
        DateTime? at = null)
    {
        var enteredAt = Ist(workDay, 23);
        return PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(farm, workDay, PilotEventKind.WatchedUse, new PilotUseAnswers(workDay, trigger, assistance, null, null),
                PilotAppPart.VoiceDiary, null, PilotEventReason.NotEstablished, PilotOutcome.ObservationOnly, PilotHelped.NotSeen,
                "Example: made-up answer.", null)
            {
                InteractionAtUtc = at,
                RecordId = record,
                Evidence = evidence,
            },
            enteredAt,
            Staff,
            null);
    }

    /// <summary>A UTC instant at the given India wall-clock time.</summary>
    private static DateTime Ist(DateOnly day, int hour, int minute = 0) =>
        DateTime.SpecifyKind(day.ToDateTime(new TimeOnly(hour, minute)) - TimeSpan.FromMinutes(330), DateTimeKind.Utc);

    private static Guid G(string tail) => Guid.Parse($"7e700000-0000-4000-8000-{tail.PadLeft(12, '0')}");
}
