// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "Integrate OpenAI ... build this integration into
// test app"; OpenAI first, Gemini the backup, Sarvam third; OpenAI gets the words only; bill photos are tested on OpenAI).
//
// Two promises of the new privacy notice are held here: OpenAI receives nothing about a farmer who has not accepted a
// notice that names it, and its sorting call carries his words and the date, never the farm's details.
// Fakes and a stub wire only: no real call, no network, no database.
using System.Collections.Concurrent;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Consent;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

/// <summary>
/// A consent answer for tests: whether this farmer accepted a notice that names OpenAI, and who was asked about.
/// <paramref name="anyNotice"/> (R17 review item 8): whether he accepted ANY notice at all - an older one names speech processing
/// but not OpenAI, so <see cref="NotAccepted"/> still lets Sarvam and Gemini work; <see cref="NoNoticeAtAll"/> lets nothing work.
/// </summary>
/// <paramref name="geminiReadsPhotos"/> (2 Jan 2027): whether that notice says Gemini reads a bill photo when OpenAI cannot.
internal sealed class Notice(bool accepted, bool? forSathi = null, bool anyNotice = true, bool? geminiReadsPhotos = null) : IOpenAiNoticeGate
{
    public ConcurrentQueue<Guid> Asked { get; } = new();

    /// <summary>Everyone asked about by <see cref="AllowsAnyAiAsync"/> (kept apart so the OpenAI tests count only their own question).</summary>
    public ConcurrentQueue<Guid> AskedAboutAnyAi { get; } = new();

    public static Notice Accepted => new(true);

    public static Notice NotAccepted => new(false);

    /// <summary>No privacy notice on record for him at all.</summary>
    public static Notice NoNoticeAtAll => new(false, anyNotice: false);

    public Task<bool> AllowsAnyAiAsync(Guid userId, CancellationToken ct)
    {
        AskedAboutAnyAi.Enqueue(userId);
        return Task.FromResult(anyNotice);
    }

    public Task<bool> AllowsOpenAiAsync(Guid userId, CancellationToken ct)
    {
        Asked.Enqueue(userId);
        return Task.FromResult(accepted);
    }

    public Task<bool> AllowsOpenAiForSathiAsync(Guid userId, CancellationToken ct)
    {
        Asked.Enqueue(userId);
        return Task.FromResult(forSathi ?? accepted);
    }

    public Task<bool> AllowsGeminiForPhotosAsync(Guid userId, CancellationToken ct) =>
        Task.FromResult(geminiReadsPhotos ?? accepted);
}

public sealed class OpenAiPilotTests
{
    private const string PlotName = "ZQ-PLOT-NAME";
    private const string CropName = "ZQ-CROP-NAME";
    private const string MotorName = "ZQ-MOTOR-NAME";

    private static VoiceStructurerOptions Order() => new() { Provider = "OpenAI", Fallback = "Gemini,Sarvam" };

    private static VsProvider Luna(Func<VsCall, CancellationToken, Task<VoiceParseCanonicalResult>>? answer = null) =>
        new(AiProviderType.OpenAI, takesVoice: false, answer, structuresText: true);

    private static Task<VoiceParseCanonicalResult> Fails(string error) => Task.FromResult(VsProvider.Failed(error));

    private static VoiceParseContext FarmContext() => new(
        [new CropInfo("crop-1", CropName, [new PlotInfo("plot-1", PlotName, null, null)])],
        new FarmerProfileInfo([new MotorInfo("motor-1", MotorName, 5, null)], [], [], null),
        null,
        null,
        null);

    // R18 S3.1: these tests speak from a phone that reports its real version (1.0.18 or later), the one R17's notice rule is about.
    // A Play 1.0.17 phone (no header, or 0.9.0) with no notice on record is served as before: LegacyAppNoticeTests.
    private static Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> Speak(
        VsRig rig, string key, VoiceParseContext context, Guid? userId = null, string mime = "audio/webm") =>
        rig.Orchestrator.ParseVoiceTwoStageAsync(
            userId ?? Guid.NewGuid(),
            Guid.NewGuid(),
            new MemoryStream(Encoding.UTF8.GetBytes("आज दोन तास पाणी दिलं.")),
            mime,
            context,
            key,
            clientAppVersion: "1.0.18",
            ct: CancellationToken.None);

