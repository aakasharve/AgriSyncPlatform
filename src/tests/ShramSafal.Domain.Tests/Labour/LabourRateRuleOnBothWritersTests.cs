// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, fix round 1 finding 3; audit 29 Nov D7)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Sync.Payloads;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Labour;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Labour;

/// <summary>
/// Register S6, fix round 1 (finding 3). A labour row is written by TWO writers: the voice path (<c>LedgerDerivationService</c>, from the AI answer)
/// and the push path (<c>CreateDailyLogHandler</c>, from the <c>labour[]</c> the phone sends). They used to read a stated rate two ways: the voice
/// path made a rate the per-person wage when its basis was blank or per person per day, but the push path passed only <c>wagePerPerson</c>, so a
/// pushed <c>rate: 400, rateBasis: per_person_day</c> with no <c>wagePerPerson</c> stored a NULL wage. Both now reach the ONE rule
/// (<c>LabourRateBasis.WageFrom</c>, applied inside <c>LabourAssignmentFactory.FromParsed</c>).
///
/// <para>This class runs the PUSH path through the real handler on the in-memory repository, with exactly the table the rule itself, the factory and the
/// voice path run (<see cref="LabourStatedFactsTests.RateRuleTable"/>): same rows, same expected wage, same expected basis.</para>
/// </summary>
public sealed class LabourRateRuleOnBothWritersTests
{
    private static readonly Guid OperatorUserId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid FarmGuid = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid PlotGuid = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid CropCycleGuid = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly Guid LogGuid = Guid.Parse("55555555-5555-5555-5555-555555555555");
    private static readonly Guid RowId = Guid.Parse("eeeeeeee-3333-3333-3333-333333333333");
    private static readonly DateTime FixedNow = new(2026, 12, 6, 12, 0, 0, DateTimeKind.Utc);

    [Theory]
    [MemberData(nameof(LabourStatedFactsTests.RateRuleTable), MemberType = typeof(LabourStatedFactsTests))]
    public async Task The_push_path_stores_the_same_wage_and_basis_the_one_rule_gives(
        decimal? wage, decimal? rate, string? basis, decimal? expectedWage, string? expectedBasis)
    {
        var repo = SeededRepo();
        var stated = rate is null && basis is null
            ? null
            : new Dictionary<Guid, LabourStatedFields> { [RowId] = new(SourceText: null, ProvenanceVerified: null, Gender: null, Rate: rate, RateBasis: basis) };

        var result = await BuildHandler(repo).HandleAsync(MakeCommand(wage, stated));

        result.IsSuccess.Should().BeTrue();
        var row = repo.CapturedLabour.Single();
        row.WagePerPerson.Should().Be(expectedWage);
        row.RateBasis.Should().Be(expectedBasis);
        row.Rate.Should().Be(rate is > 0m ? rate : null);
        row.TotalCost.Should().BeNull("a rate is never multiplied into a total");
    }

    [Fact]
    public async Task A_pushed_rate_said_per_person_per_day_with_no_wage_stores_that_rate_as_the_wage_the_reported_defect()
    {
        var repo = SeededRepo();
        var stated = new Dictionary<Guid, LabourStatedFields> { [RowId] = new(null, null, null, 400m, "per_person_day") };

        await BuildHandler(repo).HandleAsync(MakeCommand(wage: null, stated));

        var row = repo.CapturedLabour.Single();
        row.WagePerPerson.Should().Be(400m, "it used to store NULL here while the voice path stored 400");
        row.Rate.Should().Be(400m);
        row.RateBasis.Should().Be("per_person_day");
    }

    [Fact]
    public async Task A_pushed_rate_with_a_basis_nobody_could_read_is_never_a_wage_and_goes_back_as_other()
    {
        var repo = SeededRepo();
        var stated = new Dictionary<Guid, LabourStatedFields> { [RowId] = new(null, null, null, 400m, "daily") };

        await BuildHandler(repo).HandleAsync(MakeCommand(wage: null, stated));

        var row = repo.CapturedLabour.Single();
        row.WagePerPerson.Should().BeNull();
        row.Rate.Should().Be(400m);
        row.RateBasis.Should().Be("other");
    }

