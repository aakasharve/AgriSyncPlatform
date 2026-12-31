// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18)
using AgriSync.BuildingBlocks.Domain;

namespace ShramSafal.Domain.ControlRoom;

/// <summary>Whose recording a voice check is about (plan v2 T18).</summary>
public enum PilotVoiceRecordingFrom
{
    /// <summary>A recording our team made to test the app (made-up farm work, no farmer's voice): the only kind taken for now.</summary>
    TeamTest = 1,

    /// <summary>A farmer's own recording: refused until the legal check approves the consent notice (<c>CurrentConsentWording</c>).</summary>
    Farmer = 2,
}

/// <summary>How the app did on one key detail of a recording.</summary>
public enum PilotVoiceDetail
{
    Right = 1,
    Wrong = 2,

    /// <summary>The recording did not say this detail and the app added none: neither right nor wrong.</summary>
    NotSaid = 3,
}

/// <summary>The kind of the miss of a check with a wrong detail (plan v2 T18): the pile it goes on.</summary>
public enum PilotVoiceMiss
{
    HeardWrong = 1,
    UnderstoodWrong = 2,
    Added = 3,
    Missing = 4,
}

/// <summary>
/// What a team member enters for one voice check: the India day it was checked, whose recording it is and a short label for it,
/// the speech and understanding models with their versions and the prompt version (each as the team types it), what was said
/// (checked by a person) and what the app got, how the app did on the plot, the workers, the amount and the money, the kind of
/// the miss, how many seconds the wait was and what it cost (in the cost units the app's voice tries record).
/// </summary>
public sealed record PilotVoiceCheckDraft(
    DateOnly? CheckedOn,
    PilotVoiceRecordingFrom RecordingFrom,
    string? RecordingLabel,
    string? SpeechModel,
    string? SpeechModelVersion,
    string? UnderstandingModel,
    string? UnderstandingModelVersion,
    string? PromptVersion,
    string? WhatWasSaid,
    string? WhatTheAppGot,
    PilotVoiceDetail Plot,
    PilotVoiceDetail Workers,
    PilotVoiceDetail Amount,
    PilotVoiceDetail Money,
    PilotVoiceMiss? KindOfMiss,
    decimal? WaitSeconds,
    decimal? CostUnits);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18). One row of
/// <c>ssf.pilot_voice_checks</c>: a person on our team played one recording, wrote down what was said, and marked what the app got
/// right and wrong. Tile 8 ("Voice got details right") counts from it.
/// <list type="bullet">
/// <item><b>Team test recordings only, for now.</b> A check about a farmer's own recording is refused
/// (<see cref="FarmerRecordingWaitsForConsent"/>) until the legal check approves the consent notice. The row keeps a short label
/// for the recording, never the sound: nothing is uploaded and no farm or person is named.</item>
/// <item><b>Models as the team types them.</b> The speech model and version (the words <c>ai_jobs.transcript_provider</c> and
/// <c>transcript_model_version</c> keep), the understanding model and version and the prompt version are free words, never a fixed
/// list: a new model needs no code change.</item>
/// <item><b>Every detail right counts once per check</b> (<see cref="EveryDetailRight"/>): no detail wrong and at least one right.
/// A detail the recording did not say is neither.</item>
/// <item><b>Append-only (P3).</b> A correction is a NEW row naming the row it replaces (<see cref="ReplacesCheckId"/>); the old row
/// stays as history and is no longer counted.</item>
/// </list>
/// </summary>
public sealed class PilotVoiceCheck : Entity<Guid>
{
    public const int MaxLabelLength = 100;
    public const int MaxModelLength = 64;
    public const int MaxVersionLength = 128;
    public const int MaxWordsLength = 1000;

    /// <summary>The longest wait a check may give (an hour), in seconds.</summary>
    public const decimal MaxWaitSeconds = 3600m;

    /// <summary>The largest cost a check may give, in cost units (the <c>ai_job_attempts.estimated_cost_units</c> column's own limit).</summary>
    public const decimal MaxCostUnits = 999_999.9999m;

