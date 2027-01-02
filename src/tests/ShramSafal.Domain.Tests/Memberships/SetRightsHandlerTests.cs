// spec: r18-build-plan-2026-12-31 (founder fault F6 option B) - the ticks page's ONE save (PUT …/rights → MembershipDecision.SetRights): the plots,
// the whole authority set, the kinds of work and the seat rights in one unit of work; a part left out is left as it is; each part that moved writes
// its history (the kinds of work keep their own row); the same guards as every team-card decision. And the old-phone rule, part 2: an older
// phone's single-part writes (PUT …/authorities, …/work-kinds, …/may-start-experiments) never take the seat rights away.
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Memberships.ManageMembership;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Tests.Work.Handlers;
using Xunit;

namespace ShramSafal.Domain.Tests.Memberships;

public sealed class SetRightsHandlerTests
{
    private static readonly FarmId FarmKey = new(Guid.Parse("b3000000-0000-0000-0000-0000000000f1"));
    private static readonly UserId Registrant = new(Guid.Parse("b3000000-0000-0000-0000-0000000000a1"));
    private static readonly UserId Mukadam = new(Guid.Parse("b3000000-0000-0000-0000-0000000000b1"));
    private static readonly UserId Worker = new(Guid.Parse("b3000000-0000-0000-0000-0000000000b2"));
    private static readonly UserId CoOwner = new(Guid.Parse("b3000000-0000-0000-0000-0000000000b3"));
    private static readonly Guid PlotA = Guid.Parse("b3000000-0000-0000-0000-0000000000c1");
    private static readonly Guid PlotB = Guid.Parse("b3000000-0000-0000-0000-0000000000c2");
    private static readonly DateTime Now = new(2027, 1, 2, 10, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task One_save_sets_plots_authorities_work_kinds_and_seat_rights_together()
    {
        var repo = new Repo();
        var seat = repo.AddActive(Mukadam, AppRole.Mukadam);

        var result = await Handle(repo, Rights(Mukadam) with
        {
            PlotScope = "ChosenPlots",
            PlotIds = [PlotA],
            Authorities = [new AuthorityGrantDto("TakeAttendance", null), new AuthorityGrantDto("PlanWork", null)],
            WorkKinds = ["irrigation", "labour"],
            SeatRights = new SeatRightsChoice(SeeSchedule: true, SeeExperiments: true, RecordObservations: false),
        });

        Assert.True(result.IsSuccess, result.IsFailure ? result.Error.Code : null);
        Assert.Equal(MembershipPlotScope.ChosenPlots, seat.PlotScope);
        Assert.Equal([PlotA], seat.ScopePlotIds.ToList());
        Assert.True(seat.StoresAuthority(FarmAuthority.TakeAttendance));
        Assert.True(seat.StoresAuthority(FarmAuthority.PlanWork));
        Assert.Equal(["irrigation", "labour"], seat.AllowedWorkKinds!.ToList());
        Assert.True(seat.HoldsSeatRight(SeatRight.SeeExperiments));
        Assert.False(seat.HoldsSeatRight(SeatRight.RecordObservations));

        // The card shows the server's answer: the same row the save wrote.
        Assert.Equal("ChosenPlots", result.Value!.PlotScope);
        Assert.Equal(new[] { PlotA }, result.Value.PlotIds);
        Assert.Equal(new[] { "irrigation", "labour" }, result.Value.WorkKinds);
        Assert.False(result.Value.SeatRights!.RecordObservations);

        // The kinds of work keep their own row (the late-arrival window reads it); everything else shares one.
        Assert.Equal(new[] { "MemberWorkKindsChanged", "MemberRightsChanged" }, repo.Audits.Select(a => a.Action));
        var rights = repo.Audits[1];
        Assert.Contains("\"plotScope\":\"ChosenPlots\"", rights.Payload);
        Assert.Contains("\"seatRightsBefore\":{\"seeSchedule\":null,\"seeExperiments\":null,\"recordObservations\":null}", rights.Payload);
        Assert.Contains("\"seatRights\":{\"seeSchedule\":true,\"seeExperiments\":true,\"recordObservations\":false}", rights.Payload);
        Assert.Equal(1, repo.Saves);

        var again = await Handle(repo, Rights(Mukadam) with
        {
            PlotScope = "ChosenPlots",
            PlotIds = [PlotA],
            Authorities = [new AuthorityGrantDto("TakeAttendance", null), new AuthorityGrantDto("PlanWork", null)],
            WorkKinds = ["irrigation", "labour"],
            SeatRights = new SeatRightsChoice(true, true, false),
        });
        Assert.True(again.IsSuccess);
        Assert.Equal(2, repo.Audits.Count);
        Assert.Equal(1, repo.Saves);
    }

    [Fact]
    public async Task A_part_left_out_of_the_save_is_left_exactly_as_it_is()
    {
        var repo = new Repo();
        var seat = repo.AddActive(Mukadam, AppRole.Mukadam);
        seat.SetAuthorities(new Dictionary<FarmAuthority, DateTime?> { [FarmAuthority.SeeMoney] = null }, Now.AddDays(-1));
        seat.SetWorkKinds(["irrigation"], Now.AddDays(-1));

        var result = await Handle(repo, Rights(Mukadam) with { SeatRights = new SeatRightsChoice(SeeSchedule: false, null, null) });

        Assert.True(result.IsSuccess, result.IsFailure ? result.Error.Code : null);
        Assert.False(seat.HoldsSeatRight(SeatRight.SeeSchedule));
        Assert.True(seat.StoresAuthority(FarmAuthority.SeeMoney), "the authorities were not named, so they stay");
        Assert.Equal(["irrigation"], seat.AllowedWorkKinds!.ToList());
        Assert.Equal(MembershipPlotScope.AllPlots, seat.PlotScope);
        Assert.True(seat.HoldsSeatRight(SeatRight.RecordObservations));
        Assert.Equal("MemberRightsChanged", Assert.Single(repo.Audits).Action);
    }

    /// <summary>
    /// The old-phone rule, part 2: every write an installed phone sends today names no seat right, and none of them takes one away - not the
    /// whole-set authorities PUT (an authority absent from it IS taken back, a seat right is not an authority), not the kinds of work, not the old
    /// प्रयोग switch.
    /// </summary>
    [Fact]
    public async Task An_older_phones_single_part_writes_never_take_the_seat_rights_away()
    {
        var repo = new Repo();
        var seat = repo.AddActive(Worker, AppRole.Worker);
        seat.SetSeatRights(null, true, true, Now.AddDays(-1));

        Assert.True((await Handle(repo, Decision(MembershipDecision.SetAuthorities, Worker) with { Authorities = [] })).IsSuccess);
        Assert.True((await Handle(repo, Decision(MembershipDecision.SetWorkKinds, Worker) with { WorkKinds = ["labour"] })).IsSuccess);
        Assert.True((await Handle(repo, Decision(MembershipDecision.SetMayStartExperiments, Worker) with { MayStartExperiments = false })).IsSuccess);
        Assert.True((await Handle(repo, Decision(MembershipDecision.SetPlotScope, Worker) with { PlotScope = "ChosenPlots", PlotIds = [PlotB] })).IsSuccess);

        Assert.True(seat.SeesExperimentsRight);
        Assert.True(seat.RecordsObservationsRight);
        Assert.True(seat.HoldsSeatRight(SeatRight.SeeExperiments));
        Assert.True(seat.HoldsSeatRight(SeatRight.RecordObservations));
    }

    [Fact]
    public async Task The_save_is_refused_for_a_bad_shape_the_owner_tier_and_anyone_but_the_registrant()
    {
        var repo = new Repo();
        var worker = repo.AddActive(Worker, AppRole.Worker);
        repo.AddActive(CoOwner, AppRole.SecondaryOwner);
        repo.AddActive(Mukadam, AppRole.Mukadam);

        // Nothing named at all.
        AssertRefused(await Handle(repo, Rights(Worker)), ShramSafalErrors.InvalidCommand);
        AssertRefused(await Handle(repo, Rights(Worker) with { SeatRights = new SeatRightsChoice(null, null, null) }), ShramSafalErrors.InvalidCommand);
        // The schedule on a कामगार: refused, never trimmed.
        AssertRefused(await Handle(repo, Rights(Worker) with { SeatRights = new SeatRightsChoice(true, null, null) }), ShramSafalErrors.InvalidCommand);
        // Recording without seeing.
        AssertRefused(await Handle(repo, Rights(Worker) with { SeatRights = new SeatRightsChoice(null, false, true) }), ShramSafalErrors.InvalidCommand);
        // The owner tier holds every seat right; they are not chosen.
        AssertRefused(await Handle(repo, Rights(CoOwner) with { SeatRights = new SeatRightsChoice(null, false, null) }), ShramSafalErrors.InvalidCommand);
        // Seat rights ride the one save only.
        AssertRefused(await Handle(repo, Decision(MembershipDecision.SetWorkKinds, Worker) with
        {
            WorkKinds = ["labour"],
            SeatRights = new SeatRightsChoice(null, true, null),
        }), ShramSafalErrors.InvalidCommand);
        // Only the registrant decides.
        AssertRefused(await new ManageMembershipHandler(repo, new FixedClock()).HandleAsync(
            new ManageMembershipCommand(FarmKey, Worker, Mukadam, MembershipDecision.SetRights, SeatRights: new SeatRightsChoice(null, true, true))),
            ShramSafalErrors.Forbidden);
        // A plot of another farm.
        AssertRefused(await Handle(repo, Rights(Worker) with { PlotScope = "ChosenPlots", PlotIds = [Guid.NewGuid()] }),
            ShramSafalErrors.MembershipPlotNotOnFarm);

        Assert.Null(worker.SeesExperimentsRight);
        Assert.Empty(repo.Audits);
        Assert.Equal(0, repo.Saves);
    }

    // ── harness ──────────────────────────────────────────────────────────────

    private static ManageMembershipCommand Rights(UserId target) => Decision(MembershipDecision.SetRights, target);

    private static ManageMembershipCommand Decision(MembershipDecision decision, UserId target) =>
        new(FarmKey, target, Registrant, decision);

    private static Task<AgriSync.BuildingBlocks.Results.Result<LabourPermissionDto>> Handle(Repo repo, ManageMembershipCommand command) =>
        new ManageMembershipHandler(repo, new FixedClock()).HandleAsync(command);

    private static void AssertRefused(AgriSync.BuildingBlocks.Results.Result<LabourPermissionDto> result, AgriSync.BuildingBlocks.Results.Error expected)
    {
        Assert.True(result.IsFailure);
        Assert.Equal(expected.Code, result.Error.Code);
    }

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }

    private sealed class Repo : StubShramSafalRepository, IShramSafalRepository
    {
        private readonly List<FarmMembership> _seats = [];
        private readonly Farm _farm = Farm.Create(FarmKey, "Rights Farm", Registrant, Now.AddYears(-1));

        public List<AuditEvent> Audits { get; } = [];
        public int Saves { get; private set; }

        public FarmMembership AddActive(UserId who, AppRole role)
        {
            var seat = FarmMembership.Create(Guid.NewGuid(), FarmKey, who, role, Now.AddDays(-2), JoinedVia.OwnerManualAdd);
            _seats.Add(seat);
            return seat;
        }

        public override Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult<Farm?>(farmId == FarmKey.Value ? _farm : null);

        public override Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult(farmId == FarmKey.Value
                ? new List<Plot> { Plot.Create(PlotA, FarmKey, "A", 1m, Now.AddYears(-1)), Plot.Create(PlotB, FarmKey, "B", 1m, Now.AddYears(-1)) }
                : []);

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
