// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G31 / G67; doctrine P4, P8) - money read out of words
// he TYPED says it came from typed words, by the same rule as the record made from that parse, and only where
// Provenance:WriteTypedTextSource is on (a server one version back cannot read "text").
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Finance.AddCostEntry;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Common;
using ShramSafal.Domain.Tests.Work.Handlers;
using Xunit;

namespace ShramSafal.Domain.Tests.Finance;

public sealed class TypedNoteMoneySourceTests
{
    private static readonly Guid FarmGuid = Guid.Parse("67100000-0000-4000-8000-0000000000f1");
    private static readonly Guid OtherFarm = Guid.Parse("67100000-0000-4000-8000-0000000000f2");
    private static readonly Guid Owner = Guid.Parse("67100000-0000-4000-8000-000000000001");
    private static readonly Guid JobId = Guid.Parse("67100000-0000-4000-8000-0000000000e1");
    private static readonly DateTime Now = new(2026, 12, 6, 6, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task Money_read_out_of_typed_words_says_typed_where_the_setting_is_on()
    {
        var saved = await AddMoney(TypedJob(), writeText: true);

        saved.Provenance.Source.Should().Be(Source.Text);
        saved.Provenance.ModelVersion.Should().Be("gemini-3.5-flash-lite", "only what it came from changes");
        saved.Provenance.PromptVersion.Should().Be("v1");
        saved.Provenance.AppVersion.Should().Be("1.0.18");
        saved.SourceAiJobId.Should().Be(JobId);
        saved.Amount.Should().Be(500m);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(null)]
    public async Task With_the_setting_off_or_absent_it_is_written_as_before(bool? setting)
    {
        (await AddMoney(TypedJob(), setting)).Provenance.Source.Should().Be(Source.Voice);
    }

    [Fact]
    public async Task A_spoken_note_sent_again_as_text_stays_voice()
    {
        var job = TypedJob();
        job.SetInputDurations(null, 4_000);

        (await AddMoney(job, writeText: true)).Provenance.Source.Should().Be(Source.Voice);
    }

    [Fact]
    public async Task A_parse_that_heard_a_recording_stays_voice()
    {
        (await AddMoney(Job(FarmGuid), writeText: true)).Provenance.Source.Should().Be(Source.Voice);
    }

    [Fact]
    public async Task Where_the_record_of_that_parse_names_a_recording_the_money_stays_voice()
    {
        var record = Record();
        record.LinkVoiceClip(Guid.NewGuid());

        (await AddMoney(TypedJob(), writeText: true, record)).Provenance.Source.Should().Be(Source.Voice);
        (await AddMoney(TypedJob(), writeText: true, Record())).Provenance.Source.Should().Be(Source.Text, "a record with no recording changes nothing");
    }

    [Fact]
    public async Task A_parse_of_another_farm_never_makes_money_here_say_typed()
    {
        var job = Job(OtherFarm);
        job.RecordTypedInput();

        (await AddMoney(job, writeText: true)).Provenance.Source.Should().Be(Source.Voice, "as before this change");
    }

    private static AiJob Job(Guid farmId) => AiJob.Create(
        JobId, "typed-money", AiOperationType.VoiceToStructuredLog, Owner, farmId,
        inputContentHash: null, rawInputRef: null, inputSessionMetadataJson: null,
        provenance: new Provenance(Source.Voice, "gemini-3.5-flash-lite", "v1", null, "1.0.17"));

    private static AiJob TypedJob()
    {
        var job = Job(FarmGuid);
        job.RecordTypedInput();
        return job;
    }

    private static DailyLog Record() => DailyLog.Create(
        Guid.NewGuid(), new FarmId(FarmGuid), Guid.NewGuid(), Guid.NewGuid(), new UserId(Owner), new DateOnly(2026, 12, 6),
        null, null, Now, sourceAiJobId: JobId);

    private static async Task<CostEntry> AddMoney(AiJob job, bool? writeText, params DailyLog[] recordsOfThatParse)
    {
        var repo = new FakeRepo(recordsOfThatParse);
        var handler = new AddCostEntryHandler(
            repo,
            new NewIds(),
            new FixedClock(),
            new Allow(),
            new NoAnalytics(),
            new OneJob(job),
            logger: null,
            provenanceWrites: writeText is { } on ? Options.Create(new ProvenanceWriteOptions { WriteTypedTextSource = on }) : null);

        var result = await handler.HandleAsync(new AddCostEntryCommand(
            FarmId: FarmGuid, PlotId: null, CropCycleId: null, CategoryId: "other", Description: "खत", Amount: 500m,
            CurrencyCode: "INR", EntryDate: new DateOnly(2026, 12, 6), CreatedByUserId: Owner, Location: null,
            CostEntryId: null, ActorRole: "operator", ClientCommandId: "typed-money-1", SourceAiJobId: JobId,
            ClientAppVersion: "1.0.18"));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return repo.Saved.Should().ContainSingle().Subject;
    }

    private sealed class FakeRepo(DailyLog[] records) : StubShramSafalRepository, IShramSafalRepository
    {
        public List<CostEntry> Saved { get; } = [];

        public override Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default)
            => Task.FromResult<Farm?>(Farm.Create(new FarmId(FarmGuid), "शेत", new UserId(Owner), Now));

        public override Task<bool> IsUserMemberOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
            => Task.FromResult(userId == Owner);

        public override Task<List<CostEntry>> GetCostEntriesForDuplicateCheck(
            FarmId farmId, Guid? plotId, string category, DateTime since, CancellationToken ct = default)
            => Task.FromResult(new List<CostEntry>());

        public override Task AddCostEntryAsync(CostEntry costEntry, CancellationToken ct = default)
        {
            Saved.Add(costEntry);
            return Task.CompletedTask;
        }

        Task<IReadOnlyList<DailyLog>> IShramSafalRepository.GetDailyLogsBySourceAiJobAsync(FarmId farmId, Guid aiJobId, CancellationToken ct)
            => Task.FromResult<IReadOnlyList<DailyLog>>(records.Where(l => l.FarmId == farmId && l.SourceAiJobId == aiJobId).ToList());
    }

    private sealed class OneJob(AiJob job) : NullAiJobRepository
    {
        public override Task<AiJob?> GetByIdAsync(Guid jobId, CancellationToken ct = default)
            => Task.FromResult<AiJob?>(jobId == job.Id ? job : null);
    }

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }

    private sealed class NewIds : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class NoAnalytics : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class Allow : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }
}
