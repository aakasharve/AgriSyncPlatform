// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Tasks T16 and T11, and
// the T16 decision of 14 Dec)
//
// The farm research page's pilot block through its handler, every reader a fake. Pilot farm P started Tuesday 2026-12-01 (its
// owner redeemed a pilot code that day); counted Thursday 2026-12-17 12:00 India time (pilot day 17). Farm T is owned by a listed
// test account that redeemed a code. P has one open personal invitation. Made-up GUIDs and words only.

using System.Data.Common;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Organizations;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class GetPilotFarmHandlerTests
{
    private static readonly Guid P = G("f0f1");
    private static readonly Guid T = G("f0f7");
    private static readonly Guid Owner = G("0f01");
    private static readonly Guid Family = G("0f02");
    private static readonly Guid TestAccount = G("7e57");
    private static readonly Guid Staff = G("5af1");
    private static readonly Guid Admin = G("adf1");
    private static readonly DateOnly Start = new(2026, 12, 1);
    private static readonly DateTime Now = Ist(new DateOnly(2026, 12, 17), 12);

    // ── T16 ─────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_seat_that_is_not_the_platforms_is_refused_before_anything_is_read()
    {
        var world = new World();

        var r = await world.Handler().HandleAsync(new GetPilotFarmQuery(Admin, IsPlatformSeat: false, P));

        r.IsSuccess.Should().BeFalse();
        r.Error.Code.Should().Be(GetPilotCohortHandler.PlatformOnlyCode);
        world.Reads.Should().BeEmpty();
    }

    [Fact]
    public async Task A_pilot_farm_answers_with_people_first()
    {
        var world = new World();

        var page = await world.RunAsync();

        page.Status.Should().Be(PilotFarmPage.Pilot);
        page.NotMeasuredReason.Should().BeNull();
        page.StartDay.Should().Be(Start);
        page.People.Should().NotBeNull();
        page.People!.Lines.Select(l => l.Key).Should().Equal(PilotCollaboration.LineKeys);
        Line(page, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 2));
        Line(page, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 2),
            "the family member who joined by a personal invitation and the one invited, not joined yet");
        Line(page, PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 1));
        Line(page, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 2));
        Line(page, PilotCollaboration.ByAnotherPerson).Should().Be(PilotLine.Counted("byAnotherPerson", 1, 2));
        world.Reads.Take(3).Should().Equal("research events", "pilot farm", "event store");
        world.Reads.Should().Contain("invitations");
        world.FarmRead.Should().Be((Admin, P), "the one-farm read names the admin (its audit row) and only this farm");
        world.FarmsRead.Should().OnlyContain(f => f == P, "every farm-scoped read is for this farm alone");
    }

    [Fact]
    public async Task No_test_account_listed_reads_no_farm()
    {
        var world = new World { NoneListed = true };

        var page = await world.RunAsync();

        page.Status.Should().Be(PilotFarmPage.NotMeasured);
        page.NotMeasuredReason.Should().Be(PilotCohort.NoTestAccountsListed);
        page.People.Should().BeNull();
        world.Reads.Should().Equal(new[] { "research events" }, "only the team's own ledger; no farm and no code is read");
    }

    [Fact]
    public async Task A_refused_read_is_a_reason_never_a_zero_or_a_failed_page()
    {
        var rowsRefused = await new World { PilotRowsFail = true }.RunAsync();
        rowsRefused.Status.Should().Be(PilotFarmPage.NotMeasured);
        rowsRefused.NotMeasuredReason.Should().Be(PilotOverview.PilotRowsNotReadable);
        rowsRefused.People.Should().BeNull();

        var workRefused = await new World { WorkFails = true }.RunAsync();
        workRefused.Status.Should().Be(PilotFarmPage.Pilot);
        Line(workRefused, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 2));
        Line(workRefused, PilotCollaboration.Records)
            .Should().Be(PilotLine.NotMeasured("records", PilotOverview.WorkRowsNotReadable));
        workRefused.Days!.NotMeasuredReason.Should().Be(PilotOverview.WorkRowsNotReadable);

        var eventsRefused = await new World { EventsFail = true }.RunAsync();
        Line(eventsRefused, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 2));
        Line(eventsRefused, PilotCollaboration.BecauseOwnerCouldNot)
            .Should().Be(PilotLine.NotMeasured("becauseOwnerCouldNot", PilotOverview.ResearchEventsNotReadable));
        eventsRefused.Events!.NotMeasuredReason.Should().Be(PilotOverview.ResearchEventsNotReadable);
        eventsRefused.Days!.NotMeasuredReason.Should().Be(PilotOverview.ResearchEventsNotReadable);

        var invitationsRefused = await new World { InvitationsFail = true }.RunAsync();
        invitationsRefused.Status.Should().Be(PilotFarmPage.Pilot);
        Line(invitationsRefused, PilotCollaboration.InvitedNotJoined)
            .Should().Be(PilotLine.NotMeasured("invitedNotJoined", PilotOverview.InvitationsNotReadable));
        Line(invitationsRefused, PilotCollaboration.Invited)
            .Should().Be(PilotLine.NotMeasured("invited", PilotOverview.InvitationsNotReadable));
        Line(invitationsRefused, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 2));

        var actionsRefused = await new World { ActionsFail = true }.RunAsync();
        actionsRefused.NextAction!.Item.Should().BeNull();
        actionsRefused.NextAction.NotMeasuredReason.Should().Be(PilotOverview.ActionsNotReadable);
    }

    [Fact]
    public async Task A_failure_that_is_not_the_databases_is_not_hidden()
    {
        var world = new World { WorkThrows = new InvalidOperationException("Example: a fault in the code.") };

        var act = () => world.RunAsync();

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    // ── T11 ─────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Not_a_pilot_farm()
    {
        var world = new World();

        var page = await world.RunAsync(G("f0f9"));

        page.Status.Should().Be(PilotFarmPage.NotPilot);
        page.NotMeasuredReason.Should().BeNull();
        (page.People, page.Days, page.App, page.Events, page.NextAction, page.PilotDay).Should().Be((null, null, null, null, null, null));
        world.Reads.Should().Equal("research events", "pilot farm");
    }

    [Fact]
    public async Task Excluded_farm_has_no_block()
    {
        var world = new World();

        var page = await world.RunAsync(T);

        page.Status.Should().Be(PilotFarmPage.Excluded);
        (page.People, page.Days, page.App, page.Events, page.NextAction, page.PilotDay).Should().Be((null, null, null, null, null, null));
        world.Reads.Should().Equal(new[] { "research events", "pilot farm" }, "a left-out farm's records are never read");
    }

    [Fact]
    public async Task A_pilot_farm_answers_every_section()
    {
        var world = new World();

        var page = await world.RunAsync();

        page.PilotDay.Should().Be(17);
        page.Days!.PilotDays.Should().Be(17);
        page.Days.Lines.Select(l => l.Key).Should().Equal(PilotFarmDays.LineKeys);
        page.Days.Strip.Should().HaveCount(14).And.OnlyContain(c => c.Day >= new DateOnly(2026, 12, 4) && c.Day <= new DateOnly(2026, 12, 17),
            "after day 14 the strip shows the latest 14 days");
        page.Days.Strip.Single(c => c.Day == new DateOnly(2026, 12, 15)).Kind.Should().Be(PilotFarmDays.WeKnow);
        page.Days.Strip.Single(c => c.Day == new DateOnly(2026, 12, 16)).Kind.Should().Be(PilotFarmDays.Seems);

        page.App!.Tiles.Select(t => t.Key).Should().Equal(PilotFarmPage.AppTileKeys);
        page.App.Alerts.Select(a => a.Key).Should().Equal(PilotFarmPage.AppAlertKeys);

        page.Events!.NotMeasuredReason.Should().BeNull();
        page.Events.Items.Select(e => e.Event.WhatHappened).Should().Equal(
            ["Example: the newer visit.", "Example: the corrected call."],
            "newest first; a corrected event gives way to its correction");
        page.Events.Items[0].EnteredByName.Should().Be("Example Team Member");

        page.NextAction!.NotMeasuredReason.Should().BeNull();
        page.NextAction.Item.Should().NotBeNull("the farm has a follow-up due today");
        page.NextAction.Item!.FarmId.Should().Be(P);
        page.NextAction.Item.Source.Should().Be(PilotToday.FollowUpSource);
    }

    // ── harness ─────────────────────────────────────────────────────────────

    private static PilotLine Line(PilotFarmDto page, string key) => page.People!.Lines.Single(l => l.Key == key);

    private static DateTime Ist(DateOnly day, int hour, int minute = 0) =>
        DateTime.SpecifyKind(day.ToDateTime(new TimeOnly(hour, minute)) - TimeSpan.FromMinutes(330), DateTimeKind.Utc);

    private static Guid G(string tail) => Guid.Parse($"7e1f0000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private static PilotLogRow Row(Guid maker, Guid id, DateOnly day, int hour)
    {
        var phone = Ist(day, hour);
        var receipt = phone.AddMinutes(1);
        return new PilotLogRow(P, id, maker, day, receipt, phone, 1, null, null, null,
            [new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, maker, receipt)]);
    }

    private static PilotResearchEvent Event(
        DateOnly day, string words, PilotUseAnswers? use = null, Guid? record = null, PilotEvidence? evidence = null,
        Guid? replaces = null, string? followUp = null, DateOnly? due = null, int hour = 21) =>
        PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(P, day, use is null ? PilotEventKind.Call : PilotEventKind.Visit, use, PilotAppPart.VoiceDiary,
                null, PilotEventReason.NotEstablished, PilotOutcome.ObservationOnly, PilotHelped.NotSeen, words, followUp)
            {
                RecordId = record,
                Evidence = evidence,
                FollowUpDue = due,
            },
            Ist(day, hour),
            Staff,
            replaces);

    private sealed class FakeDbException(string message) : DbException(message);

    /// <summary>Every port the handler reads, recording each read; which read fails.</summary>
    private sealed class World :
        IPilotRowsReader, IPilotWorkRowsReader, IPilotResearchEventStore, IClock, IPilotEventStoreReader, IPilotAlertRowsReader,
        IPilotRefusedUploadsReader, IPilotActionStore, IControlRoomStore, IControlRoomPhoneDirectory, IPilotInvitationsReader, IPilotFarmProfileStore
    {
        private readonly IReadOnlyList<PilotResearchEvent> _events;

        public World()
        {
            var day15 = new DateOnly(2026, 12, 15);
            var old = Event(new DateOnly(2026, 12, 10), "Example: the first call.");
            _events =
            [
                old,
                Event(new DateOnly(2026, 12, 10), "Example: the corrected call.", replaces: old.Id, hour: 22),
                Event(new DateOnly(2026, 12, 16), "Example: the newer visit.",
                    new PilotUseAnswers(day15, PilotTrigger.TheyDid, PilotAssistance.Alone, null, null), G("1f01"), PilotEvidence.Observed,
                    followUp: "Example: call again.", due: new DateOnly(2026, 12, 17)),
            ];
        }

        public bool PilotRowsFail { get; init; }
        public bool WorkFails { get; init; }
        public Exception? WorkThrows { get; init; }
        public bool EventsFail { get; init; }
        public bool ActionsFail { get; init; }
        public bool InvitationsFail { get; init; }
        public bool NoneListed { get; init; }
        public List<PilotFarmProfile> Profiles { get; } = [];
        public List<IReadOnlyCollection<Guid>> ProfileFarmsRead { get; } = [];
        public List<string> Reads { get; } = [];
        public (Guid Admin, Guid Farm)? FarmRead { get; private set; }
        public List<Guid> FarmsRead { get; } = [];

        public DateTime UtcNow => Now;

        public GetPilotFarmHandler Handler() => new(
            this,
            PilotExclusions.From(
                NoneListed ? CompanyMisExclusions.None : new CompanyMisExclusions(new HashSet<Guid> { TestAccount }),
                Array.Empty<string?>()),
            this, this, this, this, this, this, this, this, this, this, this,
            NullLogger<GetPilotFarmHandler>.Instance);

        public async Task<PilotFarmDto> RunAsync(Guid? farmId = null)
        {
            var r = await Handler().HandleAsync(new GetPilotFarmQuery(Admin, IsPlatformSeat: true, farmId ?? P));
            r.IsSuccess.Should().BeTrue();
            return r.Value!;
        }

        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default) =>
            throw new NotSupportedException("The farm page reads one farm, never every farm.");

        // T17: the farm page reads its own farm's starting profiles (for its next action); never adds one.
        Task<IReadOnlyList<PilotFarmProfile>> IPilotFarmProfileStore.ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct)
        {
            Reads.Add("starting profiles");
            ProfileFarmsRead.Add(farmIds.ToList());
            return Task.FromResult<IReadOnlyList<PilotFarmProfile>>(Profiles.Where(p => farmIds.Contains(p.FarmId)).ToList());
        }

        Task<PilotFarmProfile?> IPilotFarmProfileStore.FindAsync(Guid profileId, CancellationToken ct) =>
            throw new NotSupportedException("The farm page never adds a profile.");

        Task<bool> IPilotFarmProfileStore.IsReplacedAsync(Guid profileId, CancellationToken ct) =>
            throw new NotSupportedException("The farm page never adds a profile.");

        Task<bool> IPilotFarmProfileStore.FarmHasProfileAsync(Guid farmId, CancellationToken ct) =>
            throw new NotSupportedException("The farm page never adds a profile.");

        Task<bool> IPilotFarmProfileStore.TryAddAsync(PilotFarmProfile profile, CancellationToken ct) =>
            throw new NotSupportedException("The farm page never adds a profile.");

        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default)
        {
            Reads.Add("pilot farm");
            FarmRead = (adminUserId, farmId);
            if (PilotRowsFail) throw new FakeDbException("Example: permission denied for this table.");
            var codes = new List<PilotCodeRow>
            {
                new(PilotCodeState.Redeemed, "pilot-2026-12-01", Owner, Ist(Start, 9)),
                new(PilotCodeState.Redeemed, "pilot-2026-12-01", TestAccount, Ist(Start, 9)),
            };
            var farms = farmId == P
                ? new List<PilotFarmRow>
                {
                    new(P, Owner, G("acf1"), Ist(Start, 8),
                    [
                        new PilotMemberRow(Owner, AppRole.PrimaryOwner, MembershipStatus.Active, JoinedVia.PrimaryOwnerBootstrap),
                        new PilotMemberRow(Family, AppRole.Worker, MembershipStatus.Active, JoinedVia.PersonalInvitation,
                            FromPersonalInvitation: true, Label: RelationshipLabel.Family),
                    ]),
                }
                : farmId == T
                    ? [new(T, TestAccount, G("acf7"), Ist(Start, 8), [new PilotMemberRow(TestAccount, AppRole.PrimaryOwner, MembershipStatus.Active)])]
                    : [];
            return Task.FromResult(new PilotRows(codes, new PilotFarmKeys(farms, 0, false)));
        }

        Task<PilotWorkRows> IPilotWorkRowsReader.ReadAsync(
            IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct)
        {
            Reads.Add("work rows");
            FarmsRead.AddRange(farms.Select(f => f.FarmId));
            if (WorkThrows is not null) throw WorkThrows;
            if (WorkFails) throw new FakeDbException("Example: connection lost.");
            return Task.FromResult(new PilotWorkRows(
                [Row(Owner, G("1f01"), new DateOnly(2026, 12, 15), 18), Row(Family, G("1f02"), new DateOnly(2026, 12, 16), 9)],
                [],
                [],
                0));
        }

        Task<PilotInvitationRows> IPilotInvitationsReader.ReadAsync(
            IReadOnlyList<PilotFarm> farms, DateTime countedAtUtc, CancellationToken ct)
        {
            Reads.Add("invitations");
            FarmsRead.AddRange(farms.Select(f => f.FarmId));
            if (InvitationsFail) throw new FakeDbException("Example: permission denied for this table.");
            var made = Ist(new DateOnly(2026, 12, 15), 10);
            return Task.FromResult(new PilotInvitationRows(
                [new PilotInvitationRow(P, G("e0f1"), PersonalInvitationStatus.Waiting, made, made.Add(PersonalInvitation.Lifetime), false)],
                0));
        }

        Task<PilotAlertRows> IPilotAlertRowsReader.ReadAsync(
            IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct)
        {
            Reads.Add("alert rows");
            FarmsRead.AddRange(farms.Select(f => f.FarmId));
            return Task.FromResult(new PilotAlertRows([], [], [], [], 0, new HashSet<Guid>()));
        }

        public Task<PilotRefusedRows> ReadAsync(DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default)
        {
            Reads.Add("refused uploads");
            return Task.FromResult(new PilotRefusedRows([], new HashSet<string>(), null));
        }

        public Task<IReadOnlyList<PilotEventPart>> ReadPartsAsync(CancellationToken ct = default)
        {
            Reads.Add("event store");
            return Task.FromResult<IReadOnlyList<PilotEventPart>>(
                [new PilotEventPart("events_2026_12", "FOR VALUES FROM ('2026-12-01') TO ('2027-01-01')",
                    new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc))]);
        }

        public Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(
            IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct)
        {
            Reads.Add("research events");
            if (EventsFail) throw new FakeDbException("Example: connection lost.");
            return Task.FromResult<IReadOnlyList<PilotResearchEvent>>(_events.Where(e => farmIds.Contains(e.FarmId)).ToList());
        }

        public Task<IReadOnlyList<PilotAction>> ListAsync(CancellationToken ct)
        {
            Reads.Add("today actions");
            return ActionsFail ? throw new FakeDbException("Example: connection lost.") : Task.FromResult<IReadOnlyList<PilotAction>>([]);
        }

        public Task<IReadOnlyList<ControlRoomPerson>> ListActiveAsync(CancellationToken ct)
        {
            Reads.Add("team people");
            return Task.FromResult<IReadOnlyList<ControlRoomPerson>>([TeamMember()]);
        }

        private static ControlRoomPerson TeamMember()
        {
            var person = ControlRoomPerson.Add(
                G("9e01"), "+919000001234", "Example Team Member", ControlRoomRole.FieldOperator, [ControlRoomTicks.MyVisits], Admin,
                Now.AddDays(-30));
            person.BindTo(Staff, G("5e01"), Now.AddDays(-29));
            return person;
        }

        public Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct) => throw new NotSupportedException();
        public Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct) => throw new NotSupportedException();
        public Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> FarmExistsAsync(Guid farmId, Guid adminUserId, CancellationToken ct) => throw new NotSupportedException();
        public Task<PilotAction?> LatestForItemAsync(string itemKey, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotAction action, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> GetAsync(Guid personId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByUserAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByPhoneAsync(string phoneE164, CancellationToken ct) => throw new NotSupportedException();
        public Task<Guid> PlatformOrganizationIdAsync(CancellationToken ct) => throw new NotSupportedException();
        // Nobody holds the Platform Owner seat here (the founder's read of the next action's owner finds none).
        public Task<IReadOnlyList<Guid>> PlatformOwnerUserIdsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<Guid>>([]);
        public Task<ControlRoomAccount?> FindByUserAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomAccount?> FindByPhoneAsync(string tenDigits, CancellationToken ct) => throw new NotSupportedException();
        public Task<OrganizationMembership?> ActivePlatformSeatOfAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public void Add(ControlRoomPerson person) => throw new NotSupportedException();
        public void AddSeat(OrganizationMembership seat) => throw new NotSupportedException();
        public void Record(ControlRoomHistoryEntry entry) => throw new NotSupportedException();
        public Task SaveChangesAsync(CancellationToken ct) => throw new NotSupportedException();
    }
}
