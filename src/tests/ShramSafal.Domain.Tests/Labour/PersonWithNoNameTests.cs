// spec: plr-d10 (test app register G67; doctrine P4, P6) - a person with no name held is listed with no name. The server puts
// neither an English stand-in nor a piece of his id on a Marathi screen; the phone says "not known" in his language.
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

public sealed class PersonWithNoNameTests
{
    private static readonly DateTime Now = new(2026, 12, 6, 9, 0, 0, DateTimeKind.Utc);
    private static readonly Guid FarmGuid = Guid.Parse("67000000-0000-4000-8000-0000000000f1");
    private static readonly Guid Owner = Guid.Parse("67000000-0000-4000-8000-000000000001");

    /// <summary>The directory holds no row for him at all.</summary>
    private static readonly Guid NoRow = Guid.Parse("67000000-0000-4000-8000-000000000002");

    /// <summary>The directory holds a row with a blank name.</summary>
    private static readonly Guid Blank = Guid.Parse("67000000-0000-4000-8000-000000000003");

    private static readonly Guid Named = Guid.Parse("67000000-0000-4000-8000-000000000004");

    [Theory]
    [InlineData("67000000-0000-4000-8000-000000000002")]
    [InlineData("67000000-0000-4000-8000-000000000003")]
    public async Task A_person_with_no_name_held_is_listed_with_no_name(string userId)
    {
        var data = await Run();

        var person = data.People.Single(p => p.Id == userId);
        person.Name.Should().BeEmpty("nothing is said where no name is held");
        person.Initial.Should().Be("?");
        person.NameMr.Should().BeNull();
        person.Role.Should().Be("worker", "he is still listed");
    }

    [Fact]
    public async Task Nobody_on_the_list_is_given_a_stand_in_and_a_held_name_is_sent_as_it_is()
    {
        var data = await Run();

        data.People.Select(p => p.Id).Should().Contain([NoRow.ToString(), Blank.ToString(), Named.ToString()]);
        data.People.Select(p => p.Name).Should().NotContain(n => n.StartsWith("Worker", StringComparison.Ordinal));
        var named = data.People.Single(p => p.Id == Named.ToString());
        named.Name.Should().Be("सुनील");
        named.Initial.Should().Be("स");
    }

    private static async Task<LabourDataDto> Run()
    {
        var repo = new FakeRepo();
        repo.SeedMember(Owner, AppRole.PrimaryOwner);
        repo.SeedMember(NoRow, AppRole.Worker);
        repo.SeedMember(Blank, AppRole.Worker);
        repo.SeedMember(Named, AppRole.Worker);

        var result = await new GetLabourDataHandler(repo, new FixedClock(Now))
            .HandleAsync(new GetLabourDataQuery(new FarmId(FarmGuid), new UserId(Owner)));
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

        public void SeedMember(Guid user, AppRole role) =>
            _memberships.Add(FarmMembership.Create(Guid.NewGuid(), new FarmId(FarmGuid), new UserId(user), role, Now));

        public override Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
            => Task.FromResult(_memberships.Where(m => m.UserId.Value == userId).Select(m => (AppRole?)m.Role).FirstOrDefault());

        public override Task<List<FarmMembership>> GetFarmMembershipsAsync(FarmId farmId, CancellationToken ct = default)
            => Task.FromResult(_memberships.ToList());

        public override Task<IReadOnlyList<SyncOperatorDto>> GetOperatorsByIdsAsync(
            IEnumerable<Guid> userIds, CancellationToken ct = default)
            => Task.FromResult<IReadOnlyList<SyncOperatorDto>>(
            [
                new SyncOperatorDto(Owner, "Patil", "PrimaryOwner"),
                new SyncOperatorDto(Blank, "  ", "Worker"),
                new SyncOperatorDto(Named, "सुनील", "Worker"),
            ]);

        public override Task<List<JobCard>> GetJobCardsForFarmAsync(
            FarmId farmId, JobCardStatus? statusFilter, CancellationToken ct = default)
            => Task.FromResult(new List<JobCard>());

        public override Task<List<DailyLog>> GetDailyLogsByFarmAsync(FarmId farmId, CancellationToken ct = default)
            => Task.FromResult(new List<DailyLog>());

        public override Task<List<FinanceCorrection>> GetCorrectionsForEntriesAsync(
            IEnumerable<Guid> costEntryIds, CancellationToken ct = default)
            => Task.FromResult(new List<FinanceCorrection>());

        public override Task<List<(CostEntry CostEntry, Guid? AssignedWorkerUserId)>> GetLabourPayoutCostEntriesWithJobCardAsync(
            FarmId farmId, DateOnly? fromDate, DateOnly? toDateInclusive, CancellationToken ct = default)
            => Task.FromResult(new List<(CostEntry, Guid?)>());

        public override Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default)
            => Task.FromResult(new List<Plot>());

        public override Task<List<LabourAssignment>> GetLabourAssignmentsForFarmInWindowAsync(
            FarmId farmId, DateOnly? fromDate, DateOnly? toDateInclusive, CancellationToken ct = default)
            => Task.FromResult(new List<LabourAssignment>());
    }
}
