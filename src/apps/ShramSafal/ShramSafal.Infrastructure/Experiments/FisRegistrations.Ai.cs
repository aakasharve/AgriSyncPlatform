using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Application.Ports;
using ShramSafal.Infrastructure.AI.Fis;
using ShramSafal.Infrastructure.Integrations.OpenAi;

namespace ShramSafal.Infrastructure.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; lane A's partial of the registration seam, D-210)

public static partial class FisRegistrations
{
    /// <summary>
    /// The प्रयोग साथी calls and the reading guard. Who answers is <c>Ai:Sathi</c> (<see cref="FisSathiOptions"/>). Reuses <c>GeminiOptions</c>,
    /// <c>OpenAiOptions</c>, their named HttpClients and the notice gate, all registered by <c>DependencyInjection.AddShramSafalInfrastructure</c>;
    /// nothing here changes the work-log sorting path.
    /// </summary>
    static partial void AddFisAi(IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<FisSathiOptions>(configuration.GetSection(FisSathiOptions.SectionName));
        services.AddSingleton<FisPromptSet>();
        services.AddSingleton<FisQuestionBank>();
        services.AddScoped<FisModelCaller>();
        services.AddScoped<OpenAiAiProvider>();
        services.AddScoped<FisAnswerers>();
        services.AddScoped<FisAudit>();
        services.AddScoped<FisContextBuilder>();
        services.AddScoped<FisNormaliser>();
        services.AddScoped<IFisReadingGuard>(sp => sp.GetRequiredService<FisNormaliser>());
        services.AddScoped<IFisAiService, FisAiService>();
    }
}
