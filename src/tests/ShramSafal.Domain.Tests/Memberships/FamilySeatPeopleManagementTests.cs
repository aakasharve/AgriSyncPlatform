// spec: r18-build-plan-2026-12-31 (founder, 2 Jan 2027: "कुटुंबातील सदस्य ... same as Mukadam but more permissions and access as like owner only
// the owner had. Ability to remove family member but owner is the one who has the ७/१२ on his name.") - a family member is a SecondaryOwner seat
// labelled Family. He may hold every right the owner can give (a stored set: the label grants nothing, D-26), he is owner tier for प्रयोग, but
// people stay with the 7/12 owner (the farm's registrant) ONLY: letting in, declining, changing anyone's rights, pausing, restoring and removing
// are refused for him, and so are the roster, the grant switch and the farm's join code. The owner removes a family member like any other seat.
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Experiments;
using ShramSafal.Application.UseCases.Memberships.ManageMembership;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Tests.Work.Handlers;
using Xunit;

namespace ShramSafal.Domain.Tests.Memberships;

public sealed class FamilySeatPeopleManagementTests
{
    private static readonly FarmId FarmKey = new(Guid.Parse("b4000000-0000-0000-0000-0000000000f1"));
    private static readonly UserId Registrant = new(Guid.Parse("b4000000-0000-0000-0000-0000000000a1"));
    private static readonly UserId FamilyMember = new(Guid.Parse("b4000000-0000-0000-0000-0000000000b1"));
    private static readonly UserId Mukadam = new(Guid.Parse("b4000000-0000-0000-0000-0000000000b2"));
    private static readonly UserId Joiner = new(Guid.Parse("b4000000-0000-0000-0000-0000000000b3"));
    private static readonly DateTime Now = new(2027, 1, 2, 10, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void A_family_member_invited_with_every_right_holds_every_right_on_every_plot_and_is_owner_tier()
    {
        var seat = FamilySeat();

        Assert.Equal(AppRole.SecondaryOwner, seat.Role);
        Assert.Equal(RelationshipLabel.Family, seat.Label);
        Assert.Equal(MembershipPlotScope.AllPlots, seat.PlotScope);
        foreach (var authority in FarmAuthorities.All)
        {
            Assert.True(seat.StoresAuthority(authority), $"{authority} was given on the invitation");
        }

        Assert.Empty(FarmAuthorities.NotInForce(seat.Role, seat.PlotScope));
        Assert.True(SeatRights.IsOwnerTier(seat.Role));
        var access = new FarmAccess(seat.Role, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);
        Assert.True(ExperimentWriteGate.MayStart(access), "a family member is owner tier: he may start a प्रयोग");
    }

    [Theory]
    [InlineData(MembershipDecision.Approve)]
    [InlineData(MembershipDecision.Decline)]
    [InlineData(MembershipDecision.Suspend)]
    [InlineData(MembershipDecision.Remove)]
    [InlineData(MembershipDecision.SetAuthorities)]
    [InlineData(MembershipDecision.SetPlotScope)]
    [InlineData(MembershipDecision.SetWorkKinds)]
    [InlineData(MembershipDecision.SetMayStartExperiments)]
    [InlineData(MembershipDecision.SetRights)]
    public async Task A_family_member_decides_nothing_about_people(MembershipDecision decision)
    {
        var repo = new Repo();
        repo.Add(FamilySeat());
        var mukadam = repo.AddActive(Mukadam, AppRole.Mukadam);
        var joiner = repo.AddWaiting(Joiner);
        var target = decision is MembershipDecision.Approve or MembershipDecision.Decline ? Joiner : Mukadam;

        var result = await new ManageMembershipHandler(repo, new FixedClock()).HandleAsync(new ManageMembershipCommand(
            FarmKey, target, FamilyMember, decision,
            Role: decision == MembershipDecision.Approve ? "Worker" : null,
            Authorities: decision is MembershipDecision.SetAuthorities or MembershipDecision.SetRights ? [new AuthorityGrantDto("PlanWork", null)] : null,
            PlotScope: decision == MembershipDecision.SetPlotScope ? "AllPlots" : null,
            WorkKinds: decision == MembershipDecision.SetWorkKinds ? ["labour"] : null,
            MayStartExperiments: decision == MembershipDecision.SetMayStartExperiments ? true : null,
            Reason: decision is MembershipDecision.Suspend or MembershipDecision.Remove or MembershipDecision.Decline ? "कारण" : null));

        Assert.True(result.IsFailure);
        Assert.Equal(ShramSafalErrors.Forbidden.Code, result.Error.Code);
        Assert.Equal(MembershipStatus.Active, mukadam.Status);
        Assert.Equal(MembershipStatus.PendingApproval, joiner.Status);
        Assert.False(mukadam.StoresAuthority(FarmAuthority.PlanWork));
        Assert.Empty(repo.Audits);
        Assert.Equal(0, repo.Saves);
    }

    [Fact]
    public async Task A_family_member_cannot_restore_a_paused_seat_and_cannot_touch_the_owner()
    {
        var repo = new Repo();
        repo.Add(FamilySeat());
        var mukadam = repo.AddActive(Mukadam, AppRole.Mukadam);
        mukadam.Suspend(Registrant, "कारण", Now.AddHours(-1));

        var restore = await new ManageMembershipHandler(repo, new FixedClock()).HandleAsync(
            new ManageMembershipCommand(FarmKey, Mukadam, FamilyMember, MembershipDecision.Restore));
        var removeOwner = await new ManageMembershipHandler(repo, new FixedClock()).HandleAsync(
            new ManageMembershipCommand(FarmKey, Registrant, FamilyMember, MembershipDecision.Remove, Reason: "कारण"));

        Assert.Equal(ShramSafalErrors.Forbidden.Code, restore.Error.Code);
        Assert.Equal(ShramSafalErrors.Forbidden.Code, removeOwner.Error.Code);
        Assert.Equal(MembershipStatus.Suspended, mukadam.Status);
        Assert.Equal(0, repo.Saves);
    }

    [Fact]
    public async Task The_7_12_owner_removes_a_family_member_like_any_other_seat()
    {
        var repo = new Repo();
        var family = repo.Add(FamilySeat());

        var result = await new ManageMembershipHandler(repo, new FixedClock()).HandleAsync(
            new ManageMembershipCommand(FarmKey, FamilyMember, Registrant, MembershipDecision.Remove, Reason: "कारण"));

        Assert.True(result.IsSuccess, result.IsFailure ? result.Error.Code : null);
        Assert.Equal(MembershipStatus.Revoked, family.Status);
        Assert.Equal(1, repo.Saves);
    }

    [Fact]
    public void The_roster_the_grant_switch_and_the_join_code_stay_the_primary_owners()
    {
        // GetLabourPermissions / SetLabourPermission read these; IssueFarmInvite / RotateFarmInvite and the personal invitations ask for
        // a PrimaryOwner role (EnsureIsOwner -> IsUserOwnerOfFarmAsync, PersonalInvitationService): a family seat answers SecondaryOwner.
        Assert.False(LabourManagementPermission.CanViewGrants(AppRole.SecondaryOwner));
        Assert.False(LabourManagementPermission.CanGrantOrRevoke(AppRole.SecondaryOwner));
        Assert.Equal(AppRole.SecondaryOwner, RelationshipLabels.RoleOf(RelationshipLabel.Family));
        Assert.True(LabourManagementPermission.CanGrantOrRevoke(AppRole.PrimaryOwner));
    }

    // ── harness ──────────────────────────────────────────────────────────────

    private static FarmMembership FamilySeat()
    {
        var invitation = PersonalInvitation.Create(
            Guid.Parse("b4000000-0000-0000-0000-0000000000e1"), FarmKey, "Family Farm", Registrant, RelationshipLabel.Family, "सुनील", null, null,
            MembershipPlotScope.AllPlots, null, null, FarmAuthorities.All.ToDictionary(a => a, _ => (DateTime?)null), "12345678", Now.AddDays(-3));
        var seat = FarmMembership.CreateFromPersonalInvitation(Guid.NewGuid(), invitation, FamilyMember, Now.AddDays(-2));
        seat.ActivateFromPersonalInvitation(Registrant, invitation, Now.AddDays(-2));
        return seat;
    }

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }

