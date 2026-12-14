// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T16 and its 14 Dec decision)
//
// "People on this farm" for one pilot farm, pure. The farm started Tuesday 2026-12-01; counted Thursday 2026-12-17 12:00 India
// time, so the window is the last 14 days, 2026-12-04 to 2026-12-17. People: the owner, a family member (a worker seat the owner
// labelled family, claimed from a personal invitation), a mukadam (claimed from the farm's invitation) and a worker who joined by
// the farm's QR and never recorded anything. The 14 Dec decision adds the farm's personal invitations: an open one is a person
// invited, not joined yet. Made-up GUIDs and words only.

using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotCollaborationTests
{
    private static readonly Guid Farm = G("f016");
    private static readonly Guid Owner = G("0016");
    private static readonly Guid Family = G("fa16");
    private static readonly Guid Mukadam = G("3016");
    private static readonly Guid Silent = G("5116");
    private static readonly Guid TestAccount = G("7e57");
    private static readonly Guid Staff = G("5a16");
    private static readonly DateOnly Start = new(2026, 12, 1);
    private static readonly DateTime Now = Ist(new DateOnly(2026, 12, 17), 12);
    private static readonly DateOnly Dec15 = new(2026, 12, 15);
    private static readonly DateOnly Dec16 = new(2026, 12, 16);

    private static readonly PilotFarm PilotFarm = new(Farm, Owner, G("ac16"), Start);

    /// <summary>The farm's personal invitations were read and it has none.</summary>
    private static readonly PilotInvitationRows NoInvitations = new([], 0);

    private static readonly IReadOnlyList<PilotMemberRow> Seats =
    [
        new(Owner, AppRole.PrimaryOwner, MembershipStatus.Active, JoinedVia.PrimaryOwnerBootstrap),
        new(Family, AppRole.Worker, MembershipStatus.Active, JoinedVia.PersonalInvitation, FromPersonalInvitation: true,
            Label: RelationshipLabel.Family),
        new(Mukadam, AppRole.Mukadam, MembershipStatus.Active, JoinedVia.QrScan, FromFarmInvitation: true),
        new(Silent, AppRole.Worker, MembershipStatus.Active, JoinedVia.QrScan, FromFarmInvitation: true),
    ];

    // ── the five named tests ────────────────────────────────────────────────

    [Fact]
    public void Family_record_counts_as_farm_use()
    {
        var familyRecord = G("1601");
        var people = People(
            [Row(familyRecord, Family, Dec15, 9), Row(G("1602"), Owner, Dec15, 18, SelfAttested(Owner, Dec15, 18))],
            // An event about that record that gives no "could not" reason says nothing about why someone else made it.
            [Event(Dec15, PilotEventReason.NotEstablished, record: familyRecord)]);

        Line(people, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 2),
            "the family member's record is one of the farm's own records");
        Line(people, PilotCollaboration.ByAnotherPerson).Should().Be(PilotLine.Counted("byAnotherPerson", 1, 2));
        Line(people, PilotCollaboration.BecauseOwnerCouldNot).Should().Be(PilotLine.Counted("becauseOwnerCouldNot", 0, 1),
            "delegation to family is the farm's normal way of working; only a research event can say the owner could not");
        Line(people, PilotCollaboration.TakingPart).Should().Be(PilotLine.Counted("takingPart", 2, 4), "the owner and his family");
    }

    [Fact]
    public void Could_not_only_from_a_research_event()
    {
        var familyDay15 = G("1611");
        var mukadamDay15 = G("1612");
        var familyDay16 = G("1613");
        var replaced = Event(Dec16, PilotEventReason.CouldNotFind, record: familyDay16);
        var people = People(
            [Row(familyDay15, Family, Dec15, 9), Row(mukadamDay15, Mukadam, Dec15, 10), Row(familyDay16, Family, Dec16, 9)],
            [
                Event(Dec15, PilotEventReason.CouldNotFind, record: familyDay15),                         // names the record
                Event(Dec15, PilotEventReason.DidNotUnderstand, role: PilotPersonRole.Mukadam),           // names the role, that day
                Event(Dec16, PilotEventReason.AppFailed, record: familyDay16),                            // another reason
                Event(new DateOnly(2026, 12, 14), PilotEventReason.PhoneOrNetwork, role: PilotPersonRole.Family), // another day
                Event(Dec16, PilotEventReason.PhoneOrNetwork, role: PilotPersonRole.Worker),              // another role
                replaced,
                Event(Dec16, PilotEventReason.Other, record: familyDay16, replaces: replaced.Id),         // its correction
            ]);

        Line(people, PilotCollaboration.ByAnotherPerson).Should().Be(PilotLine.Counted("byAnotherPerson", 3, 3));
        Line(people, PilotCollaboration.BecauseOwnerCouldNot).Should().Be(PilotLine.Counted("becauseOwnerCouldNot", 2, 3),
            "the record named with could_not_find and the mukadam's record of the day named with did_not_understand; a corrected "
            + "event no longer speaks");

        var noEvents = People([Row(familyDay15, Family, Dec15, 9), Row(mukadamDay15, Mukadam, Dec15, 10)], []);
        Line(noEvents, PilotCollaboration.BecauseOwnerCouldNot).Should().Be(PilotLine.Counted("becauseOwnerCouldNot", 0, 2),
            "never inferred from who made the record");
    }

    [Fact]
    public void Approved_by_owner_needs_owner_confirmation()
    {
        var people = People(
            [
                Row(G("1621"), Family, Dec15, 9, Mark(VerificationStatus.Confirmed, Owner, Dec15, 20)),
                Row(G("1622"), Family, Dec15, 10, Mark(VerificationStatus.Verified, Mukadam, Dec15, 20)),
                Row(G("1623"), Family, Dec15, 11,
                    new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.BackfilledAttestationReason, Owner, Ist(Dec15, 20))),
                Row(G("1624"), Family, Dec16, 9, new PilotCheckRow(VerificationStatus.Confirmed, null, Owner, Now.AddMinutes(5))),
                Row(G("1625"), Mukadam, Dec16, 10, Mark(VerificationStatus.Verified, Owner, Dec16, 20)),
            ],
            []);

        Line(people, PilotCollaboration.ByAnotherPerson).Should().Be(PilotLine.Counted("byAnotherPerson", 5, 5));
        Line(people, PilotCollaboration.ApprovedByOwner).Should().Be(PilotLine.Counted("approvedByOwner", 2, 5),
            "only a Confirmed or Verified mark by the owner himself, before the counting instant and not backfilled");
    }

    [Fact]
    public void Disputed_is_latest_status()
    {
        var people = People(
            [
                Row(G("1631"), Family, Dec15, 9,
                    Mark(VerificationStatus.Confirmed, Owner, Dec15, 12), Mark(VerificationStatus.Disputed, Owner, Dec15, 18)),
                Row(G("1632"), Family, Dec15, 10,
                    Mark(VerificationStatus.Disputed, Owner, Dec15, 12), Mark(VerificationStatus.Confirmed, Owner, Dec15, 18)),
                Row(G("1633"), Family, Dec15, 11),
                Row(G("1634"), Mukadam, Dec16, 9, Mark(VerificationStatus.Disputed, Owner, Dec16, 12)),
                Row(G("1635"), Mukadam, Dec16, 10, Mark(VerificationStatus.Disputed, TestAccount, Dec16, 12)),
            ],
            []);

        Line(people, PilotCollaboration.Disputed).Should().Be(PilotLine.Counted("disputed", 2, 5),
            "disputed then confirmed is not disputed; a test account's mark is not a mark");
        Line(people, PilotCollaboration.Waiting).Should().Be(PilotLine.Counted("waiting", 2, 5),
            "no Confirmed or Verified mark and not disputed: the unmarked record and the one only a test account disputed");
    }

    [Fact]
    public void Invited_who_never_recorded_is_not_a_contributor()
    {
        var people = People(
            [
                Row(G("1641"), Family, Dec15, 9),
                Row(G("1642"), Owner, Dec15, 18, Mark(VerificationStatus.Confirmed, Owner, Dec15, 18)),
                // The mukadam saved nothing but confirmed a record: confirming is taking part.
                Row(G("1643"), Owner, Dec16, 18, Mark(VerificationStatus.Confirmed, Mukadam, Dec16, 19)),
            ],
            []);

        Line(people, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 3),
            "the family member, the mukadam and the worker who joined by the farm's QR; never the owner");
        Line(people, PilotCollaboration.InvitedTookPart).Should().Be(PilotLine.Counted("invitedTookPart", 2, 3),
            "the worker who never saved or confirmed a record is invited, not a contributor");
        Line(people, PilotCollaboration.TakingPart).Should().Be(PilotLine.Counted("takingPart", 3, 4));
        Line(people, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 4));
    }

    // ── the window, practice, and the reasons ───────────────────────────────

    [Fact]
    public void Only_real_records_of_the_last_14_days_count()
    {
        var practice = Row(G("1651"), Family, Dec15, 9) with { FromSamplePlot = true };
        var noWork = Row(G("1652"), Owner, Dec15, 18) with { LiveLines = 0, DayOutcome = "no_work_today" };
        var people = People(
            [practice, noWork, Row(G("1653"), Family, new DateOnly(2026, 12, 3), 9), Row(G("1654"), Family, Dec16, 9)],
            []);

        people.From.Should().Be(new DateOnly(2026, 12, 4));
        people.To.Should().Be(new DateOnly(2026, 12, 17));
        Line(people, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 1),
            "a sample-plot record, a no-work day and a record from before the 14 days are not counted");
    }

    [Fact]
    public void Unread_records_give_reasons_never_zeros()
    {
        var people = PilotCollaboration.ForFarm(new PilotCollaborationInputs(
            PilotFarm, Seats, NoInvitations, Work: null, Events: [], new HashSet<Guid> { TestAccount }, Now));

        people.Lines.Select(l => l.Key).Should().Equal(PilotCollaboration.LineKeys);
        Line(people, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 4));
        Line(people, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 3));
        Line(people, PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 0));
        foreach (var key in PilotCollaboration.LineKeys.Except(
                     [PilotCollaboration.Members, PilotCollaboration.Invited, PilotCollaboration.InvitedNotJoined]))
        {
            Line(people, key).Should().Be(PilotLine.NotMeasured(key, PilotOverview.WorkRowsNotReadable), key);
        }

        var unreadFarm = PilotCollaboration.ForFarm(new PilotCollaborationInputs(
            PilotFarm, Seats, NoInvitations, new PilotWorkRows([], [], [], FarmsNotReadable: 1), [], new HashSet<Guid> { TestAccount },
            Now));
        Line(unreadFarm, PilotCollaboration.Records).Should().Be(PilotLine.NotMeasured("records", PilotOverview.FarmsNotReadable));
    }

    [Fact]
    public void Unread_research_events_blank_only_the_could_not_line()
    {
        var people = PilotCollaboration.ForFarm(new PilotCollaborationInputs(
            PilotFarm, Seats, NoInvitations, new PilotWorkRows([Row(G("1661"), Family, Dec15, 9)], [], [], 0), Events: null,
            new HashSet<Guid> { TestAccount }, Now));

        people.Lines.Select(l => l.Key).Should().Equal(PilotCollaboration.LineKeys);
        Line(people, PilotCollaboration.ByAnotherPerson).Should().Be(PilotLine.Counted("byAnotherPerson", 1, 1));
        Line(people, PilotCollaboration.BecauseOwnerCouldNot)
            .Should().Be(PilotLine.NotMeasured("becauseOwnerCouldNot", PilotOverview.ResearchEventsNotReadable));
    }

    [Fact]
    public void A_left_out_account_is_not_a_person_on_the_farm()
    {
        var seats = Seats.Append(new PilotMemberRow(TestAccount, AppRole.Worker, MembershipStatus.Active, JoinedVia.QrScan,
            FromFarmInvitation: true)).ToList();
        var people = PilotCollaboration.ForFarm(new PilotCollaborationInputs(
            PilotFarm, seats, NoInvitations, new PilotWorkRows([Row(G("1671"), TestAccount, Dec15, 9)], [], [], 0), [],
            new HashSet<Guid> { TestAccount }, Now));

        Line(people, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 4));
        Line(people, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 3));
        Line(people, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 0));
    }

    // ── the farm's personal invitations (the 14 Dec decision) ───────────────

    [Fact]
    public void Open_personal_invitation_counts_as_invited_not_joined()
    {
        var people = People(
            [Row(G("1681"), Family, Dec15, 9)],
            [],
            Invitations(Invitation(G("e001"), PersonalInvitationStatus.Waiting, made: Dec15)));

        Line(people, PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 1),
            "a personal invitation still waiting, inside its seven days, claimed by nobody: a person invited, not joined yet");
        Line(people, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 4),
            "the three who joined by an invitation and the one not joined yet");
        Line(people, PilotCollaboration.InvitedTookPart).Should().Be(PilotLine.Counted("invitedTookPart", 1, 4),
            "only the family member recorded; a person not joined yet cannot have");
        Line(people, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 4),
            "an open invitation is not a seat");
    }

    [Fact]
    public void Claimed_invitation_is_not_counted_twice()
    {
        var familyInvitation = G("e011");
        var seats = Seats.Select(s => s.UserId == Family ? s with { PersonalInvitationId = familyInvitation } : s).ToList();
        // The family member's own invitation (accepted, and named by her seat), and one claimed though its stored status still says
        // waiting (a row caught mid-claim): claimed is never open.
        var people = People(
            [],
            [],
            Invitations(
                Invitation(familyInvitation, PersonalInvitationStatus.Accepted, made: Dec15, claimed: true),
                Invitation(G("e012"), PersonalInvitationStatus.Waiting, made: Dec15, claimed: true)),
            seats);

        Line(people, PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 0));
        Line(people, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 3),
            "the family member is counted once, by her seat, never again by the invitation she claimed");

        // Even if the row had not yet been marked claimed, the seat that names it keeps it from being counted again.
        var named = People(
            [], [], Invitations(Invitation(familyInvitation, PersonalInvitationStatus.Waiting, made: Dec15)), seats);
        Line(named, PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 0));
        Line(named, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 3));
    }

    [Fact]
    public void Revoked_or_expired_invitation_is_not_invited()
    {
        var people = People(
            [],
            [],
            Invitations(
                Invitation(G("e021"), PersonalInvitationStatus.Withdrawn, made: Dec15),            // the owner took it back
                Invitation(G("e022"), PersonalInvitationStatus.Declined, made: Dec15),             // the person said no
                Invitation(G("e023"), PersonalInvitationStatus.Waiting, made: new DateOnly(2026, 12, 9)), // seven days ended 16 Dec
                Invitation(G("e024"), PersonalInvitationStatus.Waiting, made: new DateOnly(2026, 12, 10)), // ends exactly now: ended
                Invitation(G("e025"), PersonalInvitationStatus.Waiting, made: new DateOnly(2026, 12, 17), hour: 13), // after now
                Invitation(G("e026"), PersonalInvitationStatus.Waiting, made: Dec15, farm: G("f0b0"))), // another farm's
            Seats);

        Line(people, PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 0),
            "taken back, declined, past its seven days, made after the counting instant, or another farm's: none is open");
        Line(people, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 3));
    }

    [Fact]
    public void Unread_invitations_give_reasons_never_zeros()
    {
        var unread = People([Row(G("1691"), Family, Dec15, 9)], [], invitations: null);

        unread.Lines.Select(l => l.Key).Should().Equal(PilotCollaboration.LineKeys);
        foreach (var key in new[] { PilotCollaboration.Invited, PilotCollaboration.InvitedTookPart, PilotCollaboration.InvitedNotJoined })
        {
            Line(unread, key).Should().Be(PilotLine.NotMeasured(key, PilotOverview.InvitationsNotReadable), key);
        }

        Line(unread, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 4), "the seats were read");
        Line(unread, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 1), "the work rows were read");

        var farmNotRead = People([], [], new PilotInvitationRows([], FarmsNotReadable: 1));
        Line(farmNotRead, PilotCollaboration.InvitedNotJoined)
            .Should().Be(PilotLine.NotMeasured("invitedNotJoined", PilotOverview.FarmsNotReadable));
        Line(farmNotRead, PilotCollaboration.Invited).Should().Be(PilotLine.NotMeasured("invited", PilotOverview.FarmsNotReadable));
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private static PilotPeopleDto People(
        IReadOnlyList<PilotLogRow> logs,
        IReadOnlyList<PilotResearchEvent> events,
        PilotInvitationRows? invitations = null,
        IReadOnlyList<PilotMemberRow>? seats = null) =>
        PilotCollaboration.ForFarm(new PilotCollaborationInputs(
            PilotFarm, seats ?? Seats, invitations, new PilotWorkRows(logs, [], [], 0), events, new HashSet<Guid> { TestAccount },
            Now));

    private static PilotPeopleDto People(IReadOnlyList<PilotLogRow> logs, IReadOnlyList<PilotResearchEvent> events) =>
        People(logs, events, NoInvitations);

    private static PilotInvitationRows Invitations(params PilotInvitationRow[] rows) => new(rows, 0);

    /// <summary>A personal invitation made at <paramref name="hour"/> India time on <paramref name="made"/>, ending seven days later.</summary>
    private static PilotInvitationRow Invitation(
        Guid id, PersonalInvitationStatus status, DateOnly made, int hour = 12, bool claimed = false, Guid? farm = null)
    {
        var at = Ist(made, hour);
        return new PilotInvitationRow(farm ?? Farm, id, status, at, at.Add(PersonalInvitation.Lifetime), claimed);
    }

    private static PilotLine Line(PilotPeopleDto people, string key) => people.Lines.Single(l => l.Key == key);

    private static PilotLogRow Row(Guid id, Guid maker, DateOnly day, int hour, params PilotCheckRow[] checks)
    {
        var phone = Ist(day, hour);
        return new PilotLogRow(Farm, id, maker, day, phone.AddMinutes(1), phone, 1, null, null, null, checks);
    }

    private static PilotCheckRow SelfAttested(Guid owner, DateOnly day, int hour) =>
        new(VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, owner, Ist(day, hour).AddMinutes(1));

    private static PilotCheckRow Mark(VerificationStatus status, Guid by, DateOnly day, int hour) =>
        new(status, null, by, Ist(day, hour));

    private static PilotResearchEvent Event(
        DateOnly day, PilotEventReason reason, Guid? record = null, PilotPersonRole? role = null, Guid? replaces = null) =>
        PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(Farm, day, PilotEventKind.Call, null, PilotAppPart.VoiceDiary, null, reason,
                PilotOutcome.ObservationOnly, PilotHelped.NotSeen, "Example: made-up answer.", null)
            {
                RecordId = record,
                PersonRole = role,
            },
            Ist(day, 23),
            Staff,
            replaces);

    private static DateTime Ist(DateOnly day, int hour, int minute = 0) =>
        DateTime.SpecifyKind(day.ToDateTime(new TimeOnly(hour, minute)) - TimeSpan.FromMinutes(330), DateTimeKind.Utc);

    private static Guid G(string tail) => Guid.Parse($"7e160000-0000-4000-8000-{tail.PadLeft(12, '0')}");
}
