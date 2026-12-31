// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T16 and its 14 Dec decision)
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// Everything "People on this farm" is counted from. <see cref="Seats"/> come from the same read that made the farm a pilot farm;
/// a null <see cref="Invitations"/>, <see cref="Work"/> or <see cref="Events"/> could not be read, and every line built on it says
/// why, never a zero.
/// </summary>
public sealed record PilotCollaborationInputs(
    PilotFarm Farm,
    IReadOnlyList<PilotMemberRow> Seats,
    PilotInvitationRows? Invitations,
    PilotWorkRows? Work,
    IReadOnlyList<PilotResearchEvent>? Events,
    IReadOnlySet<Guid> ExcludedUserIds,
    DateTime CountedAtUtc);

/// <summary>
/// "People on this farm" (plan v2 §3, T16), over the India days <see cref="From"/> to <see cref="To"/> (the last 14 days of the
/// pilot). Every line is a count (with what it is out of) or no count and the reason; there are no names in it (the owner's name is
/// the one the farm page already shows).
/// </summary>
public sealed record PilotPeopleDto(DateOnly From, DateOnly To, IReadOnlyList<PilotLine> Lines);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §3 "People on a farm", frozen 11 Dec; Task T16). Who uses the app on ONE
/// pilot farm, pure. The plan's meanings, one place:
/// <list type="bullet">
/// <item><b>Members</b>: the people holding an active seat (<c>ssf.farm_memberships</c>), the primary owner among them.
/// <b>Taking part</b> (active participants): members who saved a real record (by phone day) or confirmed one (a Confirmed or
/// Verified mark, by its India day) in the window.</item>
/// <item><b>Invited</b> (the CTO's decision of 14 Dec: "invited" means people invited): people other than the primary owner whose
/// seat was claimed from an invitation (the farm's own QR invitation, <c>ssf.farm_invitations</c>, or a personal invitation),
/// whatever the seat's state now, PLUS the farm's open personal invitations. <b>Invited, not joined yet</b> (its own line): the
/// open personal invitations, <c>ssf.farm_personal_invitations</c> still waiting at the counting instant (not claimed, not
/// withdrawn or declined, not past their seven days) and named by no seat. Counts only: no name, no phone number. <b>Invited who
/// took part</b>: of all the invited, the seat holders who saved or confirmed a real record in the window (one not joined yet
/// cannot have). The farm's QR invitation names no person, so it is never counted by itself.</item>
/// <item><b>Records</b>: real records (saved, not practice; <see cref="PilotWorkLevels.Records"/>) with a phone day in the window.
/// <b>By another person</b>: of them, records whose saver (<c>DailyLog.CreatedByUserId</c> = <c>OperatorUserId</c>) is not the
/// primary owner. <b>Approved by the owner</b>: of those, records with a Confirmed or Verified mark by the primary owner.
/// <b>Waiting for confirmation</b>: records with no Confirmed or Verified mark and not disputed. <b>Disputed</b>: records whose
/// latest mark is Disputed. A backfilled mark, a mark by a left-out (test) account and a mark made after the counting instant are
/// not marks here.</item>
/// <item><b>Because the owner could not</b>: of the records by another person, the ones a current research event says were made
/// because the owner could not (reason <c>could_not_find</c>, <c>did_not_understand</c> or <c>phone_or_network</c>), by naming that
/// record, or by naming the person (their account, or their role on the farm) on the record's work day. Never inferred: a family
/// member's or a mukadam's record with no such event is the farm's own use (delegation) and is counted in "by another person"
/// only.</item>
/// </list>
/// </summary>
public static class PilotCollaboration
{
    /// <summary>The section counts the last 14 India days of the pilot, today included (the picture's "Last 14 days").</summary>
    public const int WindowDays = PilotOverview.RecentDays;

    public const string Members = "members";
    public const string TakingPart = "takingPart";
    public const string Invited = "invited";
    public const string InvitedTookPart = "invitedTookPart";
    public const string InvitedNotJoined = "invitedNotJoined";
    public const string Records = "records";
    public const string ByAnotherPerson = "byAnotherPerson";
    public const string ApprovedByOwner = "approvedByOwner";
    public const string Waiting = "waiting";
    public const string Disputed = "disputed";
    public const string BecauseOwnerCouldNot = "becauseOwnerCouldNot";

    /// <summary>The order the lines are sent in (the picture's order).</summary>
    public static readonly IReadOnlyList<string> LineKeys =
    [
        Members, TakingPart, Invited, InvitedTookPart, InvitedNotJoined, Records, ByAnotherPerson, ApprovedByOwner, Waiting,
        Disputed, BecauseOwnerCouldNot,
    ];

    /// <summary>The three reasons that say the owner could not record it himself (plan v2 §3, T16).</summary>
    public static readonly IReadOnlySet<PilotEventReason> CouldNotReasons = new HashSet<PilotEventReason>
    {
        PilotEventReason.CouldNotFind,
        PilotEventReason.DidNotUnderstand,
        PilotEventReason.PhoneOrNetwork,
    };

