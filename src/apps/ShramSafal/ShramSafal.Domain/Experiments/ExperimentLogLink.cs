using AgriSync.BuildingBlocks.Domain;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Common;

namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c; D-209b work logs feed experiments, CTO call 7)

/// <summary>
/// One synced work log fed to one running experiment (<c>ssf.experiment_log_links</c>, append-only, one per experiment and log). It marks the log as
/// fed: with <see cref="FeedOutcome.Observation"/> it names the unreviewed observation the feed made; with <see cref="FeedOutcome.Nothing"/> nothing in
/// the log was relevant and no observation was made. It never copies cost, input quantity or labour (P7).
/// </summary>
public sealed class ExperimentLogLink : Entity<Guid>
{
    private ExperimentLogLink() : base(Guid.Empty) { } // EF Core

    private ExperimentLogLink(Guid id) : base(id) { }

    public Guid ExperimentId { get; private set; }
    public FarmId FarmId { get; private set; }
    public Guid DailyLogId { get; private set; }
    public FeedOutcome FeedOutcome { get; private set; }
    public Guid? ObservationId { get; private set; }
    public string PromptVersion { get; private set; } = null!;
    public string PromptHash { get; private set; } = null!;
    public string Model { get; private set; } = null!;
    public DateTime CreatedAtUtc { get; private set; }

    public AiStamp Stamp => new(PromptVersion, PromptHash, Model);

    public static Result<ExperimentLogLink> Create(
        Guid id, Experiment experiment, Guid dailyLogId, FeedOutcome outcome, Guid? observationId, AiStamp stamp, DateTime atUtc)
    {
        ArgumentNullException.ThrowIfNull(experiment);
        ArgumentNullException.ThrowIfNull(stamp);

        if (id == Guid.Empty || dailyLogId == Guid.Empty || observationId == Guid.Empty)
        {
            return Result.Failure<ExperimentLogLink>(ShramSafalErrors.ExperimentInvalid("ExperimentLogLinkIds"));
        }

        if ((outcome == FeedOutcome.Observation) != observationId.HasValue)
        {
            return Result.Failure<ExperimentLogLink>(ShramSafalErrors.ExperimentInvalid("ExperimentLogLinkOutcome"));
        }

        if (stamp.Problem() is { } stampProblem)
        {
            return Result.Failure<ExperimentLogLink>(ShramSafalErrors.ExperimentInvalid(stampProblem));
        }

        return Result.Success(new ExperimentLogLink(id)
        {
            ExperimentId = experiment.Id,
            FarmId = experiment.FarmId,
            DailyLogId = dailyLogId,
            FeedOutcome = outcome,
            ObservationId = observationId,
            PromptVersion = stamp.PromptVersion,
            PromptHash = stamp.PromptHash,
            Model = stamp.Model,
            CreatedAtUtc = atUtc,
        });
    }
}
