// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T11)
//
// The farm page's days, pure. Pilot farm F started Tuesday 2026-12-08; counted Thursday 2026-12-17 12:00 India time, so it is pilot
// day 10 and pilot days 1 to 10 are 8 to 17 Dec. Made-up GUIDs and words only.

using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotFarmDaysTests
{
    private static readonly Guid Farm = G("f011");
    private static readonly Guid Owner = G("0011");
    private static readonly Guid TestAccount = G("7e57");
    private static readonly Guid Staff = G("5a11");
    private static readonly DateOnly Start = new(2026, 12, 8);
    private static readonly DateTime Now = Ist(new DateOnly(2026, 12, 17), 12);
    private static readonly PilotFarm PilotFarm = new(Farm, Owner, G("ac11"), Start);

    private static DateOnly Dec(int day) => new(2026, 12, day);

    [Fact]
    public void Demo_day_with_a_real_record_is_not_practice()
    {
        var demoRecord = G("1101");
        var days = Days(
            [
                Row(demoRecord, Dec(10), 10),
                Row(G("1102"), Dec(10), 19),               // a real record the same day, made alone afterwards
                Row(G("1103"), Dec(11), 10),               // a demo day with only the demo record
                Row(G("1104"), Dec(12), 9) with { FromSamplePlot = true },
            ],
            [Demo(Dec(10), demoRecord), Demo(Dec(11), G("1103"))]);

        Kind(days, Dec(10)).Should().Be(PilotFarmDays.Seems, "the real record keeps the day real; no help is recorded for it");
        Kind(days, Dec(11)).Should().Be(PilotFarmDays.OnlyPractice);
        Kind(days, Dec(12)).Should().Be(PilotFarmDays.OnlyPractice, "a sample-plot record is practice");
        Line(days, PilotFarmDays.PracticeRecords).Should().Be(PilotLine.Counted(PilotFarmDays.PracticeRecords, 3),
            "practice is counted one record at a time");
        Line(days, PilotFarmDays.OnlyPractice).Should().Be(PilotLine.Counted(PilotFarmDays.OnlyPractice, 2, 10));
        Line(days, PilotFarmDays.Seems).Should().Be(PilotLine.Counted(PilotFarmDays.Seems, 1, 10));
    }

    [Fact]
    public void A_day_takes_its_best_record_and_every_pilot_day_is_one_kind()
    {
        var helped = G("1111");
        var unknown = G("1112");
        var days = Days(
            [
                Row(helped, Dec(9), 9), Row(G("1113"), Dec(9), 18),   // step-by-step, then one we saw made alone: we know
                Row(unknown, Dec(13), 9),                            // not known
                Row(G("1114"), Dec(14), 9, confirmed: false),         // saved, not confirmed
                Row(G("1115"), Dec(15), 9) with { LiveLines = 0, DayOutcome = "no_work_today" },
                Row(G("1116"), Dec(16), 9, maker: TestAccount),       // a test account's record is nobody's day
            ],
            [
                Use(Dec(9), G("1113"), PilotTrigger.TheyDid, PilotAssistance.Alone, PilotEvidence.Observed),
                Use(Dec(9), helped, PilotTrigger.OurReminder, PilotAssistance.StepByStep, PilotEvidence.Observed),
                Use(Dec(13), unknown, PilotTrigger.DontKnow, PilotAssistance.Unknown, PilotEvidence.FarmerReport),
            ]);

        days.PilotDays.Should().Be(10);
        Kind(days, Dec(9)).Should().Be(PilotFarmDays.WeKnow);
        Kind(days, Dec(13)).Should().Be(PilotFarmDays.NotKnown);
        Kind(days, Dec(14)).Should().Be(PilotFarmDays.SavedNotConfirmed);
        Kind(days, Dec(15)).Should().Be(PilotFarmDays.NoFarmWork);
        Kind(days, Dec(16)).Should().Be(PilotFarmDays.NoEntry);
        PilotFarmDays.DayKinds.Sum(k => (int)Line(days, k).Value!.Value).Should().Be(10, "every pilot day is exactly one kind");
        Line(days, PilotFarmDays.NoEntry).Should().Be(PilotLine.Counted(PilotFarmDays.NoEntry, 6, 10));
        Line(days, PilotFarmDays.FarmerLedTotal).Should().Be(PilotLine.Counted(PilotFarmDays.FarmerLedTotal, 1, 10));
    }

    [Fact]
    public void The_strip_runs_from_pilot_day_one_by_the_work_date()
    {
        // Entered on the 15th for work done on the 11th: the strip shows it on the 11th; the day kinds count the 15th.
        var days = Days([Row(G("1121"), Dec(11), 9) with { PhoneTimeUtc = Ist(Dec(15), 20) }], []);

        days.Strip.Should().HaveCount(14);
        days.Strip[0].Should().Be(new PilotDayCell(Dec(8), 1, PilotFarmDays.NoEntry));
        days.Strip[3].Should().Be(new PilotDayCell(Dec(11), 4, PilotFarmDays.Seems), "placed on the day the work was done");
        days.Strip[7].Should().Be(new PilotDayCell(Dec(15), 8, PilotFarmDays.NoEntry));
        days.Strip[13].Should().Be(new PilotDayCell(Dec(21), 14, PilotFarmDays.NotYet), "pilot day 14 has not come yet");
        Line(days, PilotFarmDays.Seems).Should().Be(PilotLine.Counted(PilotFarmDays.Seems, 1, 10));
        Kind(days, Dec(11)).Should().Be(PilotFarmDays.Seems);
    }

    [Fact]
    public void Unread_rows_or_events_draw_no_day()
    {
        foreach (var (work, events, reason) in new (PilotWorkRows?, IReadOnlyList<PilotResearchEvent>?, string)[]
                 {
                     (null, [], PilotOverview.WorkRowsNotReadable),
                     (new PilotWorkRows([], [], [], 1), [], PilotOverview.FarmsNotReadable),
                     (new PilotWorkRows([], [], [], 0), null, PilotOverview.ResearchEventsNotReadable),
                 })
        {
            var days = PilotFarmDays.ForFarm(PilotFarm, work, events, new HashSet<Guid> { TestAccount }, Now);

            days.NotMeasuredReason.Should().Be(reason);
            days.Strip.Should().BeEmpty();
            days.Lines.Should().OnlyContain(l => l.Value == null && l.NotMeasuredReason == reason);
            days.Lines.Select(l => l.Key).Should().Equal(PilotFarmDays.LineKeys);
        }
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private static PilotDaysDto Days(IReadOnlyList<PilotLogRow> logs, IReadOnlyList<PilotResearchEvent> events) =>
        PilotFarmDays.ForFarm(PilotFarm, new PilotWorkRows(logs, [], [], 0), events, new HashSet<Guid> { TestAccount }, Now);

    private static PilotLine Line(PilotDaysDto days, string key) => days.Lines.Single(l => l.Key == key);

    private static string Kind(PilotDaysDto days, DateOnly day) => days.Strip.Single(c => c.Day == day).Kind;

    private static PilotLogRow Row(Guid id, DateOnly day, int hour, bool confirmed = true, Guid? maker = null)
    {
        var by = maker ?? Owner;
        var phone = Ist(day, hour);
        var receipt = phone.AddMinutes(1);
        return new PilotLogRow(Farm, id, by, day, receipt, phone, 1, null, null, null,
            confirmed ? [new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, by, receipt)] : []);
    }

    private static PilotResearchEvent Demo(DateOnly day, Guid record) =>
        PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(Farm, day, PilotEventKind.Demo, null, PilotAppPart.VoiceDiary, null,
                PilotEventReason.NotEstablished, PilotOutcome.ObservationOnly, PilotHelped.NotSeen, "Example: a made-up demo.", null)
            {
                RecordId = record,
            },
            Ist(day, 22),
            Staff,
            null);

    private static PilotResearchEvent Use(
        DateOnly day, Guid record, PilotTrigger trigger, PilotAssistance assistance, PilotEvidence evidence) =>
        PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(Farm, day, PilotEventKind.WatchedUse, new PilotUseAnswers(day, trigger, assistance, null, null),
                PilotAppPart.VoiceDiary, null, PilotEventReason.NotEstablished, PilotOutcome.ObservationOnly, PilotHelped.NotSeen,
                "Example: a made-up visit.", null)
            {
                RecordId = record,
                Evidence = evidence,
            },
            Ist(day, 22),
            Staff,
            null);

    private static DateTime Ist(DateOnly day, int hour, int minute = 0) =>
        DateTime.SpecifyKind(day.ToDateTime(new TimeOnly(hour, minute)) - TimeSpan.FromMinutes(330), DateTimeKind.Utc);

    private static Guid G(string tail) => Guid.Parse($"7e110000-0000-4000-8000-{tail.PadLeft(12, '0')}");
}