    public const string DateRequired = "pilot.voice_check_date_required";
    public const string DateInFuture = "pilot.voice_check_date_in_future";
    public const string FarmerRecordingWaitsForConsent = "pilot.voice_check_farmer_recording_waits_for_consent";
    public const string LabelRequired = "pilot.voice_check_label_required";
    public const string VersionsRequired = "pilot.voice_check_versions_required";
    public const string WordsRequired = "pilot.voice_check_words_required";
    public const string TooLong = "pilot.voice_check_too_long";
    public const string NoDetailSaid = "pilot.voice_check_no_detail_said";
    public const string MissKindRequired = "pilot.voice_check_miss_kind_required";
    public const string MissKindWithoutMiss = "pilot.voice_check_miss_kind_without_miss";
    public const string WaitOutOfRange = "pilot.voice_check_wait_out_of_range";
    public const string CostOutOfRange = "pilot.voice_check_cost_out_of_range";

    private PilotVoiceCheck() : base(Guid.Empty)
    {
    }

    private PilotVoiceCheck(Guid id) : base(id)
    {
    }

    /// <summary>The India day the recording was checked.</summary>
    public DateOnly CheckedOn { get; private set; }

    public PilotVoiceRecordingFrom RecordingFrom { get; private set; }

    public string RecordingLabel { get; private set; } = string.Empty;

    public string SpeechModel { get; private set; } = string.Empty;

    public string SpeechModelVersion { get; private set; } = string.Empty;

    public string UnderstandingModel { get; private set; } = string.Empty;

    public string UnderstandingModelVersion { get; private set; } = string.Empty;

    public string PromptVersion { get; private set; } = string.Empty;

    /// <summary>What was said, written down by the person who checked it.</summary>
    public string WhatWasSaid { get; private set; } = string.Empty;

    public string WhatTheAppGot { get; private set; } = string.Empty;

    public PilotVoiceDetail Plot { get; private set; }

    public PilotVoiceDetail Workers { get; private set; }

    public PilotVoiceDetail Amount { get; private set; }

    public PilotVoiceDetail Money { get; private set; }

    public PilotVoiceMiss? KindOfMiss { get; private set; }

    public decimal? WaitSeconds { get; private set; }

    public decimal? CostUnits { get; private set; }

    public Guid EnteredByUserId { get; private set; }

    public DateTime EnteredAtUtc { get; private set; }

    public Guid? ReplacesCheckId { get; private set; }

    /// <summary>The four key details, in the plan's order.</summary>
    public IReadOnlyList<PilotVoiceDetail> Details => [Plot, Workers, Amount, Money];

    /// <summary>Every key detail right: none wrong and at least one right (a detail not said is neither). Once per check.</summary>
    public bool EveryDetailRight => Details.All(d => d != PilotVoiceDetail.Wrong) && Details.Any(d => d == PilotVoiceDetail.Right);

    /// <summary>The stable code that says why this draft cannot be recorded on <paramref name="nowUtc"/>; null when it can.</summary>
    public static string? Refusal(PilotVoiceCheckDraft draft, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(draft);

        if (draft.CheckedOn is not { } day)
        {
            return DateRequired;
        }

        if (day > PilotResearchEvent.IstDay(nowUtc))
        {
            return DateInFuture;
        }

        // Farmers' own recordings wait for the legal check of the consent notice (CurrentConsentWording); team test recordings only.
        if (draft.RecordingFrom != PilotVoiceRecordingFrom.TeamTest)
        {
            return FarmerRecordingWaitsForConsent;
        }

        if (Clean(draft.RecordingLabel) is null)
        {
            return LabelRequired;
        }

        if (new[] { draft.SpeechModel, draft.SpeechModelVersion, draft.UnderstandingModel, draft.UnderstandingModelVersion, draft.PromptVersion }
            .Any(v => Clean(v) is null))
        {
            return VersionsRequired;
        }

        if (Clean(draft.WhatWasSaid) is null || Clean(draft.WhatTheAppGot) is null)
        {
            return WordsRequired;
        }

        if (Clean(draft.RecordingLabel)!.Length > MaxLabelLength
            || Clean(draft.SpeechModel)!.Length > MaxModelLength
            || Clean(draft.UnderstandingModel)!.Length > MaxModelLength
            || Clean(draft.SpeechModelVersion)!.Length > MaxVersionLength
            || Clean(draft.UnderstandingModelVersion)!.Length > MaxVersionLength
            || Clean(draft.PromptVersion)!.Length > MaxVersionLength
            || Clean(draft.WhatWasSaid)!.Length > MaxWordsLength
            || Clean(draft.WhatTheAppGot)!.Length > MaxWordsLength)
        {
            return TooLong;
        }

        PilotVoiceDetail[] details = [draft.Plot, draft.Workers, draft.Amount, draft.Money];
        if (details.Any(d => !Enum.IsDefined(d)) || details.All(d => d == PilotVoiceDetail.NotSaid))
        {
            return NoDetailSaid;
        }

        var missed = details.Any(d => d == PilotVoiceDetail.Wrong);
        if (missed && draft.KindOfMiss is null)
        {
            return MissKindRequired;
        }

        if (!missed && draft.KindOfMiss is not null)
        {
            return MissKindWithoutMiss;
        }

        if (draft.KindOfMiss is { } miss && !Enum.IsDefined(miss))
        {
            return MissKindRequired;
        }

        if (draft.WaitSeconds is { } wait && (wait < 0 || wait > MaxWaitSeconds))
        {
            return WaitOutOfRange;
        }

        return draft.CostUnits is { } cost && (cost < 0 || cost > MaxCostUnits) ? CostOutOfRange : null;
    }

