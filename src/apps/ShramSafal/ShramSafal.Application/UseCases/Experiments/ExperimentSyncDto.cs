using System.Text.Json;

namespace ShramSafal.Application.UseCases.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S5) - one experiment as the pull sends it (the `experiments` key, experiments=1
// only). FULL on every pull. The header, plan and versions go to every seat that covers the plot; observations, answers, the closing words and every
// other text in a person's own words only where the reader may read that person's records (ExperimentReadRule). An experiment with no version yet is
// not sent at all to a reader who may not read its creator's records; once confirmed, IdeaText is empty for him (the phone needs a string) and a
// version's ChangeNote and SaidText are null. Words are the contract's camelCase words; protocol and question JSON travel as JSON. His words, Sathi
// text and measurements stay in separate fields.

public sealed record ExperimentSyncDto(
    Guid Id,
    Guid FarmId,
    Guid PlotId,
    Guid? CropCycleId,
    string Status,
    string IdeaText,
    string IdeaMode,
    string StartKind,
    DateOnly? StartDate,
    bool RemindersOn,
    Guid CreatedByUserId,
    DateTime CreatedAtUtc,
    int CurrentVersionNo,
    ExperimentCloseSyncDto? Close,
    IReadOnlyList<ExperimentVersionSyncDto> Versions,
    IReadOnlyList<ExperimentAnswerSyncDto>? Answers,
    IReadOnlyList<ExperimentObservationSyncDto> Observations,
    IReadOnlyList<ExperimentLogLinkSyncDto> LogLinks);

/// <summary>The close; <see cref="Conclusion"/> is null when the reader may not read the closer's records.</summary>
public sealed record ExperimentCloseSyncDto(Guid Id, string Kind, string? Outcome, Guid ByUserId, DateTime AtUtc, string? Conclusion, string? ConclusionMode);

public sealed record ExperimentVersionSyncDto(
    Guid Id,
    int VersionNo,
    string Kind,
    JsonElement Protocol,
    DateOnly? StartDate,
    string? ChangeNote,
    string? SaidText,
    Guid ByUserId,
    DateTime AtUtc,
    string? PromptVersion,
    string? PromptHash,
    string? Model);

public sealed record ExperimentAnswerSyncDto(
    Guid Id,
    string QuestionKey,
    JsonElement Question,
    string QuestionSource,
    string? PromptVersion,
    string? PromptHash,
    string Answer,
    string Mode,
    string? FromKey,
    Guid ByUserId,
    DateTime AnsweredAtUtc);

/// <summary>
/// One observation. <see cref="DayNumber"/> and <see cref="PlanItemId"/> place it on the plan (the phone skips an observation without a day).
/// <see cref="ReviewedAtRecord"/> and <see cref="LatestReview"/> are the reviewed rule (P1).
/// </summary>
public sealed record ExperimentObservationSyncDto(
    Guid Id,
    string Source,
    Guid? DailyLogId,
    string? PlanItemId,
    int DayNumber,
    Guid ByUserId,
    DateTime RecordedAtUtc,
    string Said,
    string SaidMode,
    string? Outcome,
    JsonElement? FollowUp,
    ExperimentReadingSyncDto? Reading,
    bool ReviewedAtRecord,
    ExperimentReviewSyncDto? LatestReview);

public sealed record ExperimentReadingSyncDto(
    Guid Id,
    JsonElement Measurements,
    int MeasurementCount,
    string? Seen,
    string? SathiLine,
    JsonElement? FollowUp,
    string PromptVersion,
    string PromptHash,
    string Model,
    DateTime AtUtc);

public sealed record ExperimentReviewSyncDto(Guid Id, string Decision, string? Outcome, Guid ByUserId, DateTime AtUtc);

public sealed record ExperimentLogLinkSyncDto(Guid Id, Guid DailyLogId, string FeedOutcome, Guid? ObservationId, DateTime AtUtc);

/// <summary>
/// The caller's start rule on one farm (D-208): may he start an experiment there (+ नवीन प्रयोग shown only for the owner tier since
/// r18-build-plan-2026-12-31 F1), and (F1, additive: absent = an older server) may he add an observation to a running one (निरीक्षण नोंदवणे), and may he see the farm's experiments at all (प्रयोग बघणे).
/// </summary>
public sealed record ExperimentStartSyncDto(Guid FarmId, bool MayStart, bool? MayRecord = null, bool? MaySee = null);
