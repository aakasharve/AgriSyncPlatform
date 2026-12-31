// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>
/// What a team member sends to take (<c>open</c>), close (<c>done</c>) or drop (<c>dropped</c>) one Today item: the item's key as
/// the Today list gives it, its farm (none for an item about the whole system or a release), the owner (a person of the team, by
/// <see cref="OwnerPersonId"/>, OR the founder, <see cref="OwnerIsFounder"/> with no person id), the due date, and what happened
/// (needed to close or drop it).
/// </summary>
public sealed record AddPilotActionCommand(
    Guid ActorUserId,
    string? ItemKey,
    Guid? FarmId,
    Guid? OwnerPersonId,
    DateOnly? DueDate,
    string? Status,
    string? Resolution,
    bool OwnerIsFounder = false);

/// <summary>One action row as the route sends it back.</summary>
public sealed record PilotActionDto(
    Guid ActionId,
    string ItemKey,
    Guid? FarmId,
    Guid? OwnerPersonId,
    bool OwnerIsFounder,
    DateOnly DueDate,
    string Status,
    string? Resolution,
    bool ResolutionErased,
    Guid EnteredByUserId,
    DateTime EnteredAtUtc,
    Guid? ReplacesActionId)
{
    public static PilotActionDto From(PilotAction a) => new(
        a.Id,
        a.ItemKey,
        a.FarmId,
        a.OwnerPersonId,
        a.OwnerIsFounder,
        a.DueDate,
        PilotActionWords.Status.Word(a.Status),
        a.Resolution,
        a.ResolutionErasedAtUtc is not null,
        a.EnteredByUserId,
        a.EnteredAtUtc,
        a.ReplacesActionId);
}

