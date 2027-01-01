// spec: farmer-experiments-fis-2026-11-30 (Task S2, D-208) - the प्रयोग switch of one seat in माझी टीम: off by default, refused on an ended seat and on
// the primary owner's own seat (he always may start, it is never chosen), false when nothing moved, and it never moves what he may READ.
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.UseCases.Memberships.SetLabourPermission;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.Farms;

public sealed class MayStartExperimentsTests
{
    private static readonly FarmId Farm = new(Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaab"));
    private static readonly UserId Person = new(Guid.Parse("22222222-2222-2222-2222-222222222223"));
    private static readonly UserId Owner = new(Guid.Parse("11111111-1111-1111-1111-111111111112"));
    private static readonly DateTime Now = new(2026, 11, 30, 9, 0, 0, DateTimeKind.Utc);

    private static FarmMembership ActiveSeat(AppRole role = AppRole.Mukadam)
    {
        var m = FarmMembership.CreateJoinRequest(Guid.NewGuid(), Farm, Person, Now.AddDays(-1));
        m.Approve(Owner, role, permissions: null, Now.AddHours(-2));
        return m;
    }

    [Fact]
    public void A_seat_may_not_start_until_the_owner_switches_it_on()
    {
        Assert.False(ActiveSeat().MayStartExperiments);
    }

    [Fact]
    public void Switching_on_then_off_stores_it_and_a_repeat_is_no_change()
    {
        var seat = ActiveSeat();
        var accessStampBefore = seat.AccessChangedAtUtc;

        Assert.True(seat.SetMayStartExperiments(true, Now));
        Assert.True(seat.MayStartExperiments);
        Assert.Equal(Now, seat.ModifiedAtUtc);
        Assert.False(seat.SetMayStartExperiments(true, Now.AddMinutes(1)));
        Assert.Equal(Now, seat.ModifiedAtUtc);

        Assert.True(seat.SetMayStartExperiments(false, Now.AddMinutes(2)));
        Assert.False(seat.MayStartExperiments);
        Assert.Equal(accessStampBefore, seat.AccessChangedAtUtc);
    }

    // spec: r18-build-plan-2026-12-31 (F1) - the roster's mayStartExperiments now says what its name says and what the start gate answers: may
    // this seat START an experiment now. Only the owner tier may, so it is true on an active co-owner / family seat and false on every other seat,
    // whatever the old प्रयोग switch holds (an installed phone's switch can no longer show a मुकादम or कामगार as able to start). Nothing on the
    // primary owner's row, as before. What a seat sees and records is the seat rights key.
    [Fact]
    public void The_team_roster_row_says_the_start_rule_and_nothing_for_the_primary_owner()
    {
        var seat = ActiveSeat();
        Assert.Equal(false, LabourPermissionProjection.From(seat, Now).MayStartExperiments);

        seat.SetMayStartExperiments(true, Now);
        Assert.Equal(false, LabourPermissionProjection.From(seat, Now).MayStartExperiments);
        Assert.Equal(false, LabourPermissionProjection.From(ActiveSeat(AppRole.Worker), Now).MayStartExperiments);

        Assert.Equal(true, LabourPermissionProjection.From(ActiveSeat(AppRole.SecondaryOwner), Now).MayStartExperiments);
        var pausedCoOwner = ActiveSeat(AppRole.SecondaryOwner);
        pausedCoOwner.Suspend(Owner, "थांबवले", Now);
        Assert.Equal(false, LabourPermissionProjection.From(pausedCoOwner, Now).MayStartExperiments);

        var owner = FarmMembership.Create(Guid.NewGuid(), Farm, Owner, AppRole.PrimaryOwner, Now.AddDays(-3));
        Assert.Null(LabourPermissionProjection.From(owner, Now).MayStartExperiments);
        Assert.Null(LabourPermissionProjection.From(seat, Now, isRegistrant: true).MayStartExperiments);
    }

    [Fact]
    public void The_primary_owner_seat_and_an_ended_seat_are_refused_with_the_work_kinds_words()
    {
        var owner = FarmMembership.Create(Guid.NewGuid(), Farm, Owner, AppRole.PrimaryOwner, Now.AddDays(-3));
        var ownerError = Assert.Throws<InvalidOperationException>(() => owner.SetMayStartExperiments(true, Now));
        Assert.Contains("primary owner", ownerError.Message, StringComparison.Ordinal);

        var ended = ActiveSeat();
        ended.Remove(Owner, reason: null, Now.AddMinutes(-1), isLastActivePrimaryOwner: false);
        var endedError = Assert.Throws<InvalidOperationException>(() => ended.SetMayStartExperiments(true, Now));
        Assert.Contains("membership", endedError.Message, StringComparison.Ordinal);
        Assert.False(ended.MayStartExperiments);
    }
}
