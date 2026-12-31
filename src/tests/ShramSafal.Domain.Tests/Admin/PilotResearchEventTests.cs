// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3)
//
// One research event = one call, visit, reminder, watched use, farmer remark or demo (never one per farm-day). The
// record refuses what cannot be true before anything is written: answers about a use on an event that is not about one,
// a found-in-the-app count above the jobs the team noted, a day or time in the future, a contact time on another day.
// Trigger, assistance and evidence are three separate answers (audit 3, correction 1). Made-up GUIDs and dates only.

using FluentAssertions;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotResearchEventTests
{
    private static readonly Guid Farm = Guid.Parse("73e00000-0000-0000-0000-0000000000f1");
    private static readonly Guid Staff = Guid.Parse("73e00000-0000-0000-0000-0000000000a1");
    private static readonly Guid Record = Guid.Parse("73e00000-0000-0000-0000-0000000000d1");
    private static readonly Guid Son = Guid.Parse("73e00000-0000-0000-0000-0000000000b1");

    // 11 Dec 2026, 06:00 UTC = 11:30 in India.
    private static readonly DateTime Now = new(2026, 12, 11, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 12, 11);

    private static PilotResearchEventDraft Draft(
        PilotEventKind kind = PilotEventKind.Visit,
        DateOnly? eventDate = null,
        PilotUseAnswers? use = null,
        int? teamMinutes = 20,
        string? whatHappened = "Watched him save the spray entry.",
        string? followUp = null) =>
        new(Farm, eventDate ?? Today, kind, use, PilotAppPart.VoiceDiary, teamMinutes, PilotEventReason.NotEstablished,
            PilotOutcome.Solved, PilotHelped.NotSeen, whatHappened, followUp);

    private static PilotUseAnswers Use(DateOnly? workDay = null, int? noted = null, int? found = null) =>
        new(workDay ?? Today, PilotTrigger.TheyDid, PilotAssistance.Alone, noted, found);

    [Fact]
    public void Rejects_found_over_noted()
    {
        PilotResearchEvent.Refusal(Draft(use: Use(noted: 2, found: 3)), Now).Should().Be(PilotResearchEvent.FoundOverNoted);
        PilotResearchEvent.Refusal(Draft(use: Use(noted: 2, found: 3)), Now).Should().Be("pilot.found_over_noted");

        // Both or neither: a found count without the jobs noted cannot be divided, and noted alone is half a fact.
        PilotResearchEvent.Refusal(Draft(use: Use(noted: null, found: 1)), Now).Should().Be("pilot.jobs_need_both");
        PilotResearchEvent.Refusal(Draft(use: Use(noted: 3, found: null)), Now).Should().Be("pilot.jobs_need_both");
        PilotResearchEvent.Refusal(Draft(use: Use(noted: -1, found: -1)), Now).Should().Be("pilot.jobs_negative");

        PilotResearchEvent.Refusal(Draft(use: Use(noted: 3, found: 3)), Now).Should().BeNull("found may equal noted");
        PilotResearchEvent.Refusal(Draft(use: Use(noted: 3, found: 0)), Now).Should().BeNull("none found is a real answer");
        PilotResearchEvent.Refusal(Draft(use: Use()), Now).Should().BeNull("both left out is allowed");

        var refused = () => PilotResearchEvent.Record(Guid.NewGuid(), Draft(use: Use(noted: 2, found: 3)), Now, Staff, null);
        refused.Should().Throw<InvalidOperationException>().WithMessage("*pilot.found_over_noted*");
    }

    [Fact]
    public void Rejects_future_work_day()
    {
        PilotResearchEvent.Refusal(Draft(use: Use(workDay: Today.AddDays(1))), Now).Should().Be("pilot.work_day_in_future");
        PilotResearchEvent.Refusal(Draft(eventDate: Today.AddDays(1)), Now).Should().Be("pilot.event_date_in_future");

        // A use is told about on or after the day it happened, never before.
        PilotResearchEvent.Refusal(
                Draft(eventDate: Today.AddDays(-2), use: Use(workDay: Today.AddDays(-1))), Now)
            .Should().Be("pilot.work_day_after_event");

        PilotResearchEvent.Refusal(Draft(use: Use(workDay: Today)), Now).Should().BeNull("today is not the future");
        PilotResearchEvent.Refusal(Draft(eventDate: Today, use: Use(workDay: Today.AddDays(-3))), Now).Should().BeNull();

        // "Today" is the India day: at 20:00 UTC on the 11th it is already the 12th in India.
        var lateEvening = new DateTime(2026, 12, 11, 20, 0, 0, DateTimeKind.Utc);
        PilotResearchEvent.Refusal(Draft(eventDate: Today.AddDays(1)), lateEvening).Should().BeNull();
    }

    [Fact]
    public void Interaction_time_on_event_date()
    {
        // 10:00 India time on the event day.
        var tenAm = new DateTime(2026, 12, 11, 4, 30, 0, DateTimeKind.Utc);
        PilotResearchEvent.Refusal(Draft() with { InteractionAtUtc = tenAm }, Now).Should().BeNull();

        PilotResearchEvent.Refusal(Draft() with { InteractionAtUtc = Now.AddMinutes(1) }, Now)
            .Should().Be("pilot.interaction_in_future");
        PilotResearchEvent.Refusal(Draft(eventDate: Today.AddDays(-1)) with { InteractionAtUtc = tenAm }, Now)
            .Should().Be("pilot.interaction_not_on_event_date");
        PilotResearchEvent.Refusal(Draft() with { InteractionAtUtc = DateTime.SpecifyKind(tenAm, DateTimeKind.Local) }, Now)
            .Should().Be("pilot.interaction_not_utc");
    }

    [Fact]
    public void Demo_is_never_about_a_use()
    {
        PilotResearchEvent.Refusal(Draft(kind: PilotEventKind.Demo, use: Use()), Now).Should().Be("pilot.demo_is_not_a_use");
        PilotResearchEvent.Refusal(Draft(kind: PilotEventKind.Demo), Now).Should().BeNull();
        PilotResearchEvent.Refusal(Draft(kind: PilotEventKind.Demo) with { RecordId = Record }, Now)
            .Should().BeNull("a demo may name the one record it made, which is then practice");
    }

    [Fact]
    public void Person_needs_role()
    {
        PilotResearchEvent.Refusal(Draft() with { PersonUserId = Son }, Now).Should().Be(PilotResearchEvent.PersonNeedsRole);
        PilotResearchEvent.Refusal(Draft() with { PersonUserId = Son }, Now).Should().Be("pilot.person_needs_role");
        PilotResearchEvent.Refusal(Draft() with { PersonUserId = Son, PersonRole = PilotPersonRole.Family }, Now).Should().BeNull();
        PilotResearchEvent.Refusal(Draft() with { PersonRole = PilotPersonRole.Mukadam }, Now)
            .Should().BeNull("a worker or mukadam with no account is named by role alone");
    }

    [Fact]
    public void Follow_up_due_not_before_event()
    {
        PilotResearchEvent.Refusal(Draft() with { FollowUpDue = Today.AddDays(-1) }, Now).Should().Be("pilot.follow_up_due_before_event");
        PilotResearchEvent.Refusal(Draft() with { FollowUpDue = Today }, Now).Should().BeNull("due on the event day is allowed");
        PilotResearchEvent.Refusal(Draft() with { FollowUpDue = Today.AddDays(3), FollowUpOwnerUserId = Staff }, Now).Should().BeNull();
    }

    [Fact]
    public void Named_ids_are_never_empty()
    {
        PilotResearchEvent.Refusal(Draft() with { RecordId = Guid.Empty }, Now).Should().Be("pilot.id_empty");
        PilotResearchEvent.Refusal(Draft() with { PersonUserId = Guid.Empty, PersonRole = PilotPersonRole.Owner }, Now)
            .Should().Be("pilot.id_empty");
        PilotResearchEvent.Refusal(Draft() with { FollowUpOwnerUserId = Guid.Empty }, Now).Should().Be("pilot.id_empty");
    }

    [Fact]
    public void Words_and_minutes_have_limits()
    {
        PilotResearchEvent.Refusal(Draft(whatHappened: null), Now).Should().Be("pilot.what_happened_required");
        PilotResearchEvent.Refusal(Draft(whatHappened: "   "), Now).Should().Be("pilot.what_happened_required");
        PilotResearchEvent.Refusal(Draft(whatHappened: new string('a', 2001)), Now).Should().Be("pilot.what_happened_too_long");
        PilotResearchEvent.Refusal(Draft(whatHappened: new string('a', 2000)), Now).Should().BeNull();
        PilotResearchEvent.Refusal(Draft(followUp: new string('b', 501)), Now).Should().Be("pilot.follow_up_too_long");
        PilotResearchEvent.Refusal(Draft(teamMinutes: -1), Now).Should().Be("pilot.team_minutes_out_of_range");
        PilotResearchEvent.Refusal(Draft(teamMinutes: 1441), Now).Should().Be("pilot.team_minutes_out_of_range");
        PilotResearchEvent.Refusal(Draft(teamMinutes: null), Now).Should().BeNull("minutes are optional");
        PilotResearchEvent.Refusal(Draft() with { FarmId = Guid.Empty }, Now).Should().Be("pilot.farm_required");
    }

    [Fact]
    public void Record_keeps_every_answer_and_trims_the_words()
    {
        var id = Guid.Parse("73e00000-0000-0000-0000-0000000000e1");
        var replaced = Guid.Parse("73e00000-0000-0000-0000-0000000000e0");
        var tenAm = new DateTime(2026, 12, 11, 4, 30, 0, DateTimeKind.Utc);
        var draft = Draft(
                use: new PilotUseAnswers(Today.AddDays(-1), PilotTrigger.OurReminder, PilotAssistance.TeamReminded, 4, 3),
                whatHappened: "  Called; he had saved two of four jobs.  ", followUp: "  Visit Friday. ")
            with
        {
            InteractionAtUtc = tenAm,
            RecordId = Record,
            PersonRole = PilotPersonRole.Family,
            PersonUserId = Son,
            Evidence = PilotEvidence.FarmerReport,
            UsedForDecision = true,
            ReplacedNotebookMemoryOrCalls = false,
            FollowUpOwnerUserId = Staff,
            FollowUpDue = Today.AddDays(2),
        };

        var ev = PilotResearchEvent.Record(id, draft, Now, Staff, replaced);

        ev.Id.Should().Be(id);
        ev.FarmId.Should().Be(Farm);
        ev.EventDate.Should().Be(Today);
        ev.InteractionAtUtc.Should().Be(tenAm);
        ev.Kind.Should().Be(PilotEventKind.Visit);
        ev.RecordId.Should().Be(Record);
        ev.PersonRole.Should().Be(PilotPersonRole.Family);
        ev.PersonUserId.Should().Be(Son);
        ev.AboutUse.Should().BeTrue();
        ev.WorkDay.Should().Be(Today.AddDays(-1));
        ev.Trigger.Should().Be(PilotTrigger.OurReminder);
        ev.Assistance.Should().Be(PilotAssistance.TeamReminded);
        ev.Evidence.Should().Be(PilotEvidence.FarmerReport);
        ev.JobsNoted.Should().Be(4);
        ev.JobsFound.Should().Be(3);
        ev.UsedForDecision.Should().BeTrue();
        ev.ReplacedNotebookMemoryOrCalls.Should().BeFalse();
        ev.Part.Should().Be(PilotAppPart.VoiceDiary);
        ev.TeamMinutes.Should().Be(20);
        ev.Reason.Should().Be(PilotEventReason.NotEstablished);
        ev.Outcome.Should().Be(PilotOutcome.Solved);
        ev.Helped.Should().Be(PilotHelped.NotSeen);
        ev.WhatHappened.Should().Be("Called; he had saved two of four jobs.");
        ev.FollowUp.Should().Be("Visit Friday.");
        ev.FollowUpOwnerUserId.Should().Be(Staff);
        ev.FollowUpDue.Should().Be(Today.AddDays(2));
        ev.WordsErasedAtUtc.Should().BeNull();
        ev.EnteredByUserId.Should().Be(Staff);
        ev.EnteredAtUtc.Should().Be(Now);
        ev.ReplacesEventId.Should().Be(replaced);

        var plain = PilotResearchEvent.Record(Guid.NewGuid(), Draft(followUp: "  "), Now, Staff, null);
        plain.AboutUse.Should().BeFalse();
        plain.WorkDay.Should().BeNull();
        plain.Trigger.Should().BeNull();
        plain.Assistance.Should().BeNull();
        plain.Evidence.Should().BeNull("evidence left out is unknown, never assumed");
        plain.UsedForDecision.Should().BeNull("not assessed is not 'no'");
        plain.ReplacedNotebookMemoryOrCalls.Should().BeNull();
        plain.JobsNoted.Should().BeNull();
        plain.JobsFound.Should().BeNull();
        plain.FollowUp.Should().BeNull("a blank follow-up is no follow-up");
        plain.ReplacesEventId.Should().BeNull();
    }

    [Fact]
    public void Every_word_reads_back_as_itself()
    {
        foreach (var kind in Enum.GetValues<PilotEventKind>())
            PilotResearchWords.Kind.Parse(PilotResearchWords.Kind.Word(kind)).Should().Be(kind);
        foreach (var t in Enum.GetValues<PilotTrigger>())
            PilotResearchWords.Trigger.Parse(PilotResearchWords.Trigger.Word(t)).Should().Be(t);
        foreach (var a in Enum.GetValues<PilotAssistance>())
            PilotResearchWords.Assistance.Parse(PilotResearchWords.Assistance.Word(a)).Should().Be(a);

        PilotResearchWords.Kind.Words.Should().Equal("call", "visit", "reminder_from_us", "watched_use", "farmer_told", "demo");
        PilotResearchWords.Trigger.Words.Should().Equal("they_did", "app_reminder", "our_reminder", "family_or_mukadam", "dont_know");
        PilotResearchWords.Assistance.Words.Should().Equal(
            "alone", "small_tip", "team_reminded", "step_by_step", "team_completed", "unknown");
        PilotResearchWords.Evidence.Words.Should().Equal("observed", "farmer_report", "inferred");
        PilotResearchWords.PersonRole.Words.Should().Equal("owner", "family", "worker", "mukadam", "other");
        PilotResearchWords.Outcome.Words.Should().Equal("solved", "partly", "not_solved", "observation_only");
        PilotResearchWords.Helped.Words.Should().Equal("yes", "not_seen");
        PilotResearchWords.Reason.Words.Should().Equal(
            "not_established", "could_not_find", "did_not_understand", "app_failed", "phone_or_network", "no_farm_work",
            "voice_misunderstood", "farmer_forgot", "farmer_saw_no_value", "other");
        PilotResearchWords.Part.Words.Should().Equal(
            "voice_diary", "attendance", "labour_payment", "expense", "bill_photo", "work_schedule", "past_days",
            "worker_invite", "approval", "sign_in", "none");

        PilotResearchWords.Kind.TryParse("Call", out _).Should().BeFalse("words are exact; a guess is never made");
        PilotResearchWords.Kind.TryParse(null, out _).Should().BeFalse();
    }
}
