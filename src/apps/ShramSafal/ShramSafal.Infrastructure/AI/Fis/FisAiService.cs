using System.Text;
using System.Text.Json;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Experiments;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; Global Constraints: an AI failure never blocks)

/// <summary>The work-log feed could not reach प्रयोग साथी: nothing is written, and the feed worker tries the log again on its next pass.</summary>
public sealed class FisUnavailable(string message) : Exception(message);

/// <summary>
/// The four प्रयोग साथी calls (<see cref="IFisAiService"/>). Each one: builds the user text, asks whoever answers this person
/// (<see cref="FisAnswerers"/>) through <see cref="FisAudit"/> (one <c>AiOperationType.FisSathi</c> job row), cleans the answer with
/// <see cref="FisNormaliser"/>, and stamps Sathi text with the prompt version, hash and the model that wrote it. Never blocks: questions fall back to
/// the fixed bank, a draft or reading is pending, and only the feed throws <see cref="FisUnavailable"/> so its worker retries.
/// </summary>
internal sealed class FisAiService(
    FisAnswerers answerers,
    FisAudit audit,
    FisNormaliser normaliser,
    FisPromptSet prompts,
    FisQuestionBank bank,
    FisContextBuilder context) : IFisAiService
{
    public const int DraftRetryAfterSeconds = 60;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    // ---- questions + match -----------------------------------------------------------------------------------------------------------------------

    public async Task<FisQuestionsResult> QuestionsAsync(FisQuestionsInput input, CancellationToken ct = default)
    {
        var language = Language(input.Language);
        IReadOnlyList<string> known = [];
        try
        {
            known = await context.KnownAsync(input.FarmId, input.PlotId, input.CropCycleId, input.VarietyHint, language, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Known context is a help, never a gate.
        }

        try
        {
            var running = input.RunningExperiments.Take(FisContextBuilder.MaxRunning).ToArray();
            string Request(IReadOnlyList<string> knownLines, IReadOnlyList<FisRunningExperiment> others) => new StringBuilder()
                .AppendLine($"LANGUAGE: {language}")
                .AppendLine("KNOWN CONTEXT:").AppendLine(KnownBlock(knownLines))
                .AppendLine("RUNNING EXPERIMENTS ON THIS PLOT:")
                .AppendLine(JsonSerializer.Serialize(
                    others.Select(r => new { id = r.ExperimentId, title = r.Title, change = r.Change, expectation = r.Expectation }), Json))
                .AppendLine($"IDEA ({input.IdeaMode}):").Append(input.IdeaText.Trim())
                .ToString();
            var user = Request(known, running);

            var (raw, model) = await CallAsync(
                "questions", Hash(user + input.CallerUserId), input.CallerUserId, input.FarmId, prompts.Questions, input.IdeaMode, user, ct,
                wordsOnly: Request([], []));
            if (FisNormaliser.ParseObject(raw) is not { } answer)
            {
                return Bank(null, language, known);
            }

            var type = FisQuestionBank.Normalise(Text(answer, "experimentType"));
            var (questions, usedBank) = normaliser.CleanQuestions(
                answer.TryGetProperty("questions", out var q) ? q : null, known, type);
            var labels = FisQuestionBank.LabelOf(type, language);
            var understood = answer.TryGetProperty("understood", out var u) && u.ValueKind == JsonValueKind.Object ? u : default;
            var match = FisNormaliser.CleanMatch(
                answer.TryGetProperty("match", out var m) ? m : null, running.Select(r => r.ExperimentId).ToArray());

            return new FisQuestionsResult(
                type,
                Label(Text(answer, "typeLabel"), labels.Label, 80),
                Label(Text(answer, "typeEn"), labels.En, 120),
                understood.ValueKind == JsonValueKind.Object ? FisNormaliser.Cap(FisBanned.StripBanned(Text(understood, "change")), 200) : string.Empty,
                understood.ValueKind == JsonValueKind.Object ? FisNormaliser.Cap(FisBanned.StripBanned(Text(understood, "expectation")), 200) : string.Empty,
                known,
                match,
                MatchChecked: running.Length == 0, // only the full text names the other experiments, and since D-224 nobody is sent it
                questions,
                usedBank ? "bank" : "sathi",
                Stamp(prompts.Questions, model));
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return Bank(null, language, known);
        }
    }

    private FisQuestionsResult Bank(string? type, string language, IReadOnlyList<string> known)
    {
        var t = FisQuestionBank.Normalise(type);
        var labels = FisQuestionBank.LabelOf(t, language);
        return new FisQuestionsResult(t, labels.Label, labels.En, string.Empty, string.Empty, known, null, false, bank.For(t), "bank", null);
    }

    // ---- draft -----------------------------------------------------------------------------------------------------------------------------------

    public async Task<FisDraftResult> DraftAsync(FisDraftInput input, CancellationToken ct = default)
    {
        try
        {
            var language = Language(input.Language);
            IReadOnlyList<string> known = [];
            try
            {
                known = await context.KnownAsync(input.FarmId, input.PlotId, input.CropCycleId, null, language, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Known context is a help, never a gate.
            }

            var answers = new StringBuilder();
            foreach (var question in input.Questions)
            {
                var a = input.Answers.FirstOrDefault(x => x.Key == question.Key);
                var answerText = a is null ? "(not answered)" : a.Mode switch { "unknown" => "माहीत नाही", "skip" => "सोडा", _ => a.Text.Trim() };
                answers.AppendLine($"- [{question.Key}] {question.Text}").AppendLine($"  answer: {answerText}");
            }

            string Request(IReadOnlyList<string> knownLines) => new StringBuilder()
                .AppendLine($"LANGUAGE: {language}")
                .AppendLine("KNOWN CONTEXT:").AppendLine(KnownBlock(knownLines))
                .AppendLine($"START: {input.StartKind}")
                .AppendLine($"TYPE: {FisQuestionBank.Normalise(input.ExperimentType)}")
                .AppendLine("IDEA:").AppendLine(input.IdeaText.Trim())
                .AppendLine("ANSWERS:").Append(answers)
                .ToString();
            var user = Request(known);

            // Numbers he (or the app) said: the idea, the answers and the known context. The plan's own days are added by the normaliser.
            var said = SaidNumbers.In(string.Join("\n", new[] { input.IdeaText }
                .Concat(input.Answers.Where(a => a.Mode is not ("unknown" or "skip")).Select(a => a.Text))
                .Concat(known)));
            var type = FisQuestionBank.Normalise(input.ExperimentType);

            var (raw, model) = await CallAsync(
                "draft", $"{input.ExperimentId:N}:{Hash(user)[..16]}", input.CallerUserId, input.FarmId, prompts.Draft, "typed", user, ct,
                wordsOnly: Request([]), isAnswer: a => normaliser.CleanDraft(a, said, type, language) is not null);

            var draft = normaliser.CleanDraft(FisNormaliser.ParseObject(raw), said, type, language);
            return draft is null
                ? Pending()
                : new FisDraftResult(draft, "sathi", null, Stamp(prompts.Draft, model));
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return Pending();
        }

        static FisDraftResult Pending() => new(null, "pending", DraftRetryAfterSeconds, null);
    }

    // ---- observation -----------------------------------------------------------------------------------------------------------------------------

    public async Task<FisObservationResult> ObservationAsync(FisObservationInput input, CancellationToken ct = default)
    {
        var pending = new FisObservationResult(null, "pending", null);
        try
        {
            var language = Language(input.Language);
            var due = input.DueItem is null
                ? "(none)"
                : $"what: {input.DueItem.What}; how: {input.DueItem.How}; unit: {input.DueItem.Unit}; evidence: {string.Join(", ", input.DueItem.Evidence)}";
            var user = new StringBuilder()
                .AppendLine($"LANGUAGE: {language}")
                .AppendLine("SAID:").AppendLine(input.Said.Trim())
                .AppendLine($"DUE ITEM: {due}")
                .AppendLine("CRITERIA:").AppendLine(string.Join("\n", input.Criteria.Select(c => $"- {c.Id}: {c.Text}")))
                .AppendLine($"DESIGN: {input.DesignKind}")
                .Append("FOLLOW-UP ANSWER: ")
                .Append(input.FollowUpAnswer is null ? "(none)" : $"{input.FollowUpAnswer.Question} -> {input.FollowUpAnswer.Text}")
                .ToString();

            var source = input.SaidMode == "voice" ? "voice" : "typed";
            var (raw, model) = await CallAsync(
                "observation", $"{input.ObservationId:N}:{Hash(user)[..16]}", input.CallerUserId, input.FarmId, prompts.Observation, source, user, ct,
                isAnswer: IsReading);
            if (FisNormaliser.ParseObject(raw) is not { } answer || FisNormaliser.ReadReading(answer) is not { } reading)
            {
                return pending;
            }

            // Everything he said for this observation, the follow-up answer included, is "said".
            var saidWords = input.FollowUpAnswer is null ? input.Said : $"{input.Said}\n{input.FollowUpAnswer.Text}";
            var planUnits = input.DueItem is null ? Array.Empty<string>() : new[] { input.DueItem.Unit };
            var clean = normaliser.Clean(saidWords, reading, planUnits);
            clean = clean with { FollowUp = KeepFollowUp(clean, input) };
            return new FisObservationResult(clean, "sathi", Stamp(prompts.Observation, model));
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return pending;
        }
    }

    /// <summary>
    /// At most one follow-up, and only when the due item expects a measurement and a comparison part is missing (comparative: a part with no
    /// measurement; exploratory: no measurement at all). Never after he answered a follow-up.
    /// </summary>
    internal static FisReadingFollowUp? KeepFollowUp(FisReading reading, FisObservationInput input)
    {
        if (reading.FollowUp is not { } followUp || input.FollowUpAnswer is not null || input.DueItem is not { } due || !due.Evidence.Contains("meas"))
        {
            return null;
        }

        var missing = input.DesignKind == "comparative"
            ? !(reading.Measurements.Any(m => m.Part == "trial") && reading.Measurements.Any(m => m.Part == "normal"))
            : reading.Measurements.Count == 0;
        if (!missing)
        {
            return null;
        }

        return followUp.CriterionId is { } id && input.Criteria.All(c => c.Id != id) ? followUp with { CriterionId = null } : followUp;
    }

    // ---- work-log feed ---------------------------------------------------------------------------------------------------------------------------

    public async Task<FisLogFeedResult> LogFeedAsync(FisLogFeedInput input, CancellationToken ct = default)
    {
        var language = Language(input.Language);
        var logWords = string.Join("\n", input.ActivityTypes.Concat(input.Notes).Append(input.Transcript ?? string.Empty)
            .Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()));
        var planUnits = input.Plan.Select(p => p.Unit).Where(u => !string.IsNullOrWhiteSpace(u)).Distinct().ToArray();
        if (logWords.Length == 0)
        {
            return new FisLogFeedResult(false, [], null, Stamp(prompts.LogFeed, FisAnswerers.NoAnswererModelId));
        }

        var user = new StringBuilder()
            .AppendLine($"LANGUAGE: {language}")
            .AppendLine("EXPERIMENT:")
            .AppendLine($"- title: {input.ExperimentTitle}")
            .AppendLine($"- criteria: {string.Join("; ", input.Criteria.Select(c => $"{c.Id} {c.Text}"))}")
            .AppendLine($"- plan units: {string.Join(", ", planUnits)}")
            .AppendLine("LOG WORDS:").Append(logWords)
            .ToString();

        string? raw;
        string model;
        try
        {
            // The audit row is the log operator's. The key carries the words, so a changed log is read again; an answer that is not the thing asked
            // for is a failed attempt, never stored as the answer, so the next try asks again.
            (raw, model) = await CallAsync(
                "logfeed", $"{input.ExperimentId:N}:{input.DailyLogId:N}:{Hash(user)[..16]}", input.OperatorUserId, input.FarmId, prompts.LogFeed,
                "voice", user, ct, isAnswer: IsLogFeed);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            throw new FisUnavailable($"FIS work-log feed failed: {ex.GetType().Name}");
        }

        if (FisNormaliser.ParseObject(raw) is not { } answer)
        {
            throw new FisUnavailable("FIS work-log feed: no usable answer from Sathi.");
        }

        var (relevant, clauses, reading) = FisNormaliser.CleanLogFeed(logWords, answer, planUnits);
        return new FisLogFeedResult(relevant, clauses, reading, Stamp(prompts.LogFeed, model));
    }

    // ---- shared ----------------------------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// One audited question; no JSON when AI processing is off, when nobody may be asked, or nobody gave a usable answer. <paramref name="wordsOnly"/> is
    /// the same request without the plot and crop details the app holds, and the only text sent (D-224); where there are none it is <paramref name="user"/>.
    /// <paramref name="isAnswer"/> says whether a JSON object is the thing asked for: if not, the backup is asked and nothing is kept as the answer.
    /// The questions need none: an answer without them still shows the fixed bank.
    /// </summary>
    private async Task<(string? Json, string Model)> CallAsync(
        string kind, string requestId, Guid userId, Guid farmId, FisPrompt prompt, string mode, string user, CancellationToken ct,
        string? wordsOnly = null, Func<JsonElement, bool>? isAnswer = null)
    {
        var source = mode == "voice" ? ShramSafal.Domain.Common.Source.Voice : ShramSafal.Domain.Common.Source.Manual;
        var (ok, json, model) = await audit.RunAsync(
            kind, requestId, userId, farmId, ShramSafal.Infrastructure.AI.AiPromptLineage.ComputeFullContentHash(user), prompt,
            source, appVersion: null,
            token => answerers.StepsAsync(userId, prompt.Text, wordsOnly ?? user, token),
            usable: answer => FisNormaliser.ParseObject(answer) is { } parsed && (isAnswer?.Invoke(parsed) ?? true),
            ct);
        return (ok ? json : null, model ?? FisAnswerers.NoAnswererModelId);
    }

    private static bool IsReading(JsonElement a) =>
        (a.TryGetProperty("measurements", out var m) && m.ValueKind == JsonValueKind.Array)
        || a.TryGetProperty("seen", out _) || a.TryGetProperty("sathiLine", out _);

    private static bool IsLogFeed(JsonElement a) =>
        a.TryGetProperty("relevant", out var r)
        && (r.ValueKind == JsonValueKind.False
            || (r.ValueKind == JsonValueKind.True && a.TryGetProperty("clauses", out var c) && c.ValueKind == JsonValueKind.Array));

    private static string KnownBlock(IReadOnlyList<string> known) =>
        known.Count == 0 ? "(none)" : string.Join("\n", known.Select(k => $"- {k}"));

    private static AiStamp Stamp(FisPrompt prompt, string model) => new(prompt.Version, prompt.ContentHash, model);

    private static string Language(string? language) => language == "en" ? "en" : "mr";

    private static string Hash(string text) => ShramSafal.Infrastructure.AI.AiPromptLineage.ComputeFullContentHash(text)[..32];

    private static string? Text(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static string Label(string? fromModel, string fallback, int max) =>
        FisNormaliser.Cap(FisBanned.StripBanned(fromModel), max) is { Length: > 0 } label ? label : fallback;
}
