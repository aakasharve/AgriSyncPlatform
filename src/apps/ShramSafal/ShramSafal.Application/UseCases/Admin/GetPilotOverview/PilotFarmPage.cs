// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Tasks T16 and T11)
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// "What the app did" for one farm (T11): the Pilot Overview's own boxes, counted over this farm alone, so the keys, the rules and
/// the reasons are the overview's (tiles 6 <c>pilot.lookedBack</c>, 7 <c>pilot.workFound</c> and 9 <c>pilot.voiceToRecord</c>; the
/// alerts <c>alert.startedNotSaved</c>, <c>alert.failedTwice</c> and <c>alert.refusedWaiting</c>).
/// </summary>
public sealed record PilotFarmAppDto(IReadOnlyList<PilotTileDto> Tiles, IReadOnlyList<PilotAlertDto> Alerts);

/// <summary>One current research event of the farm, with the team's names for who entered it and who owns its follow-up.</summary>
public sealed record PilotFarmEventDto(PilotResearchEventDto Event, string? EnteredByName, string? FollowUpOwnerName);

/// <summary>The farm's current research events, newest first; or none and the reason they could not be read.</summary>
public sealed record PilotFarmEventsDto(IReadOnlyList<PilotFarmEventDto> Items, string? NotMeasuredReason);

/// <summary>The next action: the farm's first item of the Today list (its rules only), none ("Nothing needed today"), or a reason.</summary>
public sealed record PilotNextActionDto(PilotTodayItemDto? Item, string? NotMeasuredReason);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §4, T16, T11). The pilot block of the farm research page, for one farm.
/// <see cref="Status"/> says whether there is a block at all:
/// <list type="bullet">
/// <item><c>pilot</c>: a pilot farm; the sections are filled (each one a count or a reason, never a zero for an unknown).</item>
/// <item><c>notPilot</c>: no owner of this farm joined with a pilot code (or no such farm): no section.</item>
/// <item><c>excluded</c>: an owner joined with a pilot code but the farm is left out as a test, staff or demo farm: no block.</item>
/// <item><c>notMeasured</c>: the pilot farms could not be told apart just now; <see cref="NotMeasuredReason"/> says why.</item>
/// </list>
/// <see cref="People"/> ("People on this farm", T16) is the first section; then the pilot day, the days (T11), what the app did,
/// the research events and the next action.
/// </summary>
public sealed record PilotFarmDto(
    Guid FarmId,
    string Status,
    string? NotMeasuredReason,
    DateOnly? StartDay,
    PilotPeopleDto? People,
    int? PilotDay,
    PilotDaysDto? Days,
    PilotFarmAppDto? App,
    PilotFarmEventsDto? Events,
    PilotNextActionDto? NextAction,
    DateTime CountedAtUtc);

/// <summary>Everything one pilot farm's block is counted from, beyond the People section's inputs.</summary>
public sealed record PilotFarmPageInputs(
    PilotCollaborationInputs Collaboration,
    PilotOverviewDto Overview,
    IReadOnlyList<ControlRoomPerson>? Team);

/// <summary>The pilot block of one farm, composed from the readers' rows; pure.</summary>
public static class PilotFarmPage
{
    public const string Pilot = "pilot";
    public const string NotPilot = "notPilot";
    public const string Excluded = "excluded";
    public const string NotMeasured = "notMeasured";

    /// <summary>The overview's boxes the farm page shows under "What the app did".</summary>
    public static readonly IReadOnlyList<string> AppTileKeys = ["pilot.voiceToRecord", "pilot.lookedBack", "pilot.workFound"];

    public static readonly IReadOnlyList<string> AppAlertKeys =
        [PilotAlerts.StartedNotSavedKey, PilotAlerts.FailedTwiceKey, PilotAlerts.RefusedWaitingKey];

    public static PilotFarmDto NotMeasuredFor(Guid farmId, string reason, DateTime countedAtUtc) =>
        new(farmId, NotMeasured, reason, null, null, null, null, null, null, null, countedAtUtc);

    public static PilotFarmDto NoBlock(Guid farmId, string status, DateTime countedAtUtc) =>
        new(farmId, status, null, null, null, null, null, null, null, null, countedAtUtc);

    public static PilotFarmDto Compose(PilotFarmPageInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var c = input.Collaboration;
        var farm = c.Farm;

        var tiles = AppTileKeys.Select(k => input.Overview.Tiles.Single(t => t.Key == k)).ToList();
        var alerts = AppAlertKeys.Select(k => input.Overview.AlertRows.SelectMany(r => r.Alerts).Single(a => a.Key == k)).ToList();

        var next = input.Overview.Today.NotMeasuredReason is { } todayReason
            ? new PilotNextActionDto(null, todayReason)
            : new PilotNextActionDto(input.Overview.Today.Items.FirstOrDefault(i => i.FarmId == farm.FarmId), null);

        return new PilotFarmDto(
            farm.FarmId,
            Pilot,
            null,
            farm.StartDay,
            PilotCollaboration.ForFarm(c),
            PilotFarmDays.PilotDay(farm, c.CountedAtUtc),
            PilotFarmDays.ForFarm(farm, c.Work, c.Events, c.ExcludedUserIds, c.CountedAtUtc),
            new PilotFarmAppDto(tiles, alerts),
            EventsOf(farm.FarmId, c.Events, input.Team, c.CountedAtUtc),
            next,
            c.CountedAtUtc);
    }

    /// <summary>
    /// The farm's current events (a corrected event gives way to its correction, which stays in history), entered before the
    /// counting instant, newest first (event date, then entry time).
    /// </summary>
    private static PilotFarmEventsDto EventsOf(
        Guid farmId, IReadOnlyList<PilotResearchEvent>? events, IReadOnlyList<ControlRoomPerson>? team, DateTime countedAtUtc)
    {
        if (events is null)
        {
            return new PilotFarmEventsDto([], PilotOverview.ResearchEventsNotReadable);
        }

        var known = events.Where(e => e.FarmId == farmId && e.EnteredAtUtc < countedAtUtc).ToList();
        var replaced = known.Where(e => e.ReplacesEventId is not null).Select(e => e.ReplacesEventId!.Value).ToHashSet();
        var names = (team ?? [])
            .Where(p => p.UserId is not null)
            .GroupBy(p => p.UserId!.Value)
            .ToDictionary(g => g.Key, g => g.First().DisplayName);
        string? NameOf(Guid? userId) => userId is { } id && names.TryGetValue(id, out var name) ? name : null;

        var items = known
            .Where(e => !replaced.Contains(e.Id))
            .OrderByDescending(e => e.EventDate).ThenByDescending(e => e.EnteredAtUtc).ThenByDescending(e => e.Id)
            .Select(e => new PilotFarmEventDto(PilotResearchEventDto.From(e), NameOf(e.EnteredByUserId), NameOf(e.FollowUpOwnerUserId)))
            .ToList();
        return new PilotFarmEventsDto(items, null);
    }
}
