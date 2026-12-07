using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Application.Ports;
using ShramSafal.Infrastructure.AI.Fis;

namespace ShramSafal.Infrastructure.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; lane A's partial of the registration seam, D-210)

public static partial class FisRegistrations
{
    /// <summary>
    /// The प्रयोग साथी calls and the reading guard. Reuses <c>GeminiOptions</c> and the <c>"GeminiAiProvider"</c> named HttpClient, both registered by
    /// <c>DependencyInjection.AddShramSafalInfrastructure</c>; nothing here changes the work-log sorting path.
    /// </summary>
    static partial void AddFisAi(IServiceCollection services, IConfiguration configuration)
    {
        _ = configuration;
        services.AddSingleton<FisPromptSet>();
        services.AddSingleton<FisQuestionBank>();
        services.AddScoped<FisModelCaller>();
        services.AddScoped<FisAnswerers>();
        services.AddScoped<FisAudit>();
        services.AddScoped<FisContextBuilder>();
        services.AddScoped<FisNormaliser>();
        services.AddScoped<IFisReadingGuard>(sp => sp.GetRequiredService<FisNormaliser>());
        services.AddScoped<IFisAiService, FisAiService>();
    }
}
