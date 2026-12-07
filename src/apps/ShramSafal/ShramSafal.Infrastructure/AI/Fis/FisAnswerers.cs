using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.Integrations.OpenAi;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "change the model for prayog sathi as well")

/// <summary>One company to ask for one request: who it is, exactly what it is sent, and the call.</summary>
internal sealed record FisStep(
    AiProviderType Provider,
    string Model,
    string Sent,
    Func<CancellationToken, Task<(bool Ok, string? Json, string? Error)>> Call);

/// <summary>
/// Who answers प्रयोग साथी for this person, in order (<c>Ai:Sathi</c>), under the same promises as voice sorting: OpenAI only
/// with a key, only after a notice that says it answers here, and only with the text WITHOUT the plot and crop details the app
/// holds. Gemini gets the full text, as before, and is asked whenever OpenAI is not allowed for this person.
/// </summary>
internal sealed class FisAnswerers(
    FisModelCaller gemini,
    OpenAiAiProvider? openAi = null,
    IOpenAiNoticeGate? openAiNotice = null,
    IOptions<FisSathiOptions>? options = null,
    ILogger<FisAnswerers>? logger = null)
{
    /// <summary>The model that gets the plot and crop details: an answer stamped with it saw them.</summary>
    public string GeminiModelId => gemini.ModelId;

    public async Task<IReadOnlyList<FisStep>> StepsAsync(Guid userId, string prompt, string full, string wordsOnly, CancellationToken ct)
    {
        var steps = new List<FisStep>();
        foreach (var provider in (options?.Value ?? new FisSathiOptions()).ResolveAnswerers())
        {
            if (provider == AiProviderType.Gemini)
            {
                steps.Add(Gemini(prompt, full));
            }
            else if (openAi is { IsConfigured: true } && await AllowedAsync(userId, ct))
            {
                steps.Add(new FisStep(
                    AiProviderType.OpenAI, openAi.ModelId, wordsOnly, token => openAi.AnswerTextAsync(prompt, wordsOnly, token)));
            }
        }

        // OpenAI named with no backup, and not allowed for this person: they are answered as before, never refused.
        if (steps.Count == 0)
        {
            steps.Add(Gemini(prompt, full));
        }

        return steps;
    }

    private FisStep Gemini(string prompt, string full) =>
        new(AiProviderType.Gemini, gemini.ModelId, full, token => gemini.CallAsync(prompt, full, token));

    /// <summary>No consent check, or a record that cannot be read, means no.</summary>
    private async Task<bool> AllowedAsync(Guid userId, CancellationToken ct)
    {
        if (openAiNotice is null)
        {
            return false;
        }

        try
        {
            return await openAiNotice.AllowsOpenAiForSathiAsync(userId, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            logger?.LogWarning(ex, "प्रयोग साथी: the notice acceptance could not be read, so OpenAI is not used.");
            return false;
        }
    }
}
