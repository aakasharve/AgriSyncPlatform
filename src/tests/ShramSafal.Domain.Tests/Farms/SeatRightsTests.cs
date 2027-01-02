// spec: r18-build-plan-2026-12-31 (founder faults F1 and F6 option B) - the three seat rights शेड्यूल बघणे, प्रयोग बघणे and निरीक्षण नोंदवणे: the
// owner tier always holds them; what each role holds when nothing is stored; the partial write (a right left out is left as it is); the need
// (recording needs seeing); the rights a role can never hold; which change moves the access stamp; the back-fill of migration AddSeatRights; and
// the old-phone rule: the roster's authority list never carries them (they travel in their own key).
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Memberships.SetLabourPermission;
using ShramSafal.Domain.Farms;
using ShramSafal.Infrastructure.Persistence.Migrations;
using Xunit;

namespace ShramSafal.Domain.Tests.Farms;

public sealed class SeatRightsTests
{
    private static readonly FarmId Farm = new(Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaab18"));
    private static readonly UserId Person = new(Guid.Parse("22222222-2222-2222-2222-222222222b18"));
    private static readonly UserId Owner = new(Guid.Parse("11111111-1111-1111-1111-111111111b18"));
    private static readonly DateTime Now = new(2027, 1, 2, 9, 0, 0, DateTimeKind.Utc);

    private static FarmMembership ActiveSeat(AppRole role)
    {
        var m = FarmMembership.CreateJoinRequest(Guid.NewGuid(), Farm, Person, Now.AddDays(-1));
        m.Approve(Owner, role, permissions: null, Now.AddHours(-2));
        return m;
    }

    [Fact]
    public void With_nothing_stored_each_role_holds_what_it_held_before()
    {
        var mukadam = ActiveSeat(AppRole.Mukadam);
        Assert.True(mukadam.HoldsSeatRight(SeatRight.SeeSchedule));
        Assert.True(mukadam.HoldsSeatRight(SeatRight.SeeExperiments));
        Assert.True(mukadam.HoldsSeatRight(SeatRight.RecordObservations));

        var worker = ActiveSeat(AppRole.Worker);
        Assert.False(worker.HoldsSeatRight(SeatRight.SeeExperiments));
        Assert.False(worker.HoldsSeatRight(SeatRight.RecordObservations));
        Assert.False(worker.HoldsSeatRight(SeatRight.SeeSchedule), "a कामगार never reads the farm overview, so never its schedule");

        var coOwner = FarmMembership.Create(Guid.NewGuid(), Farm, Person, AppRole.SecondaryOwner, Now.AddDays(-3));
        Assert.All(SeatRights.All, r => Assert.True(coOwner.HoldsSeatRight(r)));
    }

    [Fact]
    public void A_partial_write_leaves_every_right_it_does_not_name()
    {
        var seat = ActiveSeat(AppRole.Mukadam);
        Assert.True(seat.SetSeatRights(seeSchedule: false, seeExperiments: null, recordObservations: null, Now));
        Assert.False(seat.HoldsSeatRight(SeatRight.SeeSchedule));
        Assert.Null(seat.SeesExperimentsRight);
        Assert.Null(seat.RecordsObservationsRight);

        Assert.True(seat.SetSeatRights(null, null, recordObservations: false, Now.AddMinutes(1)));
        Assert.False(seat.SeesScheduleRight, "the schedule choice is kept");
        Assert.True(seat.HoldsSeatRight(SeatRight.SeeExperiments));
        Assert.False(seat.HoldsSeatRight(SeatRight.RecordObservations));

        Assert.False(seat.SetSeatRights(false, null, false, Now.AddMinutes(2)), "a re-sent choice changes nothing");
    }

    [Fact]
    public void Taking_away_seeing_experiments_takes_recording_with_it_and_recording_alone_is_refused()
    {
        var seat = ActiveSeat(AppRole.Mukadam);
        Assert.True(seat.SetSeatRights(null, seeExperiments: false, recordObservations: null, Now));
        Assert.False(seat.HoldsSeatRight(SeatRight.SeeExperiments));
        Assert.False(seat.HoldsSeatRight(SeatRight.RecordObservations));
        Assert.False(seat.RecordsObservationsRight);

        var error = Assert.Throws<ArgumentException>(() => seat.SetSeatRights(null, false, true, Now));
        Assert.Contains("RecordObservations needs SeeExperiments", error.Message, StringComparison.Ordinal);
        var worker = ActiveSeat(AppRole.Worker);
        Assert.Throws<ArgumentException>(() => worker.SetSeatRights(null, null, true, Now));

        Assert.True(worker.SetSeatRights(null, true, true, Now));
        Assert.True(worker.HoldsSeatRight(SeatRight.SeeExperiments));
        Assert.True(worker.HoldsSeatRight(SeatRight.RecordObservations));
    }

    [Fact]
    public void The_schedule_right_is_refused_where_it_can_never_be_held_and_the_owner_tier_is_never_chosen()
    {
        var worker = ActiveSeat(AppRole.Worker);
        Assert.Throws<ArgumentException>(() => worker.SetSeatRights(true, null, null, Now));
        Assert.False(SeatRights.CanBeHeldBy(AppRole.Mukadam, SeatRight.SeeSchedule, MembershipPlotScope.OwnWork));
        Assert.True(SeatRights.CanBeHeldBy(AppRole.Mukadam, SeatRight.SeeSchedule, MembershipPlotScope.ChosenPlots));

        var coOwner = FarmMembership.Create(Guid.NewGuid(), Farm, Person, AppRole.SecondaryOwner, Now.AddDays(-3));
        Assert.Throws<InvalidOperationException>(() => coOwner.SetSeatRights(false, null, null, Now));
        var owner = FarmMembership.Create(Guid.NewGuid(), Farm, Owner, AppRole.PrimaryOwner, Now.AddDays(-3));
        Assert.Throws<InvalidOperationException>(() => owner.SetSeatRights(null, false, null, Now));

        var ended = ActiveSeat(AppRole.Mukadam);
        ended.Remove(Owner, reason: null, Now.AddMinutes(-1), isLastActivePrimaryOwner: false);
        Assert.Throws<InvalidOperationException>(() => ended.SetSeatRights(false, null, null, Now));
    }

    [Fact]
    public void Only_a_change_of_the_schedule_right_moves_the_access_stamp()
    {
        var seat = ActiveSeat(AppRole.Mukadam);
        var before = seat.AccessChangedAtUtc;

        Assert.True(seat.SetSeatRights(null, false, false, Now));
        Assert.Equal(before, seat.AccessChangedAtUtc);

        Assert.True(seat.SetSeatRights(false, null, null, Now.AddMinutes(5)));
        Assert.Equal(Now.AddMinutes(5), seat.AccessChangedAtUtc);
    }

    [Fact]
    public void A_role_change_starts_the_seat_rights_from_the_new_roles_defaults()
    {
        var seat = ActiveSeat(AppRole.Mukadam);
        seat.SetSeatRights(false, true, true, Now);

        Assert.True(seat.SetAccess(AppRole.Worker, permissions: null, Owner, Now.AddMinutes(1)));

        Assert.Null(seat.SeesScheduleRight);
        Assert.False(seat.HoldsSeatRight(SeatRight.SeeExperiments));
    }

    /// <summary>
    /// Migration AddSeatRights: a कामगार seat whose old प्रयोग switch is on gets both experiment rights; every other seat stays NULL (its role's
    /// default: a मुकादम both, a कामगार with the switch off neither). The SQL is pinned here; it is NOT run against Postgres in this suite.
    /// </summary>
    [Fact]
    public void The_back_fill_gives_a_worker_with_the_old_switch_on_see_and_record_and_touches_nobody_else()
    {
        var sql = AddSeatRights.CarryOldExperimentSwitchUpdate;
        Assert.Contains("sees_experiments = true", sql, StringComparison.Ordinal);
        Assert.Contains("records_observations = true", sql, StringComparison.Ordinal);
        Assert.Contains("m.role = 'Worker'", sql, StringComparison.Ordinal);
        Assert.Contains("AND m.may_start_experiments", sql, StringComparison.Ordinal);
        Assert.DoesNotContain("sees_schedule", sql, StringComparison.Ordinal);
        Assert.Contains(AddSeatRights.CarryOldExperimentSwitchUpdate, AddSeatRights.CarryOldExperimentSwitchSql, StringComparison.Ordinal);
        Assert.Contains("FORCE ROW LEVEL SECURITY", AddSeatRights.CarryOldExperimentSwitchSql, StringComparison.Ordinal);

        // What the back-filled row then answers, through the one rule every read asks.
        var on = new FarmAccess(AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null,
            MayStartExperiments: true, SeesExperimentsRight: true, RecordsObservationsRight: true);
        var off = new FarmAccess(AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);
        var mukadam = new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);
        Assert.True(FarmReadScope.Of(Farm.Value, on, Now)!.SeesExperiments);
        Assert.True(FarmReadScope.Of(Farm.Value, on, Now)!.RecordsObservations);
        Assert.False(FarmReadScope.Of(Farm.Value, off, Now)!.SeesExperiments);
        Assert.False(FarmReadScope.Of(Farm.Value, off, Now)!.RecordsObservations);
        Assert.True(FarmReadScope.Of(Farm.Value, mukadam, Now)!.SeesExperiments);
        Assert.True(FarmReadScope.Of(Farm.Value, mukadam, Now)!.RecordsObservations);

        // The old switch alone decides nothing any more (the back-fill carried it).
        var switchOnly = off with { MayStartExperiments = true };
        Assert.False(FarmReadScope.Of(Farm.Value, switchOnly, Now)!.SeesExperiments);
    }

