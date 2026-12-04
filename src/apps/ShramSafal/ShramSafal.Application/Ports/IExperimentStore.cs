using ShramSafal.Domain.Experiments;

namespace ShramSafal.Application.Ports;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c; implemented by lane S-db in Persistence/Repositories/ExperimentStore.cs)

/// <summary>
/// The rows of शेतीतील प्रयोग of some farms, as the pull reads them (not tracked). Each experiment has its versions attached. Who may read which
/// observation, answer and closing words is decided by the reader (<c>MayReadRecordOf</c>), not here.
/// </summary>
public sealed record ExperimentRows(
    IReadOnlyList<Experiment> Experiments,
    IReadOnlyList<ExperimentAnswer> Answers,
    IReadOnlyList<ExperimentObservation> Observations,
    IReadOnlyList<ExperimentObservationReading> Readings,
    IReadOnlyList<ExperimentObservationReview> Reviews,
    IReadOnlyList<ExperimentLogLink> LogLinks);

/// <summary>
/// Where one observation lives and whose it is, so a photo or a read can be decided without loading the observation.
/// <see cref="DailyLogId"/>: the work log it was fed from (work-log observations only), whose visibility it follows.
/// </summary>
public sealed record ExperimentObservationPlace(Guid ObservationId, Guid FarmId, Guid PlotId, Guid ByUserId, Guid? DailyLogId = null);

/// <summary>
/// The seven <c>ssf.experiment*</c> tables of migration <c>AddFarmerExperiments</c>. Shares the request's unit of work (nothing here saves). A port of
/// its own (like <see cref="IFarmSetupStore"/>) so the implementors of <see cref="IShramSafalRepository"/> are untouched. Every read is under the
/// request's row security: under a farm's scope only that farm's rows exist, so an id of another farm reads as nothing. Every table but
/// <c>experiments</c> is append-only: nothing here updates or deletes a row.
/// </summary>
public interface IExperimentStore
{
    /// <summary>One experiment by id, TRACKED, with its versions attached (oldest first), or null.</summary>
    Task<Experiment?> GetAsync(Guid experimentId, CancellationToken ct = default);

    Task AddAsync(Experiment experiment, CancellationToken ct = default);

    /// <summary>Adds a version made by <see cref="Experiment.Confirm"/> or <see cref="Experiment.NewVersion"/> (a replayed version is not added again).</summary>
    Task AddVersionAsync(ExperimentVersion version, CancellationToken ct = default);

    Task AddAnswerAsync(ExperimentAnswer answer, CancellationToken ct = default);

    /// <summary>Adds an observation and, when he saw it on the review card, its reading in the same unit of work.</summary>
    Task AddObservationAsync(ExperimentObservation observation, ExperimentObservationReading? reading, CancellationToken ct = default);

    Task AddReadingAsync(ExperimentObservationReading reading, CancellationToken ct = default);

    Task AddReviewAsync(ExperimentObservationReview review, CancellationToken ct = default);

    Task AddLogLinkAsync(ExperimentLogLink link, CancellationToken ct = default);

    /// <summary>One observation by id (not tracked), or null.</summary>
    Task<ExperimentObservation?> GetObservationAsync(Guid observationId, CancellationToken ct = default);

    /// <summary>The reading of one observation, or null when it has none yet (one per observation).</summary>
    Task<ExperimentObservationReading?> GetReadingAsync(Guid observationId, CancellationToken ct = default);

    /// <summary>Every experiment row of these farms, for the pull (not tracked).</summary>
    Task<ExperimentRows> GetOfFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default);

    /// <summary>The Running experiments of one plot (not tracked, versions attached), for the one-experiment-per-idea match (D-209a) and the feed.</summary>
    Task<IReadOnlyList<Experiment>> GetRunningOnPlotAsync(Guid farmId, Guid plotId, CancellationToken ct = default);

    /// <summary>The place and author of each of these observations that the caller can see; an id not visible is simply absent.</summary>
    Task<IReadOnlyDictionary<Guid, ExperimentObservationPlace>> GetObservationPlacesAsync(
        IReadOnlyCollection<Guid> observationIds, CancellationToken ct = default);
}
