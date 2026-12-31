// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15)
using AgriSync.BuildingBlocks.Domain;

namespace ShramSafal.Domain.ControlRoom;

/// <summary>Where a Today item stands (plan v2 T15): open (someone has it), done, or dropped.</summary>
public enum PilotActionStatus
{
    Open = 1,
    Done = 2,
    Dropped = 3,
}

/// <summary>
/// What a team member enters for one Today item: the item, its farm (none for an item about the whole system), the owner (EITHER a
/// person of <c>ssf.control_room_people</c>, <see cref="OwnerPersonId"/>, OR the founder, <see cref="OwnerIsFounder"/>: the
/// Platform Owner seat has no person row; the CTO's decision of 15 Dec), the due date, the status, and what happened (needed to
/// close or drop it).
/// </summary>
public sealed record PilotActionDraft(
    string? ItemKey,
    Guid? FarmId,
    Guid? OwnerPersonId,
    DateOnly? DueDate,
    PilotActionStatus Status,
    string? Resolution,
    bool OwnerIsFounder = false);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15). One row of
/// <c>ssf.pilot_actions</c>: a team member took, closed or dropped one Today item.
/// <list type="bullet">
/// <item><b>Append-only (P3).</b> A row is never edited or removed by the app (the app role holds SELECT and INSERT only). Taking an
/// item, closing it or dropping it adds a NEW row naming the row it follows (<see cref="ReplacesActionId"/>); the newest row of an
/// item is where it stands, and every older row stays as its history.</item>
/// <item><b>Every row has an owner and a due date.</b> The owner is exactly one of: a person of <c>ssf.control_room_people</c>, by
/// its id, or the founder (<see cref="OwnerIsFounder"/>, no person id: the founder has no person row). Never both, never neither;
/// the table's own check says the same.</item>
/// <item><b>Closing says what happened.</b> A done or dropped row needs <see cref="Resolution"/> (500 characters at most).</item>
/// <item><b>The privacy exception (P6).</b> <see cref="Resolution"/> is the team's free words about a farm. Owner erasure removes it in
/// place, stamping <see cref="ResolutionErasedAtUtc"/>; the item, the farm, the owner, the dates, the status and the chain stay.</item>
/// </list>
/// </summary>
public sealed class PilotAction : Entity<Guid>
{
    public const int MaxItemKeyLength = 120;
    public const int MaxResolutionLength = 500;

    public const string ItemRequired = "pilot.action_item_required";
    public const string ItemTooLong = "pilot.action_item_too_long";
    public const string FarmEmpty = "pilot.action_farm_empty";
    public const string OwnerRequired = "pilot.action_owner_required";
    public const string OwnerTwoKinds = "pilot.action_owner_two_kinds";
    public const string DueRequired = "pilot.action_due_required";
    public const string ResolutionRequired = "pilot.action_resolution_required";
    public const string ResolutionTooLong = "pilot.action_resolution_too_long";

    private PilotAction() : base(Guid.Empty)
    {
    }

    private PilotAction(Guid id) : base(id)
    {
    }

    public string ItemKey { get; private set; } = string.Empty;

    public Guid? FarmId { get; private set; }

    /// <summary>The team person who owns the item; null exactly when the founder owns it (<see cref="OwnerIsFounder"/>).</summary>
    public Guid? OwnerPersonId { get; private set; }

    /// <summary>True when the founder (the Platform Owner seat, who has no person row) owns the item.</summary>
    public bool OwnerIsFounder { get; private set; }

    public DateOnly DueDate { get; private set; }

    public PilotActionStatus Status { get; private set; }

    public string? Resolution { get; private set; }

    public DateTime? ResolutionErasedAtUtc { get; private set; }

    public Guid EnteredByUserId { get; private set; }

    public DateTime EnteredAtUtc { get; private set; }

    public Guid? ReplacesActionId { get; private set; }

    /// <summary>The stable code that says why this draft cannot be recorded; null when it can.</summary>
    public static string? Refusal(PilotActionDraft draft)
    {
        ArgumentNullException.ThrowIfNull(draft);

        var item = draft.ItemKey?.Trim();
        if (string.IsNullOrEmpty(item))
        {
            return ItemRequired;
        }

        if (item.Length > MaxItemKeyLength)
        {
            return ItemTooLong;
        }

        if (draft.FarmId == Guid.Empty)
        {
            return FarmEmpty;
        }

        // Exactly one kind of owner: the founder (no person id at all), or a person of the team (a real id).
        if (draft.OwnerIsFounder)
        {
            if (draft.OwnerPersonId is not null)
            {
                return OwnerTwoKinds;
            }
        }
        else if (draft.OwnerPersonId is null || draft.OwnerPersonId == Guid.Empty)
        {
            return OwnerRequired;
        }

        if (draft.DueDate is null)
        {
            return DueRequired;
        }

        var resolution = draft.Resolution?.Trim();
        if (resolution is { Length: > MaxResolutionLength })
        {
            return ResolutionTooLong;
        }

        if (draft.Status != PilotActionStatus.Open && string.IsNullOrEmpty(resolution))
        {
            return ResolutionRequired;
        }

        return null;
    }

    public static PilotAction Record(Guid id, PilotActionDraft draft, DateTime nowUtc, Guid enteredByUserId, Guid? replacesActionId)
    {
        if (Refusal(draft) is { } refusal)
        {
            throw new InvalidOperationException($"This action cannot be recorded: {refusal}.");
        }

        if (id == Guid.Empty)
        {
            throw new ArgumentException("An action needs an id.", nameof(id));
        }

        if (enteredByUserId == Guid.Empty)
        {
            throw new ArgumentException("An action needs the person who entered it.", nameof(enteredByUserId));
        }

        if (replacesActionId == id)
        {
            throw new ArgumentException("An action cannot follow itself.", nameof(replacesActionId));
        }

        var resolution = draft.Resolution?.Trim();
        return new PilotAction(id)
        {
            ItemKey = draft.ItemKey!.Trim(),
            FarmId = draft.FarmId,
            OwnerPersonId = draft.OwnerIsFounder ? null : draft.OwnerPersonId,
            OwnerIsFounder = draft.OwnerIsFounder,
            DueDate = draft.DueDate!.Value,
            Status = draft.Status,
            Resolution = string.IsNullOrEmpty(resolution) ? null : resolution,
            EnteredByUserId = enteredByUserId,
            EnteredAtUtc = nowUtc,
            ReplacesActionId = replacesActionId,
        };
    }
}

/// <summary>The words <c>ssf.pilot_actions</c> stores and the route sends and accepts.</summary>
public static class PilotActionWords
{
    public static PilotWordList<PilotActionStatus> Status { get; } = new(
        (PilotActionStatus.Open, "open"),
        (PilotActionStatus.Done, "done"),
        (PilotActionStatus.Dropped, "dropped"));
}
