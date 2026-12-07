// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "yes, connect Luna"; the model evaluation rule).
//
// Part of the model evaluation tooling, not a product test. It sends every case of an evaluation corpus through the app's
// OWN sorting path: the orchestrator, the real OpenAI connection, the server prompt and the server's safety rules. Only the
// ears are faked (the case's words stand in for what speech-to-text heard) and nothing is stored. It does nothing unless
// all three variables are set, so a normal test run calls no one and costs nothing:
//
//   EVAL_CASES      the same JSON-lines file as the prompt export
//   EVAL_APP_OUT    the file to write: {"id", "status", "parsedLog", "providerUsed", "seconds", "error", "usage"} per line
//   OPENAI_API_KEY  the key, from the environment only; never written out
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class EvaluationInAppRunTests
{
    /// <summary>Reads the vendor's own token counts off each answer, for the cost figures.</summary>
    private sealed class UsageTap(HttpMessageHandler inner) : DelegatingHandler(inner)
    {
        public ConcurrentQueue<JsonElement> Usage { get; } = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var response = await base.SendAsync(request, cancellationToken);
            await response.Content.LoadIntoBufferAsync(cancellationToken);
            try
            {
                using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
                if (doc.RootElement.TryGetProperty("usage", out var usage) && usage.ValueKind == JsonValueKind.Object)
                {
                    Usage.Enqueue(usage.Clone());
                }
            }
            catch (JsonException)
            {
                // an error page: the provider reports it
            }

            return response;
        }
    }

    [Fact]
    public async Task Run_every_evaluation_case_through_the_apps_own_sorting_path()
    {
        var casesPath = Environment.GetEnvironmentVariable("EVAL_CASES");
        var outPath = Environment.GetEnvironmentVariable("EVAL_APP_OUT");
        var key = Environment.GetEnvironmentVariable("OPENAI_API_KEY");
        if (string.IsNullOrWhiteSpace(casesPath) || string.IsNullOrWhiteSpace(outPath) || string.IsNullOrWhiteSpace(key))
        {
            return; // not an evaluation run
        }

        var lines = File.ReadLines(casesPath, Encoding.UTF8).Where(l => !string.IsNullOrWhiteSpace(l)).ToList();
        var written = new ConcurrentDictionary<int, string>();
        using var network = new SocketsHttpHandler();

        await Parallel.ForEachAsync(
            Enumerable.Range(0, lines.Count),
            // EVAL_WORKERS=1 times one note at a time, as one farmer would wait.
            new ParallelOptions
            {
                MaxDegreeOfParallelism = int.TryParse(Environment.GetEnvironmentVariable("EVAL_WORKERS"), out var workers) && workers > 0 ? workers : 4,
            },
            async (index, ct) =>
            {
                using var doc = JsonDocument.Parse(lines[index]);
                var id = doc.RootElement.GetProperty("id").GetString()!;
                var transcript = doc.RootElement.GetProperty("transcript").GetString()!;

                var tap = new UsageTap(network);
                var luna = new OpenAiAiProvider(
                    Microsoft.Extensions.Options.Options.Create(new OpenAiOptions { ApiKey = key.Trim() }),
                    new StaticHttpClientFactory(new HttpClient(tap, disposeHandler: false)),
                    new AiResponseNormalizer(),
                    NullLogger<OpenAiAiProvider>.Instance,
                    new ThrowingAdminDbContextFactory());
                var orchestrator = new AiOrchestrator(
                    [luna],
                    [new VsTranscriber((_, _, _) => Task.FromResult(VsTranscriber.Words(transcript)))],
                    new VsJobs(VsConfig.SarvamSarvam()),
                    new AiCircuitBreakerRegistry(),
                    new AiFailureClassifier(),
                    new AiAttemptCostEstimator(),
                    new AiPromptBuilder(),
                    new VsBlobStore(),
                    new RecordingShramSafalRepository(),
                    NullLogger<AiOrchestrator>.Instance,
                    Microsoft.Extensions.Options.Options.Create(new VoiceStructurerOptions { Provider = "OpenAI", Fallback = "None" }),
                    openAiNotice: Notice.Accepted); // our own made-up test notes

                var watch = Stopwatch.StartNew();
                // EVAL_NO_FARM=1 tells the model nothing about the farm (no crop, plot, motor or water names).
                var farm = EvaluationFarm.ContextFor(doc.RootElement);
                if (Environment.GetEnvironmentVariable("EVAL_NO_FARM") == "1")
                {
                    farm = EvaluationFarm.WordsOnly(farm);
                }

                var (result, _, providerUsed, fallbackUsed) = await orchestrator.ParseVoiceTwoStageAsync(
                    Guid.NewGuid(), Guid.NewGuid(), new MemoryStream([1, 2, 3, 4]), "audio/webm",
                    farm, $"eval-{id}", ct: ct);
                watch.Stop();

                using var parsed = result.Success ? JsonDocument.Parse(result.NormalizedJson!) : null;
                written[index] = JsonSerializer.Serialize(new
                {
                    id,
                    status = result.Success ? 200 : 500,
                    parsedLog = parsed?.RootElement,
                    providerUsed = providerUsed.ToString(),
                    fallbackUsed,
                    seconds = watch.Elapsed.TotalSeconds,
                    error = result.Error,
                    usage = tap.Usage.ToArray(),
                });
            });

        File.WriteAllLines(outPath, Enumerable.Range(0, lines.Count).Select(i => written[i]), new UTF8Encoding(false));
        Assert.Equal(lines.Count, written.Count);
    }
}
