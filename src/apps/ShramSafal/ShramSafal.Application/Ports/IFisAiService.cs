using ShramSafal.Domain.Experiments;

namespace ShramSafal.Application.Ports;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c; implemented by lane A in Infrastructure/AI/Fis/FisAiService.cs)
//
// The four प्रयोग साथी calls. The records mirror sync-contract/schemas/fis-api.zod.ts (and the shared shapes of payloads/_fis.zod.ts); a value that is
// an enum there is its wire string here (for example Group "understanding" | "evaluation"). Every call:
//   - never blocks: on any failure (or AI processing switched off) questions come from the fixed bank (Source "bank"), a draft or reading is pending
//     (Source "pending", null result), and a work-log feed reports not relevant;
//   - stamps Sathi text with the prompt version, the 64-char content hash and the model id (AiStamp), and writes the existing AI-job audit row;
//   - never invents a number: a measurement comes only from someone's own words (IFisReadingGuard).

public sealed record FisFill(string Key, IReadOnlyList<string> Cues);

public sealed record FisQuestion(
    string Key, string Group, string Text, string Hint, string Why, string Purpose, IReadOnlyList<string> Chips, IReadOnlyList<string> NoComparison,
    IReadOnlyList<FisFill> Fills);

public sealed record FisAnswer(string Key, string Text, string Mode, string? FromKey = null);

public sealed record FisObjective(string Id, string Text);

public sealed record FisCriterion(string Id, string Text);

public sealed record FisPlanItem(
    string Id, int? Day, string? When, string What, string How, string Unit, IReadOnlyList<string> Evidence, IReadOnlyList<string> Criteria,
    bool FromLogs);

public sealed record FisDesign(string Kind, string? TrialPart, string? NormalPart);

/// <summary>The internal English protocol. <see cref="Literature"/> is always "Not checked. No references claimed."</summary>
public sealed record FisProtocolText(
    string ResearchQuestion, string H1, string H0, string Intervention, string ComparatorAndUnit, string UnitShort, string Outcomes, string Confounders,
    string Safety, string Limitations, IReadOnlyList<string> Refinements, string Literature);

public sealed record FisDraft(
    int ProtocolSchema, string Title, string TypeLabel, string TypeEn, IReadOnlyList<FisObjective> Objectives, IReadOnlyList<FisCriterion> Criteria,
    FisDesign Design, IReadOnlyList<FisPlanItem> Plan, IReadOnlyList<string> Unknowns, IReadOnlyList<string> Refinements, string Science, string Watch,
    FisProtocolText Protocol);

/// <summary>One measurement: <see cref="Value"/> exactly as said; <see cref="Number"/> parsed from those words, or null.</summary>
public sealed record FisMeasurement(string Label, string Value, decimal? Number, string? Unit, string? Part);

public sealed record FisReadingFollowUp(string Question, string Why, string Hint, IReadOnlyList<string> Chips, string? CriterionId);

public sealed record FisReading(IReadOnlyList<FisMeasurement> Measurements, string? Seen, string? SathiLine, FisReadingFollowUp? FollowUp);

/// <summary>D-209a: the idea is one of the plot's running experiments.</summary>
public sealed record FisMatch(Guid ExperimentId, string Reason);

/// <summary>A running experiment of the plot that the caller may read, as the server loads it for the match (the phone never sends these).</summary>
public sealed record FisRunningExperiment(Guid ExperimentId, string Title, string Change, string Expectation);

public sealed record FisQuestionsInput(
    Guid FarmId, Guid PlotId, Guid? CropCycleId, Guid CallerUserId, string IdeaText, string IdeaMode, string? VarietyHint, string Language,
    IReadOnlyList<FisRunningExperiment> RunningExperiments);

/// <summary><see cref="Match"/> is null or one of the input's running experiments (any other id is nulled); at most 7 questions.</summary>
public sealed record FisQuestionsResult(
    string ExperimentType, string TypeLabel, string TypeEn, string UnderstoodChange, string UnderstoodExpectation, IReadOnlyList<string> Known,
    FisMatch? Match, bool MatchChecked, IReadOnlyList<FisQuestion> Questions, string Source, AiStamp? Stamp);

public sealed record FisDraftInput(
    Guid FarmId, Guid PlotId, Guid? CropCycleId, Guid ExperimentId, Guid CallerUserId, string IdeaText, string StartKind, string ExperimentType,
    IReadOnlyList<FisQuestion> Questions, IReadOnlyList<FisAnswer> Answers, string Language);

public sealed record FisDraftResult(FisDraft? Draft, string Source, int? RetryAfterSeconds, AiStamp? Stamp);

public sealed record FisFollowUpAnswer(string Question, string Text, string Mode);

public sealed record FisObservationInput(
    Guid FarmId, Guid ExperimentId, Guid ObservationId, Guid CallerUserId, string Said, string SaidMode, FisPlanItem? DueItem,
    IReadOnlyList<FisCriterion> Criteria, string DesignKind, FisFollowUpAnswer? FollowUpAnswer, string Language);

public sealed record FisObservationResult(FisReading? Reading, string Source, AiStamp? Stamp);

/// <summary>What one clause of a work log says, for the experiment: an input applied, a work done, something seen, or a measurement.</summary>
public enum FisClauseRole { Applied, Done, Seen, Measured }

public sealed record FisLogClause(string Text, FisClauseRole Role);

/// <summary>
/// One synced work log offered to one running experiment (D-209b): the log's words only (activity types, notes, and the source voice transcript) - never
/// its cost, input quantity or labour (P7). <see cref="OperatorUserId"/> is the person who made the log: the words are his, so the AI-job audit row of
/// the call is recorded under him.
/// </summary>
public sealed record FisLogFeedInput(
    Guid FarmId, Guid ExperimentId, Guid DailyLogId, Guid OperatorUserId, string ExperimentTitle, IReadOnlyList<FisCriterion> Criteria,
    IReadOnlyList<FisPlanItem> Plan, IReadOnlyList<string> ActivityTypes, IReadOnlyList<string> Notes, string? Transcript, string Language);

public sealed record FisLogFeedResult(bool Relevant, IReadOnlyList<FisLogClause> Clauses, FisReading? Reading, AiStamp Stamp);

public interface IFisAiService
{
    Task<FisQuestionsResult> QuestionsAsync(FisQuestionsInput input, CancellationToken ct = default);

    Task<FisDraftResult> DraftAsync(FisDraftInput input, CancellationToken ct = default);

    Task<FisObservationResult> ObservationAsync(FisObservationInput input, CancellationToken ct = default);

    Task<FisLogFeedResult> LogFeedAsync(FisLogFeedInput input, CancellationToken ct = default);
}
