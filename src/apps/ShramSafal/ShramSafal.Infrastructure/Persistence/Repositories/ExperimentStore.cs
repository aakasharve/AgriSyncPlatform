// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S2)
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Experiments;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// spec: farmer-experiments-fis-2026-11-30 - EF Core implementation of <see cref="IExperimentStore"/> over the seven <c>ssf.experiment*</c> tables. Shares
/// the scoped <see cref="ShramSafalDbContext"/> (nothing here saves), and every read runs under the request's row security. Only <c>experiments</c> is ever
/// updated (through tracking); every other table is append-only, so nothing here updates or deletes.
/// </summary>
internal sealed class ExperimentStore(ShramSafalDbContext context) : IExperimentStore
{
    public Task<Experiment?> GetAsync(Guid experimentId, CancellationToken ct = default) =>
        context.Experiments
            .Include(e => e.Versions.OrderBy(v => v.VersionNo))
            .FirstOrDefaultAsync(e => e.Id == experimentId, ct);

    public async Task AddAsync(Experiment experiment, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(experiment);
        await context.Experiments.AddAsync(experiment, ct);
    }

    public Task AddVersionAsync(ExperimentVersion version, CancellationToken ct = default) => AddIfNewAsync(version, ct);

    public Task AddAnswerAsync(ExperimentAnswer answer, CancellationToken ct = default) => AddIfNewAsync(answer, ct);

    public async Task AddObservationAsync(ExperimentObservation observation, ExperimentObservationReading? reading, CancellationToken ct = default)
    {
        await AddIfNewAsync(observation, ct);
        if (reading is not null)
        {
            await AddIfNewAsync(reading, ct);
        }
    }

    public Task AddReadingAsync(ExperimentObservationReading reading, CancellationToken ct = default) => AddIfNewAsync(reading, ct);

    public Task AddReviewAsync(ExperimentObservationReview review, CancellationToken ct = default) => AddIfNewAsync(review, ct);

    public Task AddLogLinkAsync(ExperimentLogLink link, CancellationToken ct = default) => AddIfNewAsync(link, ct);

    public Task<ExperimentObservation?> GetObservationAsync(Guid observationId, CancellationToken ct = default) =>
        context.ExperimentObservations.AsNoTracking().FirstOrDefaultAsync(o => o.Id == observationId, ct);

    public Task<ExperimentObservationReading?> GetReadingAsync(Guid observationId, CancellationToken ct = default) =>
        context.ExperimentObservationReadings.AsNoTracking().FirstOrDefaultAsync(r => r.ObservationId == observationId, ct);

    public async Task<ExperimentRows> GetOfFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default)
    {
        var farms = farmIds.Where(id => id != Guid.Empty).Distinct().Select(id => new FarmId(id)).ToList();
        if (farms.Count == 0)
        {
            return new ExperimentRows([], [], [], [], [], []);
        }

        var experiments = await context.Experiments.AsNoTracking()
            .Include(e => e.Versions.OrderBy(v => v.VersionNo))
            .Where(e => farms.Contains(e.FarmId))
            .OrderBy(e => e.CreatedAtUtc).ThenBy(e => e.Id)
            .ToListAsync(ct);
        var answers = await context.ExperimentAnswers.AsNoTracking()
            .Where(a => farms.Contains(a.FarmId)).OrderBy(a => a.AnsweredAtUtc).ThenBy(a => a.Id).ToListAsync(ct);
        var observations = await context.ExperimentObservations.AsNoTracking()
            .Where(o => farms.Contains(o.FarmId)).OrderBy(o => o.RecordedAtUtc).ThenBy(o => o.Id).ToListAsync(ct);
        var readings = await context.ExperimentObservationReadings.AsNoTracking()
            .Where(r => farms.Contains(r.FarmId)).OrderBy(r => r.CreatedAtUtc).ThenBy(r => r.Id).ToListAsync(ct);
        var reviews = await context.ExperimentObservationReviews.AsNoTracking()
            .Where(r => farms.Contains(r.FarmId)).OrderBy(r => r.AtUtc).ThenBy(r => r.Id).ToListAsync(ct);
        var links = await context.ExperimentLogLinks.AsNoTracking()
            .Where(l => farms.Contains(l.FarmId)).OrderBy(l => l.CreatedAtUtc).ThenBy(l => l.Id).ToListAsync(ct);
        return new ExperimentRows(experiments, answers, observations, readings, reviews, links);
    }

    public async Task<IReadOnlyList<Experiment>> GetRunningOnPlotAsync(Guid farmId, Guid plotId, CancellationToken ct = default)
    {
        var farm = new FarmId(farmId);
        return await context.Experiments.AsNoTracking()
            .Include(e => e.Versions.OrderBy(v => v.VersionNo))
            .Where(e => e.FarmId == farm && e.PlotId == plotId && e.Status == ExperimentStatus.Running)
            .OrderBy(e => e.CreatedAtUtc).ThenBy(e => e.Id)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyDictionary<Guid, ExperimentObservationPlace>> GetObservationPlacesAsync(
        IReadOnlyCollection<Guid> observationIds, CancellationToken ct = default)
    {
        var ids = observationIds.Where(id => id != Guid.Empty).Distinct().ToList();
        if (ids.Count == 0)
        {
            return new Dictionary<Guid, ExperimentObservationPlace>();
        }

        var rows = await context.ExperimentObservations.AsNoTracking()
            .Where(o => ids.Contains(o.Id))
            .Select(o => new { o.Id, o.FarmId, o.PlotId, o.ByUserId, o.DailyLogId })
            .ToListAsync(ct);
        return rows.ToDictionary(r => r.Id, r => new ExperimentObservationPlace(r.Id, (Guid)r.FarmId, r.PlotId, (Guid)r.ByUserId, r.DailyLogId));
    }

    /// <summary>Adds a row unless this context already tracks it (a replayed version that came back with its experiment, or one found through the navigation).</summary>
    private async Task AddIfNewAsync<T>(T row, CancellationToken ct)
        where T : class
    {
        ArgumentNullException.ThrowIfNull(row);
        if (context.Entry(row).State == EntityState.Detached)
        {
            await context.Set<T>().AddAsync(row, ct);
        }
    }
}