/// <summary>
/// Adds one row to <c>ssf.pilot_actions</c> (plan v2 T15). Everything that can be checked without reading is checked first (the
/// status word, the row's own rules, the item key and its farm), so a refused entry writes no cross-farm audit row. Then the owner
/// must be an active person of the team (<c>ssf.control_room_people</c>), or the founder (the CTO's decision of 15 Dec; below), a
/// follow-up's research event must exist on that farm, the step must change where the item stands (a repeat of its newest row, as a
/// second tap would send, is refused), and the farm must exist (one audited read). The new row follows the item's newest row;
/// nothing is ever changed or removed. The route gate (tick <c>visits.mine</c> on a Platform seat) is the endpoint's.
/// <para><b>The founder as owner.</b> The founder holds the Platform Owner seat and has no person row, so an item the founder owns
/// names no person. Only the founder makes the founder an item's owner (found with the read the People page finds its founder row
/// with, <see cref="IControlRoomStore.PlatformOwnerUserIdsAsync"/>, so it is refused once the seat is given up). Closing or dropping an
/// item the founder already owns keeps the founder as its owner, whoever on the team does it, while someone holds the seat; a team
/// person can never make the founder the owner otherwise.</para>
/// </summary>
public sealed class AddPilotActionHandler(
    IPilotActionStore store,
    IControlRoomStore people,
    IPilotResearchEventStore researchEvents,
    IClock clock)
{
    public const string WordUnknown = "pilot.word_unknown";
    public const string ItemUnknown = "pilot.action_item_unknown";
    public const string ItemFarmMismatch = "pilot.action_item_farm_mismatch";
    public const string OwnerNotOnTeam = "pilot.action_owner_not_on_team";
    public const string FarmNotFound = "pilot.farm_not_found";
    public const string FollowUpNotFound = "pilot.action_follow_up_not_found";
    public const string ItemChanged = "pilot.action_item_changed";
    public const string OwnerNotFounder = "pilot.action_owner_not_founder";
    public const string NoChange = "pilot.action_no_change";

    public async Task<Result<PilotActionDto>> HandleAsync(AddPilotActionCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        if (!PilotActionWords.Status.TryParse(command.Status, out var status))
        {
            return Fail(Error.Validation(WordUnknown, "The status must be open, done or dropped."));
        }

        var draft = new PilotActionDraft(
            command.ItemKey, command.FarmId, command.OwnerPersonId, command.DueDate, status, command.Resolution, command.OwnerIsFounder);
        if (PilotAction.Refusal(draft) is { } refusal)
        {
            return Fail(Error.Validation(refusal, refusal switch
            {
                PilotAction.OwnerRequired => "Every item needs an owner.",
                PilotAction.OwnerTwoKinds => "An item has one owner: a person of the team or the founder, not both.",
                PilotAction.DueRequired => "Every item needs a due date.",
                PilotAction.ResolutionRequired => "Say what happened before closing or dropping an item.",
                _ => "This action cannot be recorded as entered.",
            }));
        }

        var itemKey = command.ItemKey!.Trim();
        if (!PilotToday.TryParseKey(itemKey, out var source, out var keyFarm))
        {
            return Fail(Error.Validation(ItemUnknown, "This is not an item the Today list raises."));
        }

        var farmMustBeNone = keyFarm is null && source is not PilotToday.FollowUpSource;
        if ((keyFarm is { } kf && command.FarmId != kf) || (farmMustBeNone && command.FarmId is not null))
        {
            return Fail(Error.Validation(ItemFarmMismatch, "The farm does not match the item."));
        }

        // Not audited (staff tables): read before the farm's audited read, so a refused step writes no audit row.
        var latest = await store.LatestForItemAsync(itemKey, ct);
        if (command.OwnerIsFounder)
        {
            var founders = await people.PlatformOwnerUserIdsAsync(ct);
            var isFounder = command.ActorUserId != Guid.Empty && founders.Contains(command.ActorUserId);
            var keepsFounder = founders.Count > 0 && status != PilotActionStatus.Open
                && latest is { OwnerIsFounder: true, Status: PilotActionStatus.Open };
            if (!isFounder && !keepsFounder)
            {
                return Fail(Error.Validation(OwnerNotFounder,
                    "Only the founder can take an item for the founder. Take it as yourself instead."));
            }
        }
        else
        {
            var owner = await people.GetAsync(command.OwnerPersonId!.Value, ct);
            if (owner is null || !owner.IsActive)
            {
                return Fail(Error.Validation(OwnerNotOnTeam, "The owner must be a person on the team."));
            }
        }

        if (RepeatsWhereItStands(latest, draft, clock.UtcNow))
        {
            return Fail(Error.Conflict(NoChange, "This item already stands like this, so nothing was saved. The list now shows it as it is."));
        }

        if (source == PilotToday.FollowUpSource)
        {
            var eventId = Guid.ParseExact(itemKey[(itemKey.LastIndexOf('/') + 1)..], "D");
            var researchEvent = await researchEvents.FindAsync(eventId, ct);
            if (researchEvent is null)
            {
                return Fail(Error.NotFound(FollowUpNotFound, "The research event of this follow-up was not found."));
            }

            if (command.FarmId != researchEvent.FarmId)
            {
                return Fail(Error.Validation(ItemFarmMismatch, "The farm does not match the item."));
            }
        }

        if (command.FarmId is { } farmId && !await store.FarmExistsAsync(farmId, command.ActorUserId, ct))
        {
            return Fail(Error.NotFound(FarmNotFound, "No farm has this id."));
        }

        var action = PilotAction.Record(Guid.NewGuid(), draft, clock.UtcNow, command.ActorUserId, latest?.Id);
        if (!await store.TryAddAsync(action, ct))
        {
            return Fail(Error.Conflict(ItemChanged, "Someone changed this item just now; reload and try again."));
        }

        return Result.Success(PilotActionDto.From(action));
    }

    /// <summary>
    /// True when the step only repeats where the item stands (a second tap of the same button): its newest row is open with the same
    /// owner and the step is open with that owner, or its newest row is done or dropped and the step closes or drops it again. An
    /// alert item closed on an earlier India day that is open again (it is back on Today, nobody has it) is not a repeat.
    /// </summary>
    public static bool RepeatsWhereItStands(PilotAction? latest, PilotActionDraft step, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(step);
        if (latest is null)
        {
            return false;
        }

        if (latest.Status == PilotActionStatus.Open)
        {
            return step.Status == PilotActionStatus.Open
                && latest.OwnerIsFounder == step.OwnerIsFounder
                && (step.OwnerIsFounder || latest.OwnerPersonId == step.OwnerPersonId);
        }

        return step.Status != PilotActionStatus.Open
            && !PilotToday.ClosedItemComesBack(latest.ItemKey, latest.EnteredAtUtc, nowUtc);
    }

    private static Result<PilotActionDto> Fail(Error error) => Result.Failure<PilotActionDto>(error);
}
