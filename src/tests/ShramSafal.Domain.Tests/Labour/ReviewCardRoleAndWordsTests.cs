// spec: r18-build-plan-2026-12-31 (W6.3b) - the opened note's "who said it, with his role" and "his own words", as two extra optional keys.
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Labour.GetLabourData;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Labour;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Dfes;
using ShramSafal.Domain.Work;
using Xunit;
using static ShramSafal.Domain.Tests.Dfes.ProductDay;

namespace ShramSafal.Domain.Tests.Labour;

/// <summary>
/// <c>WhoRole</c> is the recorder's labour seat ("mukadam" / "worker", the people list's own words), never an enum value on the wire.
/// <c>SpokenText</c> is the record's own <c>fullTranscript</c> as its latest content keeps it, sent only to a reader who may hear the
/// record's words and money words. Both are absent (not sent at all) when there is nothing true to send.
/// </summary>
public sealed class ReviewCardRoleAndWordsTests
{
    private static readonly DateTime Now = NoonOn(Day).AddDays(1);
    private const string Said = "आज प्लॉट एकला पाच मजूर होते. पूर्ण दिवस छाटणी केली.";
    private static string WithWords(string words) => $$"""{"schema":1,"fullTranscript":{{System.Text.Json.JsonSerializer.Serialize(words)}}}""";

    [Fact]
    public async Task A_mukadams_note_carries_his_role_and_a_workers_note_his()
    {
        var repo = Repo();
        repo.Memberships.Add(FarmMembership.Create(Guid.NewGuid(), new FarmId(TheFarm), new UserId(Speaker), AppRole.Mukadam, Now));
        repo.AddLog(SprayLog(Day), WithWords(Said));
        (await Review(repo, Owner)).Single().WhoRole.Should().Be("mukadam");

        var workerRepo = Repo();
        workerRepo.Memberships.Add(FarmMembership.Create(Guid.NewGuid(), new FarmId(TheFarm), new UserId(Speaker), AppRole.Worker, Now));
        workerRepo.AddLog(SprayLog(Day), WithWords(Said));
        (await Review(workerRepo, Owner)).Single().WhoRole.Should().Be("worker");
    }

    [Fact]
    public async Task His_own_words_go_to_a_reader_who_may_hear_them()
    {
        var repo = Repo();
        repo.AddLog(SprayLog(Day), WithWords("  " + Said + " "));

        (await Review(repo, Owner)).Single().SpokenText.Should().Be(Said, "exactly as kept (only the outer blanks trimmed)");
        (await Review(repo, Speaker)).Single().SpokenText.Should().Be(Said, "the speaker hears his own words");
    }

    [Fact]
    public async Task Role_and_words_are_absent_when_there_is_nothing_true_to_send()
    {
        var repo = Repo();
        repo.Roles[Stranger] = AppRole.SecondaryOwner;
        repo.Members.Add(Stranger);
        repo.AddLog(SprayLog(Day), WithWords(Said));
        repo.AddLog(SprayLog(Day.AddDays(-1)), """{"schema":1,"inputs":[]}""");
        repo.AddLog(SprayLog(Day.AddDays(-2)), null);

        var asOwner = await Review(repo, Owner);
        asOwner.Should().HaveCount(3);
        asOwner.Should().OnlyContain(c => c.WhoRole == null, "no labour seat is held by the recorder: no role is made up");
        asOwner.Count(c => c.SpokenText != null).Should().Be(1, "only the record that keeps words sends them");

        var asNoGrant = await Review(repo, Stranger);
        asNoGrant.Should().NotBeEmpty("the seat sees the cards; the proof below must not pass on an empty list");
        asNoGrant.Should().OnlyContain(c => c.SpokenText == null, "a seat that may not hear the words is sent none");

        var json = System.Text.Json.JsonSerializer.Serialize(asNoGrant.First());
        json.Should().NotContain("\"WhoRole\"").And.NotContain("\"SpokenText\"", "an absent key is not written at all (old phones)");
    }

    private static ReviewRepo Repo()
    {
        var repo = new ReviewRepo();
        repo.Roles[Owner] = AppRole.PrimaryOwner;
        repo.Roles[Speaker] = AppRole.Worker;
        return repo;
    }

    private static async Task<IReadOnlyList<LabourReviewItemDto>> Review(ReviewRepo repo, Guid caller)
    {
        var result = await new GetLabourDataHandler(repo, new ClockAt(Now)).HandleAsync(
            new GetLabourDataQuery(new FarmId(TheFarm), new UserId(caller)));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!.Review;
    }

    /// <summary>The reads the labour page makes, over the records the test holds (as <c>ReviewItemProductsTests</c>), with memberships.</summary>
    private sealed class ReviewRepo : ProductRepo, IShramSafalRepository
    {
        public List<FarmMembership> Memberships { get; } = [];

        public Task<List<FarmMembership>> GetFarmMembershipsAsync(FarmId farmId, CancellationToken ct = default) =>
            Task.FromResult(Memberships.ToList());

        public override Task<IReadOnlyList<SyncOperatorDto>> GetOperatorsByIdsAsync(IEnumerable<Guid> userIds, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<SyncOperatorDto>>([]);

        public Task<List<JobCard>> GetJobCardsForFarmAsync(FarmId farmId, JobCardStatus? statusFilter, CancellationToken ct = default) =>
            Task.FromResult(new List<JobCard>());

        public Task<List<(CostEntry CostEntry, Guid? AssignedWorkerUserId)>> GetLabourPayoutCostEntriesWithJobCardAsync(
            FarmId farmId, DateOnly? fromDate, DateOnly? toDateInclusive, CancellationToken ct = default) =>
            Task.FromResult(new List<(CostEntry CostEntry, Guid? AssignedWorkerUserId)>());

        public override Task<List<FinanceCorrection>> GetCorrectionsForEntriesAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default) =>
            Task.FromResult(new List<FinanceCorrection>());

        public Task<List<DailyLog>> GetDailyLogsByFarmAsync(FarmId farmId, CancellationToken ct = default) =>
            Task.FromResult(Logs.Where(l => l.FarmId == farmId).ToList());

        public Task<IReadOnlyList<AttendanceMark>> GetAttendanceMarksForFarmInWindowAsync(
            FarmId farmId, DateOnly? from, DateOnly? toInclusive, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<AttendanceMark>>([]);

        public Task<List<LabourAssignment>> GetLabourAssignmentsForFarmInWindowAsync(
            FarmId farmId, DateOnly? fromDate, DateOnly? toDateInclusive, CancellationToken ct = default) =>
            Task.FromResult(new List<LabourAssignment>());
    }
}
