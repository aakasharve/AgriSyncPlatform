// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>
/// What a team member sends to take (<c>open</c>), close (<c>done</c>) or drop (<c>dropped</c>) one Today item: the item's key as
/// the Today list gives it, its farm (none for an item about the whole system or a release), the owner (a person of the team), the
/// due date, and what happened (needed to close or drop it).
/// </summary>
public sealed record AddPilotActionCommand(
    Guid ActorUserId,
    string? ItemKey,
    Guid? FarmId,
    Guid OwnerPersonId,
    DateOnly? DueDate,
    string? Status,
    string? Resolution);

/// <summary>One action row as the route sends it back.</summary>
public sealed record PilotActionDto(
    Guid ActionId,
    string ItemKey,
    Guid? FarmId,
    Guid OwnerPersonId,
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
/// must be an active person of the team (<c>ssf.control_room_people</c>), a follow-up's research event must exist on that farm, and
/// the farm must exist (one audited read). The new row follows the item's newest row; nothing is ever changed or removed. The route
/// gate (tick <c>visits.mine</c> on a Platform seat) is the endpoint's.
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

    public async Task<Result<PilotActionDto>> HandleAsync(AddPilotActionCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        if (!PilotActionWords.Status.TryParse(command.Status, out var status))
        {
            return Fail(Error.Validation(WordUnknown, "The status must be open, done or dropped."));
        }

        var draft = new PilotActionDraft(
            command.ItemKey, command.FarmId, command.OwnerPersonId, command.DueDate, status, command.Resolution);
        if (PilotAction.Refusal(draft) is { } refusal)
        {
            return Fail(Error.Validation(refusal, refusal switch
            {
                PilotAction.OwnerRequired => "Every item needs an owner.",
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

        var owner = await people.GetAsync(command.OwnerPersonId, ct);
        if (owner is null || !owner.IsActive)
        {
            return Fail(Error.Validation(OwnerNotOnTeam, "The owner must be a person on the team."));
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

        var latest = await store.LatestForItemAsync(itemKey, ct);
        var action = PilotAction.Record(Guid.NewGuid(), draft, clock.UtcNow, command.ActorUserId, latest?.Id);
        if (!await store.TryAddAsync(action, ct))
        {
            return Fail(Error.Conflict(ItemChanged, "Someone changed this item just now; reload and try again."));
        }

        return Result.Success(PilotActionDto.From(action));
    }

    private static Result<PilotActionDto> Fail(Error error) => Result.Failure<PilotActionDto>(error);
}
