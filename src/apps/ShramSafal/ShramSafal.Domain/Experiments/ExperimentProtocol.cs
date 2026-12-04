using AgriSync.BuildingBlocks.Results;
using ShramSafal.Domain.Common;

namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c)

/// <summary>
/// The whole protocol of one version, as JSON in the FisDraft shape (<c>sync-contract/schemas/payloads/_fis.zod.ts</c>, protocolSchema 1): Sathi's text
/// after the farmer's corrections (title, objectives, criteria, design, plan, science, watch, the English protocol). It is Sathi text, kept apart from
/// his words (the idea, answers, observations and closing words live in their own columns). The shape is checked where it arrives (the sync handler
/// against the contract); the domain keeps it whole and never edits it: a later change is a new version with its own protocol.
/// </summary>
public sealed record ExperimentProtocol
{
    public const int CurrentSchema = 1;
    public const int MaxJsonLength = 64 * 1024;

    private ExperimentProtocol(int schema, string json)
    {
        Schema = schema;
        Json = json;
    }

    public int Schema { get; }

    public string Json { get; }

    public static Result<ExperimentProtocol> Create(string json, int schema = CurrentSchema)
    {
        if (schema != CurrentSchema)
        {
            return Result.Failure<ExperimentProtocol>(ShramSafalErrors.ExperimentInvalid("ExperimentProtocolSchema"));
        }

        var trimmed = json?.Trim();
        if (string.IsNullOrEmpty(trimmed) || trimmed[0] != '{' || trimmed[^1] != '}' || trimmed.Length > MaxJsonLength)
        {
            return Result.Failure<ExperimentProtocol>(ShramSafalErrors.ExperimentInvalid("ExperimentProtocolJson"));
        }

        return Result.Success(new ExperimentProtocol(schema, trimmed));
    }
}
