// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot KPI sheet, section 4 item 6; audit gap G6) - every log.created
// event said trigger "manual", so the share of voice records read as about zero. The event now says how the record came to
// be, from what the SERVER itself can see; what it cannot see stays "unknown" (doctrine P4). It never carries his words.
using System.Text.Json;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Contracts.Sync.Payloads;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Tests.Analytics;
using ShramSafal.Domain.Tests.Common;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class LogCreatedTriggerTests
{
    private static readonly Guid UserGuid = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid FarmGuid = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid PlotGuid = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid CycleGuid = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly DateTime Now = new(2026, 12, 4, 9, 0, 0, DateTimeKind.Utc);

    private const string Words = "आज रामभाऊ आणि पाच मजुरांना दोन हजार रुपये दिले";

    [Fact]
    public async Task A_record_from_a_recording_the_server_transcribed_is_voice()
    {
        var job = Job();
        job.SetTranscriptResults(Words, null, null, null, null, null, "Sarvam", "saaras:v4");

        Assert.Equal("voice", await TriggerAsync(job, c => c with { SourceAiJobId = job.Id }));
    }

    [Fact]
    public async Task A_record_from_a_parse_that_carried_a_recordings_length_is_voice()
    {
        var job = Job();
        job.SetInputDurations(speechDurationMs: 4200, rawDurationMs: 6000);

        Assert.Equal("voice", await TriggerAsync(job, c => c with { SourceAiJobId = job.Id, AutoSavedFromVoice = true }));
    }

    [Fact]
    public async Task What_he_typed_to_be_sorted_is_text_even_when_the_phone_saved_it_by_itself()
    {
        var job = Job();
        job.RecordTypedInput(); // the server's note, made when the parse arrived as words

        // The phone marks a typed note saved by itself with the same autoSavedFromVoice flag as a recording.
        Assert.Equal("text", await TriggerAsync(job, c => c with { SourceAiJobId = job.Id, AutoSavedFromVoice = true }));
    }

    [Fact]
    public async Task A_typed_job_that_was_later_given_a_transcript_is_still_text()
    {
        // The one-time backfill worker copies fullTranscript into the transcript columns of typed jobs too.
        var job = Job();
        job.RecordTypedInput();
        job.SetTranscriptResults(Words, null, null, null, null, null, "Gemini", "gemini-2.5-flash");

        Assert.Equal("text", await TriggerAsync(job, c => c with { SourceAiJobId = job.Id }));
    }

    [Fact]
    public async Task A_backfilled_transcript_alone_does_not_make_a_record_voice()
    {
        var bare = Job(); // for example words typed before the server began noting typed input
        bare.SetTranscriptResults(Words, null, null, null, null, null, "Gemini", "gemini-2.5-flash");
        var withLength = Job();
        withLength.SetTranscriptResults(Words, null, null, null, null, null, "Gemini", "gemini-2.5-flash");
        withLength.SetInputDurations(speechDurationMs: 4200, rawDurationMs: 6000);

        Assert.Equal("unknown", await TriggerAsync(bare, c => c with { SourceAiJobId = bare.Id }));
        Assert.Equal("voice", await TriggerAsync(withLength, c => c with { SourceAiJobId = withLength.Id }));
    }

    [Fact]
    public async Task A_typed_parse_that_names_a_recording_but_no_length_is_not_guessed()
    {
        var job = Job();
        job.RecordTypedInput();

        Assert.Equal("unknown", await TriggerAsync(job, c => c with { SourceAiJobId = job.Id, VoiceClipId = Guid.NewGuid() }));
    }

    // spec: plr-d10 (test app register G34 / G39) - the phone sends a spoken note again as TEXT (it re-reads the words it
    // heard) and carries the recording's length with it. Typed words carry no length. The record is a voice record.
    [Fact]
    public async Task A_spoken_note_sent_again_as_text_is_voice()
    {
        var resent = Job();
        resent.RecordTypedInput();
        resent.SetInputDurations(speechDurationMs: null, rawDurationMs: 6000);

        Assert.Equal("voice", await TriggerAsync(resent, c => c with { SourceAiJobId = resent.Id }));
        Assert.Equal("voice", await TriggerAsync(resent, c => c with { SourceAiJobId = resent.Id, VoiceClipId = Guid.NewGuid() }));
    }

    [Fact]
    public async Task A_parse_job_that_shows_neither_a_recording_nor_typed_words_is_unknown()
    {
        var bare = Job(); // for example a parse stored before the server began noting typed input

        var phonesOwnNote = Job();
        phonesOwnNote.SetInputSessionMetadataJson("""{ "sessionId": "s-1" }""");

        Assert.Equal("unknown", await TriggerAsync(bare, c => c with { SourceAiJobId = bare.Id }));
        Assert.Equal("unknown", await TriggerAsync(phonesOwnNote, c => c with { SourceAiJobId = phonesOwnNote.Id }));
    }

    [Fact]
    public void The_servers_typed_note_never_replaces_what_the_phone_sent()
    {
        var job = Job();
        job.SetInputSessionMetadataJson("""{ "sessionId": "s-1" }""");

        job.RecordTypedInput();

        Assert.Equal("""{ "sessionId": "s-1" }""", job.InputSessionMetadataJson);
        Assert.False(job.WasTypedInput());
    }

    [Fact]
    public async Task A_day_he_entered_by_hand_is_manual()
    {
        Assert.Equal("manual", await TriggerAsync(null, c => c with { ManualDraft = Draft() }));
    }

    [Fact]
    public async Task A_record_that_says_nothing_about_where_it_came_from_is_unknown()
    {
        Assert.Equal("unknown", await TriggerAsync(null, c => c));
    }

    [Fact]
    public async Task A_voice_claim_the_server_cannot_check_is_unknown()
    {
        Assert.Equal("unknown", await TriggerAsync(null, c => c with { AutoSavedFromVoice = true }));
        Assert.Equal("unknown", await TriggerAsync(null, c => c with { VoiceClipId = Guid.NewGuid() }));
        Assert.Equal("unknown", await TriggerAsync(null, c => c with { VoiceClipId = Guid.NewGuid(), ManualDraft = Draft() }));
    }

    [Fact]
    public async Task A_parse_job_that_is_missing_foreign_or_not_a_voice_parse_is_unknown()
    {
        var foreign = Job(farmId: Guid.NewGuid());
        foreign.SetTranscriptResults(Words, null, null, null, null, null, "Sarvam", "saaras:v4");
        var receipt = Job(operation: AiOperationType.ReceiptToExpenseItems);

        Assert.Equal("unknown", await TriggerAsync(null, c => c with { SourceAiJobId = Guid.NewGuid() }));
        Assert.Equal("unknown", await TriggerAsync(foreign, c => c with { SourceAiJobId = foreign.Id }));
        Assert.Equal("unknown", await TriggerAsync(foreign, c => c with { SourceAiJobId = foreign.Id, ManualDraft = Draft() }));
        Assert.Equal("unknown", await TriggerAsync(receipt, c => c with { SourceAiJobId = receipt.Id }));
    }

    [Fact]
    public async Task The_event_carries_no_words_names_or_money()
    {
        var job = Job();
        job.SetTranscriptResults(Words, null, null, null, null, null, "Sarvam", "saaras:v4");

        var created = await CreatedAsync(job, c => c with { SourceAiJobId = job.Id, ManualDraft = Draft() });

        using var props = JsonDocument.Parse(created.PropsJson);
        Assert.Equal(
            new[] { "complianceOutcome", "cropCycleId", "deltaDaysVsSchedule", "logId", "matchedTaskId", "plotId", "scheduleSubscriptionId", "scope" },
            props.RootElement.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal).ToArray());
        Assert.DoesNotContain("रामभाऊ", created.PropsJson + created.Trigger, StringComparison.Ordinal);
        Assert.True(created.Trigger.Length <= 24); // the width of analytics.events.trigger
    }

    // ------------------------------------------------------------------ helpers

    private static ManualDraftItem Draft() => new(
        Labour: [(object)JsonDocument.Parse("""{ "id": "lb-0", "type": "HIRED", "count": 5, "rate": 400, "workerNames": ["रामभाऊ"] }""").RootElement.Clone()]);

    private static AiJob Job(Guid? farmId = null, AiOperationType operation = AiOperationType.VoiceToStructuredLog) => AiJob.Create(
        Guid.NewGuid(),
        Guid.NewGuid().ToString("N"),
        operation,
        UserGuid,
        farmId ?? FarmGuid,
        inputContentHash: null,
        rawInputRef: null,
        provenance: new Provenance(Source.Voice, "sarvam-105b", "v1", new string('a', 64), "1.0.0"));

    private static async Task<string> TriggerAsync(AiJob? job, Func<CreateDailyLogCommand, CreateDailyLogCommand> shape) =>
        (await CreatedAsync(job, shape)).Trigger;

    private static async Task<AnalyticsEvent> CreatedAsync(AiJob? job, Func<CreateDailyLogCommand, CreateDailyLogCommand> shape)
    {
        var repo = new InMemoryShramSafalRepository();
        repo.AddFarm(Farm.Create(FarmGuid, "Test Farm", UserGuid, Now));
        repo.AddPlot(Plot.Create(PlotGuid, FarmGuid, "Plot A", 1.0m, Now));
        repo.AddCropCycle(CropCycle.Create(CycleGuid, new FarmId(FarmGuid), PlotGuid, "Grapes", "Vegetative", new DateOnly(2026, 10, 1), null, Now));
        repo.SetMembership(FarmGuid, UserGuid, AppRole.PrimaryOwner);
        var analytics = new CapturingAnalyticsWriter();
        var handler = new CreateDailyLogHandler(
            repo,
            new NewIds(),
            new At(),
            new AllowAll(),
            analytics,
            new OneJob(job),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<CreateDailyLogHandler>.Instance,
            new LedgerDerivationService(repo),
            new NullDailyRichnessDerivationService());
        var command = new CreateDailyLogCommand(
            FarmId: FarmGuid,
            PlotId: PlotGuid,
            CropCycleId: CycleGuid,
            RequestedByUserId: UserGuid,
            OperatorUserId: UserGuid,
            LogDate: new DateOnly(2026, 12, 4),
            Location: null,
            DeviceId: "device-1",
            ClientRequestId: Guid.NewGuid().ToString("N"),
            ActorRole: "primaryowner");

        var result = await handler.HandleAsync(shape(command));

        Assert.True(result.IsSuccess, result.IsSuccess ? null : result.Error.Description);
        return Assert.Single(analytics.Events, e => e.EventType == AnalyticsEventType.LogCreated);
    }

    private sealed class OneJob(AiJob? job) : NullAiJobRepository
    {
        public override Task<AiJob?> GetByIdAsync(Guid jobId, CancellationToken ct = default) =>
            Task.FromResult(job is not null && job.Id == jobId ? job : null);
    }

    private sealed class At : IClock
    {
        public DateTime UtcNow => Now;
    }

    private sealed class NewIds : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }
}
