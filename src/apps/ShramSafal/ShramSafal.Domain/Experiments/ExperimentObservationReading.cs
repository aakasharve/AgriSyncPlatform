using AgriSync.BuildingBlocks.Domain;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Common;

namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c)

/// <summary>
/// The parts of one Sathi reading, each in its own column: the measurements (only from someone's own words; each keeps its value as said) and how many,
/// what was seen but not measured, Sathi's one neutral line, and the follow-up question (JSON), or null.
/// </summary>
public sealed record ReadingContent(string MeasurementsJson, int MeasurementCount, string? Seen, string? SathiLine, string? FollowUpJson);

/// <summary>
/// Sathi's reading of one observation (<c>ssf.experiment_observation_readings</c>, append-only, one per observation). A separate row from the
/// observation, so his words are never changed by it. It carries the prompt version, the 64-char content hash and the model id.
/// </summary>
public sealed class ExperimentObservationReading : Entity<Guid>
{
    public const int MaxMeasurements = 8;
    public const int MaxJsonLength = 8000;
    public const int MaxSeenLength = 300;
    public const int MaxSathiLineLength = 400;

    private ExperimentObservationReading() : base(Guid.Empty) { } // EF Core

    private ExperimentObservationReading(Guid id) : base(id) { }

    public Guid ObservationId { get; private set; }
    public Guid ExperimentId { get; private set; }
    public FarmId FarmId { get; private set; }

    /// <summary>The measurements (FisMeasurement[] JSON): from someone's own words only.</summary>
    public string MeasurementsJson { get; private set; } = null!;

    public int MeasurementCount { get; private set; }

    /// <summary>Seen, not measured (अंदाज · मोजलेलं नाही), or null.</summary>
    public string? Seen { get; private set; }

    /// <summary>Sathi's one neutral line, or null.</summary>
    public string? SathiLine { get; private set; }

    /// <summary>Sathi's one follow-up question (JSON), or null.</summary>
    public string? FollowUpJson { get; private set; }

    public string PromptVersion { get; private set; } = null!;
    public string PromptHash { get; private set; } = null!;
    public string Model { get; private set; } = null!;
    public DateTime CreatedAtUtc { get; private set; }

    public AiStamp Stamp => new(PromptVersion, PromptHash, Model);

    /// <summary>
    /// The reading of <paramref name="observation"/>. <paramref name="existing"/> is the reading the observation already has, or null: the same
    /// <paramref name="readingId"/> again is that row (a restart reuses the id); a different one is <see cref="ShramSafalErrors.ExperimentConflict"/>.
    /// </summary>
    public static Result<ExperimentObservationReading> Create(
        Guid readingId, ExperimentObservation observation, ExperimentObservationReading? existing, ReadingContent content, AiStamp stamp, DateTime atUtc)
    {
        ArgumentNullException.ThrowIfNull(observation);
        ArgumentNullException.ThrowIfNull(content);
        ArgumentNullException.ThrowIfNull(stamp);

        if (existing is not null)
        {
            return existing.Id == readingId && existing.ObservationId == observation.Id
                ? Result.Success(existing)
                : Result.Failure<ExperimentObservationReading>(ShramSafalErrors.ExperimentConflict);
        }

        if (readingId == Guid.Empty)
        {
            return Result.Failure<ExperimentObservationReading>(ShramSafalErrors.ExperimentInvalid("ExperimentReadingId"));
        }

        var json = content.MeasurementsJson?.Trim();
        if (string.IsNullOrEmpty(json) || json[0] != '[' || json[^1] != ']' || json.Length > MaxJsonLength
            || content.MeasurementCount is < 0 or > MaxMeasurements)
        {
            return Result.Failure<ExperimentObservationReading>(ShramSafalErrors.ExperimentInvalid("ExperimentReadingMeasurements"));
        }

        if (content.Seen is { Length: > MaxSeenLength } || content.SathiLine is { Length: > MaxSathiLineLength }
            || content.FollowUpJson is { Length: > MaxJsonLength })
        {
            return Result.Failure<ExperimentObservationReading>(ShramSafalErrors.ExperimentInvalid("ExperimentReadingText"));
        }

        if (stamp.Problem() is { } stampProblem)
        {
            return Result.Failure<ExperimentObservationReading>(ShramSafalErrors.ExperimentInvalid(stampProblem));
        }

        return Result.Success(new ExperimentObservationReading(readingId)
        {
            ObservationId = observation.Id,
            ExperimentId = observation.ExperimentId,
            FarmId = observation.FarmId,
            MeasurementsJson = json,
            MeasurementCount = content.MeasurementCount,
            Seen = content.Seen,
            SathiLine = content.SathiLine,
            FollowUpJson = content.FollowUpJson,
            PromptVersion = stamp.PromptVersion,
            PromptHash = stamp.PromptHash,
            Model = stamp.Model,
            CreatedAtUtc = atUtc,
        });
    }
}
