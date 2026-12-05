// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S10 / G27; founder D-44 §3, D-149 part 5; doctrine P4, P6, P8, P11)
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Labour.GetLabourData;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Work.Handlers;
using ShramSafal.Domain.Work;
using Xunit;

namespace ShramSafal.Domain.Tests.Labour;

/// <summary>
/// G27, server half: what the phone needs to show who saw and who approved a record, in Marathi names only where the server
/// holds one, and only to readers who may be told a name.
/// </summary>
public sealed class ReviewCardSaysWhoDecidedTests
{
    private static readonly DateTime Now = new(2026, 12, 4, 9, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 12, 4);
    private static readonly Guid FarmGuid = Guid.Parse("27000000-0000-4000-8000-0000000000f1");
    private static readonly Guid Owner = Guid.Parse("27000000-0000-4000-8000-000000000001");
    private static readonly Guid Foreman = Guid.Parse("27000000-0000-4000-8000-000000000002");
    private static readonly Guid Worker = Guid.Parse("27000000-0000-4000-8000-000000000003");
    private static readonly Guid PlotGuid = Guid.Parse("27000000-0000-4000-8000-0000000000a1");

    [Fact]
    public void Only_what_a_person_did_is_a_decision()
    {
        var self = Log(Owner);
        self.TrySelfVerifyAsCreator(Guid.NewGuid(), Guid.NewGuid(), AppRole.PrimaryOwner, Now).Should().BeTrue();
        self.VerificationEvents.Should().NotBeEmpty("the server attested for the owner at save");
        self.DeliberateDecisions().Should().BeEmpty("the server wrote those rows by itself");

        var log = Log(Worker);
        log.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam, new UserId(Foreman), Now.AddMinutes(1));
        var approved = log.Verify(Guid.NewGuid(), VerificationStatus.Verified, null, AppRole.PrimaryOwner, new UserId(Owner), Now.AddMinutes(2));
        log.StampOwnerConfirmation(approved, "heard");

