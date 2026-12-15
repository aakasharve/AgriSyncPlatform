// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T15)
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>The five kinds of Today item, in the order the list shows them (the picture's five counts).</summary>
public enum PilotTodayKind
{
    /// <summary>An open alert of the "Trust broken" row.</summary>
    UrgentProblem = 1,

    /// <summary>An open alert of the "Farmer stuck" row.</summary>
    FarmerToContact = 2,

    /// <summary>A farm with 8 to 10 days of real use and no visit since reaching 8.</summary>
    ReadyForVisit = 3,

    /// <summary>A research event's follow-up, due on or before today.</summary>
    FollowUpDue = 4,

    /// <summary>A research check: a starting profile missing by pilot day 3, or a voice check missing after a release.</summary>
    ResearchCheckDue = 5,
}

/// <summary>
/// One Today item. <see cref="Source"/> says what raised it: the alert key (<c>alert.*</c>), <see cref="PilotToday.VisitSource"/>,
/// <see cref="PilotToday.FollowUpSource"/>, <see cref="PilotToday.ProfileCheckSource"/> or <see cref="PilotToday.VoiceCheckSource"/>.
/// <see cref="OwnerPersonId"/> is null when nobody has it ("No owner yet"). <see cref="LatestActionId"/> is the item's newest action
/// row (null when it has none). <see cref="ResearchEventId"/> names the research event a follow-up comes from.
/// <para>spec: plan v2 T14 (15 Dec) — every item has a <see cref="Due"/> date (<see cref="PilotToday"/> says which), and a release's
/// voice check names its release (<see cref="ReleaseName"/>; null on every other item).</para>
/// <para>The CTO's decision of 15 Dec: <see cref="OwnerIsFounder"/> is true when the founder has the item (the founder has no person
/// row, so <see cref="OwnerPersonId"/> is then null); an item has one kind of owner or none.</para>
/// </summary>
public sealed record PilotTodayItem(
    string ItemKey,
    PilotTodayKind Kind,
    string Source,
    Guid? FarmId,
    Guid? OwnerPersonId,
    DateOnly Due,
    string Status,
    string? WhatHappened,
    Guid? LatestActionId,
    Guid? ResearchEventId,
    string? ReleaseName = null,
    bool OwnerIsFounder = false);

/// <summary>
/// How many items of one kind are open today. <see cref="NotMeasuredReason"/> is set when the kind cannot be listed at all (never a
/// zero). <see cref="FarmsNotReadable"/> farms could not be read, so the count is what was found on the others.
/// </summary>
public sealed record PilotTodayCount(PilotTodayKind Kind, int? Count, string? NotMeasuredReason, int FarmsNotReadable);

/// <summary>The Today list: the open items and the five counts.</summary>
public sealed record PilotTodayResult(IReadOnlyList<PilotTodayItem> Items, IReadOnlyList<PilotTodayCount> Counts)
{
    /// <summary>The list while the pilot farms cannot be counted: every count carries the cohort's reason, and no item is raised.</summary>
    public static PilotTodayResult NotMeasured(string reason) =>
        new([], Enum.GetValues<PilotTodayKind>().Select(k => new PilotTodayCount(k, null, reason, 0)).ToList());
}

/// <summary>
/// Everything the Today list is raised from. <see cref="Records"/> are every pilot farm's classified records since the earliest
/// start day (T4). The research checks have two parts, each raised on its own: <see cref="FarmsWithStartingProfile"/> (T17) and
/// <see cref="ReleasesWithoutVoiceCheck"/> (T18, T19). A part that is null is not known (its list cannot be entered yet, or could
/// not be read: <see cref="StartingProfilesReason"/> and <see cref="ReleasesReason"/> say which, default
/// <see cref="PilotToday.ChecksNotRecordedYet"/>): it raises no item, and the research-check count says why instead of a number
/// that would leave it out.
/// </summary>
public sealed record PilotTodayInputs(
    IReadOnlyList<PilotFarm> Farms,
    DateTime CountedAtUtc,
    IReadOnlyList<PilotAlert> Alerts,
    IReadOnlyList<PilotRecord> Records,
    int WorkFarmsNotReadable,
    IReadOnlyList<PilotResearchEvent> Events,
    IReadOnlyList<PilotAction> Actions,
    IReadOnlyList<ControlRoomPerson> ActivePeople,
    IReadOnlySet<Guid>? FarmsWithStartingProfile,
    IReadOnlyList<PilotReleaseNeedingCheck>? ReleasesWithoutVoiceCheck)
{
    /// <summary>Why <see cref="FarmsWithStartingProfile"/> is null; ignored when it is set.</summary>
    public string? StartingProfilesReason { get; init; }

    /// <summary>Why <see cref="ReleasesWithoutVoiceCheck"/> is null; ignored when it is set.</summary>
    public string? ReleasesReason { get; init; }

    /// <summary>
    /// False when nobody holds the Platform Owner seat now: an item the founder took then shows as no owner, as an owner who left the
    /// team does. True (the default) when someone does, or when it could not be read (the item keeps the owner its row names).
    /// </summary>
    public bool FounderHoldsSeat { get; init; } = true;
}

/// <summary>
/// spec: trusted-control-room-2026-11-20 (plan v2 §5 <c>today.actions</c>, T15). The Today list, pure. Items come ONLY from:
/// <list type="number">
/// <item><b>Urgent problems</b>: each open alert of the "Trust broken" row, one item per farm it is open for (one item without a
/// farm when it is about the whole system).</item>
/// <item><b>Farmers to contact</b>: the same for the "Farmer stuck" row.</item>
/// <item><b>Farms ready for a visit</b>: 8 to 10 India days actually used at the saved level (real, not practice), counted by phone
/// day from the farm's start day to today, and no Visit research event dated on or after the day the 8th was reached.</item>
/// <item><b>Follow-ups due</b>: research events no other event replaces, with a follow-up due on or before today. Until someone
/// takes it, the item shows the follow-up's owner when that owner is an active person of the team.</item>
/// <item><b>Research checks due</b>: a pilot farm with no starting profile by pilot day 3 (pilot day 1 is the start day); a release
/// whose voice model, sorting model or prompt version changed with no voice check entered since.</item>
/// </list>
/// An item's newest action row says where it stands: none = open with "No owner yet"; open = its owner and due date; done or
/// dropped = it leaves the list (every row stays as history).
/// <para><b>Due dates</b> (plan v2 T14, 15 Dec: every item has one). Until an action row gives it its own: an alert item is due the
/// India day it is counted (§5: "clear it the same day"); a visit, the India day the farm reached its 8th day of real use; a
/// follow-up, its own due date; a missing starting profile, pilot day 3; a release's voice check, 2 days after the India day it
/// reached farmers (else the India day it was first entered).</para> An alert item closed on an earlier India day comes back while the
/// alert is still open (the problem is still there); every other item, once closed, stays closed. An owner who has left the team
/// shows as no owner, and so does the founder once nobody holds the Platform Owner seat.
/// </summary>
public static class PilotToday
{
    public const string VisitSource = "visit";
    public const string FollowUpSource = "followUp";
    public const string ProfileCheckSource = "check.profile";
    public const string VoiceCheckSource = "check.voice";

    /// <summary>Not measured yet: neither part of the research checks can be entered yet (the default reason of a part not known).</summary>
    public const string ChecksNotRecordedYet = "checks_not_recorded_yet";

    public const int VisitFromDays = 8;
    public const int VisitToDays = 10;

    /// <summary>Pilot day 3: the starting profile is due by then.</summary>
    public const int ProfileDueByPilotDay = 3;

    private const string AllFarms = "all";
    private const char Separator = '/';

    /// <summary>The item key for <paramref name="source"/> about <paramref name="id"/> (a farm, a research event or a release).</summary>
    public static string Key(string source, Guid? id) =>
        source + Separator + (id is { } g ? g.ToString("D") : AllFarms);

    /// <summary>
    /// Reads an item key back: its source and the farm it is about (a follow-up's or release's id is not a farm). False when the key
    /// is not one this list raises.
    /// </summary>
    public static bool TryParseKey(string? itemKey, out string source, out Guid? farmId)
    {
        source = string.Empty;
        farmId = null;
        if (string.IsNullOrWhiteSpace(itemKey))
        {
            return false;
        }

        var cut = itemKey.LastIndexOf(Separator);
        if (cut <= 0 || cut == itemKey.Length - 1)
        {
            return false;
        }

        var head = itemKey[..cut];
        var tail = itemKey[(cut + 1)..];
        Guid? id = null;
        if (tail != AllFarms)
        {
            if (!Guid.TryParseExact(tail, "D", out var parsed) || parsed == Guid.Empty)
            {
                return false;
            }

            id = parsed;
        }

        var isAlert = AlertRowOf(head) is not null;
        var aboutFarm = isAlert || head is VisitSource or ProfileCheckSource;
        var aboutOther = head is FollowUpSource or VoiceCheckSource;
        if (!aboutFarm && !aboutOther)
        {
            return false;
        }

        // Only an alert may be about the whole system; everything else names its farm, event or release.
        if (id is null && !isAlert)
        {
            return false;
        }

        source = head;
        farmId = aboutFarm ? id : null;
        return true;
    }

    /// <summary>The Today list as of <see cref="PilotTodayInputs.CountedAtUtc"/>.</summary>
    public static PilotTodayResult Items(PilotTodayInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var today = GetCompanyMisHandler.IstDay(input.CountedAtUtc);
        var pilot = input.Farms.Select(f => f.FarmId).ToHashSet();
        var active = input.ActivePeople.Where(p => p.IsActive).ToList();
        var activeIds = active.Select(p => p.Id).ToHashSet();
        var latest = Latest(input.Actions);

        var raised = new List<(PilotTodayKind Kind, string Source, Guid? FarmId, string Key, Guid? DefaultOwner, DateOnly DefaultDue, Guid? EventId,
            string? ReleaseName)>();

        foreach (var alert in input.Alerts)
        {
            if (alert.On != true || AlertRowOf(alert.Key) is not { } kind || alert.Row != RowOf(kind))
            {
                continue;
            }

            if (alert.SystemWide || alert.Farms.Count == 0)
            {
                raised.Add((kind, alert.Key, null, Key(alert.Key, null), null, today, null, null));
            }

            foreach (var farm in alert.Farms.Where(pilot.Contains))
            {
                raised.Add((kind, alert.Key, farm, Key(alert.Key, farm), null, today, null, null));
            }
        }

        foreach (var (farm, reached) in VisitsDue(input.Farms, input.Records, input.Events, today))
        {
            raised.Add((PilotTodayKind.ReadyForVisit, VisitSource, farm, Key(VisitSource, farm), null, reached, null, null));
        }

        foreach (var e in FollowUpsDue(input.Events, pilot, today))
        {
            var owner = e.FollowUpOwnerUserId is { } userId
                ? active.FirstOrDefault(p => p.UserId == userId)?.Id
                : null;
            raised.Add((PilotTodayKind.FollowUpDue, FollowUpSource, e.FarmId, Key(FollowUpSource, e.Id), owner, e.FollowUpDue!.Value, e.Id,
                null));
        }

        // The two parts of the research checks, each raised on its own; a part not known raises nothing and the count says why.
        if (input.FarmsWithStartingProfile is { } profiled)
        {
            foreach (var farm in input.Farms
                         .Where(f => today >= f.StartDay.AddDays(ProfileDueByPilotDay - 1) && !profiled.Contains(f.FarmId))
                         .Select(f => f.FarmId)
                         .Order())
            {
                var start = input.Farms.First(f => f.FarmId == farm).StartDay;
                raised.Add((PilotTodayKind.ResearchCheckDue, ProfileCheckSource, farm, Key(ProfileCheckSource, farm), null,
                    start.AddDays(ProfileDueByPilotDay - 1), null, null));
            }
        }

        if (input.ReleasesWithoutVoiceCheck is { } releases)
        {
            foreach (var release in releases.DistinctBy(r => r.ChangeId))
            {
                raised.Add((PilotTodayKind.ResearchCheckDue, VoiceCheckSource, null, Key(VoiceCheckSource, release.ChangeId), null,
                    release.Due, null, release.ReleaseName));
            }
        }

        var checksReason = input.FarmsWithStartingProfile is null ? input.StartingProfilesReason ?? ChecksNotRecordedYet
            : input.ReleasesWithoutVoiceCheck is null ? input.ReleasesReason ?? ChecksNotRecordedYet
            : null;

        var items = new List<PilotTodayItem>();
        foreach (var r in raised.DistinctBy(r => r.Key))
        {
            latest.TryGetValue(r.Key, out var last);
            if (last is not null && last.Status != PilotActionStatus.Open)
            {
                if (!ClosedItemComesBack(r.Key, last.EnteredAtUtc, input.CountedAtUtc))
                {
                    continue;
                }

                // An alert closed on an earlier day that is open again: a new item, nobody has it yet, due today.
                items.Add(new PilotTodayItem(r.Key, r.Kind, r.Source, r.FarmId, null, r.DefaultDue, StatusOpen, null, last.Id, r.EventId,
                    r.ReleaseName));
                continue;
            }

            if (last is not null)
            {
                var owner = last.OwnerPersonId is { } person && activeIds.Contains(person) ? person : (Guid?)null;
                var founderOwns = last.OwnerIsFounder && input.FounderHoldsSeat;
                items.Add(new PilotTodayItem(r.Key, r.Kind, r.Source, r.FarmId, owner, last.DueDate, StatusOpen, last.Resolution, last.Id, r.EventId,
                    r.ReleaseName, founderOwns));
                continue;
            }

            items.Add(new PilotTodayItem(r.Key, r.Kind, r.Source, r.FarmId, r.DefaultOwner, r.DefaultDue, StatusOpen, null, null, r.EventId,
                r.ReleaseName));
        }

        var ordered = items.OrderBy(i => i.Kind).ToList();
        var counts = Enum.GetValues<PilotTodayKind>()
            .Select(kind => kind switch
            {
                PilotTodayKind.ResearchCheckDue when checksReason is not null => new PilotTodayCount(kind, null, checksReason, 0),
                PilotTodayKind.ReadyForVisit => new PilotTodayCount(kind, ordered.Count(i => i.Kind == kind), null, input.WorkFarmsNotReadable),
                _ => new PilotTodayCount(kind, ordered.Count(i => i.Kind == kind), null, 0),
            })
            .ToList();
        return new PilotTodayResult(ordered, counts);
    }

    /// <summary>
    /// True when an item closed (done or dropped) at <paramref name="closedAtUtc"/> is back on the list at <paramref name="nowUtc"/>:
    /// only an alert item comes back, and only on a later India day than the one it was closed on (the problem is still there). The
    /// Today list and the action route's repeat check both ask this, so they never disagree.
    /// </summary>
    public static bool ClosedItemComesBack(string itemKey, DateTime closedAtUtc, DateTime nowUtc) =>
        TryParseKey(itemKey, out var source, out _)
        && AlertRowOf(source) is not null
        && PilotResearchEvent.IstDay(closedAtUtc) < GetCompanyMisHandler.IstDay(nowUtc);

    /// <summary>The newest row of each item: the row no other row follows.</summary>
    public static IReadOnlyDictionary<string, PilotAction> Latest(IReadOnlyList<PilotAction> actions)
    {
        ArgumentNullException.ThrowIfNull(actions);
        var followed = actions.Where(a => a.ReplacesActionId is not null).Select(a => a.ReplacesActionId!.Value).ToHashSet();
        return actions
            .Where(a => !followed.Contains(a.Id))
            .GroupBy(a => a.ItemKey, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(a => a.EnteredAtUtc).ThenByDescending(a => a.Id).First(), StringComparer.Ordinal);
    }

    /// <summary>
    /// Farms with 8 to 10 India days actually used at the saved level (a real record, not practice, by phone day, from the start day
    /// to today) and no current Visit research event dated on or after the day the 8th was reached.
    /// </summary>
    public static IReadOnlyList<Guid> VisitFarms(
        IReadOnlyList<PilotFarm> farms, IReadOnlyList<PilotRecord> records, IReadOnlyList<PilotResearchEvent> events, DateOnly today) =>
        VisitsDue(farms, records, events, today).Select(v => v.FarmId).ToList();

    /// <summary><see cref="VisitFarms"/>, each with the India day the farm reached its 8th day of real use (its visit is due from then).</summary>
    public static IReadOnlyList<(Guid FarmId, DateOnly ReachedOn)> VisitsDue(
        IReadOnlyList<PilotFarm> farms, IReadOnlyList<PilotRecord> records, IReadOnlyList<PilotResearchEvent> events, DateOnly today)
    {
        ArgumentNullException.ThrowIfNull(farms);
        ArgumentNullException.ThrowIfNull(records);
        ArgumentNullException.ThrowIfNull(events);

        var current = Current(events);
        var ready = new List<(Guid FarmId, DateOnly ReachedOn)>();
        foreach (var farm in farms.OrderBy(f => f.FarmId))
        {
            var days = records
                .Where(r => r.FarmId == farm.FarmId && r.Saved && !r.Practice && r.PhoneDay >= farm.StartDay && r.PhoneDay <= today)
                .Select(r => r.PhoneDay)
                .Distinct()
                .Order()
                .ToList();
            if (days.Count < VisitFromDays || days.Count > VisitToDays)
            {
                continue;
            }

            var reached = days[VisitFromDays - 1];
            var visited = current.Any(e => e.FarmId == farm.FarmId && e.Kind == PilotEventKind.Visit && e.EventDate >= reached);
            if (!visited)
            {
                ready.Add((farm.FarmId, reached));
            }
        }

        return ready;
    }

    /// <summary>Research events no other event replaces, on a pilot farm, with a follow-up due on or before today; earliest due first.</summary>
    public static IReadOnlyList<PilotResearchEvent> FollowUpsDue(
        IReadOnlyList<PilotResearchEvent> events, IReadOnlySet<Guid> pilotFarms, DateOnly today) =>
        Current(events)
            .Where(e => pilotFarms.Contains(e.FarmId) && e.FollowUpDue is { } due && due <= today)
            .OrderBy(e => e.FollowUpDue).ThenBy(e => e.Id)
            .ToList();

    private const string StatusOpen = "open";

    private static List<PilotResearchEvent> Current(IReadOnlyList<PilotResearchEvent> events)
    {
        var replaced = events.Where(e => e.ReplacesEventId is not null).Select(e => e.ReplacesEventId!.Value).ToHashSet();
        return events.Where(e => !replaced.Contains(e.Id)).ToList();
    }

    private static PilotTodayKind? AlertRowOf(string alertKey) => alertKey switch
    {
        PilotAlerts.RefusedWaitingKey or PilotAlerts.DoubleMoneyKey or PilotAlerts.LostOnPhoneKey or PilotAlerts.OtherFarmSeenKey
            or PilotAlerts.EventsNotRecordedKey => PilotTodayKind.UrgentProblem,
        PilotAlerts.SignInFailedKey or PilotAlerts.FailedTwiceKey or PilotAlerts.NoFirstRecordKey or PilotAlerts.CrashKey
            => PilotTodayKind.FarmerToContact,
        _ => null,
    };

    private static string RowOf(PilotTodayKind kind) =>
        kind == PilotTodayKind.UrgentProblem ? PilotAlerts.TrustBroken : PilotAlerts.FarmerStuck;
}