    [Fact]
    public async Task WhenOpenAiFails_GeminiSortsNext_AndSarvamIsNotAsked()
    {
        var luna = Luna((_, _) => Fails("OpenAI call failed with status 429."));
        var rig = VsRig.Create(structurer: Order(), openAi: luna, openAiNotice: Notice.Accepted);

        var (result, _, providerUsed, fallbackUsed) = await Speak(rig, "chain-1", FarmContext());

        Assert.True(result.Success, result.Error);
        Assert.Equal(AiProviderType.Gemini, providerUsed);
        Assert.True(fallbackUsed);
        Assert.Single(rig.Gemini.Calls);
        Assert.Empty(rig.Sarvam.Calls);
    }

    [Fact]
    public async Task WhenOpenAiAndGeminiBothFail_SarvamSortsThird()
    {
        var luna = Luna((_, _) => Fails("OpenAI call failed with status 500."));
        var gemini = new VsProvider(
            AiProviderType.Gemini, takesVoice: false, (_, _) => Fails("Gemini call failed with status 402."), structuresText: true);
        var rig = VsRig.Create(structurer: Order(), openAi: luna, gemini: gemini, openAiNotice: Notice.Accepted);

        var (result, _, providerUsed, fallbackUsed) = await Speak(rig, "chain-2", FarmContext());

        Assert.True(result.Success, result.Error);
        Assert.Equal(AiProviderType.Sarvam, providerUsed);
        Assert.True(fallbackUsed);
        Assert.Single(gemini.Calls);
        Assert.Single(rig.Sarvam.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(null)] // no consent check wired at all
    public async Task AFarmerWhoHasNotAcceptedTheNewNotice_NeverReachesOpenAi(bool? gate)
    {
        var luna = Luna();
        var rig = VsRig.Create(structurer: Order(), openAi: luna, openAiNotice: gate is null ? null : Notice.NotAccepted);

        var (result, _, providerUsed, fallbackUsed) = await Speak(rig, $"consent-{gate}", FarmContext());

        Assert.True(result.Success, result.Error);
        Assert.Empty(luna.Calls);
        Assert.Equal(AiProviderType.Gemini, providerUsed);
        // Gemini was the first one tried for him: nothing "fell back".
        Assert.False(fallbackUsed);
    }

    [Fact]
    public async Task TheConsentCheck_IsAskedAboutTheFarmerWhoSpoke()
    {
        var notice = Notice.Accepted;
        var rig = VsRig.Create(structurer: Order(), openAi: Luna(), openAiNotice: notice);
        var farmer = Guid.NewGuid();

        await Speak(rig, "consent-who", FarmContext(), farmer);

        Assert.Equal(farmer, Assert.Single(notice.Asked));
    }

    [Theory]
    [InlineData("audio/webm")] // spoken: the words Sarvam heard
    [InlineData("text/plain")] // typed
    public async Task OpenAiGetsNoFarmDetails_AndTheBackupStillGetsThem(string mime)
    {
        var luna = Luna((_, _) => Fails("OpenAI call failed with status 429."));
        var rig = VsRig.Create(structurer: Order(), openAi: luna, openAiNotice: Notice.Accepted);

        await Speak(rig, $"words-only-{mime}", FarmContext(), mime: mime);

        var toOpenAi = Assert.Single(luna.Calls).Prompt;
        Assert.DoesNotContain(PlotName, toOpenAi, StringComparison.Ordinal);
        Assert.DoesNotContain(CropName, toOpenAi, StringComparison.Ordinal);
        Assert.DoesNotContain(MotorName, toOpenAi, StringComparison.Ordinal);

        var toGemini = Assert.Single(rig.Gemini.Calls).Prompt;
        Assert.Contains(PlotName, toGemini, StringComparison.Ordinal);
        Assert.Contains(MotorName, toGemini, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ACorrection_CarriesHisEarlierRecord_SoItDoesNotGoToOpenAi()
    {
        var luna = Luna();
        var rig = VsRig.Create(structurer: Order(), openAi: luna, openAiNotice: Notice.Accepted);
        var earlier = JsonDocument.Parse("""{"irrigation":[{"method":"Drip","durationHours":2}]}""").RootElement.Clone();
        var correction = FarmContext() with { CorrectionOf = earlier };

        var (result, _, providerUsed, _) = await Speak(rig, "correction-1", correction);

        Assert.True(result.Success, result.Error);
        Assert.Empty(luna.Calls);
        Assert.Equal(AiProviderType.Gemini, providerUsed);
    }

    [Fact]
    public async Task APathThatOnlyHasAFinishedPrompt_DoesNotUseOpenAi()
    {
        // The finished prompt may already hold farm details, so there is nothing safe to hand OpenAI.
        var luna = Luna();
        var rig = VsRig.Create(structurer: Order(), openAi: luna, openAiNotice: Notice.Accepted);

        var (result, _, providerUsed, _) = await rig.Orchestrator.ParseVoiceWithFallbackAsync(
            Guid.NewGuid(), Guid.NewGuid(), new MemoryStream(Encoding.UTF8.GetBytes("आज पाणी दिलं")), "text/plain",
            $"a prompt that names {PlotName}", "prompt-only", ct: CancellationToken.None);

        Assert.True(result.Success, result.Error);
        Assert.Empty(luna.Calls);
        Assert.Equal(AiProviderType.Gemini, providerUsed);
    }

    // ── bill and sale-slip photos ────────────────────────────────────────────────────────────────────────

    /// <summary>Every appsettings file (founder, 2 Jan 2027): OpenAI reads bills and sale slips, Gemini when OpenAI cannot.</summary>
    private static DocumentReaderOptions PhotoOrder() => new() { Provider = "OpenAI", Fallback = "Gemini" };

    private sealed class DocProvider(AiProviderType type, ReceiptExtractCanonicalResult? answer = null) : IAiProvider
    {
        public AiProviderType ProviderType => type;

        public int Reads { get; private set; }

        public bool CanHandle(AiOperationType operation) => operation != AiOperationType.VoiceToStructuredLog;

        public bool CanReadImage(string mimeType) => type != AiProviderType.OpenAI || OpenAiAiProvider.ReadsImageType(mimeType);

        public Task<bool> HealthCheckAsync(CancellationToken ct = default) => Task.FromResult(true);

        public Task<VoiceParseCanonicalResult> ParseVoiceAsync(
            Stream audioStream, string mimeType, string languageHint, string systemPrompt, CancellationToken ct = default) =>
            throw new NotSupportedException();

        public Task<ReceiptExtractCanonicalResult> ExtractReceiptAsync(
            Stream imageStream, string mimeType, string systemPrompt, CancellationToken ct = default) => Read();

        public Task<ReceiptExtractCanonicalResult> ExtractPattiAsync(
            Stream imageStream, string mimeType, string systemPrompt, CancellationToken ct = default) => Read();

        private Task<ReceiptExtractCanonicalResult> Read()
        {
            Reads++;
            return Task.FromResult(answer ?? new ReceiptExtractCanonicalResult
            {
                Success = true,
                NormalizedJson = """{"grandTotal":500,"confidence":0.9}""",
                OverallConfidence = 0.9m,
            });
        }
    }

    private static (AiOrchestrator Orchestrator, DocProvider OpenAi, DocProvider Gemini) Photos(
        DocumentReaderOptions? setting, IOpenAiNoticeGate? notice, ReceiptExtractCanonicalResult? openAiAnswer = null)
    {
        var openAi = new DocProvider(AiProviderType.OpenAI, openAiAnswer);
        var gemini = new DocProvider(AiProviderType.Gemini);
        var orchestrator = new AiOrchestrator(
            [openAi, gemini], // OpenAI registered first on purpose: order must come from the setting, never from registration
            [],
            new VsJobs(VsConfig.SarvamSarvam()),
            new AiCircuitBreakerRegistry(),
            new AiFailureClassifier(),
            new AiAttemptCostEstimator(),
            new AiPromptBuilder(),
            new VsBlobStore(),
            new RecordingShramSafalRepository(),
            NullLogger<AiOrchestrator>.Instance,
            documentOptions: setting is null ? null : Options.Create(setting),
            openAiNotice: notice);
        return (orchestrator, openAi, gemini);
    }

    private static Task<(ReceiptExtractCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> Bill(
        AiOrchestrator orchestrator, string key, string mime = "image/jpeg") =>
        orchestrator.ExtractReceiptWithFallbackAsync(
            Guid.NewGuid(), Guid.NewGuid(), new MemoryStream([9, 9, 9]), mime, "read this bill", key, ct: CancellationToken.None);

    [Fact]
    public async Task ABillPhoto_IsReadByOpenAiFirst()
    {
        var (orchestrator, openAi, gemini) = Photos(PhotoOrder(), Notice.Accepted);

        var (result, _, providerUsed, fallbackUsed) = await Bill(orchestrator, "bill-1");

        Assert.True(result.Success, result.Error);
        Assert.Equal(AiProviderType.OpenAI, providerUsed);
        Assert.False(fallbackUsed);
        Assert.Equal(1, openAi.Reads);
        Assert.Equal(0, gemini.Reads);
    }

    [Fact]
    public async Task ASaleSlip_FollowsTheSameOrder()
    {
        var (orchestrator, openAi, _) = Photos(PhotoOrder(), Notice.Accepted);

        var (_, _, providerUsed, _) = await orchestrator.ExtractPattiWithFallbackAsync(
            Guid.NewGuid(), Guid.NewGuid(), new MemoryStream([9]), "image/png", "read this slip", "patti-1", ct: CancellationToken.None);

        Assert.Equal(AiProviderType.OpenAI, providerUsed);
        Assert.Equal(1, openAi.Reads);
    }

    [Fact]
    public async Task WhenOpenAiCannotReadTheBill_GeminiDoes()
    {
        var failed = new ReceiptExtractCanonicalResult { Success = false, Error = "OpenAI call failed with status 429." };
        var (orchestrator, openAi, gemini) = Photos(PhotoOrder(), Notice.Accepted, failed);

        var (result, _, providerUsed, fallbackUsed) = await Bill(orchestrator, "bill-2");

        Assert.True(result.Success, result.Error);
        Assert.Equal(AiProviderType.Gemini, providerUsed);
        Assert.True(fallbackUsed);
        Assert.Equal(1, gemini.Reads);
        Assert.True(openAi.Reads >= 1);
    }

    [Fact]
    public async Task ASaleSlip_OpenAiCannotRead_IsReadByGeminiToo()
    {
        var failed = new ReceiptExtractCanonicalResult { Success = false, Error = "OpenAI call failed with status 503." };
        var (orchestrator, _, gemini) = Photos(PhotoOrder(), Notice.Accepted, failed);

        var (result, _, providerUsed, fallbackUsed) = await orchestrator.ExtractPattiWithFallbackAsync(
            Guid.NewGuid(), Guid.NewGuid(), new MemoryStream([9]), "image/png", "read this slip", "patti-2", ct: CancellationToken.None);

        Assert.True(result.Success, result.Error);
        Assert.Equal(AiProviderType.Gemini, providerUsed);
        Assert.True(fallbackUsed);
        Assert.Equal(1, gemini.Reads);
    }

    [Fact]
    public async Task ANoticeThatDoesNotSayGeminiReadsPhotos_KeepsThePhotoFromGemini_EvenWhenOpenAiFails()
    {
        var failed = new ReceiptExtractCanonicalResult { Success = false, Error = "OpenAI call failed with status 429." };
        var (orchestrator, openAi, gemini) = Photos(PhotoOrder(), new Notice(accepted: true, geminiReadsPhotos: false), failed);

        var (result, _, providerUsed, _) = await Bill(orchestrator, "bill-notice-without-gemini");

        Assert.False(result.Success);
        Assert.Equal(AiProviderType.OpenAI, providerUsed);
        Assert.True(openAi.Reads >= 1);
        Assert.Equal(0, gemini.Reads);
    }

    [Fact]
    public async Task WithNoPhotoSetting_NothingChanges_OpenAiNeverReadsAPhoto()
    {
        var (orchestrator, openAi, gemini) = Photos(null, Notice.Accepted);

        var (_, _, providerUsed, _) = await Bill(orchestrator, "bill-3");

        Assert.Equal(AiProviderType.Gemini, providerUsed);
        Assert.Equal(0, openAi.Reads);
        Assert.Equal(1, gemini.Reads);
    }

    [Fact]
    public async Task APhotoTypeOpenAiCannotOpen_GoesToGemini()
    {
        var (orchestrator, openAi, _) = Photos(PhotoOrder(), Notice.Accepted);

        var (_, _, providerUsed, _) = await Bill(orchestrator, "bill-4", "image/heic");

        Assert.Equal(AiProviderType.Gemini, providerUsed);
        Assert.Equal(0, openAi.Reads);
    }

    // ── R17 release review item 8: no AI service without a notice; photos only by the readers the settings name ──

    /// <summary>The off switch: <c>Ai__Documents__Fallback=None</c> leaves OpenAI as the only photo reader.</summary>
    private static DocumentReaderOptions OpenAiOnly() => new() { Provider = "OpenAI", Fallback = "None" };

    [Fact]
    public async Task R17_A_bill_photo_of_a_farmer_whose_notice_does_not_name_OpenAI_is_refused_and_Gemini_never_reads_it()
    {
        // The Play Store phone (1.0.17) says Google gets the words, never the photo: nobody reads his photo.
        var (orchestrator, openAi, gemini) = Photos(PhotoOrder(), Notice.NotAccepted);

        var (result, _, providerUsed, fallbackUsed) = await Bill(orchestrator, "r17-bill-older-notice");

        Assert.False(result.Success);
        Assert.Equal(AiOrchestrator.NoPhotoReaderRefusal, result.Error);
        Assert.StartsWith("This photo was not read and was sent to no AI service", result.Error);
        Assert.Equal(AiProviderType.OpenAI, providerUsed);
        Assert.False(fallbackUsed);
        Assert.Equal(0, openAi.Reads);
        Assert.Equal(0, gemini.Reads);
    }

    [Fact]
    public async Task R17_A_sale_slip_follows_the_same_rule()
    {
        var (orchestrator, openAi, gemini) = Photos(PhotoOrder(), Notice.NotAccepted);

        var (result, _, _, _) = await orchestrator.ExtractPattiWithFallbackAsync(
            Guid.NewGuid(), Guid.NewGuid(), new MemoryStream([9]), "image/png", "read this slip", "r17-patti", ct: CancellationToken.None);

        Assert.False(result.Success);
        Assert.Equal(AiOrchestrator.NoPhotoReaderRefusal, result.Error);
        Assert.Equal(0, openAi.Reads);
        Assert.Equal(0, gemini.Reads);
    }

    [Fact]
    public async Task With_Gemini_switched_off_a_photo_type_OpenAI_cannot_open_is_refused()
    {
        var (orchestrator, openAi, gemini) = Photos(OpenAiOnly(), Notice.Accepted);

        var (result, _, _, _) = await Bill(orchestrator, "r17-bill-heic", "image/heic");

        Assert.False(result.Success);
        Assert.Equal(AiOrchestrator.NoPhotoReaderRefusal, result.Error);
        Assert.Equal(0, openAi.Reads);
        Assert.Equal(0, gemini.Reads);
    }

    [Fact]
    public async Task With_Gemini_switched_off_the_bill_is_read_by_OpenAI_alone()
    {
        var failed = new ReceiptExtractCanonicalResult { Success = false, Error = "OpenAI call failed with status 429." };
        var (orchestrator, openAi, gemini) = Photos(OpenAiOnly(), Notice.Accepted, failed);

        var (result, _, providerUsed, _) = await Bill(orchestrator, "r17-bill-openai-fails");

        Assert.False(result.Success);
        Assert.Equal(AiProviderType.OpenAI, providerUsed);
        Assert.True(openAi.Reads >= 1);
        Assert.Equal(0, gemini.Reads);
    }

    [Theory]
    [InlineData(true)]  // no privacy notice on record
    [InlineData(false)] // no consent check wired at all: fail closed
    public async Task R17_A_photo_of_a_farmer_with_no_notice_is_read_by_nobody_even_where_Gemini_is_named(bool gateWired)
    {
        var (orchestrator, openAi, gemini) = Photos(PhotoOrder(), gateWired ? Notice.NoNoticeAtAll : null);

        var (result, _, _, _) = await Bill(orchestrator, $"r17-bill-no-notice-{gateWired}");

        Assert.False(result.Success);
        Assert.Equal(AiOrchestrator.NoPhotoReaderRefusal, result.Error);
        Assert.Equal(0, openAi.Reads);
        Assert.Equal(0, gemini.Reads);
    }

    [Theory]
    [InlineData("audio/webm")] // spoken: Sarvam would hear it
    [InlineData("text/plain")] // typed: Sarvam or Gemini would sort it
    public async Task R17_Words_of_a_farmer_with_no_notice_reach_no_AI_service_and_are_not_stored(string mime)
    {
        var notice = Notice.NoNoticeAtAll;
        var luna = Luna();
        var rig = VsRig.Create(structurer: Order(), openAi: luna, openAiNotice: notice);
        var farmer = Guid.NewGuid();

        var (result, jobId, _, fallbackUsed) = await Speak(rig, $"r17-no-notice-{mime}", FarmContext(), farmer, mime);

        Assert.False(result.Success);
        Assert.Equal(AiOrchestrator.NoNoticeRefusal, result.Error);
        Assert.StartsWith("Nothing was sent to any AI service", result.Error);
        Assert.False(fallbackUsed);
        Assert.Equal(0, rig.Transcriber!.Calls);
        Assert.Empty(rig.Sarvam.Calls);
        Assert.Empty(rig.Gemini.Calls);
        Assert.Empty(luna.Calls);
        Assert.Equal(0, rig.Blob.PutCalls);
        Assert.Equal(farmer, Assert.Single(notice.AskedAboutAnyAi));
        Assert.Equal(AiJobStatus.Failed, (await rig.JobAsync(jobId)).Status);
    }

    [Fact]
    public async Task R17_With_no_consent_check_wired_no_words_reach_any_AI_service()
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
            Guid.NewGuid(), Guid.NewGuid(), new MemoryStream([1, 2, 3]), "audio/webm", FarmContext(), "r17-no-gate", ct: CancellationToken.None);

        Assert.False(result.Success);
        Assert.Equal(AiOrchestrator.NoNoticeRefusal, result.Error);
        Assert.Equal(0, transcriber.Calls);
        Assert.Empty(sarvam.Calls);
        Assert.Empty(gemini.Calls);
    }

    [Fact]
    public async Task R17_A_farmer_who_accepted_an_older_notice_is_still_heard_by_Sarvam()
    {
        var rig = VsRig.Create(structurer: Order(), openAi: Luna(), openAiNotice: Notice.NotAccepted);

        var (result, _, providerUsed, _) = await Speak(rig, "r17-older-notice", FarmContext());

        Assert.True(result.Success, result.Error);
        Assert.Equal(1, rig.Transcriber!.Calls);
        Assert.NotEqual(AiProviderType.OpenAI, providerUsed);
    }

    // ── the OpenAI connection itself, on a stub wire ─────────────────────────────────────────────────────

    private static OpenAiAiProvider Provider(string apiKey, ConcurrentQueue<string> sent, string answerText)
    {
        var handler = new StubHttpMessageHandler(request =>
        {
            sent.Enqueue(request.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
            var body = JsonSerializer.Serialize(new
            {
                status = "completed",
                output = new object[] { new { type = "message", content = new[] { new { type = "output_text", text = answerText } } } },
            });
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        });
        return new OpenAiAiProvider(
            Options.Create(new OpenAiOptions { ApiKey = apiKey, BaseUrl = "https://unit.test/v1" }),
            new StaticHttpClientFactory(new HttpClient(handler)),
            new AiResponseNormalizer(),
            NullLogger<OpenAiAiProvider>.Instance,
            new ThrowingAdminDbContextFactory());
    }

    [Fact]
    public async Task TheBillPhoto_GoesWithTheInstructions_AsAPicture_AndIsNotStored()
    {
        var sent = new ConcurrentQueue<string>();
        var provider = Provider("test-key", sent, """{"vendorName":"कृषी केंद्र","grandTotal":1250,"lineItems":[],"confidence":0.88}""");
        var prompt = new AiPromptBuilder().BuildReceiptExtractionPrompt();

        var result = await provider.ExtractReceiptAsync(new MemoryStream([1, 2, 3]), "image/png", prompt, CancellationToken.None);

        Assert.True(result.Success, result.Error);
        Assert.Equal("gpt-6-luna", result.ModelUsed);
        Assert.Equal(0.88m, result.OverallConfidence);
        Assert.Contains("1250", result.NormalizedJson, StringComparison.Ordinal);

        using var doc = JsonDocument.Parse(Assert.Single(sent));
        var root = doc.RootElement;
        Assert.False(root.GetProperty("store").GetBoolean());
        Assert.Equal(prompt, root.GetProperty("input")[0].GetProperty("content").GetString());
        var picture = root.GetProperty("input")[1].GetProperty("content")[0];
        Assert.Equal("input_image", picture.GetProperty("type").GetString());
        Assert.Equal("data:image/png;base64,AQID", picture.GetProperty("image_url").GetString());
        Assert.Equal("high", picture.GetProperty("detail").GetString());
        var format = root.GetProperty("text").GetProperty("format");
        Assert.Equal("json_schema", format.GetProperty("type").GetString());
        Assert.True(format.GetProperty("schema").GetProperty("properties").TryGetProperty("lineItems", out _));
    }

    [Fact]
    public async Task ASaleSlip_UsesTheSaleSlipShape()
    {
        var sent = new ConcurrentQueue<string>();
        var provider = Provider("test-key", sent, """{"buyerName":"व्यापारी","netAmount":900,"items":[]}""");

        var result = await provider.ExtractPattiAsync(new MemoryStream([1]), "image/jpeg", "read this slip", CancellationToken.None);

        Assert.True(result.Success, result.Error);
        using var doc = JsonDocument.Parse(Assert.Single(sent));
        var schema = doc.RootElement.GetProperty("text").GetProperty("format").GetProperty("schema");
        Assert.True(schema.GetProperty("properties").TryGetProperty("netAmount", out _));
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("not json")]
    public async Task AnUnusableReading_IsNotKept_AndTheBackupReads(string answer)
    {
        var provider = Provider("test-key", new ConcurrentQueue<string>(), answer);

        var result = await provider.ExtractReceiptAsync(new MemoryStream([1]), "image/jpeg", "p", CancellationToken.None);

        Assert.False(result.Success);
        Assert.Null(result.NormalizedJson);
        var classifier = new AiFailureClassifier();
        Assert.True(classifier.IsFallbackEligible(classifier.ClassifyProviderError(result.Error)), result.Error);
    }

    [Fact]
    public void WithoutAKey_OpenAiOffersNothing_WithOne_ItSortsTextAndReadsPhotos_NeverAVoice()
    {
        var without = Provider(string.Empty, new ConcurrentQueue<string>(), "{}");
        var with = Provider("test-key", new ConcurrentQueue<string>(), "{}");
        var environmentHasKey = !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("OPENAI_API_KEY"));

        if (!environmentHasKey)
        {
            Assert.All(Enum.GetValues<AiOperationType>(), operation => Assert.False(without.CanHandle(operation)));
            Assert.False(without.CanStructureTranscript(AiOperationType.VoiceToStructuredLog));
        }

        Assert.False(with.CanHandle(AiOperationType.VoiceToStructuredLog));
        Assert.True(with.CanStructureTranscript(AiOperationType.VoiceToStructuredLog));
        Assert.True(with.CanHandle(AiOperationType.ReceiptToExpenseItems));
        Assert.True(with.CanHandle(AiOperationType.PattiImageToSaleData));
        Assert.True(with.CanReadImage("image/jpeg"));
        Assert.False(with.CanReadImage("image/heic"));
    }

    // ── settings and the notice ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public void TheBackupSetting_IsAnOrderedList()
    {
        var options = new VoiceStructurerOptions { Fallback = " Gemini , OpenAI,nonsense, Sarvam,Gemini " };

        Assert.Equal(new[] { AiProviderType.Gemini, AiProviderType.Sarvam }, options.ResolveFallbacks(AiProviderType.OpenAI));
        Assert.Equal(AiProviderType.Gemini, options.ResolveFallback(AiProviderType.OpenAI));
        Assert.Empty(new VoiceStructurerOptions { Fallback = "None" }.ResolveFallbacks(AiProviderType.OpenAI));
        Assert.Empty(new VoiceStructurerOptions().ResolveFallbacks(AiProviderType.OpenAI));
    }

    [Fact]
    public void ThePhonesNoticeVersions_AreTheOnesTheServerTreatsAsNamingOpenAi()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "AgriSync.sln")))
        {
            dir = dir.Parent;
        }

        var notice = File.ReadAllText(Path.Combine(
            dir!.FullName, "clients", "mobile-web", "src", "features", "consent", "gate", "consentNotice.ts"));
        var versions = new[] { "NOTICE_VERSION", "PAGE_NOTICE_VERSION" }
            .Select(name => Regex.Match(notice, $@"export const {name} = '([^']+)'").Groups[1].Value)
            .ToArray();

        Assert.All(versions, version => Assert.True(CurrentConsentWording.NamesOpenAi(version), $"server does not accept {version}"));
        Assert.Equal(CurrentConsentWording.NoticeVersion, versions[0]);
        Assert.Contains("OpenAI", notice, StringComparison.Ordinal);
        // प्रयोग साथी: only the notices that say OpenAI answers there. The earlier ones named it for sorting and photos only.
        Assert.All(versions, version => Assert.True(CurrentConsentWording.NamesOpenAiForSathi(version), $"server does not accept {version} for Sathi"));
        Assert.True(CurrentConsentWording.NamesOpenAi("notice-2026-12-07.3"));
        Assert.False(CurrentConsentWording.NamesOpenAiForSathi("notice-2026-12-07.3"));
        Assert.False(CurrentConsentWording.NamesOpenAiForSathi("notice-2026-12-07.4"));
        Assert.False(CurrentConsentWording.NamesOpenAi("notice-2026-11-28.1")); // the notice on phones today
        Assert.False(CurrentConsentWording.NamesOpenAi("notice-2026-11-30.1"));
        Assert.False(CurrentConsentWording.NamesOpenAi(null));

        // 2 Jan 2027, founder: Gemini reads a bill photo when OpenAI cannot. Both languages of the notice say so, so nobody is
        // asked again; the older notices gave Google the words only, so they do not count.
        Assert.Matches(@"Google Gemini \(outside India\): reads the text and photos", notice);
        Assert.Matches("Google Gemini [^\n]*फोटो वाचते", notice);
        Assert.All(versions, version => Assert.True(CurrentConsentWording.NamesGeminiForPhotos(version), $"server does not accept {version} for Gemini photos"));
        Assert.True(CurrentConsentWording.NamesGeminiForPhotos("notice-2026-12-07.1"));
        Assert.False(CurrentConsentWording.NamesGeminiForPhotos("notice-2026-11-28.1")); // "an AI service", no company named
        Assert.False(CurrentConsentWording.NamesGeminiForPhotos("notice-2026-10-13.2")); // Play Store 1.0.17
        Assert.False(CurrentConsentWording.NamesGeminiForPhotos(null));
    }
}
