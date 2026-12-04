using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Infrastructure.Persistence;

namespace ShramSafal.Infrastructure.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task F1; lane F's partial of the registration seam, D-210)

public static partial class FisRegistrations
{
    /// <summary>The work-log feed worker (D-209b) and its optional settings section.</summary>
    static partial void AddFisFeed(IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<ExperimentLogFeedOptions>(configuration.GetSection(ExperimentLogFeedOptions.SectionName));
        // The factory itself, for its one id-only poll (ListExperimentFeedDueAsync); every context still comes from IAdminDbContextFactory.
        services.AddScoped<ShramSafalAdminDbContextFactory>();
        services.AddHostedService<ExperimentLogFeedWorker>();
    }
}
