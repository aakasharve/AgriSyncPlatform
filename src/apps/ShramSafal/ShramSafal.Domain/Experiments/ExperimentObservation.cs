using AgriSync.BuildingBlocks.Domain;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Common;

namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c; P1 the reviewed rule; D-209b work logs feed experiments)

/// <summary>
/// One observation of a running experiment (<c>ssf.experiment_observations</c>, append-only), by anyone allowed on the plot, or fed by the server from a
/// synced work log (<see cref="ExperimentObservationSource.WorkLog"/>). It keeps its author and his words verbatim; Sathi's reading is a separate row
/// (<see cref="ExperimentObservationReading"/>) and the farmer's later reviews are rows of their own (<see cref="ExperimentObservationReview"/>).
/// <para><see cref="ReviewedAtRecord"/> (P1): true only when he saw the reading on the review card when he recorded it. A work-log observation is never
/// reviewed at record. Readiness counts measurements of reviewed observations only. Missed plan days are never filled in.</para>
/// </summary>
public sealed class ExperimentObservation : Entity<Guid>
{
    public const int MaxSaidLength = 2000;
    public const int MaxDayNumber = 400;
    public const int MaxFollowUpJsonLength = 4000;

    private ExperimentObservation() : base(Guid.Empty) { } // EF Core

    private ExperimentObservation(Guid id) : base(id) { }

    public Guid ExperimentId { get; private set; }
    public FarmId FarmId { get; private set; }

    /// <summary>The experiment's plot, copied so who may read it is decided without the experiment row.</summary>
    public Guid PlotId { get; private set; }

    /// <summary>The plan item it answers (p1, p2, ...), or null for an observation outside the plan.</summary>
    public string? PlanItemId { get; private set; }

    public int DayNumber { get; private set; }

    /// <summary>His words, exactly as told (empty only for a photo-only observation).</summary>
    public string Said { get; private set; } = null!;

    public SaidMode SaidMode { get; private set; }

    /// <summary>His own choice of outcome, or null.</summary>
    public Outcome? Outcome { get; private set; }

    /// <summary>His answer to Sathi's one follow-up question ({question, answer, mode} JSON), or null.</summary>
    public string? FollowUpJson { get; private set; }

    public UserId ByUserId { get; private set; }

    /// <summary>When it was recorded on the phone.</summary>
    public DateTime RecordedAtUtc { get; private set; }

    /// <summary>When the server took it in.</summary>
    public DateTime CreatedAtUtc { get; private set; }

    public ExperimentObservationSource Source { get; private set; }

    /// <summary>The work log it was fed from (work-log observations only).</summary>
    public Guid? DailyLogId { get; private set; }

    public bool ReviewedAtRecord { get; private set; }

    public static Result<ExperimentObservation> Record(
        Guid id, Experiment experiment, string? planItemId, int dayNumber, string said, SaidMode saidMode, Outcome? outcome, string? followUpJson,
        UserId by, DateTime recordedAtUtc, DateTime serverAtUtc, ExperimentObservationSource source, Guid? dailyLogId, bool reviewedAtRecord)
    {
        ArgumentNullException.ThrowIfNull(experiment);

        if (experiment.Status != ExperimentStatus.Running)
        {
            return Result.Failure<ExperimentObservation>(ShramSafalErrors.ExperimentNotRunning);
        }

        if (id == Guid.Empty || by.IsEmpty)
        {
            return Result.Failure<ExperimentObservation>(ShramSafalErrors.ExperimentInvalid("ExperimentObservationIds"));
        }

        if (dayNumber is < 0 or > MaxDayNumber)
        {
            return Result.Failure<ExperimentObservation>(ShramSafalErrors.ExperimentInvalid("ExperimentObservationDay"));
        }

        said ??= string.Empty;
        if (said.Length > MaxSaidLength || (saidMode != SaidMode.PhotoOnly && string.IsNullOrWhiteSpace(said)))
        {
            return Result.Failure<ExperimentObservation>(ShramSafalErrors.ExperimentInvalid("ExperimentObservationSaid"));
        }

        if (planItemId is not null && (planItemId.Length is < 2 or > 3 || planItemId[0] != 'p' || !planItemId[1..].All(char.IsAsciiDigit)))
        {
            return Result.Failure<ExperimentObservation>(ShramSafalErrors.ExperimentInvalid("ExperimentObservationPlanItem"));
        }

        if (followUpJson is { Length: > MaxFollowUpJsonLength })
        {
            return Result.Failure<ExperimentObservation>(ShramSafalErrors.ExperimentInvalid("ExperimentObservationFollowUp"));
        }

        if (source == ExperimentObservationSource.WorkLog && (dailyLogId is null || dailyLogId == Guid.Empty || reviewedAtRecord))
        {
            // D-209b / P1: a work-log observation names its log and is counted only after his review.
            return Result.Failure<ExperimentObservation>(ShramSafalErrors.ExperimentInvalid("ExperimentObservationWorkLog"));
        }

        if (source == ExperimentObservationSource.Farmer && dailyLogId is not null)
        {
            return Result.Failure<ExperimentObservation>(ShramSafalErrors.ExperimentInvalid("ExperimentObservationFarmerLog"));
        }

        return Result.Success(new ExperimentObservation(id)
        {
            ExperimentId = experiment.Id,
            FarmId = experiment.FarmId,
            PlotId = experiment.PlotId,
            PlanItemId = planItemId,
            DayNumber = dayNumber,
            Said = said,
            SaidMode = saidMode,
            Outcome = outcome,
            FollowUpJson = followUpJson,
            ByUserId = by,
            RecordedAtUtc = recordedAtUtc,
            CreatedAtUtc = serverAtUtc,
            Source = source,
            DailyLogId = dailyLogId,
            ReviewedAtRecord = reviewedAtRecord,
        });
    }
}