    // ── helpers (the in-memory harness the labour handler tests use) ──────────────────────

    private static InMemoryShramSafalRepository SeededRepo()
    {
        var repo = new InMemoryShramSafalRepository();
        repo.AddFarm(Farm.Create(FarmGuid, "Patil Farm", OperatorUserId, FixedNow));
        repo.AddPlot(Plot.Create(PlotGuid, FarmGuid, "Plot A", 1.0m, FixedNow));
        repo.AddCropCycle(CropCycle.Create(
            CropCycleGuid, new FarmId(FarmGuid), PlotGuid, "Grapes", "Vegetative",
            new DateOnly(2026, 1, 1), null, FixedNow));
        repo.SetMembership(FarmGuid, OperatorUserId, AppRole.Worker);
        return repo;
    }

    private static CreateDailyLogCommand MakeCommand(decimal? wage, IReadOnlyDictionary<Guid, LabourStatedFields>? stated)
        => new(
            FarmId: FarmGuid,
            PlotId: PlotGuid,
            CropCycleId: CropCycleGuid,
            RequestedByUserId: OperatorUserId,
            OperatorUserId: OperatorUserId,
            LogDate: new DateOnly(2026, 12, 6),
            Location: null,
            DeviceId: "device-1",
            ClientRequestId: $"req-{Guid.NewGuid():N}",
            DailyLogId: LogGuid,
            ActorRole: "worker",
            Labour: [new LabourItem(LabourAssignmentId: RowId, EngagementType: "HIRED", WorkerCount: 3, WagePerPerson: wage)],
            LabourStated: stated);

    private static CreateDailyLogHandler BuildHandler(IShramSafalRepository repo)
        => new(
            repo,
            new SequentialIdGenerator(),
            new FixedClock(FixedNow),
            new AllowAllEntitlementPolicy(),
            new NoopAnalyticsWriter(),
            new EmptyAiJobRepository(),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<CreateDailyLogHandler>.Instance,
            new LedgerDerivationService(repo),
            new Common.NullDailyRichnessDerivationService(),
            dbContext: null);

    private sealed class EmptyAiJobRepository : IAiJobRepository
    {
        public Task<AiJob?> GetByIdAsync(Guid jobId, CancellationToken ct = default) => Task.FromResult<AiJob?>(null);
        public Task<AiJob?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default) => Task.FromResult<AiJob?>(null);
        public Task AddAsync(AiJob job, CancellationToken ct = default) => Task.CompletedTask;
        public Task UpdateAsync(AiJob job, CancellationToken ct = default) => Task.CompletedTask;
        public Task<AiProviderConfig> GetProviderConfigAsync(CancellationToken ct = default) => Task.FromResult(AiProviderConfig.CreateDefault());
        public Task SaveProviderConfigAsync(AiProviderConfig config, CancellationToken ct = default) => Task.CompletedTask;
        public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;
        public Task<List<AiJob>> GetRecentJobsAsync(int limit, AiOperationType? operationType, CancellationToken ct = default) => Task.FromResult(new List<AiJob>());
        public Task<Dictionary<AiProviderType, int>> GetSuccessCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
        public Task<Dictionary<AiProviderType, int>> GetFailureCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
    }

    private sealed class FixedClock(DateTime utcNow) : IClock
    {
        public DateTime UtcNow { get; } = utcNow;
    }

    private sealed class SequentialIdGenerator : IIdGenerator
    {
        private int _n;
        public Guid New() => new(++_n, 0, 0, [0, 0, 0, 0, 0, 0, 0, 7]);
    }

    private sealed class NoopAnalyticsWriter : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class AllowAllEntitlementPolicy : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }
}
