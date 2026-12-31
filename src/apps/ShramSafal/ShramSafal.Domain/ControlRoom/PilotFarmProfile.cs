// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17)
using AgriSync.BuildingBlocks.Domain;

namespace ShramSafal.Domain.ControlRoom;

/// <summary>
/// The answers of one farm starting profile, each the team's short words as the farmer gave them (the plan gives no fixed list for
/// any of them, so none is a word list: a later list is a founder decision). Empty means not answered, never a "no" (P4).
/// </summary>
public sealed record PilotFarmProfileAnswers(
    string? AgeGroup,
    string? PhoneComfort,
    string? ReadingComfortAndLanguage,
    string? MainCropAndStage,
    string? PlotsUsed,
    string? LabourDependency,
    string? RecordsKeptBefore,
    string? WhoManagesTheFarm,
    string? NetworkAtTheFarm,
    string? WhyTheyTriedIt)
{
    /// <summary>No answer at all.</summary>
    public static PilotFarmProfileAnswers None { get; } = new(null, null, null, null, null, null, null, null, null, null);

    /// <summary>The nine short answers, in the plan's order (the "why they tried it" words are apart: they may be longer).</summary>
    public IReadOnlyList<string?> ShortAnswers =>
    [
        AgeGroup, PhoneComfort, ReadingComfortAndLanguage, MainCropAndStage, PlotsUsed, LabourDependency, RecordsKeptBefore,
        WhoManagesTheFarm, NetworkAtTheFarm,
    ];

    /// <summary>True when at least one answer holds words.</summary>
    public bool AnyGiven => ShortAnswers.Append(WhyTheyTriedIt).Any(a => !string.IsNullOrWhiteSpace(a));

    /// <summary>Every answer trimmed; an empty one becomes null.</summary>
    public PilotFarmProfileAnswers Trimmed() => new(
        Clean(AgeGroup), Clean(PhoneComfort), Clean(ReadingComfortAndLanguage), Clean(MainCropAndStage), Clean(PlotsUsed),
        Clean(LabourDependency), Clean(RecordsKeptBefore), Clean(WhoManagesTheFarm), Clean(NetworkAtTheFarm), Clean(WhyTheyTriedIt));

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();
}

/// <summary>
/// What a team member enters for one farm's starting profile: the farm, the India day it was taken, the farmer's yes or no to
/// giving it, and the answers.
/// </summary>
public sealed record PilotFarmProfileDraft(
    Guid FarmId,
    DateOnly? RecordedOn,
    bool? FarmerSaidYes,
    PilotFarmProfileAnswers Answers);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17). One row of
/// <c>ssf.pilot_farm_profiles</c>: a pilot farm's starting profile, entered by the team in the control room (there is no screen on
/// the farmer's phone).
/// <list type="bullet">
/// <item><b>The farmer's yes first.</b> No answer is stored without it. A farmer who says no is recorded as a no with every answer
/// empty, so the team knows it was asked (the Today check clears) and nothing about him is kept. The yes or no itself must be
/// given: an unknown is never a no (P4).</item>
/// <item><b>One current profile per farm (P3).</b> A row is never edited or removed by the app (the app role holds SELECT and
/// INSERT only). A correction is a NEW row of the same farm naming the row it replaces (<see cref="ReplacesProfileId"/>); the old
/// row stays as history. The database keeps each farm's history one line: one first row per farm, one correction per row.</item>
/// <item><b>Short words, with limits.</b> The nine answers are 100 characters at most each, "why they tried it" 500.</item>
/// <item><b>The privacy exception (P6).</b> The farmer is the data subject of his profile. Owner erasure clears every answer and
/// the "why they tried it" words in place, stamping <see cref="AnswersErasedAtUtc"/>; the farm, the day, the yes, who entered it
/// and the chain stay.</item>
/// </list>
/// </summary>
public sealed class PilotFarmProfile : Entity<Guid>
{
    public const int MaxAnswerLength = 100;
    public const int MaxWhyTriedLength = 500;

    public const string FarmRequired = "pilot.profile_farm_required";
    public const string DateRequired = "pilot.profile_date_required";
    public const string DateInFuture = "pilot.profile_date_in_future";
    public const string YesOrNoRequired = "pilot.profile_yes_or_no_required";
    public const string AnswersWithoutYes = "pilot.profile_answers_without_yes";
    public const string AnswersRequired = "pilot.profile_answers_required";
    public const string AnswerTooLong = "pilot.profile_answer_too_long";
    public const string WhyTriedTooLong = "pilot.profile_why_tried_too_long";

    private PilotFarmProfile() : base(Guid.Empty)
    {
    }

    private PilotFarmProfile(Guid id) : base(id)
    {
    }

    public Guid FarmId { get; private set; }

    /// <summary>The India day the profile was taken.</summary>
    public DateOnly RecordedOn { get; private set; }

    /// <summary>The farmer's yes to giving his profile; false is a recorded no, with every answer empty.</summary>
    public bool FarmerSaidYes { get; private set; }

    public string? AgeGroup { get; private set; }

    public string? PhoneComfort { get; private set; }

