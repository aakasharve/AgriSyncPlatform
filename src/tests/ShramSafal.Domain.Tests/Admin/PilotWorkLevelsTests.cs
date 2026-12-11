// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T4)
//
// Levels of real work, the four times (work date, phone time, confirmation, server receipt) and practice per record.
// Made-up GUIDs and dates only. 2026-12-07 is a Monday; India is UTC+05:30.

using FluentAssertions;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotWorkLevelsTests
{
    private static readonly Guid Owner = G("0a01");
    private static readonly Guid Mukadam = G("0a02");
    private static readonly Guid Tester = G("0a03");
    private static readonly Guid Staff = G("5a01");
    private static readonly Guid FarmA = G("fa01");
    private static readonly Guid FarmB = G("fb01");
    private static readonly DateOnly StartDay = new(2026, 11, 25);
    private static readonly DateOnly LastMonday = new(2026, 11, 30);
    private static readonly DateOnly ThisMonday = new(2026, 12, 7);
    private static readonly DateTime CountedAt = new(2026, 12, 11, 12, 0, 0, DateTimeKind.Utc);
    private static readonly IReadOnlySet<Guid> Excluded = new HashSet<Guid> { Tester };

    private static readonly IReadOnlyList<PilotFarm> Farms =
    [
        new(FarmA, Owner, G("ac0a"), StartDay),
        new(FarmB, G("0b01"), G("ac0b"), StartDay),
    ];

    /// <summary>A UTC instant at the given India wall-clock time.</summary>
    private static DateTime Ist(DateOnly day, int hour, int minute = 0) =>
        DateTime.SpecifyKind(day.ToDateTime(new TimeOnly(hour, minute)) - TimeSpan.FromMinutes(330), DateTimeKind.Utc);

    private static PilotLogRow Row(
        Guid id,
        DateOnly workDate,
        DateTime? phone,
        DateTime? receipt = null,
        int lines = 1,
        string? dayOutcome = null,
        bool? sample = null,
        Guid? job = null,
        Guid? farm = null,
        Guid? by = null,
        params PilotCheckRow[] checks) =>
        new(farm ?? FarmA, id, by ?? Owner, workDate, receipt ?? phone ?? Ist(workDate, 20), phone, lines, dayOutcome, sample, job, checks);

    private static PilotCheckRow SelfAttested(DateTime at) => new(VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, Owner, at);

    private static IReadOnlyList<PilotRecord> Records(IReadOnlyList<PilotLogRow> rows, IReadOnlyList<PilotResearchEvent>? events = null) =>
        PilotWorkLevels.Records(rows, Farms, Excluded, events ?? [], CountedAt);

    [Fact]
    public void No_live_line_not_saved()
    {
        var at = Ist(ThisMonday, 9);
        var record = Records([Row(G("1001"), ThisMonday, at, lines: 0, checks: SelfAttested(at))]).Single();

        record.Saved.Should().BeFalse("every line of it was superseded by a later version");
        record.NoFarmWork.Should().BeFalse("it does not say there was no work either");
        record.Confirmed.Should().BeFalse("a confirmation of no live work is not confirmed real work");
        record.Tried.Should().BeTrue("the farmer still tried that day");

        var week = PilotWorkLevels.Week(Records([Row(G("1001"), ThisMonday, at, lines: 0)]), [], Farms, ThisMonday).Single(w => w.FarmId == FarmA);
        week.DaysTried.Should().Be(1);
        week.DaysSaved.Should().Be(0);
        week.WorkDaysRecorded.Should().Be(0);
    }

    [Fact]
    public void Dayoutcome_only_is_no_farm_work()
    {
        var rows = new[]
        {
            Row(G("1101"), ThisMonday, Ist(ThisMonday, 19), lines: 0, dayOutcome: "rest"),
            Row(G("1102"), ThisMonday.AddDays(1), Ist(ThisMonday.AddDays(1), 19), lines: 0, dayOutcome: "rest"),
            Row(G("1103"), ThisMonday.AddDays(1), Ist(ThisMonday.AddDays(1), 20)),
        };

        var records = Records(rows);
        records.Single(r => r.RecordId == G("1101")).NoFarmWork.Should().BeTrue();
        records.Single(r => r.RecordId == G("1101")).Saved.Should().BeFalse("a no-work day is shown apart, never as real work");

        var week = PilotWorkLevels.Week(records, [], Farms, ThisMonday).Single(w => w.FarmId == FarmA);
        week.NoFarmWorkDays.Should().Be(1, "Tuesday also has real work, so only Monday is a no-farm-work day");
        week.WorkDaysRecorded.Should().Be(1);
        week.DaysSaved.Should().Be(1);
        week.DaysTried.Should().Be(2);
    }

    [Fact]
    public void Late_arrival_on_work_day()
    {
        // Done and entered offline on Monday evening; it reached the server on Thursday.
        var phone = Ist(ThisMonday, 18);
        var receipt = Ist(ThisMonday.AddDays(3), 11);
        var confirm = receipt.AddHours(20);
        var record = Records([Row(G("1201"), ThisMonday, phone, receipt, checks: SelfAttested(confirm))]).Single();

        record.WorkDate.Should().Be(ThisMonday);
        record.PhoneDay.Should().Be(ThisMonday, "behaviour counts the day the phone made the entry");
        record.PhoneTimeSource.Should().Be(PilotPhoneTimeSource.Phone);
        record.ServerReceiptUtc.Should().Be(receipt);
        record.ConfirmationUtc.Should().Be(confirm, "the 48 hours run from the server receipt");
        record.ConfirmedSelf.Should().BeTrue();

        var week = PilotWorkLevels.Week([record], [], Farms, ThisMonday).Single(w => w.FarmId == FarmA);
        week.DaysSaved.Should().Be(1);
        week.WorkDaysRecorded.Should().Be(1);
    }

    [Fact]
    public void Sample_flag_is_practice()
    {
        var job = G("90a1");
        var at = Ist(ThisMonday, 10);
        var records = Records(
        [
            Row(G("1301"), ThisMonday, at, sample: true, job: job, checks: SelfAttested(at)),
            Row(G("1302"), ThisMonday, at, sample: false),
            Row(G("1303"), ThisMonday, at, sample: null),
        ]);

        var practice = records.Single(r => r.RecordId == G("1301"));
        practice.Practice.Should().BeTrue();
        practice.Tried.Should().BeFalse("practice is left out of every level");
        practice.Saved.Should().BeFalse();
        practice.Confirmed.Should().BeFalse();
        records.Where(r => r.RecordId != G("1301")).Should().OnlyContain(r => r.Saved && !r.Practice, "false and not-sent are real");

        PilotWorkLevels.VoiceOutcomes([new PilotVoiceRow(job, FarmA, Owner, at, Failed: false)], records, Farms, Excluded, CountedAt)
            .Should().BeEmpty("a recording that only made a practice record is left out");
    }

    [Fact]
    public void Demo_names_one_record_practice_day_stays_real()
    {
        var shown = G("1401");
        var real = G("1402");
        var day = ThisMonday.AddDays(1);
        var rows = new[]
        {
            Row(shown, day, Ist(day, 10)),
            Row(real, day, Ist(day, 19)),
            Row(G("1403"), day, Ist(day, 11), farm: FarmB, by: G("0b01")),
        };

        var demo = Event(G("e001"), FarmA, day, PilotEventKind.Demo, record: shown);
        var records = Records(rows, [demo]);

        records.Single(r => r.RecordId == shown).Practice.Should().BeTrue("the demo names this record");
        records.Single(r => r.RecordId == real).Practice.Should().BeFalse("a real record made on a demo day stays eligible");
        records.Single(r => r.RecordId == real).Saved.Should().BeTrue();
        var week = PilotWorkLevels.Week(records, [], Farms, ThisMonday);
        week.Single(w => w.FarmId == FarmA).DaysSaved.Should().Be(1, "the day stays a day of real work");

        // A demo that names no record, a demo on another farm, and a demo since corrected into a visit make nothing practice.
        var noRecord = Event(G("e002"), FarmA, day, PilotEventKind.Demo, record: null);
        var otherFarm = Event(G("e003"), FarmB, day, PilotEventKind.Demo, record: real);
        var corrected = Event(G("e004"), FarmA, day, PilotEventKind.Demo, record: real);
        var correction = Event(G("e005"), FarmA, day, PilotEventKind.Visit, record: real, replaces: corrected.Id);
        Records(rows, [noRecord, otherFarm, corrected, correction]).Should().OnlyContain(r => !r.Practice);

        // An event entered after the counting instant is not known yet.
        var later = PilotResearchEvent.Record(
            G("e006"), Draft(FarmA, day, PilotEventKind.Demo, shown), CountedAt.AddHours(1), Staff, null);
        Records(rows, [later]).Should().OnlyContain(r => !r.Practice);
    }

    [Fact]
    public void Phone_day_from_first_content_row()
    {
        // The phone said Sunday 23:30 India time; a revision on Tuesday carries its own capture time, which is not the record's.
        var first = """{"schema":1,"capturedAtUtc":"2026-12-06T18:00:00.000Z","cropActivities":[]}""";
        var revision = """{"schema":1,"capturedAtUtc":"2026-12-08T05:00:00.000Z","cropActivities":[]}""";
        var phone = PilotWorkLevels.PhoneTimeFromContents([(2, revision), (1, first)]);

        phone.Should().Be(new DateTime(2026, 12, 6, 18, 0, 0, DateTimeKind.Utc));
        phone!.Value.Kind.Should().Be(DateTimeKind.Utc);
        PilotWorkLevels.PhoneTimeFromContents([(1, """{"schema":1}""")]).Should().BeNull("the phone did not say");
        PilotWorkLevels.PhoneTimeFromContents([]).Should().BeNull("a record sent with no content row");
        PilotWorkLevels.PhoneTimeFromContents([(1, "not json")]).Should().BeNull();

        // Received Monday 01:00 India time: the phone day is Sunday, the India day of the phone time.
        var record = Records([Row(G("1501"), new DateOnly(2026, 12, 6), phone, receipt: Ist(ThisMonday, 1))]).Single();
        record.PhoneDay.Should().Be(new DateOnly(2026, 12, 6));
        record.PhoneTimeSource.Should().Be(PilotPhoneTimeSource.Phone);
        record.PhoneTimeUtc.Should().Be(phone);
    }

    [Fact]
    public void Missing_or_doubtful_phone_time_uses_receipt_and_is_counted()
    {
        var receipt = Ist(ThisMonday.AddDays(2), 9);
        var records = Records(
        [
            Row(G("1601"), ThisMonday, phone: null, receipt: receipt),
            Row(G("1602"), ThisMonday, phone: receipt.AddMinutes(1), receipt: receipt),
            Row(G("1603"), ThisMonday, phone: Ist(StartDay.AddDays(-1), 12), receipt: receipt),
            Row(G("1604"), ThisMonday, phone: Ist(ThisMonday, 20), receipt: receipt),
        ]);

        records.Single(r => r.RecordId == G("1601")).PhoneTimeSource.Should().Be(PilotPhoneTimeSource.ReceiptPhoneMissing);
        records.Single(r => r.RecordId == G("1602")).PhoneTimeSource.Should().Be(PilotPhoneTimeSource.ReceiptPhoneDoubtful, "later than the server receipt");
        records.Single(r => r.RecordId == G("1603")).PhoneTimeSource.Should().Be(PilotPhoneTimeSource.ReceiptPhoneDoubtful, "before the farm's start day");
        foreach (var id in new[] { G("1601"), G("1602"), G("1603") })
        {
            records.Single(r => r.RecordId == id).PhoneDay.Should().Be(ThisMonday.AddDays(2), "the server receipt's India day");
        }

        records.Single(r => r.RecordId == G("1604")).PhoneDay.Should().Be(ThisMonday);
        records.Single(r => r.RecordId == G("1602")).PhoneTimeUtc.Should().Be(receipt.AddMinutes(1), "what the phone said is kept");

        var week = PilotWorkLevels.Week(records, [], Farms, ThisMonday).Single(w => w.FarmId == FarmA);
        week.PhoneTimeMissingOrDoubtful.Should().Be(3, "never silent");
        week.DaysSaved.Should().Be(2);
    }

    [Fact]
    public void Week_entered_on_sunday_is_1_day_used_6_work_days()
    {
        var sunday = LastMonday.AddDays(6);
        var rows = Enumerable.Range(0, 6)
            .Select(i => Row(Guid.Parse($"7e400000-0000-4000-8000-00000000170{i}"), LastMonday.AddDays(i), Ist(sunday, 20, i), checks: SelfAttested(Ist(sunday, 20, i))))
            .ToList();

        var weeks = PilotWorkLevels.Week(Records(rows), [], Farms, LastMonday);

        var a = weeks.Single(w => w.FarmId == FarmA);
        a.DaysTried.Should().Be(1);
        a.DaysSaved.Should().Be(1);
        a.DaysConfirmed.Should().Be(1);
        a.WorkDaysRecorded.Should().Be(6);
        weeks.Single(w => w.FarmId == FarmB).Should().Be(new PilotFarmWeek(FarmB, LastMonday, 0, 0, 0, 0, 0, 0), "a farm with nothing is a row of zeros");
        weeks.Should().HaveCount(2, "every pilot farm");

        FluentActions.Invoking(() => PilotWorkLevels.Week([], [], Farms, LastMonday.AddDays(1)))
            .Should().Throw<ArgumentException>();
    }

    [Fact]
    public void Voice_autosave_not_confirmed_until_farmer_confirms()
    {
        var at = Ist(ThisMonday, 8);
        var autoSaved = new PilotCheckRow(VerificationStatus.Draft, DailyLog.AutoSavedFromVoiceReason, Owner, at);
        var job = G("90b1");

        var waiting = Records([Row(G("1801"), ThisMonday, at, job: job, checks: autoSaved)]).Single();
        waiting.Saved.Should().BeTrue();
        waiting.Confirmed.Should().BeFalse("the phone saved what it heard; nobody vouched for it");
        PilotWorkLevels.VoiceOutcomes([new PilotVoiceRow(job, FarmA, Owner, at, Failed: false)], [waiting], Farms, Excluded, CountedAt)
            .Single().Outcome.Should().Be(PilotVoiceOutcome.SavedNotConfirmed);

        var hisConfirm = new PilotCheckRow(VerificationStatus.Confirmed, null, Owner, at.AddHours(3));
        var confirmed = Records([Row(G("1801"), ThisMonday, at, job: job, checks: [autoSaved, hisConfirm])]).Single();
        confirmed.ConfirmedSelf.Should().BeTrue("his own deliberate confirm");
        confirmed.ConfirmedOther.Should().BeFalse();
        confirmed.ConfirmationUtc.Should().Be(at.AddHours(3));
        PilotWorkLevels.VoiceOutcomes([new PilotVoiceRow(job, FarmA, Owner, at, Failed: false)], [confirmed], Farms, Excluded, CountedAt)
            .Single().Outcome.Should().Be(PilotVoiceOutcome.Confirmed);

        // Every other outcome, and who never counts.
        var voice = new[]
        {
            new PilotVoiceRow(G("90b2"), FarmA, Owner, at, Failed: true),
            new PilotVoiceRow(G("90b3"), FarmA, Owner, at, Failed: false),
            new PilotVoiceRow(G("90b4"), FarmA, Tester, at, Failed: false),
            new PilotVoiceRow(G("90b5"), G("ffff"), Owner, at, Failed: false),
            new PilotVoiceRow(G("90b6"), FarmA, Owner, CountedAt, Failed: false),
        };
        PilotWorkLevels.VoiceOutcomes(voice, [confirmed], Farms, Excluded, CountedAt)
            .Select(v => (v.JobId, v.Outcome))
            .Should().Equal((G("90b2"), PilotVoiceOutcome.Failed), (G("90b3"), PilotVoiceOutcome.NotSaved));
    }

    [Fact]
    public void Backfilled_mark_not_confirmed()
    {
        var at = Ist(ThisMonday, 9);
        var backfilled = Records(
        [
            Row(G("1901"), ThisMonday, at, checks:
            [
                new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.BackfilledAttestationReason, Owner, at),
                new PilotCheckRow(VerificationStatus.Verified, DailyLog.BackfilledAttestationReason, Owner, at.AddMilliseconds(1)),
            ]),
        ]).Single();
        backfilled.Confirmed.Should().BeFalse("a mark reconstructed later is not a confirmation made at the time");
        backfilled.ConfirmationUtc.Should().BeNull();
    }

    [Fact]
    public void Who_confirmed_is_kept_apart()
    {
        var at = Ist(ThisMonday, 9);
        var records = Records(
        [
            // The owner's own typed save is his confirmation.
            Row(G("2001"), ThisMonday, at, checks: SelfAttested(at)),
            // The mukadam saved it; the owner confirmed it: another person.
            Row(G("2002"), ThisMonday, at, by: Mukadam, checks: new PilotCheckRow(VerificationStatus.Confirmed, null, Owner, at.AddHours(2))),
            // Marks that are not confirmations, a check too late, a check by a test account.
            Row(G("2003"), ThisMonday, at, by: Mukadam, checks:
            [
                new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.SpeakerOwnMarkReason, Mukadam, at),
                new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.NoConfirmAuthorityMarkReason, G("0a09"), at),
                new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.EnRouteConfirmReason, G("0a09"), at),
                new PilotCheckRow(VerificationStatus.Confirmed, null, Owner, at.AddHours(48).AddSeconds(1)),
                new PilotCheckRow(VerificationStatus.Verified, null, Tester, at.AddHours(1)),
            ]),
            // Saved by a test account: not a pilot record at all.
            Row(G("2004"), ThisMonday, at, by: Tester, checks: SelfAttested(at)),
        ]);

        records.Select(r => r.RecordId).Should().Equal(G("2001"), G("2002"), G("2003"));
        records[0].ConfirmedSelf.Should().BeTrue();
        records[0].ConfirmedOther.Should().BeFalse();
        records[1].ConfirmedOther.Should().BeTrue();
        records[1].ConfirmedSelf.Should().BeFalse();
        records[2].Confirmed.Should().BeFalse();
        records[2].Saved.Should().BeTrue();
    }

    [Fact]
    public void Today_summary_is_not_looking_back()
    {
        var day = ThisMonday.AddDays(2);
        var events = new[]
        {
            new PilotAppEventRow(FarmA, Owner, PilotWorkLevels.SummaryViewedEvent, Ist(day, 21), day),
            new PilotAppEventRow(FarmA, Owner, PilotWorkLevels.SummaryViewedEvent, Ist(day, 21, 5), day.AddDays(-3)),
            new PilotAppEventRow(FarmA, Owner, PilotWorkLevels.SummaryViewedEvent, Ist(day, 21, 6), null),
            new PilotAppEventRow(FarmA, Tester, PilotWorkLevels.SummaryViewedEvent, Ist(day, 21, 7), day.AddDays(-3)),
            new PilotAppEventRow(FarmA, Owner, PilotWorkLevels.SummaryViewedEvent, Ist(day.AddDays(7), 9), day),
            new PilotAppEventRow(FarmA, Owner, PilotWorkLevels.TypedTryEvent, Ist(day, 8), null),
            // Sent at 00:30 India time on the next day about the day before: an earlier day by India time.
            new PilotAppEventRow(FarmA, Owner, PilotWorkLevels.SummaryViewedEvent, Ist(day.AddDays(1), 0, 30), day),
        };

        var lookedBack = PilotWorkLevels.LookedBack(events, Farms, Excluded, ThisMonday, ThisMonday.AddDays(6));

        lookedBack[FarmA].Should().Be(2, "only a summary of an earlier day, by a person who is not a test account, in the week");
        lookedBack[FarmB].Should().Be(0, "every pilot farm is in the answer");

        var tries = PilotWorkLevels.Tries([], events, Farms, Excluded, CountedAt);
        tries.Should().Equal(new PilotTry(FarmA, day, PilotTryKind.Typed));
    }

    private static PilotResearchEventDraft Draft(Guid farm, DateOnly day, PilotEventKind kind, Guid? record) =>
        new(farm, day, kind, null, PilotAppPart.None, null, PilotEventReason.NotEstablished, null, PilotHelped.NotSeen, "Example: shown.", null)
        {
            RecordId = record,
        };

    private static PilotResearchEvent Event(Guid id, Guid farm, DateOnly day, PilotEventKind kind, Guid? record, Guid? replaces = null) =>
        PilotResearchEvent.Record(id, Draft(farm, day, kind, record), CountedAt.AddHours(-1), Staff, replaces);

    private static Guid G(string tail) => Guid.Parse($"7e400000-0000-4000-8000-{tail.PadLeft(12, '0')}");
}
