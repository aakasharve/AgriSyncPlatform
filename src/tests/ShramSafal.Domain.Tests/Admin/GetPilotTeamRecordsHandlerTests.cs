// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14, read lists)
//
// The Team records page's read lists: every row (current and corrected), newest entry first, each with the row it replaces and the
// later row that replaces it; at most the newest 200 with the total beside it (never cut silently); a redacted research event shows
// no words, an erased profile no answers; every row says who entered it ("you", a team name, or nobody named), never by user id;
// the people list is id, name and "is you" only. The reader below hands rows back oldest first, so the order is the handler's own.
// Made-up ids and words only.

using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class GetPilotTeamRecordsHandlerTests
{
    private static readonly DateTime T0 = new(2026, 12, 14, 4, 30, 0, DateTimeKind.Utc);
    private static readonly Guid Staff = G("5a01");
    private static readonly Guid FarmA = G("fa01");
    private static readonly Guid FarmB = G("fb01");
    private static readonly GetPilotTeamRecordsQuery Team = new(Staff, IsPlatformSeat: true);

    // ---- newest first and replaced by, one per kind ---------------------------------------------------------------------------

    [Fact]
    public async Task Research_events_newest_first_with_replaced_by()
    {
        var first = Event(FarmA, T0, null);
        var other = Event(FarmB, T0.AddMinutes(5), null);
        var correction = Event(FarmA, T0.AddMinutes(10), first.Id);
        var reader = new Reader { Events = [first, other, correction] };

        var list = Value(await Handler(reader).ResearchEventsAsync(Team));

        list.Kind.Should().Be("research-events");
        list.Items.Select(i => i.Record.EventId).Should().Equal([correction.Id, other.Id, first.Id], "newest entry first");
        Of(list, first.Id).Should().Be((null, correction.Id), "the corrected row stays in the list, replaced by its correction");
        Of(list, correction.Id).Should().Be((first.Id, null), "the correction names the row it replaces and is current");
        Of(list, other.Id).Should().Be((null, null));
        list.Items.Select(i => i.Record.FarmId).Should().Equal([FarmA, FarmB, FarmA], "farm ids only, every farm's rows");
        (list.Total, list.Shown, list.Cap).Should().Be((3, 3, 200));
    }

    [Fact]
    public async Task Actions_newest_first_with_replaced_by()
    {
        var key = PilotToday.Key(PilotToday.VisitSource, FarmA);
        var take = Action(key, PilotActionStatus.Open, null, T0, null);
        var done = Action(key, PilotActionStatus.Done, "Example: visited.", T0.AddHours(2), take.Id);
        var other = Action(PilotToday.Key(PilotToday.VisitSource, FarmB), PilotActionStatus.Open, null, T0.AddHours(1), null);
        var reader = new Reader { Actions = [take, done, other] };

        var list = Value(await Handler(reader).ActionsAsync(Team));

        list.Kind.Should().Be("actions");
        list.Items.Select(i => i.Record.ActionId).Should().Equal([done.Id, other.Id, take.Id]);
        Of(list, take.Id).Should().Be((null, done.Id), "taking it is history once it is closed");
        Of(list, done.Id).Should().Be((take.Id, null));
        list.Items[0].Record.Status.Should().Be("done");
        list.Items[0].Record.Resolution.Should().Be("Example: visited.");
    }

    [Fact]
    public async Task Costs_newest_first_with_replaced_by()
    {
        var first = Cost(4200, T0, null);
        var correction = Cost(4800, T0.AddDays(1), first.Id);
        var later = Cost(900, T0.AddDays(2), null);
        var reader = new Reader { Costs = [first, correction, later] };

        var list = Value(await Handler(reader).CostsAsync(Team));

        list.Kind.Should().Be("costs");
        list.Items.Select(i => i.Record.CostId).Should().Equal([later.Id, correction.Id, first.Id]);
        Of(list, first.Id).Should().Be((null, correction.Id));
        Of(list, correction.Id).Should().Be((first.Id, null));
        list.Items.Single(i => i.Record.CostId == first.Id).Record.Rupees.Should().Be(4200, "the old amount stays in history");
    }

    [Fact]
    public async Task Profiles_newest_first_with_replaced_by()
    {
        var first = Profile(FarmA, T0, null);
        var correction = Profile(FarmA, T0.AddHours(3), first.Id);
        var other = Profile(FarmB, T0.AddHours(1), null);
        var reader = new Reader { Profiles = [first, correction, other] };

        var list = Value(await Handler(reader).ProfilesAsync(Team));

        list.Kind.Should().Be("profiles");
        list.Items.Select(i => i.Record.ProfileId).Should().Equal([correction.Id, other.Id, first.Id]);
        Of(list, first.Id).Should().Be((null, correction.Id));
        Of(list, correction.Id).Should().Be((first.Id, null));
        list.Items.Should().OnlyContain(i => !i.Record.AnswersErased && i.Record.MainCropAndStage == "Example: grapes");
    }

    [Fact]
    public async Task Voice_checks_newest_first_with_replaced_by()
    {
        var first = PilotVoiceCheck.Record(G("c001"), PilotVoiceCheckTests.Draft(PilotVoiceDetail.Wrong, miss: PilotVoiceMiss.HeardWrong), T0, Staff, null);
        var correction = PilotVoiceCheck.Record(G("c002"), PilotVoiceCheckTests.Draft(), T0.AddMinutes(30), Staff, first.Id);
        var other = PilotVoiceCheck.Record(G("c003"), PilotVoiceCheckTests.Draft(), T0.AddMinutes(10), Staff, null);
        var reader = new Reader { VoiceChecks = [first, correction, other] };

        var list = Value(await Handler(reader).VoiceChecksAsync(Team));

        list.Kind.Should().Be("voice-checks");
        list.Items.Select(i => i.Record.CheckId).Should().Equal([correction.Id, other.Id, first.Id]);
        Of(list, first.Id).Should().Be((null, correction.Id));
        Of(list, correction.Id).Should().Be((first.Id, null));
        list.Items.Single(i => i.Record.CheckId == first.Id).Record.Plot.Should().Be("wrong", "the old check stays as it was");
    }

    [Fact]
    public async Task Changes_newest_first_with_replaced_by()
    {
        var first = Change("Example: 1.0.18", null, T0, null);
        var seen = Change("Example: 1.0.18", "Example: fewer voice retries.", T0.AddDays(3), first.Id);
        var other = Change("Example: 1.0.19", null, T0.AddDays(1), null);
        var reader = new Reader { Changes = [first, seen, other] };

        var list = Value(await Handler(reader).ChangesAsync(Team));

        list.Kind.Should().Be("changes");
        list.Items.Select(i => i.Record.ChangeId).Should().Equal([seen.Id, other.Id, first.Id]);
        Of(list, first.Id).Should().Be((null, seen.Id), "\"what we saw\" comes as a row that replaces; the old row stays");
        Of(list, seen.Id).Should().Be((first.Id, null));
    }

    // ---- the cap, redaction, erasure, people, the seat --------------------------------------------------------------------------

    [Fact]
    public async Task List_cap_is_said_not_silent()
    {
        var rows = Enumerable.Range(0, 205).Select(i => Cost(100 + i, T0.AddMinutes(i), null)).ToList();
        var reader = new Reader { Costs = rows };

        var list = Value(await Handler(reader).CostsAsync(Team));

        reader.CapsAsked.Should().Equal([200], "the reader is asked for the newest 200 only");
        list.Cap.Should().Be(200);
        list.Shown.Should().Be(200);
        list.Items.Should().HaveCount(200);
        list.Total.Should().Be(205, "the answer says how many there are in all, so a cut list is never silent");
        list.Items.Select(i => i.Record.Rupees).Should().Equal(Enumerable.Range(0, 200).Select(i => (long)(304 - i)),
            "the newest 200, newest first; the 5 oldest are the ones left out");
    }

    [Fact]
    public async Task Redacted_research_event_shows_no_words()
    {
        var redacted = Event(FarmA, T0, null, followUp: "Example: call his son.");
        PilotResearchEventTestAccess.EraseWords(redacted, T0.AddDays(1));
        var correction = Event(FarmA, T0.AddHours(1), redacted.Id, followUp: "Example: call his son again.");
        PilotResearchEventTestAccess.EraseWords(correction, T0.AddDays(1));
        var kept = Event(FarmB, T0.AddHours(2), null);
        var reader = new Reader { Events = [redacted, correction, kept] };

        var list = Value(await Handler(reader).ResearchEventsAsync(Team));

        foreach (var row in list.Items.Where(i => i.Record.FarmId == FarmA).Select(i => i.Record))
        {
            row.WordsErased.Should().BeTrue("the farm page shows the same redacted state");
            row.WhatHappened.Should().BeNull();
            row.FollowUp.Should().BeNull();
            row.Kind.Should().Be("call", "every closed answer stays");
        }

        var still = list.Items.Single(i => i.Record.EventId == kept.Id).Record;
        (still.WordsErased, still.WhatHappened).Should().Be((false, "Example: made-up call."));

        // The words are never sent once the stamp is set, whatever the row object still holds.
        var stamped = Event(FarmA, T0.AddHours(3), null, followUp: "Example: words that must not leave.");
        typeof(PilotResearchEvent).GetProperty(nameof(PilotResearchEvent.WordsErasedAtUtc))!.SetValue(stamped, T0.AddDays(1));
        var row2 = PilotTeamRecordList.ResearchEventRow(stamped);
        (row2.WordsErased, row2.WhatHappened, row2.FollowUp).Should().Be((true, (string?)null, (string?)null));
    }

    [Fact]
    public async Task Erased_profile_shows_no_answers()
    {
        var erased = Profile(FarmA, T0, null);
        EraseAnswers(erased, T0.AddDays(2));
        var kept = Profile(FarmB, T0.AddHours(1), null);
        var reader = new Reader { Profiles = [erased, kept] };

        var list = Value(await Handler(reader).ProfilesAsync(Team));

        var row = list.Items.Single(i => i.Record.ProfileId == erased.Id).Record;
        row.AnswersErased.Should().BeTrue();
        new[]
        {
            row.AgeGroup, row.PhoneComfort, row.ReadingComfortAndLanguage, row.MainCropAndStage, row.PlotsUsed, row.LabourDependency,
            row.RecordsKeptBefore, row.WhoManagesTheFarm, row.NetworkAtTheFarm, row.WhyTheyTriedIt,
        }.Should().OnlyContain(a => a == null, "no answer is sent after erasure");
        (row.FarmId, row.RecordedOn, row.FarmerSaidYes).Should().Be((FarmA, new DateOnly(2026, 12, 14), true),
            "the farm, the day and the yes stay");

        // An erased row that somehow still held words: the stamp wins, nothing is sent.
        var stamped = Profile(FarmA, T0.AddHours(2), null);
        typeof(PilotFarmProfile).GetProperty(nameof(PilotFarmProfile.AnswersErasedAtUtc))!.SetValue(stamped, T0.AddDays(2));
        var dto = PilotTeamProfileDto.From(stamped);
        (dto.AnswersErased, dto.MainCropAndStage, dto.WhyTheyTriedIt).Should().Be((true, (string?)null, (string?)null));

        var other = list.Items.Single(i => i.Record.ProfileId == kept.Id).Record;
        (other.AnswersErased, other.MainCropAndStage).Should().Be((false, "Example: grapes"));
    }

    [Fact]
    public async Task Erased_action_resolution_is_not_sent()
    {
        var key = PilotToday.Key(PilotToday.VisitSource, FarmA);
        var done = Action(key, PilotActionStatus.Done, "Example: words about a farmer.", T0, null);
        typeof(PilotAction).GetProperty(nameof(PilotAction.ResolutionErasedAtUtc))!.SetValue(done, T0.AddDays(1));

        var list = Value(await Handler(new Reader { Actions = [done] }).ActionsAsync(Team));

        var row = list.Items.Single().Record;
        (row.ResolutionErased, row.Resolution, row.Status).Should().Be((true, (string?)null, "done"));
    }

    [Fact]
    public async Task People_are_id_name_and_whether_it_is_you_only()
    {
        var reader = new Reader
        {
            People =
            [
                new PilotTeamPerson(G("9e01"), "Example: Sunita", Staff), new PilotTeamPerson(G("9e02"), "Example: Ravi", G("5a02")),
                new PilotTeamPerson(G("9e03"), "Example: Not signed in yet", null),
            ],
        };

        var people = Value(await Handler(reader).PeopleAsync(Team)).People;

        people.Should().Equal(
            new PilotTeamPersonDto(G("9e01"), "Example: Sunita", IsYou: true), new PilotTeamPersonDto(G("9e02"), "Example: Ravi", IsYou: false),
            new PilotTeamPersonDto(G("9e03"), "Example: Not signed in yet", IsYou: false));
        typeof(PilotTeamPersonDto).GetProperties().Select(p => p.Name).Should().Equal(["PersonId", "DisplayName", "IsYou", "IsFounder"],
            "the owner picker carries no phone, no tick, no user id and no farmer");
    }

    [Fact]
    public async Task The_founder_is_one_entry_first_with_no_person_id_and_is_you_only_for_the_founder()
    {
        var founderUser = G("f0a1");
        var reader = new Reader { People = [new PilotTeamPerson(G("9e01"), "Example: Sunita", Staff)] };

        var forFounder = Value(await Handler(reader, founderUser, "Example: Founder name").PeopleAsync(new GetPilotTeamRecordsQuery(founderUser, true))).People;
        forFounder.Should().Equal(
            new PilotTeamPersonDto(null, "Example: Founder name", IsYou: true, IsFounder: true),
            new PilotTeamPersonDto(G("9e01"), "Example: Sunita", IsYou: false));

        var forTeam = Value(await Handler(reader, founderUser, "Example: Founder name").PeopleAsync(Team)).People;
        forTeam.Should().Equal(
            new PilotTeamPersonDto(null, "Example: Founder name", IsYou: false, IsFounder: true),
            new PilotTeamPersonDto(G("9e01"), "Example: Sunita", IsYou: true));

        var unnamed = Value(await Handler(reader, founderUser, null).PeopleAsync(Team)).People;
        unnamed[0].DisplayName.Should().Be("Founder", "the name the People page gives a founder row whose account has none");

        var noSeat = Value(await Handler(reader).PeopleAsync(Team)).People;
        noSeat.Should().NotContain(p => p.IsFounder, "nobody holds the Platform Owner seat: no founder entry");
    }

    [Fact]
    public async Task A_caller_with_no_team_row_is_nobody_in_the_list()
    {
        var reader = new Reader
        {
            People = [new PilotTeamPerson(G("9e01"), "Example: Sunita", G("5a02")), new PilotTeamPerson(G("9e02"), "Example: Ravi", null)],
        };

        var people = Value(await Handler(reader).PeopleAsync(Team)).People;

        people.Should().OnlyContain(p => !p.IsYou, "Take is refused on the page; it never falls back to another person");
    }

    [Fact]
    public async Task Each_row_says_who_entered_it_by_name_and_whether_it_was_you_never_by_user_id()
    {
        var removedUser = G("5a03");
        var strangerUser = G("5a99");
        var mine = Cost(100, T0, null);
        var byRavi = PilotMonthlyCost.Record(Guid.NewGuid(),
            new PilotMonthlyCostDraft(new DateOnly(2026, 12, 1), PilotCostKind.TeamTime, 200, false, null), T0.AddMinutes(1), G("5a02"), null);
        var byRemoved = PilotMonthlyCost.Record(Guid.NewGuid(),
            new PilotMonthlyCostDraft(new DateOnly(2026, 12, 1), PilotCostKind.TeamTime, 300, false, null), T0.AddMinutes(2), removedUser, null);
        var byStranger = PilotMonthlyCost.Record(Guid.NewGuid(),
            new PilotMonthlyCostDraft(new DateOnly(2026, 12, 1), PilotCostKind.TeamTime, 400, false, null), T0.AddMinutes(3), strangerUser, null);
        var reader = new Reader
        {
            Costs = [mine, byRavi, byRemoved, byStranger],
            Names = new Dictionary<Guid, string>
            {
                [Staff] = "Example: Sunita",
                [G("5a02")] = "Example: Ravi",
                [removedUser] = "Example: Left the team",
            },
        };

        var list = Value(await Handler(reader).CostsAsync(Team));

        list.Items.Select(i => (i.Record.Rupees, i.EnteredByName, i.EnteredByYou)).Should().Equal(
            [(400L, (string?)null, false), (300L, "Example: Left the team", false), (200L, "Example: Ravi", false),
             (100L, "Example: Sunita", true)],
            "the caller's own rows are \"you\"; a removed person keeps their name; a user no team row names is not named");
        typeof(PilotTeamRecordDto<PilotMonthlyCostDto>).GetProperties().Select(p => p.Name).Should().Equal(
            ["Record", "ReplacesId", "ReplacedById", "EnteredByName", "EnteredByYou"], "who entered it is a name and a yes or no, no user id");

        var events = Value(await Handler(new Reader { Events = [Event(FarmA, T0, null)] }).ResearchEventsAsync(Team));
        events.Items.Single().Should().Match<PilotTeamRecordDto<PilotResearchEventDto>>(i => i.EnteredByYou && i.EnteredByName == null,
            "with no team names at all the caller's own row is still \"you\"");
    }

    [Fact]
    public async Task A_seat_outside_the_platform_reads_nothing()
    {
        var reader = new Reader();
        var handler = Handler(reader);
        var outside = Team with { IsPlatformSeat = false };

        var answers = new Result[]
        {
            await handler.ResearchEventsAsync(outside), await handler.ActionsAsync(outside), await handler.CostsAsync(outside),
            await handler.ProfilesAsync(outside), await handler.VoiceChecksAsync(outside), await handler.ChangesAsync(outside),
            await handler.PeopleAsync(outside),
        };

        answers.Should().OnlyContain(r => !r.IsSuccess && r.Error.Code == GetPilotCohortHandler.PlatformOnlyCode);
        reader.Reads.Should().Be(0, "a refused seat reads nothing");
    }

    // ---- helpers ------------------------------------------------------------------------------------------------------------

    private static PilotTeamRecordsDto<T> Value<T>(Result<PilotTeamRecordsDto<T>> result)
    {
        result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Code);
        return result.Value!;
    }

    private static PilotTeamPeopleDto Value(Result<PilotTeamPeopleDto> result)
    {
        result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Code);
        return result.Value!;
    }

    private static (Guid? Replaces, Guid? ReplacedBy) Of<T>(PilotTeamRecordsDto<T> list, Guid id)
    {
        var item = list.Items.Single(i => IdOf(i.Record!) == id);
        return (item.ReplacesId, item.ReplacedById);
    }

    private static Guid IdOf(object record) => record switch
    {
        PilotResearchEventDto e => e.EventId,
        PilotActionDto a => a.ActionId,
        PilotMonthlyCostDto c => c.CostId,
        PilotTeamProfileDto p => p.ProfileId,
        PilotVoiceCheckDto v => v.CheckId,
        PilotChangeDto g => g.ChangeId,
        _ => throw new ArgumentOutOfRangeException(nameof(record), record.GetType().Name),
    };

    private static PilotResearchEvent Event(Guid farm, DateTime at, Guid? replaces, string? followUp = null) =>
        PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(farm, PilotResearchEvent.IstDay(at), PilotEventKind.Call, null, PilotAppPart.None, null,
                PilotEventReason.NotEstablished, null, PilotHelped.NotSeen, "Example: made-up call.", followUp),
            at,
            Staff,
            replaces);

    private static PilotAction Action(string key, PilotActionStatus status, string? resolution, DateTime at, Guid? replaces) =>
        PilotAction.Record(Guid.NewGuid(), new PilotActionDraft(key, PilotToday.TryParseKey(key, out _, out var farm) ? farm : null,
            G("9e01"), new DateOnly(2026, 12, 15), status, resolution), at, Staff, replaces);

    private static PilotMonthlyCost Cost(long rupees, DateTime at, Guid? replaces) =>
        PilotMonthlyCost.Record(Guid.NewGuid(),
            new PilotMonthlyCostDraft(new DateOnly(2026, 12, 1), PilotCostKind.Technology, rupees, false, "Example: data packs."),
            at, Staff, replaces);

    private static PilotFarmProfile Profile(Guid farm, DateTime at, Guid? replaces) =>
        PilotFarmProfile.Record(Guid.NewGuid(),
            new PilotFarmProfileDraft(farm, new DateOnly(2026, 12, 14), true,
                PilotFarmProfileAnswers.None with { MainCropAndStage = "Example: grapes", WhyTheyTriedIt = "Example: his brother uses it." }),
            at, Staff, replaces);

    private static PilotChange Change(string appVersion, string? whatWeSaw, DateTime at, Guid? replaces) =>
        PilotChange.Record(Guid.NewGuid(),
            new PilotChangeDraft(PilotChangeSource.Typed, PilotReleaseFields.None with { AppVersion = appVersion }, null,
                "Example: what we hoped.", null, whatWeSaw),
            at, Staff, replaces);

    /// <summary>What the erasure worker's UPDATE leaves in a profile row (migration role), set on the in-memory row only.</summary>
    private static void EraseAnswers(PilotFarmProfile row, DateTime atUtc)
    {
        foreach (var name in new[]
                 {
                     nameof(PilotFarmProfile.AgeGroup), nameof(PilotFarmProfile.PhoneComfort), nameof(PilotFarmProfile.ReadingComfortAndLanguage),
                     nameof(PilotFarmProfile.MainCropAndStage), nameof(PilotFarmProfile.PlotsUsed), nameof(PilotFarmProfile.LabourDependency),
                     nameof(PilotFarmProfile.RecordsKeptBefore), nameof(PilotFarmProfile.WhoManagesTheFarm),
                     nameof(PilotFarmProfile.NetworkAtTheFarm), nameof(PilotFarmProfile.WhyTheyTriedIt),
                 })
        {
            typeof(PilotFarmProfile).GetProperty(name)!.SetValue(row, null);
        }

        typeof(PilotFarmProfile).GetProperty(nameof(PilotFarmProfile.AnswersErasedAtUtc))!.SetValue(row, atUtc);
    }

    private static Guid G(string tail) => Guid.Parse("7014" + tail.PadLeft(28, '0'));

    /// <summary>
    /// The reader as the real one behaves (the newest rows up to the cap, the total, the later rows that replace them) except that it
    /// hands the rows back OLDEST first, so the order the page gets is the handler's own.
    /// </summary>
    /// <summary>The handler, with <paramref name="founderUser"/> in the Platform Owner seat (named <paramref name="founderName"/>) or nobody.</summary>
    private static GetPilotTeamRecordsHandler Handler(IPilotTeamRecordsReader reader, Guid? founderUser = null, string? founderName = null) =>
        new(reader, new OwnerSeat(founderUser), new Accounts(founderUser, founderName));

    /// <summary>Only who holds the Platform Owner seat; nothing else of the control room is read by the lists.</summary>
    private sealed class OwnerSeat(Guid? founderUser) : IControlRoomStore
    {
        public Task<IReadOnlyList<Guid>> PlatformOwnerUserIdsAsync(CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<Guid>>(founderUser is { } f ? [f] : []);
        public Task<ControlRoomPerson?> GetAsync(Guid personId, CancellationToken ct) => throw new NotSupportedException();
        public Task<IReadOnlyList<ControlRoomPerson>> ListActiveAsync(CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByUserAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByPhoneAsync(string phoneE164, CancellationToken ct) => throw new NotSupportedException();
        public Task<Guid> PlatformOrganizationIdAsync(CancellationToken ct) => throw new NotSupportedException();
        public Task<ShramSafal.Domain.Organizations.OrganizationMembership?> ActivePlatformSeatOfAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public void Add(ControlRoomPerson person) => throw new NotSupportedException();
        public void AddSeat(ShramSafal.Domain.Organizations.OrganizationMembership seat) => throw new NotSupportedException();
        public void Record(ControlRoomHistoryEntry entry) => throw new NotSupportedException();
        public Task SaveChangesAsync(CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class Accounts(Guid? user, string? name) : IControlRoomPhoneDirectory
    {
        public Task<ControlRoomAccount?> FindByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(userId == user && name is not null ? new ControlRoomAccount(userId, "9800000000", name) : null);
        public Task<ControlRoomAccount?> FindByPhoneAsync(string tenDigits, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class Reader : IPilotTeamRecordsReader
    {
        public IReadOnlyList<PilotResearchEvent> Events { get; init; } = [];
        public IReadOnlyList<PilotAction> Actions { get; init; } = [];
        public IReadOnlyList<PilotMonthlyCost> Costs { get; init; } = [];
        public IReadOnlyList<PilotFarmProfile> Profiles { get; init; } = [];
        public IReadOnlyList<PilotVoiceCheck> VoiceChecks { get; init; } = [];
        public IReadOnlyList<PilotChange> Changes { get; init; } = [];
        public IReadOnlyList<PilotTeamPerson> People { get; init; } = [];
        public IReadOnlyDictionary<Guid, string> Names { get; init; } = new Dictionary<Guid, string>();

        public List<int> CapsAsked { get; } = [];

        public int Reads { get; private set; }

        public Task<PilotTeamRows<PilotResearchEvent>> ResearchEventsAsync(int cap, CancellationToken ct) =>
            Rows(Events, cap, e => e.Id, e => e.EnteredAtUtc, e => e.ReplacesEventId);

        public Task<PilotTeamRows<PilotAction>> ActionsAsync(int cap, CancellationToken ct) =>
            Rows(Actions, cap, a => a.Id, a => a.EnteredAtUtc, a => a.ReplacesActionId);

        public Task<PilotTeamRows<PilotMonthlyCost>> CostsAsync(int cap, CancellationToken ct) =>
            Rows(Costs, cap, c => c.Id, c => c.EnteredAtUtc, c => c.ReplacesCostId);

        public Task<PilotTeamRows<PilotFarmProfile>> ProfilesAsync(int cap, CancellationToken ct) =>
            Rows(Profiles, cap, p => p.Id, p => p.EnteredAtUtc, p => p.ReplacesProfileId);

        public Task<PilotTeamRows<PilotVoiceCheck>> VoiceChecksAsync(int cap, CancellationToken ct) =>
            Rows(VoiceChecks, cap, c => c.Id, c => c.EnteredAtUtc, c => c.ReplacesCheckId);

        public Task<PilotTeamRows<PilotChange>> ChangesAsync(int cap, CancellationToken ct) =>
            Rows(Changes, cap, c => c.Id, c => c.EnteredAtUtc, c => c.ReplacesChangeId);

        public Task<IReadOnlyList<PilotTeamPerson>> PeopleAsync(CancellationToken ct)
        {
            Reads++;
            return Task.FromResult(People);
        }

        public Task<IReadOnlyDictionary<Guid, string>> NamesByUserAsync(CancellationToken ct)
        {
            Reads++;
            return Task.FromResult(Names);
        }

        private Task<PilotTeamRows<T>> Rows<T>(
            IReadOnlyList<T> all, int cap, Func<T, Guid> id, Func<T, DateTime> at, Func<T, Guid?> replaces)
        {
            Reads++;
            CapsAsked.Add(cap);
            var newest = all.OrderByDescending(at).Take(cap).Reverse().ToList();
            var ids = newest.Select(id).ToHashSet();
            var followers = all.Where(r => replaces(r) is { } p && ids.Contains(p)).ToDictionary(r => replaces(r)!.Value, id);
            return Task.FromResult(new PilotTeamRows<T>(newest, all.Count, followers));
        }
    }
}
