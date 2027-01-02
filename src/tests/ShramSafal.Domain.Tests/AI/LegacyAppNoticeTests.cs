// spec: r18-build-plan-2026-12-31 (Task S3.1, P11 - old apps keep working)
//
// Play 1.0.17 sends X-App-Version 0.9.0 on its axios calls and no header at all on its fetch calls, and it cannot show a privacy notice
// to a person who is already signed in. So a person with no acceptance on record keeps today's live behaviour on such a phone (Sarvam
// hears him, never OpenAI), while every caller that reports a real version is refused as R17 made it. The photo path is not touched.
// Fakes only: no real call, no network, no database.
using System.Text;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.Auth;
using ShramSafal.Infrastructure.Persistence;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class LegacyAppNoticeTests
{
    private const string R17VoiceWords =
        "Nothing was sent to any AI service: this account has not accepted the privacy notice. Accept it on the phone and send again.";

    private const string R17StreamWords =
        "Nothing was sent to any AI service: this account has not accepted the privacy notice. Accept it on the phone and try again.";

    private static VsProvider Luna() => new(AiProviderType.OpenAI, takesVoice: false, answer: null, structuresText: true);

    private static VsRig Rig(VsProvider luna, IOpenAiNoticeGate notice) =>
        VsRig.Create(structurer: new VoiceStructurerOptions { Provider = "OpenAI", Fallback = "Gemini,Sarvam" }, openAi: luna, openAiNotice: notice);

    private static Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> Speak(
        VsRig rig, string key, string clientAppVersion, string mime = "audio/webm") =>
        rig.Orchestrator.ParseVoiceTwoStageAsync(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new MemoryStream(Encoding.UTF8.GetBytes("आज दोन तास पाणी दिलं.")),
            mime,
            new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), null, null, null),
            key,
            clientAppVersion: clientAppVersion,
            ct: CancellationToken.None);

    [Theory]
    [InlineData(null, true)]
    [InlineData("", true)]
    [InlineData("  ", true)]
    [InlineData("0.9.0", true)]
    [InlineData(" 0.9.0 ", true)]
    [InlineData("1.0.18", false)]
    [InlineData("0.9.1", false)]
    [InlineData("unknown", false)]
    public void IsLegacy_is_no_header_or_the_1_0_17_version(string? version, bool legacy) =>
        Assert.Equal(legacy, LegacyApp.IsLegacy(version));

    [Theory]
    [InlineData("unknown", true)]
    [InlineData(null, true)]
    [InlineData("0.9.0", true)]
    [InlineData("1.0.18", false)]
    public void The_voice_parse_path_also_counts_its_unknown_stand_in(string? version, bool legacy) =>
        Assert.Equal(legacy, LegacyApp.IsLegacyOrUnknown(version));

    [Theory]
    [InlineData("audio/webm")] // spoken: Sarvam hears it
    [InlineData("text/plain")] // typed: Sarvam or Gemini sorts it
    public async Task Legacy_0_9_0_without_acceptance_is_served(string mime)
    {
        var luna = Luna();
        var notice = Notice.NoNoticeAtAll;
        var rig = Rig(luna, notice);

        var (result, _, providerUsed, _) = await Speak(rig, $"legacy-090-{mime}", "0.9.0", mime);

        Assert.True(result.Success, result.Error);
        Assert.NotEqual(AiProviderType.OpenAI, providerUsed);
        Assert.Empty(luna.Calls); // his notice names no OpenAI, so OpenAI never hears him
        if (mime == "audio/webm")
        {
            Assert.Equal(1, rig.Transcriber!.Calls);
        }
    }

    [Theory]
    [InlineData("unknown")] // what the voice-parse endpoint passes for a missing header
    [InlineData("")]
    public async Task Voice_parse_without_header_without_acceptance_is_served(string clientAppVersion)
    {
        var luna = Luna();
        var rig = Rig(luna, Notice.NoNoticeAtAll);

        var (result, _, _, _) = await Speak(rig, $"legacy-noheader-{clientAppVersion}", clientAppVersion);

        Assert.True(result.Success, result.Error);
        Assert.Equal(1, rig.Transcriber!.Calls);
        Assert.Empty(luna.Calls);
    }

    [Theory]
    [InlineData("1.0.18", "audio/webm")]
    [InlineData("1.0.18", "text/plain")]
    [InlineData("1.0.19", "audio/webm")]
    public async Task Real_version_without_acceptance_is_refused_with_the_R17_words(string clientAppVersion, string mime)
    {
        var luna = Luna();
        var rig = Rig(luna, Notice.NoNoticeAtAll);

        var (result, jobId, _, _) = await Speak(rig, $"real-{clientAppVersion}-{mime}", clientAppVersion, mime);

        Assert.False(result.Success);
        Assert.Equal(R17VoiceWords, result.Error);
        Assert.Equal(AiOrchestrator.NoNoticeRefusal, result.Error);
        Assert.Equal(0, rig.Transcriber!.Calls);
        Assert.Empty(rig.Sarvam.Calls);
        Assert.Empty(rig.Gemini.Calls);
        Assert.Empty(luna.Calls);
        Assert.Equal(0, rig.Blob.PutCalls);
        Assert.Equal(AiJobStatus.Failed, (await rig.JobAsync(jobId)).Status);
    }

    [Theory]
    [InlineData("1.0.18")]
    [InlineData("0.9.0")]
    [InlineData("unknown")]
    public async Task Any_version_with_acceptance_is_served(string clientAppVersion)
    {
        var rig = Rig(Luna(), Notice.NotAccepted); // an older notice on record: any AI but OpenAI

        var (result, _, _, _) = await Speak(rig, $"accepted-{clientAppVersion}", clientAppVersion);

        Assert.True(result.Success, result.Error);
        Assert.Equal(1, rig.Transcriber!.Calls);
    }

    [Fact]
    public async Task Legacy_with_no_consent_check_wired_is_still_refused()
    {
        var sarvam = new VsProvider(AiProviderType.Sarvam);
        var gemini = new VsProvider(AiProviderType.Gemini, structuresText: true);
        var transcriber = new VsTranscriber();
        var orchestrator = new AiOrchestrator(
            [sarvam, gemini],
            [transcriber],
            new VsJobs(VsConfig.SarvamSarvam()),
            new AiCircuitBreakerRegistry(),
            new AiFailureClassifier(),
            new AiAttemptCostEstimator(),
            new AiPromptBuilder(),
            new VsBlobStore(),
            new RecordingShramSafalRepository(),
            NullLogger<AiOrchestrator>.Instance);

        var (result, _, _, _) = await orchestrator.ParseVoiceTwoStageAsync(
            Guid.NewGuid(), Guid.NewGuid(), new MemoryStream([1, 2, 3]), "audio/webm",
            new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), null, null, null), "legacy-no-gate",
            clientAppVersion: "0.9.0", ct: CancellationToken.None);

        Assert.False(result.Success);
        Assert.Equal(AiOrchestrator.NoNoticeRefusal, result.Error);
        Assert.Equal(0, transcriber.Calls);
        Assert.Empty(sarvam.Calls);
    }

    [Fact]
    public async Task Photo_path_unchanged()
    {
        // A photo carries no version: a person with no notice on record is read by nobody, whatever phone sent it.
        var rig = Rig(Luna(), Notice.NoNoticeAtAll);

        var (result, _, _, _) = await rig.Orchestrator.ExtractReceiptWithFallbackAsync(
            Guid.NewGuid(), Guid.NewGuid(), new MemoryStream([9, 9, 9]), "image/jpeg", "read this bill", "legacy-photo", ct: CancellationToken.None);

        Assert.False(result.Success);
        Assert.Equal(AiOrchestrator.NoPhotoReaderRefusal, result.Error);
        Assert.Equal(0, rig.Blob.PutCalls);
    }

    // ── the stream routes (/ai/transcribe-stream, /ai/live-words, /ai/answer-words): the real check, stand-ins around it ──

    private sealed class OpenScope : ICallerFarmTenantScope
    {
        public Task<Result> EstablishForCallerAsync(Guid farmId, Guid userId, CancellationToken ct = default) => Task.FromResult(Result.Success());
    }

    private sealed class Policy(bool allowed) : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default) =>
            Task.FromResult(allowed
                ? new EntitlementDecision(true, EntitlementReason.Allowed, null)
                : new EntitlementDecision(false, EntitlementReason.SubscriptionExpired, null));
    }

    private static Task<Error?> StreamAsync(IOpenAiNoticeGate notice, string? appVersion, bool entitled = true)
    {
        // A non-relational provider: the check opens no transaction of its own, and the stand-in scope never reads the database.
        var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>().UseInMemoryDatabase($"legacy-{Guid.NewGuid():N}").Options);
        var check = new AiStreamEntitlementCheck(db, new OpenScope(), new Policy(entitled), notice, NullLogger<AiStreamEntitlementCheck>.Instance);
        return check.CheckVoiceAsync(Guid.NewGuid(), Guid.NewGuid(), appVersion);
    }

    [Theory]
    [InlineData(null)]    // 1.0.17 sends no header on fetch
    [InlineData("")]
    [InlineData("0.9.0")] // and 0.9.0 on axios
    public async Task Stream_without_header_without_acceptance_is_served(string? appVersion) =>
        Assert.Null(await StreamAsync(Notice.NoNoticeAtAll, appVersion));

    [Theory]
    [InlineData("1.0.18")]
    [InlineData("unknown")] // a stream route passes the header as sent: only no header or 0.9.0 is an old phone there
    public async Task Stream_real_version_without_acceptance_is_refused_with_the_R17_words(string appVersion)
    {
        var refusal = await StreamAsync(Notice.NoNoticeAtAll, appVersion);

        Assert.NotNull(refusal);
        Assert.Equal("ShramSafal.Forbidden", refusal!.Code);
        Assert.Equal(R17StreamWords, refusal.Description);
        Assert.Same(AiStreamEntitlementCheck.NoNoticeRefusal, refusal);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("0.9.0")]
    [InlineData("1.0.18")]
    public async Task Stream_any_version_with_acceptance_is_served(string? appVersion) =>
        Assert.Null(await StreamAsync(Notice.NotAccepted, appVersion));

    [Fact]
    public async Task Stream_legacy_never_skips_the_trial_gate()
    {
        var refusal = await StreamAsync(Notice.NoNoticeAtAll, appVersion: null, entitled: false);

        Assert.NotNull(refusal);
        Assert.Equal("entitlement.subscriptionexpired", refusal!.Code);
    }
}
