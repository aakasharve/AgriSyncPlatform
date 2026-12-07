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

/// <summary>A consent answer for tests: whether this farmer accepted a notice that names OpenAI, and who was asked about.</summary>
internal sealed class Notice(bool accepted, bool? forSathi = null) : IOpenAiNoticeGate
{
    public ConcurrentQueue<Guid> Asked { get; } = new();

    public static Notice Accepted => new(true);

    public static Notice NotAccepted => new(false);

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

    private static Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> Speak(
        VsRig rig, string key, VoiceParseContext context, Guid? userId = null, string mime = "audio/webm") =>
        rig.Orchestrator.ParseVoiceTwoStageAsync(
            userId ?? Guid.NewGuid(),
            Guid.NewGuid(),
            new MemoryStream(Encoding.UTF8.GetBytes("आज दोन तास पाणी दिलं.")),
            mime,
            context,
            key,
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

    [Theory]
    [InlineData(false)]
    [InlineData(null)]
    public async Task APhoto_OfAFarmerWhoHasNotAccepted_NeverReachesOpenAi(bool? gate)
    {
        var (orchestrator, openAi, gemini) = Photos(PhotoOrder(), gate is null ? null : Notice.NotAccepted);

        var (_, _, providerUsed, fallbackUsed) = await Bill(orchestrator, $"bill-consent-{gate}");

        Assert.Equal(AiProviderType.Gemini, providerUsed);
        Assert.False(fallbackUsed);
        Assert.Equal(0, openAi.Reads);
        Assert.Equal(1, gemini.Reads);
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
    }
}
