// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T21)
using ShramSafal.Application.Ports;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// "Events are not being recorded" (plan v2 §0 +1, §5 <c>alert.eventsNotRecorded</c>, T21). <c>analytics.events</c> is split
/// into monthly parts; an insert whose time has no part is refused, and <c>AnalyticsWriter</c> swallows the refusal by
/// design, so every app event of that month is thrown away while every reader still succeeds and finds nothing. Pure: the
/// catalogue is read by <see cref="IPilotEventStoreReader"/>.
/// <list type="bullet">
/// <item>The alert is on when no part covers the whole current month (UTC, the parts' own months).</item>
/// <item>While it is on, every number fed by app events (<see cref="EventFedParts"/>) is not measured, with
/// <see cref="EventsNotRecorded"/>: never a zero (<see cref="EventFed{T}"/>).</item>
/// <item>The next month is checked too, for release-gate item 11 (parts for this month and next).</item>
/// </list>
/// </summary>
public static class PilotEventStore
{
    /// <summary>The reason every event-fed number carries while the alert is on ("Not measured: events are not being recorded").</summary>
    public const string EventsNotRecorded = "events_not_recorded";

    /// <summary>The register key of the alert.</summary>
    public const string AlertKey = "alert.eventsNotRecorded";

    /// <summary>
    /// The numbers fed by app events (plan v2 T21): tile 4's typed tries, tile 6's first signal (opened a past day's record),
    /// <c>alert.crash</c>, and the typed part of <c>alert.startedNotSaved</c>. Refused uploads (T8) are written by the server
    /// into the same store, so <c>alert.refusedWaiting</c> and the upload part of <c>alert.failedTwice</c> are event-fed too.
    /// </summary>
    public static readonly IReadOnlyList<string> EventFedParts =
    [
        "pilot.realWorkDays.typedTries",
        "pilot.lookedBack.openedPastRecord",
        "alert.crash",
        "alert.startedNotSaved.typed",
        "alert.refusedWaiting",
        "alert.failedTwice.uploads",
    ];

    public static PilotEventStoreState State(IReadOnlyList<PilotEventPart> parts, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(parts);

        var now = nowUtc.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc) : nowUtc.ToUniversalTime();
        var currentStart = new DateTime(now.Year, now.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var nextStart = currentStart.AddMonths(1);

        return new PilotEventStoreState(
            DateOnly.FromDateTime(currentStart),
            CurrentMonthCovered: Covers(parts, currentStart, nextStart),
            NextMonthCovered: Covers(parts, nextStart, nextStart.AddMonths(1)),
            Parts: parts.Select(p => p.Name).Order(StringComparer.Ordinal).ToList());
    }

    /// <summary>The count while events are recorded; no count and <see cref="EventsNotRecorded"/> while the alert is on.</summary>
    public static EventFedValue<T> EventFed<T>(PilotEventStoreState state, Func<T> count)
        where T : struct
    {
        ArgumentNullException.ThrowIfNull(state);
        ArgumentNullException.ThrowIfNull(count);
        return state.AlertOn ? new EventFedValue<T>(null, EventsNotRecorded) : new EventFedValue<T>(count(), null);
    }

    /// <summary>
    /// Whether the parts together cover [<paramref name="from"/>, <paramref name="to"/>): a <c>DEFAULT</c> part takes every
    /// row no other part takes; <c>MINVALUE</c> and <c>MAXVALUE</c> are open ends; a bound that is none of these and gives
    /// no instants covers nothing (never assumed).
    /// </summary>
    private static bool Covers(IReadOnlyList<PilotEventPart> parts, DateTime from, DateTime to)
    {
        if (parts.Any(p => p.Bound.Trim().Equals("DEFAULT", StringComparison.OrdinalIgnoreCase)))
        {
            return true;
        }

        var ranges = parts
            .Select(p => (From: p.FromUtc ?? (OpenStart(p.Bound) ? DateTime.MinValue : (DateTime?)null),
                          To: p.ToUtc ?? (OpenEnd(p.Bound) ? DateTime.MaxValue : (DateTime?)null)))
            .Where(r => r.From is not null && r.To is not null)
            .Select(r => (From: r.From!.Value, To: r.To!.Value))
            .OrderBy(r => r.From)
            .ToList();

        var reached = from;
        foreach (var (start, end) in ranges)
        {
            if (start > reached)
            {
                break;
            }

            if (end > reached)
            {
                reached = end;
            }

            if (reached >= to)
            {
                return true;
            }
        }

        return reached >= to;
    }

    private static bool OpenStart(string bound) => bound.Contains("FROM (MINVALUE)", StringComparison.OrdinalIgnoreCase);

    private static bool OpenEnd(string bound) => bound.Contains("TO (MAXVALUE)", StringComparison.OrdinalIgnoreCase);
}

/// <summary>
/// The event store's state at one instant. <see cref="AlertOn"/> when no part covers <see cref="CurrentMonth"/>;
/// <see cref="NextMonthCovered"/> is the release gate's second half.
/// </summary>
public sealed record PilotEventStoreState(
    DateOnly CurrentMonth, bool CurrentMonthCovered, bool NextMonthCovered, IReadOnlyList<string> Parts)
{
    public bool AlertOn => !CurrentMonthCovered;

    /// <summary><see cref="PilotEventStore.EventsNotRecorded"/> while the alert is on; null otherwise.</summary>
    public string? NotMeasuredReason => AlertOn ? PilotEventStore.EventsNotRecorded : null;
}

/// <summary>An event-fed number: <see cref="Count"/> while events are recorded, otherwise null with <see cref="NotMeasuredReason"/>.</summary>
public sealed record EventFedValue<T>(T? Count, string? NotMeasuredReason)
    where T : struct;