    /// <summary>The first India day of the window: the later of the pilot's start day and 13 days before today.</summary>
    public static DateOnly WindowStart(PilotFarm farm, DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(farm);
        var from = GetCompanyMisHandler.IstDay(countedAtUtc).AddDays(-(WindowDays - 1));
        return from > farm.StartDay ? from : farm.StartDay;
    }

    public static PilotPeopleDto ForFarm(PilotCollaborationInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var farm = input.Farm;
        var now = input.CountedAtUtc;
        var excluded = input.ExcludedUserIds;
        var today = GetCompanyMisHandler.IstDay(now);
        var from = WindowStart(farm, now);

        var seats = input.Seats.Where(s => !excluded.Contains(s.UserId)).ToList();
        var members = seats.Where(s => s.Status == MembershipStatus.Active).Select(s => s.UserId).ToHashSet();
        var invited = seats
            .Where(s => s.UserId != farm.OwnerUserId && CameByInvitation(s))
            .Select(s => s.UserId)
            .ToHashSet();

        // The open personal invitations (people invited, not joined yet); unreadable: the invited lines say why, never 0.
        var invitationsReason = input.Invitations is null ? PilotOverview.InvitationsNotReadable
            : input.Invitations.FarmsNotReadable > 0 ? PilotOverview.FarmsNotReadable
            : null;
        var notJoined = invitationsReason is null ? OpenInvitations(input.Invitations!, farm.FarmId, input.Seats, now).Count : 0;
        var invitedLine = invitationsReason is null
            ? PilotLine.Counted(Invited, invited.Count + notJoined)
            : PilotLine.NotMeasured(Invited, invitationsReason);
        var notJoinedLine = invitationsReason is null
            ? PilotLine.Counted(InvitedNotJoined, notJoined)
            : PilotLine.NotMeasured(InvitedNotJoined, invitationsReason);

        var lines = new List<PilotLine>
        {
            PilotLine.Counted(Members, members.Count),
        };

        var workReason = input.Work is null ? PilotOverview.WorkRowsNotReadable
            : input.Work.FarmsNotReadable > 0 ? PilotOverview.FarmsNotReadable
            : null;
        if (workReason is not null)
        {
            lines.Add(PilotLine.NotMeasured(TakingPart, workReason));
            lines.Add(invitedLine);
            lines.Add(PilotLine.NotMeasured(InvitedTookPart, workReason));
            lines.Add(notJoinedLine);
            lines.AddRange(new[] { Records, ByAnotherPerson, ApprovedByOwner, Waiting, Disputed, BecauseOwnerCouldNot }
                .Select(key => PilotLine.NotMeasured(key, workReason)));
            return new PilotPeopleDto(from, today, lines);
        }

        var known = input.Events?.Where(e => e.EnteredAtUtc < now && e.FarmId == farm.FarmId).ToList();
        var logs = input.Work!.Logs.Where(l => l.FarmId == farm.FarmId).ToList();
        var logOf = logs.GroupBy(l => l.RecordId).ToDictionary(g => g.Key, g => g.First());
        var records = PilotWorkLevels.Records(logs, [farm], excluded, known ?? [], now);
        bool InWindow(DateOnly day) => day >= from && day <= today;

        // A mark that counts here: made before the counting instant, not a backfilled one, not by a left-out account.
        List<PilotCheckRow> Marks(Guid recordId) => logOf[recordId].Checks
            .Where(c => c.OccurredAtUtc < now && c.Reason != DailyLog.BackfilledAttestationReason && !excluded.Contains(c.ByUserId))
            .ToList();
        static bool Confirms(PilotCheckRow c) => c.Status is VerificationStatus.Confirmed or VerificationStatus.Verified;

        var real = records.Where(r => r.Saved && InWindow(r.PhoneDay)).ToList();
        var savers = real.Select(r => logOf[r.RecordId].OperatorUserId).ToHashSet();
        var confirmers = records
            .Where(r => r.Saved)
            .SelectMany(r => Marks(r.RecordId))
            .Where(c => Confirms(c) && InWindow(GetCompanyMisHandler.IstDay(c.OccurredAtUtc)))
            .Select(c => c.ByUserId)
            .ToHashSet();
        var tookPart = savers.Union(confirmers).ToHashSet();

        var byAnother = real.Where(r => logOf[r.RecordId].OperatorUserId != farm.OwnerUserId).ToList();
        var approved = byAnother.Count(r => Marks(r.RecordId).Any(c => Confirms(c) && c.ByUserId == farm.OwnerUserId));
        bool IsDisputed(PilotRecord r) =>
            Marks(r.RecordId).OrderBy(c => c.OccurredAtUtc).LastOrDefault() is { Status: VerificationStatus.Disputed };
        var disputed = real.Count(IsDisputed);
        var waiting = real.Count(r => !Marks(r.RecordId).Any(Confirms) && !IsDisputed(r));

        lines.Add(PilotLine.Counted(TakingPart, members.Count(tookPart.Contains), members.Count));
        lines.Add(invitedLine);
        lines.Add(invitationsReason is null
            ? PilotLine.Counted(InvitedTookPart, invited.Count(tookPart.Contains), invited.Count + notJoined)
            : PilotLine.NotMeasured(InvitedTookPart, invitationsReason));
        lines.Add(notJoinedLine);
        lines.Add(PilotLine.Counted(Records, real.Count));
        lines.Add(PilotLine.Counted(ByAnotherPerson, byAnother.Count, real.Count));
        lines.Add(PilotLine.Counted(ApprovedByOwner, approved, byAnother.Count));
        lines.Add(PilotLine.Counted(Waiting, waiting, real.Count));
        lines.Add(PilotLine.Counted(Disputed, disputed, real.Count));

        if (known is null)
        {
            lines.Add(PilotLine.NotMeasured(BecauseOwnerCouldNot, PilotOverview.ResearchEventsNotReadable));
        }
        else
        {
            var replaced = known.Where(e => e.ReplacesEventId is not null).Select(e => e.ReplacesEventId!.Value).ToHashSet();
            var couldNot = known.Where(e => !replaced.Contains(e.Id) && CouldNotReasons.Contains(e.Reason)).ToList();
            var because = byAnother.Count(r =>
            {
                var log = logOf[r.RecordId];
                return couldNot.Any(e => Names(e, r, log.OperatorUserId, RoleOn(input.Seats, log.OperatorUserId)));
            });
            lines.Add(PilotLine.Counted(BecauseOwnerCouldNot, because, byAnother.Count));
        }

        return new PilotPeopleDto(from, today, lines);
    }