    public static PilotVoiceCheck Record(Guid id, PilotVoiceCheckDraft draft, DateTime nowUtc, Guid enteredByUserId, Guid? replacesCheckId)
    {
        if (Refusal(draft, nowUtc) is { } refusal)
        {
            throw new InvalidOperationException($"This voice check cannot be recorded: {refusal}.");
        }

        if (id == Guid.Empty)
        {
            throw new ArgumentException("A voice check needs an id.", nameof(id));
        }

        if (enteredByUserId == Guid.Empty)
        {
            throw new ArgumentException("A voice check needs the person who entered it.", nameof(enteredByUserId));
        }

        if (replacesCheckId == id)
        {
            throw new ArgumentException("A voice check cannot replace itself.", nameof(replacesCheckId));
        }

        return new PilotVoiceCheck(id)
        {
            CheckedOn = draft.CheckedOn!.Value,
            RecordingFrom = draft.RecordingFrom,
            RecordingLabel = Clean(draft.RecordingLabel)!,
            SpeechModel = Clean(draft.SpeechModel)!,
            SpeechModelVersion = Clean(draft.SpeechModelVersion)!,
            UnderstandingModel = Clean(draft.UnderstandingModel)!,
            UnderstandingModelVersion = Clean(draft.UnderstandingModelVersion)!,
            PromptVersion = Clean(draft.PromptVersion)!,
            WhatWasSaid = Clean(draft.WhatWasSaid)!,
            WhatTheAppGot = Clean(draft.WhatTheAppGot)!,
            Plot = draft.Plot,
            Workers = draft.Workers,
            Amount = draft.Amount,
            Money = draft.Money,
            KindOfMiss = draft.KindOfMiss,
            WaitSeconds = draft.WaitSeconds,
            CostUnits = draft.CostUnits,
            EnteredByUserId = enteredByUserId,
            EnteredAtUtc = nowUtc,
            ReplacesCheckId = replacesCheckId,
        };
    }

    /// <summary>
    /// The checks still counted: every row no later row replaces (a corrected row stays as history and is left out), entered before
    /// <paramref name="countedAtUtc"/>.
    /// </summary>
    public static IReadOnlyList<PilotVoiceCheck> Current(IReadOnlyList<PilotVoiceCheck> rows, DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        var known = rows.Where(r => r.EnteredAtUtc < countedAtUtc).ToList();
        var replaced = known.Where(r => r.ReplacesCheckId is not null).Select(r => r.ReplacesCheckId!.Value).ToHashSet();
        return known.Where(r => !replaced.Contains(r.Id)).ToList();
    }

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();
}

/// <summary>The words <c>ssf.pilot_voice_checks</c> stores and the route sends and accepts.</summary>
public static class PilotVoiceCheckWords
{
    public static PilotWordList<PilotVoiceRecordingFrom> RecordingFrom { get; } = new(
        (PilotVoiceRecordingFrom.TeamTest, "team_test"),
        (PilotVoiceRecordingFrom.Farmer, "farmer"));

    public static PilotWordList<PilotVoiceDetail> Detail { get; } = new(
        (PilotVoiceDetail.Right, "right"),
        (PilotVoiceDetail.Wrong, "wrong"),
        (PilotVoiceDetail.NotSaid, "not_said"));

    public static PilotWordList<PilotVoiceMiss> Miss { get; } = new(
        (PilotVoiceMiss.HeardWrong, "heard_wrong"),
        (PilotVoiceMiss.UnderstoodWrong, "understood_wrong"),
        (PilotVoiceMiss.Added, "added"),
        (PilotVoiceMiss.Missing, "missing"));
}