    public string? ReadingComfortAndLanguage { get; private set; }

    public string? MainCropAndStage { get; private set; }

    public string? PlotsUsed { get; private set; }

    public string? LabourDependency { get; private set; }

    public string? RecordsKeptBefore { get; private set; }

    public string? WhoManagesTheFarm { get; private set; }

    public string? NetworkAtTheFarm { get; private set; }

    public string? WhyTheyTriedIt { get; private set; }

    /// <summary>When owner erasure cleared the answers (null while they stand or were never given).</summary>
    public DateTime? AnswersErasedAtUtc { get; private set; }

    public Guid EnteredByUserId { get; private set; }

    public DateTime EnteredAtUtc { get; private set; }

    public Guid? ReplacesProfileId { get; private set; }

    /// <summary>The answers as stored.</summary>
    public PilotFarmProfileAnswers Answers => new(
        AgeGroup, PhoneComfort, ReadingComfortAndLanguage, MainCropAndStage, PlotsUsed, LabourDependency, RecordsKeptBefore,
        WhoManagesTheFarm, NetworkAtTheFarm, WhyTheyTriedIt);

    /// <summary>The stable code that says why this draft cannot be recorded on <paramref name="nowUtc"/>; null when it can.</summary>
    public static string? Refusal(PilotFarmProfileDraft draft, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(draft);
        ArgumentNullException.ThrowIfNull(draft.Answers);

        if (draft.FarmId == Guid.Empty)
        {
            return FarmRequired;
        }

        if (draft.RecordedOn is not { } day)
        {
            return DateRequired;
        }

        if (day > PilotResearchEvent.IstDay(nowUtc))
        {
            return DateInFuture;
        }

        if (draft.FarmerSaidYes is not { } yes)
        {
            return YesOrNoRequired;
        }

        var answers = draft.Answers.Trimmed();
        if (!yes)
        {
            return answers.AnyGiven ? AnswersWithoutYes : null;
        }

        if (!answers.AnyGiven)
        {
            return AnswersRequired;
        }

        if (answers.ShortAnswers.Any(a => a is { Length: > MaxAnswerLength }))
        {
            return AnswerTooLong;
        }

        return answers.WhyTheyTriedIt is { Length: > MaxWhyTriedLength } ? WhyTriedTooLong : null;
    }

    public static PilotFarmProfile Record(
        Guid id, PilotFarmProfileDraft draft, DateTime nowUtc, Guid enteredByUserId, Guid? replacesProfileId)
    {
        if (Refusal(draft, nowUtc) is { } refusal)
        {
            throw new InvalidOperationException($"This starting profile cannot be recorded: {refusal}.");
        }

        if (id == Guid.Empty)
        {
            throw new ArgumentException("A starting profile needs an id.", nameof(id));
        }

        if (enteredByUserId == Guid.Empty)
        {
            throw new ArgumentException("A starting profile needs the person who entered it.", nameof(enteredByUserId));
        }

        if (replacesProfileId == id)
        {
            throw new ArgumentException("A starting profile cannot replace itself.", nameof(replacesProfileId));
        }

        var a = draft.Answers.Trimmed();
        return new PilotFarmProfile(id)
        {
            FarmId = draft.FarmId,
            RecordedOn = draft.RecordedOn!.Value,
            FarmerSaidYes = draft.FarmerSaidYes!.Value,
            AgeGroup = a.AgeGroup,
            PhoneComfort = a.PhoneComfort,
            ReadingComfortAndLanguage = a.ReadingComfortAndLanguage,
            MainCropAndStage = a.MainCropAndStage,
            PlotsUsed = a.PlotsUsed,
            LabourDependency = a.LabourDependency,
            RecordsKeptBefore = a.RecordsKeptBefore,
            WhoManagesTheFarm = a.WhoManagesTheFarm,
            NetworkAtTheFarm = a.NetworkAtTheFarm,
            WhyTheyTriedIt = a.WhyTheyTriedIt,
            EnteredByUserId = enteredByUserId,
            EnteredAtUtc = nowUtc,
            ReplacesProfileId = replacesProfileId,
        };
    }

    /// <summary>
    /// The rows still standing: every row no later row replaces (a corrected row stays as history), entered before
    /// <paramref name="countedAtUtc"/>. One per farm.
    /// </summary>
    public static IReadOnlyList<PilotFarmProfile> Current(IReadOnlyList<PilotFarmProfile> rows, DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        var known = rows.Where(r => r.EnteredAtUtc < countedAtUtc).ToList();
        var replaced = known.Where(r => r.ReplacesProfileId is not null).Select(r => r.ReplacesProfileId!.Value).ToHashSet();
        return known.Where(r => !replaced.Contains(r.Id)).ToList();
    }

    /// <summary>
    /// The farms whose starting profile was taken (a recorded no counts: the farmer was asked), as of <paramref name="countedAtUtc"/>.
    /// </summary>
    public static IReadOnlySet<Guid> FarmsWithProfile(IReadOnlyList<PilotFarmProfile> rows, DateTime countedAtUtc) =>
        Current(rows, countedAtUtc).Select(r => r.FarmId).ToHashSet();
}
