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
/// Who answers प्रयोग साथी for this person (<c>Ai:Sathi</c>), under the same promises as voice sorting: OpenAI only with a key,
/// only after a notice that says it answers here, and only with the text WITHOUT the plot and crop details the app holds.
/// D-224 (founder, 14 Dec 2026: "ignore the gemini we are going forward with open ai and sarvam"): nobody else answers here. When
/// OpenAI is not allowed or not set up for this person, nobody is asked: the questions come from the fixed bank, a draft or a
/// reading waits, and the work-log feed tries again later.
/// </summary>
internal sealed class FisAnswerers(
    OpenAiAiProvider? openAi = null,
    IOpenAiNoticeGate? openAiNotice = null,
    IOptions<FisSathiOptions>? options = null,
    ILogger<FisAnswerers>? logger = null)
{
    /// <summary>The model named where nobody answered: nothing was sent to any company.</summary>
    public const string NoAnswererModelId = "none";

    /// <summary>Who is asked, in order: OpenAI with the words only, or nobody (an empty list).</summary>
    public async Task<IReadOnlyList<FisStep>> StepsAsync(Guid userId, string prompt, string wordsOnly, CancellationToken ct)
    {
        if (!(options?.Value ?? new FisSathiOptions()).ResolveAnswerers().Contains(AiProviderType.OpenAI)
            || openAi is not { IsConfigured: true }
            || !await AllowedAsync(userId, ct))
        {
            return [];
        }

        return [new FisStep(AiProviderType.OpenAI, openAi.ModelId, wordsOnly, token => openAi.AnswerTextAsync(prompt, wordsOnly, token))];
    }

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
