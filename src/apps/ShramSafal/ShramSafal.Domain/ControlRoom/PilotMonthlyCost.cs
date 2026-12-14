// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13)
using AgriSync.BuildingBlocks.Domain;

namespace ShramSafal.Domain.ControlRoom;

/// <summary>The three kinds of the team's monthly pilot cost (plan v2 T13).</summary>
public enum PilotCostKind
{
    Technology = 1,
    TeamTime = 2,
    VisitsAndTravel = 3,
}

/// <summary>
/// What a team member enters for one cost of one month: the month (any day of it; the first day is kept), the kind, the whole
/// rupees, whether it is a one-off research cost (kept apart from what serving the pilot costs), and an optional note.
/// </summary>
public sealed record PilotMonthlyCostDraft(
    DateOnly? Month,
    PilotCostKind Kind,
    long? Rupees,
    bool OneOffResearch,
    string? Note);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13). One row of
/// <c>ssf.pilot_monthly_costs</c>: what serving the pilot cost the team in one month, of one kind.
/// <list type="bullet">
/// <item><b>Append-only (P3).</b> A row is never edited or removed by the app (the app role holds SELECT and INSERT only). A
/// correction is a NEW row that names the row it replaces (<see cref="ReplacesCostId"/>); the old row stays as history and is no
/// longer counted.</item>
/// <item><b>Whole rupees, never negative.</b> The team's own cost, shown on the staff console only: never a price, never a bill,
/// never on a farmer's screen.</item>
/// <item><b>The note is the team's words about its own spending</b> (500 characters at most). It carries no farm and no person: the
/// row has no farm id and no person id, and the form (T14) asks for no farmer's name or number.</item>
/// </list>
/// </summary>
public sealed class PilotMonthlyCost : Entity<Guid>
{
    public const int MaxNoteLength = 500;

    public const string MonthRequired = "pilot.cost_month_required";
    public const string RupeesRequired = "pilot.cost_rupees_required";
    public const string RupeesNegative = "pilot.cost_rupees_negative";
    public const string KindUnknown = "pilot.cost_kind_unknown";
    public const string NoteTooLong = "pilot.cost_note_too_long";

    private PilotMonthlyCost() : base(Guid.Empty)
    {
    }

    private PilotMonthlyCost(Guid id) : base(id)
    {
    }

    /// <summary>The first day of the India calendar month the cost belongs to.</summary>
    public DateOnly Month { get; private set; }

    public PilotCostKind Kind { get; private set; }

    public long Rupees { get; private set; }

    public bool OneOffResearch { get; private set; }

    public string? Note { get; private set; }

    public Guid EnteredByUserId { get; private set; }

    public DateTime EnteredAtUtc { get; private set; }

    public Guid? ReplacesCostId { get; private set; }

    /// <summary>The first day of the month <paramref name="day"/> is in.</summary>
    public static DateOnly MonthOf(DateOnly day) => new(day.Year, day.Month, 1);

    /// <summary>The stable code that says why this draft cannot be recorded; null when it can.</summary>
    public static string? Refusal(PilotMonthlyCostDraft draft)
    {
        ArgumentNullException.ThrowIfNull(draft);

        if (draft.Month is null)
        {
            return MonthRequired;
        }

        if (!Enum.IsDefined(draft.Kind))
        {
            return KindUnknown;
        }

        if (draft.Rupees is null)
        {
            return RupeesRequired;
        }

        if (draft.Rupees < 0)
        {
            return RupeesNegative;
        }

        if (draft.Note?.Trim() is { Length: > MaxNoteLength })
        {
            return NoteTooLong;
        }

        return null;
    }

    public static PilotMonthlyCost Record(
        Guid id, PilotMonthlyCostDraft draft, DateTime nowUtc, Guid enteredByUserId, Guid? replacesCostId)
    {
        if (Refusal(draft) is { } refusal)
        {
            throw new InvalidOperationException($"This cost cannot be recorded: {refusal}.");
        }

        if (id == Guid.Empty)
        {
            throw new ArgumentException("A cost needs an id.", nameof(id));
        }

        if (enteredByUserId == Guid.Empty)
        {
            throw new ArgumentException("A cost needs the person who entered it.", nameof(enteredByUserId));
        }

        if (replacesCostId == id)
        {
            throw new ArgumentException("A cost cannot replace itself.", nameof(replacesCostId));
        }

        var note = draft.Note?.Trim();
        return new PilotMonthlyCost(id)
        {
            Month = MonthOf(draft.Month!.Value),
            Kind = draft.Kind,
            Rupees = draft.Rupees!.Value,
            OneOffResearch = draft.OneOffResearch,
            Note = string.IsNullOrEmpty(note) ? null : note,
            EnteredByUserId = enteredByUserId,
            EnteredAtUtc = nowUtc,
            ReplacesCostId = replacesCostId,
        };
    }

    /// <summary>
    /// The rows still counted: every row no later row replaces (a corrected row stays as history and is left out), entered before
    /// <paramref name="countedAtUtc"/>.
    /// </summary>
    public static IReadOnlyList<PilotMonthlyCost> Current(IReadOnlyList<PilotMonthlyCost> rows, DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        var known = rows.Where(r => r.EnteredAtUtc < countedAtUtc).ToList();
        var replaced = known.Where(r => r.ReplacesCostId is not null).Select(r => r.ReplacesCostId!.Value).ToHashSet();
        return known.Where(r => !replaced.Contains(r.Id)).ToList();
    }
}

/// <summary>The words <c>ssf.pilot_monthly_costs</c> stores and the route sends and accepts.</summary>
public static class PilotMonthlyCostWords
{
    public static PilotWordList<PilotCostKind> Kind { get; } = new(
        (PilotCostKind.Technology, "technology"),
        (PilotCostKind.TeamTime, "team_time"),
        (PilotCostKind.VisitsAndTravel, "visits_and_travel"));
}
