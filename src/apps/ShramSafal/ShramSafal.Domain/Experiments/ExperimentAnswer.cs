using AgriSync.BuildingBlocks.Domain;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Common;

namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c)

/// <summary>
/// One answer to one question of the creation deck (<c>ssf.experiment_answers</c>, append-only). Every save is a new row with its own id; an edit is a
/// new answer and the latest by <see cref="AnsweredAtUtc"/> wins. The question as asked (Sathi's or the fixed bank's, with its stamp) and his answer
/// are separate columns: <see cref="QuestionJson"/> is Sathi / bank text, <see cref="AnswerText"/> is his words.
/// </summary>
public sealed class ExperimentAnswer : Entity<Guid>
{
    public const int MaxAnswerLength = 600;
    public const int MaxQuestionJsonLength = 4000;

    private ExperimentAnswer() : base(Guid.Empty) { } // EF Core

    private ExperimentAnswer(Guid id) : base(id) { }

    public Guid ExperimentId { get; private set; }
    public FarmId FarmId { get; private set; }
    public string QuestionKey { get; private set; } = null!;

    /// <summary>The question as asked (FisQuestion JSON): Sathi or bank text.</summary>
    public string QuestionJson { get; private set; } = null!;

    public QuestionSource QuestionSource { get; private set; }
    public string? PromptVersion { get; private set; }
    public string? PromptHash { get; private set; }

    /// <summary>His answer, exactly as told (empty for सोडा).</summary>
    public string AnswerText { get; private set; } = null!;

    public AnswerMode AnswerMode { get; private set; }

    /// <summary>For an answer filled from an earlier one (आधीच्या उत्तरातून): that question's key.</summary>
    public string? FromKey { get; private set; }

    public UserId ByUserId { get; private set; }
    public DateTime AnsweredAtUtc { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }

    public static Result<ExperimentAnswer> Create(
        Guid answerId, Experiment experiment, string questionKey, string questionJson, QuestionSource source, string? promptVersion, string? promptHash,
        string answerText, AnswerMode mode, string? fromKey, UserId by, DateTime answeredAtUtc, DateTime serverAtUtc)
    {
        ArgumentNullException.ThrowIfNull(experiment);

        if (experiment.Status is ExperimentStatus.Done or ExperimentStatus.Stopped)
        {
            return Result.Failure<ExperimentAnswer>(ShramSafalErrors.ExperimentNotRunning);
        }

        if (answerId == Guid.Empty || by.IsEmpty || string.IsNullOrWhiteSpace(questionKey) || questionKey.Length > 24)
        {
            return Result.Failure<ExperimentAnswer>(ShramSafalErrors.ExperimentInvalid("ExperimentAnswerIds"));
        }

        var question = questionJson?.Trim();
        if (string.IsNullOrEmpty(question) || question[0] != '{' || question[^1] != '}' || question.Length > MaxQuestionJsonLength)
        {
            return Result.Failure<ExperimentAnswer>(ShramSafalErrors.ExperimentInvalid("ExperimentAnswerQuestion"));
        }

        answerText ??= string.Empty;
        if (answerText.Length > MaxAnswerLength)
        {
            return Result.Failure<ExperimentAnswer>(ShramSafalErrors.ExperimentInvalid("ExperimentAnswerText"));
        }

        if ((mode == AnswerMode.Auto) != (fromKey is not null))
        {
            return Result.Failure<ExperimentAnswer>(ShramSafalErrors.ExperimentInvalid("ExperimentAnswerFromKey"));
        }

        if (source == QuestionSource.Bank && (promptVersion is not null || promptHash is not null))
        {
            return Result.Failure<ExperimentAnswer>(ShramSafalErrors.ExperimentInvalid("ExperimentAnswerBankStamp"));
        }

        return Result.Success(new ExperimentAnswer(answerId)
        {
            ExperimentId = experiment.Id,
            FarmId = experiment.FarmId,
            QuestionKey = questionKey,
            QuestionJson = question,
            QuestionSource = source,
            PromptVersion = promptVersion,
            PromptHash = promptHash,
            AnswerText = answerText,
            AnswerMode = mode,
            FromKey = fromKey,
            ByUserId = by,
            AnsweredAtUtc = answeredAtUtc,
            CreatedAtUtc = serverAtUtc,
        });
    }
}
