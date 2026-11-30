using AgriSync.BuildingBlocks.Domain;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Common;

namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c; CTO call 1: a new aggregate, not ObservationEvent)

/// <summary>
/// One farmer experiment (शेतीतील प्रयोग) on one plot of one farm (<c>ssf.experiments</c>, the current state; its versions, answers, observations,
/// readings, reviews and log links are append-only rows of their own). The id is made on the phone and is the create's request id.
/// <list type="bullet">
/// <item>Status only moves forward: Idea → Running (at <see cref="Confirm"/>, version 1 locked) → Done | Stopped (at <see cref="Close"/>).</item>
/// <item>Every change carries its own id: a replay of the same id is answered as saved with nothing new; a different confirm, a stale plan change, or a
/// second close is refused (no silent overwrite).</item>
/// <item>His words (<see cref="IdeaText"/>, <see cref="Conclusion"/>) are kept verbatim and apart from Sathi text (the versions' protocol).</item>
/// </list>
/// </summary>
public sealed class Experiment : Entity<Guid>
{
    public const int MaxIdeaLength = 2000;
    public const int MaxConclusionLength = 1000;

    private readonly List<ExperimentVersion> _versions = [];

    private Experiment() : base(Guid.Empty) { } // EF Core

    private Experiment(
        Guid id, FarmId farmId, Guid plotId, Guid? cropCycleId, string ideaText, IdeaMode ideaMode, StartKind startKind, UserId createdBy, DateTime atUtc)
        : base(id)
    {
        FarmId = farmId;
        PlotId = plotId;
        CropCycleId = cropCycleId;
        IdeaText = ideaText;
        IdeaMode = ideaMode;
        StartKind = startKind;
        Status = ExperimentStatus.Idea;
        CurrentVersionNo = 0;
        CreatedBy = createdBy;
        CreatedAtUtc = atUtc;
        ModifiedAtUtc = atUtc;
    }

    public FarmId FarmId { get; private set; }
    public Guid PlotId { get; private set; }
    public Guid? CropCycleId { get; private set; }

    /// <summary>His idea, exactly as told.</summary>
    public string IdeaText { get; private set; } = null!;

    public IdeaMode IdeaMode { get; private set; }
    public StartKind StartKind { get; private set; }
    public ExperimentStatus Status { get; private set; }

    /// <summary>0 before confirm; then the number of the latest version.</summary>
    public int CurrentVersionNo { get; private set; }

    /// <summary>The id of version 1 (the confirm), or null before confirm.</summary>
    public Guid? ConfirmedVersionId { get; private set; }

    /// <summary>Day 0 of the plan, set at confirm.</summary>
    public DateOnly? StartDate { get; private set; }

    /// <summary>त्या दिवशी फोनवर आठवण - his wish at confirm.</summary>
    public bool RemindersOn { get; private set; }

    public UserId CreatedBy { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }

    /// <summary>The server time of the latest change of this row (the pull re-sends it when newer than the phone's cursor).</summary>
    public DateTime ModifiedAtUtc { get; private set; }

    /// <summary>The id of the close that finished this experiment, or null while it is not closed.</summary>
    public Guid? CloseId { get; private set; }

    public CloseKind? CloseKind { get; private set; }

    /// <summary>His closing words, exactly as told, or null while running.</summary>
    public string? Conclusion { get; private set; }

    public InputMode? ConclusionMode { get; private set; }
    public Outcome? FinalOutcome { get; private set; }
    public UserId? ClosedBy { get; private set; }
    public DateTime? ClosedAtUtc { get; private set; }

    /// <summary>The versions known to this aggregate, oldest first (the store loads them with the experiment).</summary>
    public IReadOnlyList<ExperimentVersion> Versions => _versions;

    public static Result<Experiment> Create(
        Guid id, FarmId farmId, Guid plotId, Guid? cropCycleId, string ideaText, IdeaMode mode, StartKind startKind, UserId createdBy, DateTime atUtc)
    {
        if (id == Guid.Empty || farmId.IsEmpty || plotId == Guid.Empty || cropCycleId == Guid.Empty || createdBy.IsEmpty)
        {
            return Result.Failure<Experiment>(ShramSafalErrors.ExperimentInvalid("ExperimentIds"));
        }

        if (string.IsNullOrWhiteSpace(ideaText) || ideaText.Length > MaxIdeaLength)
        {
            return Result.Failure<Experiment>(ShramSafalErrors.ExperimentInvalid("ExperimentIdeaText"));
        }

        return Result.Success(new Experiment(id, farmId, plotId, cropCycleId, ideaText, mode, startKind, createdBy, atUtc));
    }

    /// <summary>
    /// He confirms the draft: version 1 is made and locked, and the experiment runs from <paramref name="startDate"/>. The same
    /// <paramref name="versionId"/> again (a replay, a double tap, a restart while offline) is answered with the version already made, nothing new; a
    /// different confirm of an experiment that already has its version 1 is <see cref="ShramSafalErrors.ExperimentConflict"/>.
    /// </summary>
    public Result<ExperimentVersion> Confirm(
        Guid versionId, ExperimentProtocol protocol, DateOnly startDate, bool remindersOn, AiStamp? stamp, UserId by, DateTime atUtc)
    {
        var known = FindVersion(versionId);
        if (known is not null)
        {
            return known.Kind == ExperimentVersionKind.Confirm
                ? Result.Success(known)
                : Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentConflict);
        }

