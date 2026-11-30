using ShramSafal.Application.Ports;
using ShramSafal.Domain.Experiments;

namespace ShramSafal.Application.UseCases.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S3) - one command per experiment.* mutation. Every command carries the mutation's
// OWN id (FIS_REQUEST_ID_KEY): experimentId (create only), answerId, versionId, observationId, readingId, reviewId, closeId. JSON parts arrive as the
// raw JSON the phone sent (the push handler checked its keys against the contract).

/// <summary>Who sent the change, for the audit row.</summary>
public sealed record ExperimentCaller(Guid UserId, string? ClientCommandId = null, string ClientAppVersion = "unknown", string AuditDeviceId = "unknown");

/// <summary>The answer of an experiment change that was applied (or was already there): the experiment, the row the change made, and where it stands.</summary>
public sealed record ExperimentResult(Guid ExperimentId, Guid Id, ExperimentStatus Status, int VersionNo);

/// <summary><c>experiment.create</c>.</summary>
public sealed record CreateExperimentCommand(
    Guid ExperimentId, Guid FarmId, Guid PlotId, Guid? CropCycleId, string IdeaText, IdeaMode IdeaMode, StartKind StartKind, DateTime CreatedAtUtc,
    ExperimentCaller Caller);

/// <summary><c>experiment.answer.save</c>. <paramref name="QuestionJson"/>: the question as asked (FisQuestion JSON).</summary>
public sealed record SaveExperimentAnswerCommand(
    Guid AnswerId, Guid ExperimentId, string QuestionKey, string QuestionJson, QuestionSource QuestionSource, string? PromptVersion, string? PromptHash,
    string AnswerText, AnswerMode AnswerMode, string? FromKey, DateTime AnsweredAtUtc, ExperimentCaller Caller);

/// <summary><c>experiment.confirm</c>. <paramref name="DraftJson"/>: the whole FisDraft as he confirmed it.</summary>
public sealed record ConfirmExperimentCommand(
    Guid VersionId, Guid ExperimentId, string DraftJson, DateOnly StartDate, bool RemindersOn, AiStamp? Stamp, ExperimentCaller Caller);

/// <summary><c>experiment.plan.update</c>. <paramref name="PlanJson"/>: the whole new plan (FisPlanItem[] JSON).</summary>
public sealed record UpdateExperimentPlanCommand(
    Guid VersionId, Guid ExperimentId, int BaseVersionNo, string PlanJson, string ChangeNote, ExperimentCaller Caller);

/// <summary><c>experiment.objective.add</c>. <paramref name="ObjectiveJson"/> / <paramref name="CriterionJson"/>: FisObjective / FisCriterion JSON.</summary>
public sealed record AddExperimentObjectiveCommand(
    Guid VersionId, Guid ExperimentId, int BaseVersionNo, string ObjectiveJson, string? CriterionJson, string Placement, string SaidText,
    ExperimentCaller Caller);

/// <summary>
/// <c>experiment.observation.add</c>. <paramref name="Reading"/> with its <paramref name="ReadingStamp"/> when Sathi read it on the phone;
/// <paramref name="Reviewed"/>: he saw that reading on the review card.
/// </summary>
public sealed record AddExperimentObservationCommand(
    Guid ObservationId, Guid ExperimentId, string? PlanItemId, int DayNumber, DateTime RecordedAtUtc, string Said, SaidMode SaidMode, Outcome? Outcome,
    string? FollowUpJson, FisReading? Reading, bool Reviewed, AiStamp? ReadingStamp, ExperimentCaller Caller);

/// <summary><c>experiment.observation.structure</c>: Sathi's later reading of an observation (unreviewed).</summary>
public sealed record StructureExperimentObservationCommand(
    Guid ReadingId, Guid ObservationId, Guid ExperimentId, FisReading Reading, AiStamp Stamp, ExperimentCaller Caller);

/// <summary><c>experiment.observation.review</c>.</summary>
public sealed record ReviewExperimentObservationCommand(
    Guid ReviewId, Guid ExperimentId, Guid ObservationId, ReviewDecision Decision, Outcome? Outcome, DateTime ReviewedAtUtc, ExperimentCaller Caller);

/// <summary><c>experiment.close</c>.</summary>
public sealed record CloseExperimentCommand(
    Guid CloseId, Guid ExperimentId, CloseKind Kind, string Conclusion, InputMode ConclusionMode, Outcome Outcome, DateTime ClosedAtUtc,
    ExperimentCaller Caller);
