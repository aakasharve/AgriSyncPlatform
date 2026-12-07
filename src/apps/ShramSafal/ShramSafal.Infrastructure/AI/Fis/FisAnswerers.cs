using Microsoft.Extensions.Options;
using ShramSafal.Infrastructure.Integrations.OpenAi;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "change the model for prayog sathi as well")

/// <summary>Who answers प्रयोग साथी. Tests first: for now only Gemini is asked, as before.</summary>
internal sealed class FisAnswerers(
    FisModelCaller gemini,
    OpenAiAiProvider? openAi = null,
    IOpenAiNoticeGate? openAiNotice = null,
    IOptions<FisSathiOptions>? options = null)
{
    public FisModelCaller Gemini => gemini;

    public OpenAiAiProvider? OpenAi => openAi;

    public IOpenAiNoticeGate? OpenAiNotice => openAiNotice;

    public FisSathiOptions Setting => options?.Value ?? new FisSathiOptions();
}