        if (ConfirmedVersionId is not null || Status != ExperimentStatus.Idea)
        {
            return Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentConflict);
        }

        if (versionId == Guid.Empty || by.IsEmpty || protocol is null)
        {
            return Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentInvalid("ExperimentConfirm"));
        }

        if (stamp?.Problem() is { } stampProblem)
        {
            return Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentInvalid(stampProblem));
        }

        var version = new ExperimentVersion(
            versionId, Id, FarmId, versionNo: 1, ExperimentVersionKind.Confirm, protocol, startDate, changeNote: null, saidText: null, stamp, by, atUtc);
        _versions.Add(version);
        ConfirmedVersionId = versionId;
        CurrentVersionNo = 1;
        StartDate = startDate;
        RemindersOn = remindersOn;
        Status = ExperimentStatus.Running;
        ModifiedAtUtc = atUtc;
        return Result.Success(version);
    }

    /// <summary>
    /// A later change of a running experiment (a plan change, one more objective): a new dated version on top of <paramref name="baseVersionNo"/>, which
    /// must be the current one (<see cref="ShramSafalErrors.ExperimentVersionStale"/> otherwise). Version 1 is never touched. The same
    /// <paramref name="versionId"/> again is answered with the version already made.
    /// </summary>
    public Result<ExperimentVersion> NewVersion(
        Guid versionId, int baseVersionNo, ExperimentVersionKind kind, ExperimentProtocol protocol, string? changeNote, string? saidText, AiStamp? stamp,
        UserId by, DateTime atUtc)
    {
        var known = FindVersion(versionId);
        if (known is not null)
        {
            return known.Kind == kind ? Result.Success(known) : Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentConflict);
        }

        if (kind == ExperimentVersionKind.Confirm || versionId == Guid.Empty || by.IsEmpty || protocol is null)
        {
            return Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentInvalid("ExperimentNewVersion"));
        }

        if (Status != ExperimentStatus.Running)
        {
            return Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentNotRunning);
        }

        if (baseVersionNo != CurrentVersionNo)
        {
            return Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentVersionStale);
        }

        if (changeNote is { Length: > ExperimentVersion.MaxChangeNoteLength } || saidText is { Length: > ExperimentVersion.MaxSaidTextLength })
        {
            return Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentInvalid("ExperimentVersionWords"));
        }

        if (stamp?.Problem() is { } stampProblem)
        {
            return Result.Failure<ExperimentVersion>(ShramSafalErrors.ExperimentInvalid(stampProblem));
        }

        var version = new ExperimentVersion(
            versionId, Id, FarmId, CurrentVersionNo + 1, kind, protocol, startDate: null, changeNote, saidText, stamp, by, atUtc);
        _versions.Add(version);
        CurrentVersionNo = version.VersionNo;
        ModifiedAtUtc = atUtc;
        return Result.Success(version);
    }

    /// <summary>
    /// He finishes (done) or stops a running experiment with his own closing words and outcome (never <see cref="Outcome.Base"/>). The same
    /// <paramref name="closeId"/> again is answered as saved with nothing changed; any other close of an experiment that is not running is
    /// <see cref="ShramSafalErrors.ExperimentNotRunning"/>.
    /// </summary>
    public Result Close(Guid closeId, CloseKind kind, string conclusion, InputMode mode, Outcome outcome, UserId by, DateTime atUtc)
    {
        if (CloseId is { } closed && closed == closeId)
        {
            return Result.Success();
        }

        if (Status != ExperimentStatus.Running)
        {
            return Result.Failure(ShramSafalErrors.ExperimentNotRunning);
        }

        if (closeId == Guid.Empty || by.IsEmpty)
        {
            return Result.Failure(ShramSafalErrors.ExperimentInvalid("ExperimentCloseIds"));
        }

        if (outcome == Outcome.Base)
        {
            return Result.Failure(ShramSafalErrors.ExperimentInvalid("ExperimentCloseOutcome"));
        }

        if (string.IsNullOrWhiteSpace(conclusion) || conclusion.Length > MaxConclusionLength)
        {
            return Result.Failure(ShramSafalErrors.ExperimentInvalid("ExperimentConclusion"));
        }

        CloseId = closeId;
        CloseKind = kind;
        Conclusion = conclusion;
        ConclusionMode = mode;
        FinalOutcome = outcome;
        ClosedBy = by;
        ClosedAtUtc = atUtc;
        Status = kind == Experiments.CloseKind.Done ? ExperimentStatus.Done : ExperimentStatus.Stopped;
        ModifiedAtUtc = atUtc;
        return Result.Success();
    }

    private ExperimentVersion? FindVersion(Guid versionId) => _versions.FirstOrDefault(v => v.Id == versionId);
}