    /// <summary>
    /// The farm's open personal invitations at <paramref name="countedAtUtc"/>: made before it, still waiting (stored status
    /// <c>Waiting</c>: not accepted, declined or withdrawn) and not past their end (an expired one is a waiting one past
    /// <c>expires_at_utc</c>), claimed by nobody, and named by no seat (a claimed invitation is counted once, by its seat).
    /// </summary>
    public static IReadOnlyList<PilotInvitationRow> OpenInvitations(
        PilotInvitationRows rows, Guid farmId, IReadOnlyList<PilotMemberRow> seats, DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(seats);
        var claimedBySeat = seats
            .Where(s => s.PersonalInvitationId is not null)
            .Select(s => s.PersonalInvitationId!.Value)
            .ToHashSet();
        return rows.Invitations
            .Where(i => i.FarmId == farmId
                        && i.CreatedAtUtc < countedAtUtc
                        && i.Status == PersonalInvitationStatus.Waiting
                        && countedAtUtc < i.ExpiresAtUtc
                        && !i.Claimed
                        && !claimedBySeat.Contains(i.InvitationId))
            .ToList();
    }

    /// <summary>A seat claimed from the farm's invitation or a personal invitation (by its link, or by how it was joined).</summary>
    public static bool CameByInvitation(PilotMemberRow seat)
    {
        ArgumentNullException.ThrowIfNull(seat);
        return seat.FromFarmInvitation
               || seat.FromPersonalInvitation
               || seat.Joined is JoinedVia.QrScan or JoinedVia.PersonalInvitation;
    }

    /// <summary>
    /// The role a research event would give the person who made a record: the owner's own relationship label first (family,
    /// mukadam, worker), then the seat's role (mukadam, worker); the primary owner is the owner; anyone else is "other".
    /// </summary>
    public static PilotPersonRole RoleOn(IReadOnlyList<PilotMemberRow> seats, Guid userId)
    {
        ArgumentNullException.ThrowIfNull(seats);
        var seat = seats.Where(s => s.UserId == userId)
            .OrderBy(s => s.Status == MembershipStatus.Active ? 0 : 1)
            .FirstOrDefault();
        if (seat is null)
        {
            return PilotPersonRole.Other;
        }

        return seat.Label switch
        {
            RelationshipLabel.Family => PilotPersonRole.Family,
            RelationshipLabel.Mukadam => PilotPersonRole.Mukadam,
            RelationshipLabel.Worker => PilotPersonRole.Worker,
            _ => seat.Role switch
            {
                AppRole.PrimaryOwner => PilotPersonRole.Owner,
                AppRole.Mukadam => PilotPersonRole.Mukadam,
                AppRole.Worker => PilotPersonRole.Worker,
                _ => PilotPersonRole.Other,
            },
        };
    }

    /// <summary>
    /// Whether a "could not" event speaks of this record: it names the record; or it names no record, its day (work day, else the
    /// event day) is the record's work date, and it names the maker (their account, or with no account their role).
    /// </summary>
    private static bool Names(PilotResearchEvent e, PilotRecord record, Guid maker, PilotPersonRole makerRole)
    {
        if (e.RecordId is { } named)
        {
            return named == record.RecordId;
        }

        if ((e.WorkDay ?? e.EventDate) != record.WorkDate)
        {
            return false;
        }

        if (e.PersonUserId is { } person)
        {
            return person == maker;
        }

        return e.PersonRole is { } role && role == makerRole;
    }
}
