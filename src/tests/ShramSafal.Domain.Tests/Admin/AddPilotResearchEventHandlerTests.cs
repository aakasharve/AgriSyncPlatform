// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3)
//
// Adding a research event through the handler: the words are checked against the closed lists, trigger and assistance are
// accepted only when the event is about a use, a named record must be on the farm, a correction is a new row that names the
// one it replaces (the old row is never touched) and an event can be corrected once. The founder's redaction removes the
// words of a whole correction chain and nothing else. Made-up GUIDs and dates only; an in-memory store.

using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class AddPilotResearchEventHandlerTests
{
    private static readonly Guid Staff = Guid.Parse("73e00000-0000-0000-0000-0000000000a1");
    private static readonly Guid FarmA = Guid.Parse("73e00000-0000-0000-0000-0000000000f1");
    private static readonly Guid FarmB = Guid.Parse("73e00000-0000-0000-0000-0000000000f2");
    private static readonly Guid RecordOnA = Guid.Parse("73e00000-0000-0000-0000-0000000000d1");

    // 11 Dec 2026, 20:00 UTC = 12 Dec 01:30 in India: "today" is the India day.
    private static readonly DateTime Now = new(2026, 12, 11, 20, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly IndiaToday = new(2026, 12, 12);

    private static AddPilotResearchEventCommand Command(
        Guid? farm = null,
        string kind = "visit",
        bool aboutUse = false,
        DateOnly? workDay = null,
        string? trigger = null,
        string? assistance = null,
        int? jobsNoted = null,
        int? jobsFound = null,
        string? reason = null,
        string? helped = null,
        string? part = "voice_diary",
        Guid? replaces = null,
        string whatHappened = "Visited; he showed the spray entry.") =>
        new(Staff, farm ?? FarmA, IndiaToday, kind, aboutUse, workDay, trigger, assistance, jobsNoted, jobsFound, part,
            TeamMinutes: 15, reason, Outcome: "solved", helped, whatHappened, FollowUp: null, ReplacesEventId: replaces);

    [Fact]
    public async Task Trigger_and_assistance_only_when_about_a_use()
    {
        var (handler, store) = Make();

        var notAbout = await handler.HandleAsync(Command(aboutUse: false, trigger: "they_did"));
        notAbout.Error.Code.Should().Be(AddPilotResearchEventHandler.AnswersOnlyAboutAUse);
        notAbout.Error.Kind.Should().Be(ErrorKind.Validation);

        (await handler.HandleAsync(Command(aboutUse: false, assistance: "alone")))
            .Error.Code.Should().Be("pilot.answers_only_about_a_use");
        (await handler.HandleAsync(Command(aboutUse: false, workDay: IndiaToday)))
            .Error.Code.Should().Be("pilot.answers_only_about_a_use");
        (await handler.HandleAsync(Command(aboutUse: false, jobsNoted: 2, jobsFound: 1)))
            .Error.Code.Should().Be("pilot.answers_only_about_a_use");

        // About a use: the day and BOTH answers are required ("don't know" is an answer, a gap is not).
        (await handler.HandleAsync(Command(aboutUse: true, workDay: IndiaToday, trigger: "they_did")))
            .Error.Code.Should().Be(AddPilotResearchEventHandler.AnswersRequired);
        (await handler.HandleAsync(Command(aboutUse: true, workDay: IndiaToday, assistance: "alone")))
            .Error.Code.Should().Be("pilot.answers_required");
        (await handler.HandleAsync(Command(aboutUse: true, trigger: "they_did", assistance: "alone")))
            .Error.Code.Should().Be("pilot.answers_required");

        store.Rows.Should().BeEmpty("nothing refused is written");
        store.FarmChecks.Should().Be(0, "a refusal the words decide opens no cross-farm read");

        var told = await handler.HandleAsync(Command(
            kind: "farmer_told", aboutUse: true, workDay: IndiaToday.AddDays(-1), trigger: "dont_know", assistance: "team_reminded"));
        told.IsSuccess.Should().BeTrue();
        told.Value!.AboutUse.Should().BeTrue();
        told.Value.Trigger.Should().Be("dont_know");
        told.Value.Assistance.Should().Be("team_reminded");
        told.Value.WorkDay.Should().Be(IndiaToday.AddDays(-1));

        var call = await handler.HandleAsync(Command(kind: "call"));
        call.IsSuccess.Should().BeTrue();
        call.Value!.AboutUse.Should().BeFalse();
        call.Value.Trigger.Should().BeNull();
        call.Value.Assistance.Should().BeNull();
        call.Value.WorkDay.Should().BeNull();

        store.Rows.Should().HaveCount(2);
    }

    [Fact]
    public async Task The_audit_3_answers_are_kept_and_checked()
    {
        var (handler, store) = Make();
        var tenAmIndia = new DateTime(2026, 12, 12, 4, 30, 0, DateTimeKind.Utc); // 10:00 on 12 Dec in India; Now is 01:30 that day
        var sonId = Guid.Parse("73e00000-0000-0000-0000-0000000000b1");

        var future = await handler.HandleAsync(Command() with { InteractionAtUtc = tenAmIndia });
        future.Error.Code.Should().Be("pilot.interaction_in_future");

        var ok = await handler.HandleAsync(Command(kind: "demo", reason: "voice_misunderstood") with
        {
            InteractionAtUtc = new DateTime(2026, 12, 11, 19, 0, 0, DateTimeKind.Utc), // 00:30 on 12 Dec in India
            RecordId = RecordOnA,
            PersonRole = "family",
            PersonUserId = sonId,
            Evidence = "observed",
            UsedForDecision = true,
            ReplacedNotebookMemoryOrCalls = null,
            FollowUpOwnerUserId = Staff,
            FollowUpDue = IndiaToday.AddDays(3),
            Outcome = "observation_only",
        });

        ok.IsSuccess.Should().BeTrue(ok.IsSuccess ? "" : ok.Error.Code);
        var dto = ok.Value!;
        dto.Kind.Should().Be("demo");
        dto.RecordId.Should().Be(RecordOnA);
        dto.PersonRole.Should().Be("family");
        dto.PersonUserId.Should().Be(sonId);
        dto.Evidence.Should().Be("observed");
        dto.UsedForDecision.Should().BeTrue();
        dto.ReplacedNotebookMemoryOrCalls.Should().BeNull("not assessed stays not assessed");
        dto.Reason.Should().Be("voice_misunderstood");
        dto.Outcome.Should().Be("observation_only");
        dto.FollowUpOwnerUserId.Should().Be(Staff);
        dto.FollowUpDue.Should().Be(IndiaToday.AddDays(3));
        dto.InteractionAtUtc.Should().Be(new DateTime(2026, 12, 11, 19, 0, 0, DateTimeKind.Utc));

        (await handler.HandleAsync(Command() with { Evidence = "seen" })).Error.Code.Should().Be("pilot.word_unknown");
        (await handler.HandleAsync(Command() with { PersonRole = "boss" })).Error.Code.Should().Be("pilot.word_unknown");
        (await handler.HandleAsync(Command(reason: "farmer_forgot"))).IsSuccess.Should().BeTrue();
        (await handler.HandleAsync(Command(reason: "farmer_saw_no_value"))).IsSuccess.Should().BeTrue();

        // A record that is not on the farm is refused after the one audited read.
        var elsewhere = await handler.HandleAsync(Command(farm: FarmB) with { RecordId = RecordOnA });
        elsewhere.Error.Code.Should().Be(AddPilotResearchEventHandler.RecordNotOnFarm);
        elsewhere.Error.Code.Should().Be("pilot.record_not_on_farm");
        elsewhere.Error.Kind.Should().Be(ErrorKind.Validation);

        store.Rows.Should().HaveCount(3);
    }

    [Fact]
    public async Task Correction_adds_a_row_and_keeps_the_old()
    {
        var (handler, store) = Make();
        var first = (await handler.HandleAsync(Command(kind: "call", whatHappened: "Called about the spray.")))
            .Value!;

        var fix = await handler.HandleAsync(Command(
            kind: "visit", replaces: first.EventId, whatHappened: "It was a visit, not a call."));

        fix.IsSuccess.Should().BeTrue();
        fix.Value!.ReplacesEventId.Should().Be(first.EventId);
        fix.Value.EventId.Should().NotBe(first.EventId);
        store.Rows.Should().HaveCount(2, "a correction is a new row");
        var old = store.Rows.Single(r => r.Id == first.EventId);
        old.Kind.Should().Be(PilotEventKind.Call, "the old row is never changed");
        old.WhatHappened.Should().Be("Called about the spray.");
        old.ReplacesEventId.Should().BeNull();
        store.Rows.Single(r => r.Id == fix.Value.EventId).Kind.Should().Be(PilotEventKind.Visit);

        // The old one is replaced already: a second correction of it would fork the history.
        var again = await handler.HandleAsync(Command(replaces: first.EventId, whatHappened: "A second try."));
        again.Error.Code.Should().Be(AddPilotResearchEventHandler.AlreadyReplaced);
        again.Error.Kind.Should().Be(ErrorKind.Conflict);

        // The newest one can be corrected in turn.
        (await handler.HandleAsync(Command(replaces: fix.Value.EventId, whatHappened: "Visit, 30 minutes."))).IsSuccess
            .Should().BeTrue();

        var otherFarm = await handler.HandleAsync(Command(farm: FarmB, replaces: fix.Value.EventId));
        otherFarm.Error.Code.Should().Be(AddPilotResearchEventHandler.CorrectionOtherFarm);

        var unknown = await handler.HandleAsync(Command(replaces: Guid.Parse("73e00000-0000-0000-0000-0000000000ee")));
        unknown.Error.Code.Should().Be(AddPilotResearchEventHandler.ReplacedEventNotFound);
        unknown.Error.Kind.Should().Be(ErrorKind.NotFound);

        store.Rows.Should().HaveCount(3);
    }

    [Fact]
    public async Task A_correction_saved_meanwhile_answers_conflict_not_a_fork()
    {
        var (handler, store) = Make();
        var first = (await handler.HandleAsync(Command())).Value!;
        store.RefuseNextAdd = true; // the unique index: someone else's correction landed between the check and the save

        var late = await handler.HandleAsync(Command(replaces: first.EventId, whatHappened: "Late correction."));

        late.Error.Code.Should().Be("pilot.already_replaced");
        store.Rows.Should().HaveCount(1);
    }

    [Fact]
    public async Task Refuses_unknown_words_a_missing_farm_and_future_days()
    {
        var (handler, store) = Make();

        (await handler.HandleAsync(Command(kind: "Visit"))).Error.Code.Should().Be(AddPilotResearchEventHandler.WordUnknown);
        (await handler.HandleAsync(Command(part: null))).Error.Code.Should().Be("pilot.word_unknown");
        (await handler.HandleAsync(Command(reason: "busy"))).Error.Code.Should().Be("pilot.word_unknown");
        (await handler.HandleAsync(Command(aboutUse: true, workDay: IndiaToday, trigger: "self", assistance: "alone")))
            .Error.Code.Should().Be("pilot.word_unknown");
        (await handler.HandleAsync(Command(aboutUse: true, workDay: IndiaToday, trigger: "they_did", assistance: "someone_else")))
            .Error.Code.Should().Be("pilot.word_unknown", "the picture's 'someone else did it' became 'team completed it' (audit 3)");

        var future = await handler.HandleAsync(Command(
            kind: "watched_use", aboutUse: true, workDay: IndiaToday.AddDays(1), trigger: "they_did", assistance: "alone"));
        future.Error.Code.Should().Be(PilotResearchEvent.WorkDayInFuture);
        future.Error.Code.Should().Be("pilot.work_day_in_future");
        future.Error.Kind.Should().Be(ErrorKind.Validation);

        var overNoted = await handler.HandleAsync(Command(
            kind: "visit", aboutUse: true, workDay: IndiaToday, trigger: "they_did", assistance: "alone", jobsNoted: 1, jobsFound: 2));
        overNoted.Error.Code.Should().Be("pilot.found_over_noted");

        var missing = await handler.HandleAsync(Command(farm: Guid.Parse("73e00000-0000-0000-0000-0000000000f9")));
        missing.Error.Code.Should().Be(AddPilotResearchEventHandler.FarmNotFound);
        missing.Error.Kind.Should().Be(ErrorKind.NotFound);

        store.Rows.Should().BeEmpty();
    }

    [Fact]
    public async Task Defaults_claim_nothing()
    {
        var (handler, _) = Make();

        var ev = (await handler.HandleAsync(Command(reason: null, helped: null))).Value!;

        ev.Reason.Should().Be("not_established", "a reason the team did not establish is not guessed");
        ev.Helped.Should().Be("not_seen");
        ev.Outcome.Should().Be("solved");
        ev.Evidence.Should().BeNull();
        ev.EnteredByUserId.Should().Be(Staff);
        ev.EnteredAtUtc.Should().Be(Now);
        ev.EventDate.Should().Be(IndiaToday);
        ev.Part.Should().Be("voice_diary");
        ev.TeamMinutes.Should().Be(15);
    }

    [Fact]
    public async Task Redaction_removes_the_words_of_the_whole_chain_and_keeps_the_answers()
    {
        var (handler, store) = Make();
        var first = (await handler.HandleAsync(Command(kind: "call", whatHappened: "Called Example: Ramesh about his son's phone.")))
            .Value!;
        var fix = (await handler.HandleAsync(Command(kind: "visit", replaces: first.EventId, whatHappened: "Visit about the son's phone.")))
            .Value!;
        var unrelated = (await handler.HandleAsync(Command(whatHappened: "Another event."))).Value!;
        var redact = new RedactPilotResearchEventHandler(store, new FixedClock());

        var result = await redact.HandleAsync(new RedactPilotResearchEventCommand(Staff, fix.EventId));

        result.IsSuccess.Should().BeTrue();
        result.Value!.RowsRedacted.Should().Be(2, "the corrected row held the same words and goes too");
        store.Redactions.Should().Equal((fix.EventId, Staff, Now));
        foreach (var id in new[] { first.EventId, fix.EventId })
        {
            var row = store.Rows.Single(r => r.Id == id);
            row.WhatHappened.Should().BeNull();
            row.WordsErasedAtUtc.Should().Be(Now);
        }

        store.Rows.Single(r => r.Id == fix.EventId).Kind.Should().Be(PilotEventKind.Visit, "every closed answer stays");
        store.Rows.Single(r => r.Id == unrelated.EventId).WhatHappened.Should().Be("Another event.");

        var missing = await redact.HandleAsync(new RedactPilotResearchEventCommand(Staff, Guid.Parse("73e00000-0000-0000-0000-0000000000ee")));
        missing.Error.Code.Should().Be(RedactPilotResearchEventHandler.EventNotFound);
        missing.Error.Code.Should().Be("pilot.event_not_found");
        missing.Error.Kind.Should().Be(ErrorKind.NotFound);
    }

    private static (AddPilotResearchEventHandler Handler, MemoryStore Store) Make()
    {
        var store = new MemoryStore([FarmA, FarmB], new Dictionary<Guid, Guid> { [RecordOnA] = FarmA });
        return (new AddPilotResearchEventHandler(store, new FixedClock()), store);
    }

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }

    internal sealed class MemoryStore(IReadOnlyCollection<Guid> farms, IReadOnlyDictionary<Guid, Guid> recordFarms) : IPilotResearchEventStore
    {
        public List<PilotResearchEvent> Rows { get; } = [];

        public List<(Guid EventId, Guid Admin, DateTime At)> Redactions { get; } = [];

        public bool RefuseNextAdd { get; set; }

        public int FarmChecks { get; private set; }

        public Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct)
        {
            FarmChecks++;
            if (!farms.Contains(farmId)) return Task.FromResult(PilotFarmCheck.FarmMissing);
            if (recordId is { } r && (!recordFarms.TryGetValue(r, out var on) || on != farmId))
                return Task.FromResult(PilotFarmCheck.RecordNotOnFarm);
            return Task.FromResult(PilotFarmCheck.Ok);
        }

        public Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct) =>
            Task.FromResult(Rows.SingleOrDefault(r => r.Id == eventId));

        public Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct) =>
            Task.FromResult(Rows.Any(r => r.ReplacesEventId == eventId));

        public Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct)
        {
            if (RefuseNextAdd)
            {
                RefuseNextAdd = false;
                return Task.FromResult(false);
            }

            Rows.Add(researchEvent);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(
            IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<PilotResearchEvent>>(Rows
                .Where(r => farmIds.Contains(r.FarmId) && (r.EventDate >= fromDay || r.WorkDay >= fromDay))
                .ToList());

        public Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct)
        {
            if (Rows.All(r => r.Id != eventId)) return Task.FromResult<int?>(null);
            Redactions.Add((eventId, adminUserId, nowUtc));

            // The chain: every row reachable through replaces_event_id in either direction.
            var chain = new HashSet<Guid> { eventId };
            bool grew;
            do
            {
                grew = false;
                foreach (var r in Rows)
                {
                    if (r.ReplacesEventId is { } p && (chain.Contains(r.Id) || chain.Contains(p)) && (chain.Add(r.Id) | chain.Add(p)))
                        grew = true;
                }
            }
            while (grew);

            var changed = 0;
            foreach (var r in Rows.Where(r => chain.Contains(r.Id) && (r.WhatHappened is not null || r.FollowUp is not null)))
            {
                PilotResearchEventTestAccess.EraseWords(r, nowUtc);
                changed++;
            }

            return Task.FromResult<int?>(changed);
        }
    }
}

/// <summary>Sets the private fields a privileged UPDATE changes in the database, for the in-memory store only.</summary>
internal static class PilotResearchEventTestAccess
{
    public static void EraseWords(PilotResearchEvent row, DateTime atUtc)
    {
        typeof(PilotResearchEvent).GetProperty(nameof(PilotResearchEvent.WhatHappened))!.SetValue(row, null);
        typeof(PilotResearchEvent).GetProperty(nameof(PilotResearchEvent.FollowUp))!.SetValue(row, null);
        typeof(PilotResearchEvent).GetProperty(nameof(PilotResearchEvent.WordsErasedAtUtc))!.SetValue(row, atUtc);
    }
}
