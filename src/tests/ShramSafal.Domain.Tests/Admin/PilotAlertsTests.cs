// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9)
//
// Every §5 alert: one firing and one quiet case per measured alert, a farm that is not a pilot farm never alerts, alerts
// that are not measured carry their reason (never "off"), two refusals alert once, and an api_failure report is not a crash.
// Counted at Thursday 17 Dec 2026, 12:00 India time; the India week is Monday 14 to Sunday 20 Dec.

using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Finance;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotAlertsTests
{
    private static readonly DateTime Now = Ist(12, 17, 12);
    private static readonly Guid A = G("fa01");
    private static readonly Guid B = G("fb01");
    private static readonly Guid Out = G("f0ff");
    private static readonly Guid OwnerA = G("0a01");
    private static readonly Guid OwnerB = G("0b01");
    private static readonly Guid OwnerOut = G("00ff");
    private static readonly Guid Tester = G("7e57");
    private static readonly Guid Staff = G("5a01");
    private static readonly Guid Plot = G("9101");
    private static readonly IReadOnlySet<Guid> Excluded = new HashSet<Guid> { Tester };

    private static readonly PilotFarm FarmA = new(A, OwnerA, G("ac01"), new DateOnly(2026, 12, 1));
    private static readonly PilotFarm FarmB = new(B, OwnerB, G("ac02"), new DateOnly(2026, 12, 14));
    private static readonly IReadOnlyList<PilotFarm> Farms = [FarmA, FarmB];

    private static readonly PilotEventStoreState Recording = new(new DateOnly(2026, 12, 1), true, true, ["events_p_2026_12"]);
    private static readonly PilotEventStoreState NotRecording = new(new DateOnly(2026, 12, 1), false, false, ["events_p_2026_11"]);

    // ---- Trust broken -------------------------------------------------------------------------------------------------

    [Fact]
    public void Refused_waiting_fires_after_24_hours_and_is_quiet_once_accepted()
    {
        var waiting = Refused(Upload(A, "r-1", accepted: false, Now.AddHours(-30)));
        PilotAlerts.RefusedWaiting(waiting, Recording, Farms, Now).Farms.Should().Equal(A);
        PilotAlerts.RefusedWaiting(waiting, Recording, Farms, Now).On.Should().BeTrue();

        var accepted = Refused(Upload(A, "r-1", accepted: true, Now.AddHours(-30)));
        var young = Refused(Upload(A, "r-2", accepted: false, Now.AddHours(-23)));
        PilotAlerts.RefusedWaiting(accepted, Recording, Farms, Now).On.Should().BeFalse("accepted later is resolved");
        PilotAlerts.RefusedWaiting(young, Recording, Farms, Now).On.Should().BeFalse("not yet 24 hours old");
    }

    [Fact]
    public void Two_refusals_alert_once()
    {
        var refused = Refused(
            Upload(A, "r-1", accepted: false, Now.AddHours(-50), Now.AddHours(-40), Now.AddHours(-30)),
            Upload(A, "r-2", accepted: false, Now.AddHours(-26)));

        var alert = PilotAlerts.RefusedWaiting(refused, Recording, Farms, Now);

        alert.Farms.Should().Equal([A], "one farm with two waiting uploads, one of them refused three times, is one alert");
    }

    [Fact]
    public void Double_money_fires_for_a_repeat_and_is_quiet_once_it_is_marked()
    {
        var first = Money(A, 500m, Now.AddHours(-3));
        var second = Money(A, 500m, Now.AddHours(-2));
        var other = Money(A, 650m, Now.AddHours(-2));

        PilotAlerts.DoubleMoney([new PilotMoneyFarm(A, [first, second], new HashSet<Guid>())], Farms, Excluded, 0, Now)
            .Farms.Should().Equal(A);
        PilotAlerts.DoubleMoney([new PilotMoneyFarm(A, [first, second], new HashSet<Guid> { second.Id })], Farms, Excluded, 0, Now)
            .On.Should().BeFalse("the repeat is marked and stands at nothing");
        PilotAlerts.DoubleMoney([new PilotMoneyFarm(A, [first, other], new HashSet<Guid>())], Farms, Excluded, 0, Now)
            .On.Should().BeFalse("a different amount is not the same payment");
        PilotAlerts.DoubleMoney(
                [new PilotMoneyFarm(A, [first, Money(A, 500m, Now.AddHours(-3).AddMinutes(121))], new HashSet<Guid>())],
                Farms, Excluded, 0, Now)
            .On.Should().BeFalse("more than 2 hours apart");
    }

    [Fact]
    public void Events_not_recorded_fires_without_this_months_part_and_is_quiet_with_it()
    {
        PilotAlerts.EventsNotRecorded(NotRecording).On.Should().BeTrue();
        PilotAlerts.EventsNotRecorded(NotRecording).Row.Should().Be(PilotAlerts.TrustBroken);
        PilotAlerts.EventsNotRecorded(Recording).On.Should().BeFalse();
    }

    // ---- Farmer stuck -------------------------------------------------------------------------------------------------

    [Fact]
    public void Sign_in_failed_fires_without_a_later_sign_in_and_is_quiet_after_one()
    {
        var expired = Code(OwnerA, Now.AddHours(-5), PilotAlerts.CodeExpired);
        var locked = Code(OwnerA, Now.AddHours(-5), PilotAlerts.CodeLockedOut);
        var usedAfter = Code(OwnerA, Now.AddHours(-4), PilotAlerts.CodeConsumed);
        var usedBefore = Code(OwnerA, Now.AddHours(-6), PilotAlerts.CodeConsumed);
        var none = new HashSet<Guid>();

        PilotAlerts.SignInFailed([expired], Farms, Excluded, none, Now).Farms.Should().Equal(A);
        PilotAlerts.SignInFailed([usedBefore, locked], Farms, Excluded, none, Now).Farms.Should().Equal(A);
        PilotAlerts.SignInFailed([expired, usedAfter], Farms, Excluded, none, Now).On.Should().BeFalse("he signed in after it");
        PilotAlerts.SignInFailed([Code(OwnerA, Now.AddHours(-5), PilotAlerts.CodeExpired, purpose: 2)], Farms, Excluded, none, Now)
            .On.Should().BeFalse("a control-room door code is not the farmer app's");
        PilotAlerts.SignInFailed([Code(OwnerA, Ist(11, 20, 10), PilotAlerts.CodeExpired)], Farms, Excluded, none, Now)
            .On.Should().BeFalse("before the farm's pilot started");
        PilotAlerts.SignInFailed([], Farms, Excluded, new HashSet<Guid> { OwnerA }, Now).On
            .Should().BeNull("an owner whose user row is not found is unknown, never off");
    }

    [Fact]
    public void Failed_twice_fires_for_two_of_one_kind_in_24_hours_and_is_quiet_otherwise()
    {
        var twoVoice = new[] { Voice(A, Now.AddHours(-3), PilotVoiceOutcome.Failed), Voice(A, Now.AddHours(-1), PilotVoiceOutcome.Failed) };
        var twoUploads = Refused(Upload(A, "r-1", false, Now.AddHours(-2)), Upload(A, "r-2", true, Now.AddHours(-1)));
        var none = Refused();

        PilotAlerts.FailedTwice(twoVoice, none, Recording, Farms, 0, Now).Farms.Should().Equal(A);
        PilotAlerts.FailedTwice([], twoUploads, Recording, Farms, 0, Now).Farms.Should().Equal(A);

        var oneEach = PilotAlerts.FailedTwice(
            [Voice(A, Now.AddHours(-3), PilotVoiceOutcome.Failed)], Refused(Upload(A, "r-1", false, Now.AddHours(-2))), Recording, Farms, 0, Now);
        oneEach.On.Should().BeFalse("one failed recording and one refused upload are not the same kind twice");
        PilotAlerts.FailedTwice(
                [Voice(A, Now.AddHours(-30), PilotVoiceOutcome.Failed), Voice(A, Now.AddHours(-1), PilotVoiceOutcome.Failed)],
                none, Recording, Farms, 0, Now)
            .On.Should().BeFalse("the first failure is more than 24 hours old");
        PilotAlerts.FailedTwice([], Refused(Upload(A, "r-1", false, Now.AddHours(-3), Now.AddHours(-2))), Recording, Farms, 0, Now)
            .On.Should().BeFalse("one upload refused twice is one refused upload");
    }

    [Fact]
    public void No_first_record_fires_past_day_2_and_is_quiet_with_saved_work()
    {
        PilotAlerts.NoFirstRecord([], Farms, 0, Now).Farms.Should().Equal(A, B);
        PilotAlerts.NoFirstRecord([Rec(A, new DateOnly(2026, 12, 2)), Rec(B, new DateOnly(2026, 12, 16))], Farms, 0, Now)
            .On.Should().BeFalse();
        PilotAlerts.NoFirstRecord([], [FarmA with { StartDay = new DateOnly(2026, 12, 16) }], 0, Now)
            .On.Should().BeFalse("day 2 has not passed");
        PilotAlerts.NoFirstRecord([Rec(A, new DateOnly(2026, 12, 2), noWork: true)], [FarmA], 0, Now)
            .Farms.Should().Equal([A], "\"no work today\" is not real work");
    }

    [Fact]
    public void Crash_fires_for_a_report_in_24_hours_and_is_quiet_for_an_older_one()
    {
        var fired = PilotAlerts.Crash([Crash(Now.AddHours(-2), A), Crash(Now.AddHours(-1), null)], Recording, Farms, Now);
        fired.Reports.Should().Be(2, "a report with no farm still counts");
        fired.Farms.Should().Equal([A], "the farm is shown when the report carries one");
        fired.On.Should().BeTrue();

        PilotAlerts.Crash([Crash(Now.AddHours(-25), A)], Recording, Farms, Now).On.Should().BeFalse();
    }

    [Fact]
    public void Api_failure_report_is_not_a_crash()
    {
        var alert = PilotAlerts.Crash(
            [Crash(Now.AddHours(-1), A, "api_failure"), Crash(Now.AddHours(-1), A, null), Crash(Now.AddHours(-1), A, "JS_EXCEPTION")],
            Recording, Farms, Now);

        alert.Reports.Should().Be(0);
        alert.On.Should().BeFalse();
    }

    // ---- Friction ------------------------------------------------------------------------------------------------------

    [Fact]
    public void Started_not_saved_fires_for_two_unsaved_tries_this_week_and_is_quiet_for_one()
    {
        var voice = new[]
        {
            Voice(A, Ist(12, 15, 9), PilotVoiceOutcome.NotSaved), Voice(A, Ist(12, 15, 10), PilotVoiceOutcome.NotSaved),
        };
        PilotAlerts.StartedNotSaved(voice, [], [], Recording, Farms, Excluded, 0, Now).Farms.Should().Equal(A);

        var typed = new[] { Typed(A, Ist(12, 15, 9)), Typed(A, Ist(12, 15, 10)), Typed(A, Ist(12, 15, 11)) };
        PilotAlerts.StartedNotSaved([], typed, [Rec(A, new DateOnly(2026, 12, 15))], Recording, Farms, Excluded, 0, Now)
            .Farms.Should().Equal([A], "three forms opened, one typed record saved that day: two ended unsaved");

        PilotAlerts.StartedNotSaved([voice[0]], typed.Take(1).ToList(), [Rec(A, new DateOnly(2026, 12, 15))], Recording, Farms,
                Excluded, 0, Now)
            .On.Should().BeFalse("one unsaved recording; the one form opened became a record");
        PilotAlerts.StartedNotSaved([voice[0], Voice(A, Now.AddHours(-2), PilotVoiceOutcome.NotSaved)], [], [], Recording, Farms,
                Excluded, 0, Now)
            .On.Should().BeFalse("a recording under 24 hours old may still be saved");
        PilotAlerts.StartedNotSaved([voice[0], Voice(A, Ist(12, 15, 11), PilotVoiceOutcome.Failed)], [], [], Recording, Farms,
                Excluded, 0, Now)
            .On.Should().BeFalse("a failed recording is the failed-twice alert's");
    }

    [Fact]
    public void Slow_voice_fires_for_two_over_30_seconds_this_week_and_is_quiet_otherwise()
    {
        var slow = new[] { Timing(A, Ist(12, 15, 9), 31), Timing(A, Ist(12, 16, 9), 45) };
        PilotAlerts.SlowVoice(slow, Farms, Excluded, 0, Now).Farms.Should().Equal(A);

        PilotAlerts.SlowVoice([slow[0], Timing(A, Ist(12, 16, 9), 30)], Farms, Excluded, 0, Now)
            .On.Should().BeFalse("exactly 30 seconds is not over 30");
        PilotAlerts.SlowVoice([slow[0], Timing(A, Ist(12, 13, 9), 90)], Farms, Excluded, 0, Now)
            .On.Should().BeFalse("Sunday the 13th is last week");
        PilotAlerts.SlowVoice([slow[0], Timing(A, Ist(12, 16, 9), null)], Farms, Excluded, 0, Now)
            .On.Should().BeFalse("a recording with no result yet is not judged");
    }

    [Fact]
    public void Quiet_3_fires_after_work_then_3_silent_days_and_is_quiet_with_a_no_work_record()
    {
        var before = Rec(A, new DateOnly(2026, 12, 10));
        PilotAlerts.Quiet3([before], Farms, 0, Now).Farms.Should().Equal(A);

        PilotAlerts.Quiet3([before, Rec(A, new DateOnly(2026, 12, 16), noWork: true)], Farms, 0, Now)
            .On.Should().BeFalse("a farm that records \"no work today\" is not quiet");
        PilotAlerts.Quiet3([before, Rec(A, new DateOnly(2026, 12, 15))], Farms, 0, Now).On.Should().BeFalse();
        PilotAlerts.Quiet3([Rec(A, new DateOnly(2026, 11, 29))], Farms, 0, Now)
            .On.Should().BeFalse("its work is older than the 14 days before");
    }

    [Fact]
    public void Needed_help_fires_for_step_by_step_this_week_and_is_quiet_once_corrected()
    {
        var helped = Answer(A, new DateOnly(2026, 12, 15), PilotAssistance.StepByStep);
        PilotAlerts.NeededHelp([helped], Farms, Now).Farms.Should().Equal(A);
        PilotAlerts.NeededHelp([Answer(A, new DateOnly(2026, 12, 16), PilotAssistance.TeamCompleted)], Farms, Now)
            .Farms.Should().Equal(A);

        var corrected = Answer(A, new DateOnly(2026, 12, 15), PilotAssistance.Alone, replaces: helped.Id);
        PilotAlerts.NeededHelp([helped, corrected], Farms, Now).On.Should().BeFalse("the correction speaks now");
        PilotAlerts.NeededHelp([Answer(A, new DateOnly(2026, 12, 11), PilotAssistance.StepByStep)], Farms, Now)
            .On.Should().BeFalse("last week");
    }

    // ---- Across all alerts -------------------------------------------------------------------------------------------

    [Fact]
    public void Excluded_farm_never_alerts()
    {
        var rows = new PilotAlertRows(
            [
                new PilotMoneyFarm(Out, [Money(Out, 500m, Now.AddHours(-3)), Money(Out, 500m, Now.AddHours(-2))], new HashSet<Guid>()),
                new PilotMoneyFarm(A, [Money(A, 500m, Now.AddHours(-3), Tester), Money(A, 500m, Now.AddHours(-2), Tester)], new HashSet<Guid>()),
            ],
            [Timing(Out, Ist(12, 15, 9), 60), Timing(Out, Ist(12, 16, 9), 60), Timing(A, Ist(12, 15, 9), 60, Tester), Timing(A, Ist(12, 16, 9), 60, Tester)],
            [Code(OwnerOut, Now.AddHours(-5), PilotAlerts.CodeExpired)],
            [Crash(Now.AddHours(-1), Out)],
            0,
            new HashSet<Guid>());
        var input = new PilotAlertInputs(
            [FarmA with { StartDay = new DateOnly(2026, 12, 16) }],
            Excluded,
            Now,
            Recording,
            [Rec(Out, new DateOnly(2026, 12, 10))],
            [Voice(Out, Now.AddHours(-3), PilotVoiceOutcome.Failed), Voice(Out, Now.AddHours(-1), PilotVoiceOutcome.Failed)],
            [Typed(Out, Ist(12, 15, 9)), Typed(Out, Ist(12, 15, 10)), Typed(A, Ist(12, 15, 9), Tester), Typed(A, Ist(12, 15, 10), Tester)],
            0,
            Refused(Upload(Out, "r-1", false, Now.AddHours(-30)), Upload(Out, "r-2", false, Now.AddHours(-2))),
            rows,
            [Answer(Out, new DateOnly(2026, 12, 15), PilotAssistance.StepByStep)]);

        var alerts = PilotAlerts.All(input);

        alerts.Should().HaveCount(13);
        alerts.SelectMany(a => a.Farms).Should().NotContain(Out, "a team, test or demo farm is never a pilot farm");
        alerts.Where(a => a.Shows == PilotAlertShows.Counted).Should().OnlyContain(a => a.On == false,
            "rows of a farm that is not in the pilot, and rows a person left out made, never open an alert");
    }

    [Fact]
    public void Not_measured_alerts_carry_reason()
    {
        var input = new PilotAlertInputs(
            Farms, Excluded, Now, NotRecording,
            [Rec(A, new DateOnly(2026, 12, 15)), Rec(B, new DateOnly(2026, 12, 15))],
            [], [], 0,
            PilotRefusedResult.NotMeasured(PilotRefusedUploads.RefusedUploadsNotReadable),
            new PilotAlertRows([], [], [], [], 0, new HashSet<Guid>()),
            []);

        var alerts = PilotAlerts.All(input).ToDictionary(a => a.Key);

        alerts.Keys.Should().Equal(
            "alert.refusedWaiting", "alert.doubleMoney", "alert.lostOnPhone", "alert.otherFarmSeen", "alert.eventsNotRecorded",
            "alert.signInFailed", "alert.failedTwice", "alert.noFirstRecord", "alert.crash",
            "alert.startedNotSaved", "alert.slowVoice", "alert.quiet3", "alert.neededHelp");
        alerts.Values.Select(a => a.Row).Should().Equal(
            Enumerable.Repeat(PilotAlerts.TrustBroken, 5).Concat(Enumerable.Repeat(PilotAlerts.FarmerStuck, 4))
                .Concat(Enumerable.Repeat(PilotAlerts.Friction, 4)));

        Reason(alerts["alert.lostOnPhone"]).Should().Be((PilotAlertShows.NotMeasured, "lost_on_phone_not_seen"));
        Reason(alerts["alert.otherFarmSeen"]).Should().Be((PilotAlertShows.ProvenByTests, "proven_by_tests"));
        Reason(alerts["alert.refusedWaiting"]).Should().Be((PilotAlertShows.NotMeasured, "events_not_recorded"));
        Reason(alerts["alert.crash"]).Should().Be((PilotAlertShows.NotMeasured, "events_not_recorded"));
        alerts["alert.eventsNotRecorded"].On.Should().BeTrue();
        alerts["alert.failedTwice"].PartsNotMeasured.Should().Equal(new Dictionary<string, string> { ["uploads"] = "events_not_recorded" });
        alerts["alert.startedNotSaved"].PartsNotMeasured.Should().Equal(new Dictionary<string, string> { ["typed"] = "events_not_recorded" });
        alerts.Values.Where(a => a.Shows != PilotAlertShows.Counted || a.PartsNotMeasured.Count > 0)
            .Should().OnlyContain(a => a.On == null, "an alert not measured, whole or in part, is never \"off\"");

        PilotAlerts.RefusedWaiting(PilotRefusedResult.NotMeasured(PilotRefusedUploads.RefusedUploadsNotReadable), Recording, Farms, Now)
            .Should().Match<PilotAlert>(a => a.Reason == "refused_uploads_not_readable" && a.On == null);
        PilotAlerts.Quiet3([], Farms, workFarmsNotReadable: 1, Now).On.Should().BeNull("a farm that could not be read is unknown");

        var cohort = PilotAlerts.CohortNotMeasured("no_test_accounts_listed", Recording);
        cohort.Where(a => a.Key is not ("alert.lostOnPhone" or "alert.otherFarmSeen" or "alert.eventsNotRecorded"))
            .Should().HaveCount(10).And.OnlyContain(a => a.Reason == "no_test_accounts_listed" && a.On == null);
        cohort.Single(a => a.Key == "alert.eventsNotRecorded").On.Should().BeFalse("the event store is not a farm count");
    }

    private static (PilotAlertShows, string?) Reason(PilotAlert alert) => (alert.Shows, alert.Reason);

    private static PilotRefusedResult Refused(params PilotRefusedUpload[] uploads) => new(uploads, 0, 0, null);

    private static PilotRefusedUpload Upload(Guid farm, string id, bool accepted, params DateTime[] refusedAt) =>
        new(farm, id, refusedAt.Order().ToList(), ["E_VALIDATION"], accepted);

    private static CostEntry Money(Guid farm, decimal amount, DateTime at, Guid? by = null) =>
        CostEntry.Create(Guid.NewGuid(), new FarmId(farm), Plot, null, "fertilizer", "x", amount, "INR",
            DateOnly.FromDateTime(at), new UserId(by ?? OwnerA), null, at);

    private static PilotSignInCode Code(Guid owner, DateTime at, int status, short purpose = 1) => new(owner, at, purpose, status);

    private static PilotVoiceResult Voice(Guid farm, DateTime at, PilotVoiceOutcome outcome) => new(Guid.NewGuid(), farm, at, outcome);

    private static PilotVoiceTiming Timing(Guid farm, DateTime at, int? seconds, Guid? by = null) =>
        new(Guid.NewGuid(), farm, by ?? OwnerA, at, seconds is { } s ? at.AddSeconds(s) : null);

    private static PilotCrashReport Crash(DateTime at, Guid? farm, string? type = "js_exception") => new(at, farm, type);

    private static PilotAppEventRow Typed(Guid farm, DateTime at, Guid? by = null) =>
        new(farm, by ?? OwnerA, PilotWorkLevels.TypedTryEvent, at, null);

    private static PilotRecord Rec(Guid farm, DateOnly phoneDay, bool noWork = false, Guid? job = null)
    {
        var receipt = Ist(phoneDay.Month, phoneDay.Day, 19);
        return new PilotRecord(farm, Guid.NewGuid(), phoneDay, receipt, phoneDay, PilotPhoneTimeSource.Phone, null, receipt,
            Tried: true, Saved: !noWork, ConfirmedSelf: false, ConfirmedOther: false, Practice: false, NoFarmWork: noWork, job);
    }

    private static PilotResearchEvent Answer(Guid farm, DateOnly day, PilotAssistance assistance, Guid? replaces = null) =>
        PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(farm, day, PilotEventKind.WatchedUse, new PilotUseAnswers(day, PilotTrigger.TheyDid, assistance, null, null),
                PilotAppPart.VoiceDiary, null, PilotEventReason.NotEstablished, PilotOutcome.ObservationOnly, PilotHelped.NotSeen,
                "Example: made-up answer.", null)
            {
                Evidence = PilotEvidence.Observed,
            },
            Ist(day.Month, day.Day, 23),
            Staff,
            replaces);

    /// <summary>A UTC instant at the given India wall-clock time in 2026.</summary>
    private static DateTime Ist(int month, int day, int hour) =>
        new DateTime(2026, month, day, hour, 0, 0, DateTimeKind.Utc).AddMinutes(-330);

    private static Guid G(string tail) => Guid.Parse("9a9a" + tail.PadLeft(28, '0'));
}
