using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;

namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c)

/// <summary>
/// One dated version of an experiment's protocol (<c>ssf.experiment_versions</c>, append-only). Version 1 is the confirm and is locked: every later
/// change (a plan change, one more objective) is a new version with its own id, number, author and time, and the whole protocol as of that version.
/// Made only by <see cref="Experiment.Confirm"/> and <see cref="Experiment.NewVersion"/>.
/// <para><see cref="ProtocolJson"/> is Sathi text (after his corrections); <see cref="ChangeNote"/> and <see cref="SaidText"/> are his own words.</para>
/// </summary>
public sealed class ExperimentVersion : Entity<Guid>
{
    public const int MaxChangeNoteLength = 200;
    public const int MaxSaidTextLength = 600;

    private ExperimentVersion() : base(Guid.Empty) { } // EF Core

    internal ExperimentVersion(
        Guid id, Guid experimentId, FarmId farmId, int versionNo, ExperimentVersionKind kind, ExperimentProtocol protocol, DateOnly? startDate,
        string? changeNote, string? saidText, AiStamp? stamp, UserId createdBy, DateTime createdAtUtc)
        : base(id)
    {
        ExperimentId = experimentId;
        FarmId = farmId;
        VersionNo = versionNo;
        Kind = kind;
        ProtocolSchema = protocol.Schema;
        ProtocolJson = protocol.Json;
        StartDate = startDate;
        ChangeNote = changeNote;
        SaidText = saidText;
        PromptVersion = stamp?.PromptVersion;
        PromptHash = stamp?.PromptHash;
        Model = stamp?.Model;
        CreatedBy = createdBy;
        CreatedAtUtc = createdAtUtc;
    }

    public Guid ExperimentId { get; private set; }
    public FarmId FarmId { get; private set; }
    public int VersionNo { get; private set; }
    public ExperimentVersionKind Kind { get; private set; }
    public int ProtocolSchema { get; private set; }

    /// <summary>The whole protocol as of this version (FisDraft JSON). Sathi text; never edited.</summary>
    public string ProtocolJson { get; private set; } = null!;

    /// <summary>Day 0 of the plan, on the confirm only.</summary>
    public DateOnly? StartDate { get; private set; }

    /// <summary>His words about a plan change (may be empty), or null.</summary>
    public string? ChangeNote { get; private set; }

    /// <summary>His words for one more objective, or null.</summary>
    public string? SaidText { get; private set; }

    public string? PromptVersion { get; private set; }
    public string? PromptHash { get; private set; }
    public string? Model { get; private set; }
    public UserId CreatedBy { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }

    /// <summary>The Sathi stamp of this version's text, or null when no Sathi text came with it.</summary>
    public AiStamp? Stamp => PromptVersion is null || PromptHash is null || Model is null ? null : new AiStamp(PromptVersion, PromptHash, Model);
}