        log.DeliberateDecisions().Select(v => v.Status).Should().Equal(VerificationStatus.Confirmed, VerificationStatus.Verified);
    }

    [Fact]
    public void The_pull_sends_the_basis_and_the_confirmed_version_only_where_the_event_holds_them()
    {
        var web = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var plain = new VerificationEventDto(Guid.NewGuid(), "Confirmed", null, Foreman, Now);
        var stamped = new VerificationEventDto(Guid.NewGuid(), "Verified", null, Owner, Now, 3, "read");

        JsonSerializer.Serialize(plain, web).Should().NotContain("confirmedLogVersion").And.NotContain("reviewBasis");
        JsonSerializer.Serialize(stamped, web).Should().Contain("\"confirmedLogVersion\":3").And.Contain("\"reviewBasis\":\"read\"");
    }

    [Fact]
    public async Task The_checking_list_names_who_decided_and_gives_a_Marathi_name_only_where_one_is_held()
    {
        var repo = Farm();
        var log = Log(Worker);
        log.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam, new UserId(Foreman), Now);
        repo.SeedDailyLog(log);

        var data = await Run(repo, Owner);

        var card = data.Review.Single();
        card.WhoMr.Should().Be("राजू");
        var decision = card.Decisions.Should().ContainSingle().Subject;
        decision.Status.Should().Be("Confirmed");
        decision.ByUserId.Should().Be(Foreman);
        decision.ByRecorder.Should().BeFalse();
        decision.AtUtc.Should().Be(Now);
        decision.ByName.Should().Be("Suresh");
        decision.ByNameMr.Should().BeNull("no Marathi name is held for him, and none is made up");
        data.People.Single(p => p.Id == Worker.ToString()).NameMr.Should().Be("राजू");
        data.People.Single(p => p.Id == Foreman.ToString()).NameMr.Should().BeNull();
    }

    [Fact]
    public async Task A_record_nobody_decided_on_carries_no_decision_list()
    {
        var repo = Farm();
        repo.SeedDailyLog(Log(Worker));

        (await Run(repo, Owner)).Review.Single().Decisions.Should().BeNull();
    }

    [Fact]
    public async Task A_person_narrowed_to_his_own_row_is_sent_no_other_persons_name()
    {
        var repo = Farm();
        var log = Log(Worker);
        log.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam, new UserId(Foreman), Now);
        // He changed it afterwards, so it is waiting again (a कामगार is sent only records he can still act on).
        log.Edit(Guid.NewGuid(), new UserId(Worker), Now.AddMinutes(1), "Edited");
        repo.SeedDailyLog(log);

        var decision = (await Run(repo, Worker)).Review.Single().Decisions.Should().ContainSingle().Subject;

        decision.ByUserId.Should().Be(Foreman, "that another person decided, and when, still goes");
        decision.ByRecorder.Should().BeFalse();
        decision.AtUtc.Should().Be(Now);
        decision.ByName.Should().BeNull();
        decision.ByNameMr.Should().BeNull();

        // The owner, reading the same record, is told the name.
        (await Run(repo, Owner)).Review.Single().Decisions!.Single().ByName.Should().Be("Suresh");
    }

    private static DailyLog Log(Guid maker) => DailyLog.Create(
        Guid.NewGuid(), new FarmId(FarmGuid), PlotGuid, Guid.NewGuid(), new UserId(maker), Today, null, null, Now);

    private static FakeRepo Farm()
    {
        var repo = new FakeRepo();
        repo.SeedMember(Owner, AppRole.PrimaryOwner);
        repo.SeedMember(Foreman, AppRole.Mukadam);
        repo.SeedMember(Worker, AppRole.Worker);
        repo.SeedPlot(Plot.Create(PlotGuid, new FarmId(FarmGuid), "ऊस-१", 2m, Now));
        return repo;
    }

    private static async Task<LabourDataDto> Run(FakeRepo repo, Guid caller)
    {
        var result = await new GetLabourDataHandler(repo, new FixedClock(Now))
            .HandleAsync(new GetLabourDataQuery(new FarmId(FarmGuid), new UserId(caller)));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!;
    }

    private sealed class FixedClock(DateTime utcNow) : IClock
    {
        public DateTime UtcNow { get; } = utcNow;
    }

    private sealed class FakeRepo : StubShramSafalRepository
    {
        private readonly List<FarmMembership> _memberships = [];
        private readonly List<DailyLog> _logs = [];
        private readonly List<Plot> _plots = [];

        public void SeedMember(Guid user, AppRole role) =>
            _memberships.Add(FarmMembership.Create(Guid.NewGuid(), new FarmId(FarmGuid), new UserId(user), role, Now));

        public void SeedDailyLog(DailyLog log) => _logs.Add(log);
        public void SeedPlot(Plot plot) => _plots.Add(plot);

        public override Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
            => Task.FromResult(_memberships.Where(m => m.UserId.Value == userId).Select(m => (AppRole?)m.Role).FirstOrDefault());

        public override Task<List<FarmMembership>> GetFarmMembershipsAsync(FarmId farmId, CancellationToken ct = default)
            => Task.FromResult(_memberships.ToList());

        // Only the worker saved a Marathi name on his own card.
        public override Task<IReadOnlyList<SyncOperatorDto>> GetOperatorsByIdsAsync(
            IEnumerable<Guid> userIds, CancellationToken ct = default)
            => Task.FromResult<IReadOnlyList<SyncOperatorDto>>(
            [
                new SyncOperatorDto(Owner, "Patil", "PrimaryOwner"),
                new SyncOperatorDto(Foreman, "Suresh", "Mukadam"),
                new SyncOperatorDto(Worker, "Raju", "Worker", NameMr: "राजू"),
            ]);

        public override Task<List<JobCard>> GetJobCardsForFarmAsync(
            FarmId farmId, JobCardStatus? statusFilter, CancellationToken ct = default)
            => Task.FromResult(new List<JobCard>());

        public override Task<List<DailyLog>> GetDailyLogsByFarmAsync(FarmId farmId, CancellationToken ct = default)
            => Task.FromResult(_logs.ToList());

        public override Task<List<FinanceCorrection>> GetCorrectionsForEntriesAsync(
            IEnumerable<Guid> costEntryIds, CancellationToken ct = default)
            => Task.FromResult(new List<FinanceCorrection>());

        public override Task<List<(CostEntry CostEntry, Guid? AssignedWorkerUserId)>> GetLabourPayoutCostEntriesWithJobCardAsync(
            FarmId farmId, DateOnly? fromDate, DateOnly? toDateInclusive, CancellationToken ct = default)
            => Task.FromResult(new List<(CostEntry, Guid?)>());

        public override Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default)
            => Task.FromResult(_plots.ToList());

        public override Task<List<LabourAssignment>> GetLabourAssignmentsForFarmInWindowAsync(
            FarmId farmId, DateOnly? fromDate, DateOnly? toDateInclusive, CancellationToken ct = default)
            => Task.FromResult(new List<LabourAssignment>());
    }
}
