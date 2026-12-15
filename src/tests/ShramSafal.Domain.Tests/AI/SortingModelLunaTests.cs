// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "yes, connect Luna").
//
// OpenAI's gpt-6-luna SORTS the transcript Sarvam heard; Sarvam sorts it once if Luna fails. Fakes only: a stub HTTP
// handler for the OpenAI wire, scripted providers for the orchestrator. No real call, no network, no database.
using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class SortingModelLunaTests
{
    private const string AnswerJson =
        """{"summary":"ok","dayOutcome":"WORK_RECORDED","cropActivities":[],"irrigation":[],"labour":[],"inputs":[],"machinery":[],"activityExpenses":[],"observations":[],"plannedTasks":[],"missingSegments":[],"unclearSegments":[],"questionsForUser":[],"fieldConfidences":{},"confidence":0.9,"fullTranscript":"x"}""";

    private static string RealSortingPrompt() =>
        new AiPromptBuilder().BuildVoiceParsingPrompt(
            new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), null, null, null));

    private static string Body(string answerText, string status = "completed") =>
        JsonSerializer.Serialize(new
        {
            status,
            output = new object[]
            {
                new { type = "reasoning" },
                new { type = "message", content = new[] { new { type = "output_text", text = answerText } } },
            },
            usage = new { input_tokens = 12000, input_tokens_details = new { cached_tokens = 11000 }, output_tokens = 300 },
        });

    private static HttpResponseMessage Ok(string body) =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static HttpResponseMessage Refused(HttpStatusCode status, string code, string message) =>
        new(status)
        {
            Content = new StringContent(
                JsonSerializer.Serialize(new { error = new { code, message } }), Encoding.UTF8, "application/json"),
        };

    private sealed record Sent(string Url, string? Authorization, string Body);

    /// <summary>A Luna provider on a stub wire that records every request.</summary>
    private sealed class Wire
    {
        private int _calls;

        public Wire(Func<int, HttpResponseMessage> respond, OpenAiOptions? options = null)
        {
            var handler = new StubHttpMessageHandler(request =>
            {
                var body = request.Content is null ? string.Empty : request.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                Requests.Enqueue(new Sent(request.RequestUri!.ToString(), request.Headers.Authorization?.ToString(), body));
                return respond(Interlocked.Increment(ref _calls));
            });
            Provider = new OpenAiAiProvider(
                Microsoft.Extensions.Options.Options.Create(options ?? new OpenAiOptions { ApiKey = "test-key", BaseUrl = "https://unit.test/v1" }),
                new StaticHttpClientFactory(new HttpClient(handler)),
                new AiResponseNormalizer(),
                NullLogger<OpenAiAiProvider>.Instance,
                new ThrowingAdminDbContextFactory());
        }

        public OpenAiAiProvider Provider { get; }

        public ConcurrentQueue<Sent> Requests { get; } = new();

        public Task<VoiceParseCanonicalResult> SortAsync(string transcript, string prompt) =>
            Provider.ParseVoiceAsync(
                new MemoryStream(Encoding.UTF8.GetBytes(transcript)), "text/plain", "mr-IN", prompt, CancellationToken.None);
    }

    private static string InstructionsOf(Sent sent)
    {
        using var doc = JsonDocument.Parse(sent.Body);
        return doc.RootElement.GetProperty("input")[0].GetProperty("content").GetString()!;
    }

    private static bool BackupTakesOver(VoiceParseCanonicalResult result)
    {
        var classifier = new AiFailureClassifier();
        return classifier.IsFallbackEligible(classifier.ClassifyProviderError(result.Error));
    }

    private static int Count(string haystack, string needle) =>
        haystack.Split(needle, StringSplitOptions.None).Length - 1;

    [Fact]
    public void Luna_MaySortTranscriptsAndReadPhotos_ButCanNeverTakeARecording()
    {
        var provider = new Wire(_ => Ok(Body(AnswerJson))).Provider;

        Assert.Equal(AiProviderType.OpenAI, provider.ProviderType);
        Assert.True(provider.CanStructureTranscript(AiOperationType.VoiceToStructuredLog));
        Assert.False(provider.CanHandle(AiOperationType.VoiceToStructuredLog));
        Assert.True(provider.CanHandle(AiOperationType.ReceiptToExpenseItems));
        Assert.True(provider.CanHandle(AiOperationType.PattiImageToSaleData));
    }

    [Theory]
    [InlineData("audio/webm")]
    [InlineData("audio/wav")]
    [InlineData("image/jpeg")]
    [InlineData("application/octet-stream")]
    [InlineData("")]
    [InlineData(null)]
    public async Task Luna_RefusesAnythingButText_BeforeASingleByteIsSent(string? mimeType)
    {
        var wire = new Wire(_ => Ok(Body(AnswerJson)));

        var result = await wire.Provider.ParseVoiceAsync(
            new MemoryStream([1, 2, 3, 4]), mimeType!, "mr-IN", "system-prompt", CancellationToken.None);

        Assert.False(result.Success);
        Assert.Equal(OpenAiAiProvider.AudioRefusedError, result.Error);
        Assert.Empty(wire.Requests);
        Assert.Equal(AiFailureClass.UnsupportedInput, new AiFailureClassifier().ClassifyProviderError(result.Error));
    }

    [Fact]
    public async Task Luna_GetsTheWordsOnly_InJsonMode_NotStored_WithThinkingOff()
    {
        var wire = new Wire(_ => Ok(Body(AnswerJson)));

        var result = await wire.SortAsync("आज दोन तास पाणी दिलं.", RealSortingPrompt());

        Assert.True(result.Success, result.Error);
        Assert.Equal("gpt-6-luna", result.ModelUsed);
        Assert.Equal("आज दोन तास पाणी दिलं.", result.RawTranscript);

        var sent = Assert.Single(wire.Requests);
        Assert.Equal("https://unit.test/v1/responses", sent.Url);
        Assert.Equal("Bearer test-key", sent.Authorization);

        using var doc = JsonDocument.Parse(sent.Body);
        var root = doc.RootElement;
        Assert.Equal("gpt-6-luna", root.GetProperty("model").GetString());
        Assert.Equal("none", root.GetProperty("reasoning").GetProperty("effort").GetString());
        Assert.Equal("json_object", root.GetProperty("text").GetProperty("format").GetProperty("type").GetString());
        Assert.False(root.GetProperty("store").GetBoolean());
        Assert.Equal(16_000, root.GetProperty("max_output_tokens").GetInt32());
        Assert.Equal("developer", root.GetProperty("input")[0].GetProperty("role").GetString());
        Assert.Equal("user", root.GetProperty("input")[1].GetProperty("role").GetString());
        Assert.Equal("आज दोन तास पाणी दिलं.", root.GetProperty("input")[1].GetProperty("content").GetString());
        Assert.DoesNotContain("test-key", sent.Body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ThePaidFasterLane_IsAskedFor_OnlyWhenSomeoneSetsIt()
    {
        var standard = new Wire(_ => Ok(Body(AnswerJson)));
        await standard.SortAsync("आज दोन तास पाणी दिलं.", "Answer in JSON.");
        using var plain = JsonDocument.Parse(Assert.Single(standard.Requests).Body);
        Assert.False(plain.RootElement.TryGetProperty("service_tier", out _));

        var faster = new Wire(_ => Ok(Body(AnswerJson)), new OpenAiOptions { ApiKey = "test-key", BaseUrl = "https://unit.test/v1", ServiceTier = "priority" });
        await faster.SortAsync("आज दोन तास पाणी दिलं.", "Answer in JSON.");
        using var asked = JsonDocument.Parse(Assert.Single(faster.Requests).Body);
        Assert.Equal("priority", asked.RootElement.GetProperty("service_tier").GetString());
    }

    [Fact]
    public async Task TheNoWorkRule_SitsRightAfterTheBlockItCorrects_InTheRealSortingPrompt_AndOnlyOnce()
    {
        var shared = RealSortingPrompt();
        // If this line ever leaves the shared prompt, the rule would silently move to the end: move the anchor with it.
        Assert.Equal(1, Count(shared, OpenAiAiProvider.RuleAnchor));

        var wire = new Wire(_ => Ok(Body(AnswerJson)));
        await wire.SortAsync("आज काम नाही.", shared);
        var sent = InstructionsOf(Assert.Single(wire.Requests));

        Assert.Equal(1, Count(sent, "--- NO WORK TODAY IS A RECORD ---"));
        var anchorEnd = sent.IndexOf(OpenAiAiProvider.RuleAnchor, StringComparison.Ordinal) + OpenAiAiProvider.RuleAnchor.Length;
        var between = sent[anchorEnd..sent.IndexOf("--- NO WORK TODAY IS A RECORD ---", StringComparison.Ordinal)];
        Assert.True(string.IsNullOrWhiteSpace(between), between);
        // nothing of the shared prompt is lost or reworded: the copy is the shared text plus the rule, plus the R14 D3 block
        // before the last rule (OpenAiSortingAdditions), and nothing else
        var anchorAt = shared.IndexOf(OpenAiAiProvider.RuleAnchor, StringComparison.Ordinal) + OpenAiAiProvider.RuleAnchor.Length;
        var expected = OpenAiSortingAdditions.InsertInto(shared.Insert(anchorAt, "\n\n" + OpenAiAiProvider.NoWorkRule));
        Assert.Equal(expected, sent);
    }

    [Fact]
    public async Task TheNoWorkRule_IsNotAdded_WhenSwitchedOff_OrWhenThePromptIsNotTheSortingOne()
    {
        var off = new Wire(_ => Ok(Body(AnswerJson)), new OpenAiOptions { ApiKey = "test-key", BaseUrl = "https://unit.test/v1", AddNoWorkRule = false });
        await off.SortAsync("आज काम नाही.", RealSortingPrompt());
        Assert.DoesNotContain("NO WORK TODAY IS A RECORD", InstructionsOf(Assert.Single(off.Requests)), StringComparison.Ordinal);

        var other = new Wire(_ => Ok(Body("""{"anything":1}""")));
        await other.SortAsync("आज काम नाही.", "Answer in JSON.");
        Assert.Equal("Answer in JSON.", InstructionsOf(Assert.Single(other.Requests)));
    }

    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests, "insufficient_quota", "You exceeded your current quota.")]
    [InlineData(HttpStatusCode.TooManyRequests, "rate_limit_exceeded", "Rate limit reached.")]
    [InlineData(HttpStatusCode.Unauthorized, "invalid_api_key", "Incorrect API key provided: sk-pro********wxyz.")]
    [InlineData(HttpStatusCode.Forbidden, "model_not_found", "Project does not have access to model gpt-6-luna.")]
    [InlineData(HttpStatusCode.BadRequest, "unsupported_parameter", "Unsupported parameter: wrong format, a field is required.")]
    // 7 Dec 2026, seen live: a long farm note (sprays and doses) was refused once by OpenAI's safety filter.
    [InlineData(HttpStatusCode.BadRequest, "invalid_prompt", "Invalid prompt: your prompt was flagged as potentially violating our usage policy.")]
    [InlineData(HttpStatusCode.InternalServerError, "server_error", "The server had an error.")]
    public async Task EveryRefusalByOpenAi_PassesTheNoteToTheBackup_AndRepeatsNoneOfTheirWords(
        HttpStatusCode status, string code, string message)
    {
        var wire = new Wire(_ => Refused(status, code, message));

        var result = await wire.SortAsync("आज फवारणी केली.", RealSortingPrompt());

        Assert.False(result.Success);
        Assert.Equal($"OpenAI call failed with status {(int)status}.", result.Error);
        Assert.True(BackupTakesOver(result));
    }

    [Fact]
    public async Task ACutOffAnswer_IsNeverKept()
    {
        var wire = new Wire(_ => Ok(Body("""{"summary":"half""", status: "incomplete")));

        var result = await wire.SortAsync("आज फवारणी केली.", RealSortingPrompt());

        Assert.False(result.Success);
        Assert.Null(result.NormalizedJson);
        Assert.True(BackupTakesOver(result), result.Error);
    }

    [Theory]
    [InlineData("not json at all")]
    [InlineData("[]")]
    [InlineData("{}")]
    public async Task ABrokenAnswer_IsTriedOnceMore_ThenHandedToTheBackup(string broken)
    {
        var wire = new Wire(_ => Ok(Body(broken)));

        var result = await wire.SortAsync("आज फवारणी केली.", RealSortingPrompt());

        Assert.False(result.Success);
        Assert.Equal(2, wire.Requests.Count);
        Assert.True(BackupTakesOver(result), result.Error);
    }

    [Fact]
    public async Task WithoutAKey_NothingIsSent_AndTheBackupSorts()
    {
        var wire = new Wire(_ => Ok(Body(AnswerJson)), new OpenAiOptions { ApiKey = "" });

        var result = await wire.SortAsync("आज फवारणी केली.", RealSortingPrompt());

        Assert.False(result.Success);
        Assert.Empty(wire.Requests);
        Assert.True(BackupTakesOver(result), result.Error);
    }

    private static VoiceStructurerOptions Pilot() => new() { Provider = "OpenAI", Fallback = "Sarvam" };

    private static VsProvider ScriptedLuna(Func<VsCall, CancellationToken, Task<VoiceParseCanonicalResult>>? answer = null) =>
        new(AiProviderType.OpenAI, takesVoice: false, answer, structuresText: true);

    [Fact]
    public async Task InTheApp_LunaSortsTheWordsSarvamHeard_AndNeverSeesTheRecording()
    {
        var luna = ScriptedLuna();
        var rig = VsRig.Create(structurer: Pilot(), openAi: luna, openAiNotice: Notice.Accepted);

        var (result, jobId, providerUsed, fallbackUsed) = await rig.RunAsync("luna-1");

        Assert.True(result.Success, result.Error);
        Assert.Equal(AiProviderType.OpenAI, providerUsed);
        Assert.False(fallbackUsed);
        var call = Assert.Single(luna.Calls);
        Assert.StartsWith("text/", call.Mime, StringComparison.Ordinal);
        Assert.Empty(rig.Sarvam.Calls);
        Assert.Empty(rig.Gemini.Calls);
        Assert.NotEqual(Guid.Empty, jobId);
    }

    [Fact]
    public async Task InTheApp_WhenLunaFails_SarvamSortsOnce_AndGeminiIsNotAsked()
    {
        var luna = ScriptedLuna((_, _) => Task.FromResult(VsProvider.Failed("OpenAI call failed with status 429.")));
        var rig = VsRig.Create(structurer: Pilot(), openAi: luna, openAiNotice: Notice.Accepted);

        var (result, _, providerUsed, fallbackUsed) = await rig.RunAsync("luna-2");

        Assert.True(result.Success, result.Error);
        Assert.Equal(AiProviderType.Sarvam, providerUsed);
        Assert.True(fallbackUsed);
        Assert.Single(rig.Sarvam.Calls);
        Assert.Empty(rig.Gemini.Calls);
    }
}
