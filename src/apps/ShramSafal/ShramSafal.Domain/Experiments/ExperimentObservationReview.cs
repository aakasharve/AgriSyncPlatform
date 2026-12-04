using AgriSync.BuildingBlocks.Domain;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Common;

namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c; P1 the reviewed rule)

/// <summary>
/// The farmer's review of one observation (<c>ssf.experiment_observation_reviews</c>, append-only; every review is its own row, the latest counts). An
/// unreviewed observation (a later Sathi reading, a work-log feed) counts toward readiness only after a <see cref="ReviewDecision.Keep"/>.
/// </summary>
public sealed class ExperimentObservationReview : Entity<Guid>
{
    private ExperimentObservationReview() : base(Guid.Empty) { } // EF Core

    private ExperimentObservationReview(Guid id) : base(id) { }

    public Guid ObservationId { get; private set; }
    public Guid ExperimentId { get; private set; }
    public FarmId FarmId { get; private set; }
    public ReviewDecision Decision { get; private set; }

    /// <summary>His own choice of outcome, or null.</summary>
    public Outcome? Outcome { get; private set; }

    public UserId ByUserId { get; private set; }
    public DateTime AtUtc { get; private set; }

    public static Result<ExperimentObservationReview> Create(
        Guid reviewId, ExperimentObservation observation, ReviewDecision decision, Outcome? outcome, UserId by, DateTime atUtc)
    {
        ArgumentNullException.ThrowIfNull(observation);

        if (reviewId == Guid.Empty || by.IsEmpty)
        {
            return Result.Failure<ExperimentObservationReview>(ShramSafalErrors.ExperimentInvalid("ExperimentReviewIds"));
        }

        return Result.Success(new ExperimentObservationReview(reviewId)
        {
            ObservationId = observation.Id,
            ExperimentId = observation.ExperimentId,
            FarmId = observation.FarmId,
            Decision = decision,
            Outcome = outcome,
            ByUserId = by,
            AtUtc = atUtc,
        });
    }
}
