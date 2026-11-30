using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace ShramSafal.Infrastructure.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c; D-210 shared-file ownership)

/// <summary>
/// The one registration seam of शेतीतील प्रयोग. <c>DependencyInjection.AddShramSafalInfrastructure</c> calls <see cref="AddFarmerExperiments"/> once;
/// each lane implements its own partial method in its own file, so no two lanes edit one file:
/// <list type="bullet">
/// <item><c>FisRegistrations.Store.cs</c> (lane S-db): <c>AddFisStore</c> - the experiment store.</item>
/// <item><c>FisRegistrations.Ai.cs</c> (lane A): <c>AddFisAi</c> - the प्रयोग साथी calls and the reading guard.</item>
/// <item><c>FisRegistrations.Feed.cs</c> (lane F): <c>AddFisFeed</c> - the work-log feed worker.</item>
/// </list>
/// A partial method with no implementation compiles to nothing, so every lane builds alone.
/// </summary>
public static partial class FisRegistrations
{
    public static IServiceCollection AddFarmerExperiments(this IServiceCollection services, IConfiguration configuration)
    {
        AddFisStore(services);
        AddFisAi(services, configuration);
        AddFisFeed(services, configuration);
        return services;
    }

    static partial void AddFisStore(IServiceCollection services);

    static partial void AddFisAi(IServiceCollection services, IConfiguration configuration);

    static partial void AddFisFeed(IServiceCollection services, IConfiguration configuration);
}
