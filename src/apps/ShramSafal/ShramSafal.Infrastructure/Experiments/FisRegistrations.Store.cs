using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Application.Ports;
using ShramSafal.Infrastructure.Persistence.Repositories;

namespace ShramSafal.Infrastructure.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S2; lane S-db's part of the registration seam)
public static partial class FisRegistrations
{
    static partial void AddFisStore(IServiceCollection services) => services.AddScoped<IExperimentStore, ExperimentStore>();
}