    private sealed class Repo : StubShramSafalRepository, IShramSafalRepository
    {
        private readonly List<FarmMembership> _seats = [];
        private readonly Farm _farm = Farm.Create(FarmKey, "Family Farm", Registrant, Now.AddYears(-1));

        public List<AuditEvent> Audits { get; } = [];
        public int Saves { get; private set; }

        public FarmMembership Add(FarmMembership seat)
        {
            _seats.Add(seat);
            return seat;
        }

        public FarmMembership AddActive(UserId who, AppRole role) =>
            Add(FarmMembership.Create(Guid.NewGuid(), FarmKey, who, role, Now.AddDays(-2), JoinedVia.OwnerManualAdd));

        public FarmMembership AddWaiting(UserId who) =>
            Add(FarmMembership.CreateJoinRequest(Guid.NewGuid(), FarmKey, who, Now.AddDays(-1)));

        public override Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult<Farm?>(farmId == FarmKey.Value ? _farm : null);

        public override Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default) => Task.FromResult(new List<Plot>());

        public override Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
        {
            if (userId == Registrant.Value)
            {
                return Task.FromResult<AppRole?>(AppRole.PrimaryOwner);
            }

            var seat = _seats.FirstOrDefault(s => s.UserId.Value == userId && s.Status == MembershipStatus.Active);
            return Task.FromResult(seat is null ? null : (AppRole?)seat.Role);
        }

        public override Task<FarmMembership?> GetTrackedFarmMembershipAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(_seats.FirstOrDefault(s => s.FarmId.Value == farmId && s.UserId.Value == userId && !s.IsTerminal));

        public Task<FarmMembership?> GetLatestEndedFarmMembershipAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(_seats.LastOrDefault(s => s.FarmId.Value == farmId && s.UserId.Value == userId && s.IsTerminal));

        public override Task<int> CountActivePrimaryOwnersAsync(Guid farmId, CancellationToken ct = default) => Task.FromResult(1);

        public override Task<IReadOnlyList<SyncOperatorDto>> GetOperatorsByIdsAsync(IEnumerable<Guid> userIds, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<SyncOperatorDto>>([]);

        public Task<IReadOnlyDictionary<Guid, string>> GetPhoneLast4ByIdsAsync(IEnumerable<Guid> userIds, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyDictionary<Guid, string>>(new Dictionary<Guid, string>());

        public override Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default)
        {
            Audits.Add(auditEvent);
            return Task.CompletedTask;
        }

        public override Task SaveChangesAsync(CancellationToken ct = default)
        {
            Saves++;
            return Task.CompletedTask;
        }
    }
}
