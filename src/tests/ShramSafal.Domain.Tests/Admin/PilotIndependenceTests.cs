// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T6, D-213 and D-214)
//
// Who helped with one record: only RELEVANT help to that interaction takes it out, never mere contact. Made-up GUIDs and dates
// only. 2026-12-07 is a Monday; India is UTC+05:30.

using FluentAssertions;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotIndependenceTests
{
    private static readonly Guid Staff = G("5a01");
    private static readonly Guid FarmA = G("fa01");
    private static readonly Guid FarmB = G("fb01");
    private static readonly DateOnly Tuesday = new(2026, 12, 8);
    private static readonly DateTime Now = new(2026, 12, 11, 12, 0, 0, DateTimeKind.Utc);

    /// <summary>The 7 PM entry of the founder's example: confirmed real work, made on the phone at 19:00 India time.</summary>
    private static readonly PilotRecord Entry7pm = Rec(G("1001"), Tuesday, Ist(Tuesday, 19));

    [Fact]
    public void Visit_not_about_a_use_does_not_touch_7pm_entry()
    {
        // A 10 AM interview visit (not about a use), and even a 10 AM watched use where we guided step by step: neither is the
        // 7 PM entry's interaction.
        var interview = Event(G("e001"), Tuesday, use: null, at: Ist(Tuesday, 10), evidence: PilotEvidence.Observed);
        var morningHelp = Event(G("e002"), Tuesday, Use(PilotTrigger.OurReminder, PilotAssistance.StepByStep), at: Ist(Tuesday, 10));
        var demoOfAnotherRecord = Event(G("e003"), Tuesday, use: null, kind: PilotEventKind.Demo, record: G("1998"));

        PilotIndependence.Relevant(Entry7pm, [interview, morningHelp, demoOfAnotherRecord]).Should().BeEmpty();
        Class(Entry7pm, interview, morningHelp, demoOfAnotherRecord).Should().Be(PilotIndependenceClass.Seems,
            "contact that day is not help with this entry; no help recorded is not proof either, so it only seems");
    }

    [Fact]
    public void Event_one_hour_away_is_not_relevant()
    {
        var help = Use(PilotTrigger.TheyDid, PilotAssistance.StepByStep);
        var hourBefore = Event(G("e101"), Tuesday, help, at: Ist(Tuesday, 18));
        var hourAfter = Event(G("e102"), Tuesday, help, at: Ist(Tuesday, 20));
        PilotIndependence.Relevant(Entry7pm, [hourBefore, hourAfter]).Should().BeEmpty("60 minutes away is already too far");

        var close = Event(G("e103"), Tuesday, help, at: Ist(Tuesday, 18, 1));
        PilotIndependence.Relevant(Entry7pm, [hourBefore, close, hourAfter]).Should().ContainSingle().Which.Id.Should().Be(G("e103"));
        Class(Entry7pm, hourBefore, close, hourAfter).Should().Be(PilotIndependenceClass.StepByStep);

        // With the phone time missing, the server receipt is the record's time.
        var noPhone = Entry7pm with { PhoneTimeUtc = null, PhoneTimeSource = PilotPhoneTimeSource.ReceiptPhoneMissing, ServerReceiptUtc = Ist(Tuesday, 21) };
        PilotIndependence.Relevant(noPhone, [close]).Should().BeEmpty();
        PilotIndependence.Relevant(noPhone, [Event(G("e104"), Tuesday, help, at: Ist(Tuesday, 21, 30))]).Should().ContainSingle();
    }

    [Fact]
    public void Dont_know_is_not_known()
    {
        var dontKnow = Event(G("e201"), Tuesday, Use(PilotTrigger.DontKnow, PilotAssistance.Alone), evidence: PilotEvidence.Observed);
        Class(Entry7pm, dontKnow).Should().Be(PilotIndependenceClass.NotKnown, "\"don't know\" is never on their own");

        var unknownHelp = Event(G("e202"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.Unknown), evidence: PilotEvidence.FarmerReport);
        Class(Entry7pm, unknownHelp).Should().Be(PilotIndependenceClass.NotKnown);
    }

    [Fact]
    public void Disagreeing_events_are_not_known()
    {
        var theyDid = Event(G("e301"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.Alone), evidence: PilotEvidence.Observed);
        var family = Event(G("e302"), Tuesday, Use(PilotTrigger.FamilyOrMukadam, PilotAssistance.Alone), evidence: PilotEvidence.FarmerReport);
        Class(Entry7pm, theyDid, family).Should().Be(PilotIndependenceClass.NotKnown, "two relevant answers say different things");

        // A correction replaces the wrong one: the record is no longer in doubt, and both rows stay.
        var corrected = Event(G("e303"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.Alone), evidence: PilotEvidence.FarmerReport, replaces: G("e302"));
        PilotIndependence.Relevant(Entry7pm, [theyDid, family, corrected]).Select(e => e.Id).Should().BeEquivalentTo([G("e301"), G("e303")]);
        Class(Entry7pm, theyDid, family, corrected).Should().Be(PilotIndependenceClass.WeKnow);
    }

    [Fact]
    public void Small_tip_is_farmer_led_not_strict()
    {
        var tip = Event(G("e401"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.SmallTip), evidence: PilotEvidence.Observed);
        var verdict = Verdict(Entry7pm, tip);

        verdict.Class.Should().Be(PilotIndependenceClass.FarmerLed, "a small tip is farmer-led, never strict");
        verdict.FarmerLed.Should().Be(PilotFarmerLedKind.SmallTip);
    }

    [Fact]
    public void Our_reminder_is_farmer_led_not_strict()
    {
        var reminderTrigger = Event(G("e501"), Tuesday, Use(PilotTrigger.OurReminder, PilotAssistance.Alone), evidence: PilotEvidence.Observed);
        var triggered = Verdict(Entry7pm, reminderTrigger);
        triggered.Class.Should().Be(PilotIndependenceClass.FarmerLed, "a human reminder from our team is not on their own");
        triggered.FarmerLed.Should().Be(PilotFarmerLedKind.OurReminder);

        var reminded = Event(G("e502"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.TeamReminded), evidence: PilotEvidence.FarmerReport);
        Verdict(Entry7pm, reminded).Should().Be(new PilotIndependenceVerdict(PilotIndependenceClass.FarmerLed, PilotFarmerLedKind.OurReminder, false, false));
    }

    [Fact]
    public void Step_by_step_is_assisted()
    {
        var guided = Event(G("e601"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.StepByStep), evidence: PilotEvidence.Observed);
        var tip = Event(G("e602"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.SmallTip), evidence: PilotEvidence.Observed);

        Class(Entry7pm, tip, guided).Should().Be(PilotIndependenceClass.StepByStep, "first match wins: step-by-step before farmer-led");
    }

    [Fact]
    public void Team_completed_is_proxy()
    {
        var proxy = Event(G("e701"), Tuesday, Use(PilotTrigger.OurReminder, PilotAssistance.TeamCompleted), evidence: PilotEvidence.Observed);
        var alone = Event(G("e702"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.Alone), evidence: PilotEvidence.Observed);

        Class(Entry7pm, alone, proxy).Should().Be(PilotIndependenceClass.EnteredByOurTeam, "our team completed the entry: proxy, first match");
    }

    [Fact]
    public void App_reminder_alone_seen_is_we_know()
    {
        var seen = Event(G("e801"), Tuesday, Use(PilotTrigger.AppReminder, PilotAssistance.Alone), evidence: PilotEvidence.Observed,
            kind: PilotEventKind.WatchedUse, at: Ist(Tuesday, 19, 10));
        var verdict = Verdict(Entry7pm, seen);

        verdict.Class.Should().Be(PilotIndependenceClass.WeKnow, "the app's own reminder is compatible with independence");
        verdict.AppReminder.Should().BeTrue("it is shown apart as a line");
        verdict.FamilyOrMukadam.Should().BeFalse();
        verdict.FarmerLed.Should().BeNull();
    }

    [Fact]
    public void Family_or_mukadam_alone_told_is_we_know()
    {
        var told = Event(G("e901"), Tuesday, Use(PilotTrigger.FamilyOrMukadam, PilotAssistance.Alone), evidence: PilotEvidence.FarmerReport,
            kind: PilotEventKind.FarmerTold, record: Entry7pm.RecordId);
        var verdict = Verdict(Entry7pm, told);

        verdict.Class.Should().Be(PilotIndependenceClass.WeKnow, "family or the mukadam is not our team");
        verdict.FamilyOrMukadam.Should().BeTrue();
        verdict.AppReminder.Should().BeFalse();

        // The same answer naming ANOTHER record does not reach this one, even on the same day.
        var other = Event(G("e902"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.StepByStep), record: G("1999"));
        PilotIndependence.Relevant(Entry7pm, [told, other]).Should().ContainSingle().Which.Id.Should().Be(G("e901"));
    }

    [Fact]
    public void Inferred_evidence_is_seems()
    {
        var inferred = Event(G("ea01"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.Alone), evidence: PilotEvidence.Inferred);
        Class(Entry7pm, inferred).Should().Be(PilotIndependenceClass.Seems);

        var noEvidence = Event(G("ea02"), Tuesday, Use(PilotTrigger.AppReminder, PilotAssistance.Alone), evidence: null);
        var verdict = Verdict(Entry7pm, noEvidence);
        verdict.Class.Should().Be(PilotIndependenceClass.Seems, "evidence left out is unknown, never assumed");
        verdict.AppReminder.Should().BeTrue();
    }

    [Fact]
    public void No_event_is_seems_never_we_know()
    {
        Class(Entry7pm).Should().Be(PilotIndependenceClass.Seems, "no help recorded is not proof");

        // An answer about this farm's use on ANOTHER work day, with no record and no time, does not reach it; on its own work
        // day it does. Another farm's answer never does.
        var otherDay = Event(G("eb01"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.Alone, workDay: Tuesday.AddDays(-1)), evidence: PilotEvidence.Observed);
        var otherFarm = Event(G("eb02"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.Alone), evidence: PilotEvidence.Observed, farm: FarmB);
        Class(Entry7pm, otherDay, otherFarm).Should().Be(PilotIndependenceClass.Seems);
        var sameDay = Event(G("eb03"), Tuesday, Use(PilotTrigger.TheyDid, PilotAssistance.Alone), evidence: PilotEvidence.Observed);
        Class(Entry7pm, otherDay, otherFarm, sameDay).Should().Be(PilotIndependenceClass.WeKnow);

        // Only confirmed real work has a class; practice is left out of everything.
        PilotIndependence.Classify(Entry7pm with { ConfirmedSelf = false }, []).Should().BeNull();
        PilotIndependence.Classify(Entry7pm with { Saved = false, ConfirmedSelf = false }, []).Should().BeNull();
        PilotIndependence.Classify(Entry7pm with { Practice = true, Saved = false, ConfirmedSelf = false }, [sameDay])!.Class
            .Should().Be(PilotIndependenceClass.Practice);
    }

    private static PilotIndependenceClass Class(PilotRecord record, params PilotResearchEvent[] events) => Verdict(record, events).Class;

    private static PilotIndependenceVerdict Verdict(PilotRecord record, params PilotResearchEvent[] events) =>
        PilotIndependence.Classify(record, PilotIndependence.Relevant(record, events))!;

    private static PilotRecord Rec(Guid id, DateOnly workDate, DateTime phone) =>
        new(FarmA, id, workDate, phone, workDate, PilotPhoneTimeSource.Phone, phone.AddMinutes(5), phone.AddMinutes(2),
            Tried: true, Saved: true, ConfirmedSelf: true, ConfirmedOther: false, Practice: false, NoFarmWork: false, SourceAiJobId: null);

    private static PilotUseAnswers Use(PilotTrigger trigger, PilotAssistance assistance, DateOnly? workDay = null) =>
        new(workDay ?? Tuesday, trigger, assistance, null, null);

    private static PilotResearchEvent Event(
        Guid id,
        DateOnly day,
        PilotUseAnswers? use,
        DateTime? at = null,
        PilotEvidence? evidence = null,
        PilotEventKind kind = PilotEventKind.Visit,
        Guid? record = null,
        Guid? farm = null,
        Guid? replaces = null) =>
        PilotResearchEvent.Record(
            id,
            new PilotResearchEventDraft(farm ?? FarmA, day, kind, use, PilotAppPart.VoiceDiary, null, PilotEventReason.NotEstablished,
                PilotOutcome.ObservationOnly, PilotHelped.NotSeen, "Example: made-up event.", null)
            {
                InteractionAtUtc = at,
                RecordId = record,
                Evidence = evidence,
            },
            Now,
            Staff,
            replaces);

    /// <summary>A UTC instant at the given India wall-clock time.</summary>
    private static DateTime Ist(DateOnly day, int hour, int minute = 0) =>
        DateTime.SpecifyKind(day.ToDateTime(new TimeOnly(hour, minute)) - TimeSpan.FromMinutes(330), DateTimeKind.Utc);

    private static Guid G(string tail) => Guid.Parse($"7e600000-0000-4000-8000-{tail.PadLeft(12, '0')}");
}