    [Fact]
    public void The_schedule_right_only_narrows_the_farm_overview()
    {
        var mukadamWithout = new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, SeesScheduleRight: false);
        var mukadam = new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);
        var worker = new FarmAccess(AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, SeesScheduleRight: true);
        var registrant = new FarmAccess(AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, StoredPermissions: null, SeesScheduleRight: false);

        Assert.True(FarmReadScope.Of(Farm.Value, mukadamWithout, Now)!.SeeFarmOverview);
        Assert.False(FarmReadScope.Of(Farm.Value, mukadamWithout, Now)!.SeesSchedule);
        Assert.True(FarmReadScope.Of(Farm.Value, mukadam, Now)!.SeesSchedule);
        Assert.False(FarmReadScope.Of(Farm.Value, worker, Now)!.SeesSchedule, "a stored tick never widens a कामगार");
        Assert.True(FarmReadScope.Of(Farm.Value, registrant, Now)!.SeesSchedule, "the owner always holds it");

        // On the wire: written ONLY when false for a seat that reads the overview (no key for everyone else: an old phone's bytes are unchanged).
        Assert.False(Application.Contracts.Dtos.FarmAccessScopeDto.From(FarmReadScope.Of(Farm.Value, mukadamWithout, Now)!).SeeSchedule);
        Assert.Null(Application.Contracts.Dtos.FarmAccessScopeDto.From(FarmReadScope.Of(Farm.Value, mukadam, Now)!).SeeSchedule);
        Assert.Null(Application.Contracts.Dtos.FarmAccessScopeDto.From(FarmReadScope.Of(Farm.Value, worker, Now)!).SeeSchedule);
    }

    /// <summary>
    /// The old-phone rule, part 1: an installed phone reads the roster's authority list as names. The seat rights never appear in it (the list
    /// keeps exactly the 13 names it always had); they travel in their own key, <c>seatRights</c>.
    /// </summary>
    [Fact]
    public void The_roster_row_keeps_the_seat_rights_out_of_the_authority_list()
    {
        var seat = ActiveSeat(AppRole.Mukadam);
        seat.SetSeatRights(false, true, false, Now);

        var row = LabourPermissionProjection.From(seat, Now);

        var known = FarmAuthorities.All.Select(FarmAuthorities.NameOf).ToHashSet(StringComparer.Ordinal);
        Assert.All(row.Authorities!, a => Assert.Contains(a.Name, known));
        Assert.All(row.AuthoritiesNotInForce!, n => Assert.Contains(n, known));
        Assert.All(row.Permissions!, n => Assert.Contains(n, known));
        Assert.DoesNotContain(row.Authorities!, a => a.Name.Contains("Schedule", StringComparison.Ordinal) && a.Name != "ScheduleTemplates");
        Assert.Equal(13, FarmAuthorities.All.Count);

        Assert.NotNull(row.SeatRights);
        Assert.False(row.SeatRights!.SeeSchedule);
        Assert.True(row.SeatRights.SeeExperiments);
        Assert.False(row.SeatRights.RecordObservations);
        Assert.Empty(row.SeatRights.NotHoldable);
        Assert.False(row.SeatRights.OwnerTier);

        var worker = LabourPermissionProjection.From(ActiveSeat(AppRole.Worker), Now);
        Assert.Equal(new[] { "SeeSchedule" }, worker.SeatRights!.NotHoldable);
        var owner = FarmMembership.Create(Guid.NewGuid(), Farm, Owner, AppRole.PrimaryOwner, Now.AddDays(-3));
        Assert.Null(LabourPermissionProjection.From(owner, Now).SeatRights);
    }
}
