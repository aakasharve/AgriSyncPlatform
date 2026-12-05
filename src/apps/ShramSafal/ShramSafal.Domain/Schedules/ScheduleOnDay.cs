// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205; CTO rulings 5 Dec)
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Dfes;
using ShramSafal.Domain.Planning;

namespace ShramSafal.Domain.Schedules;

/// <summary>
/// What one plot-season's followings say about ONE day: the schedule followed then and the day 0 counting for the plot. It answers
/// about the day asked and never about "now": leaving or completing a schedule later changes nothing about an earlier day (P4).
/// <para>Every "day" here is the India day the FARMER decided (<see cref="ScheduleSubscription.AdoptionDecidedAtUtc"/> and
/// <see cref="ScheduleSubscription.StateDecidedAtUtc"/>, else the server's own times).</para>
/// <list type="number">
/// <item><b>Put right at once</b>: a following taken and ABANDONED the same day, or switched away the same day by a switch that names
/// another day 0, speaks for no day, not by its schedule and not by its day 0. One completed that day covers it.</item>
/// <item><b>Followed</b>: only a following that covered the day - taken up on or before it and not yet ended before it. Where one was
/// left and another taken that same day, the one still held at the day's end. Several held: the pick the stage line makes
/// (<see cref="MainSchedule"/>), with each schedule's check as it stood when it was taken up. None covering: no schedule, and so no
/// stage (<see cref="Followed"/> null).</item>
/// <item><b>A day 0 named after a day</b> is one the farmer NAMED (<see cref="ScheduleSubscription.StatesItsDayZero"/>, never one a
/// door carried over), on a following taken up after that day, and not itself after it. Only such a one is read back onto a day.</item>
/// <item><b>Day 0 of a followed day</b>: the latest one so named by a switch away from the covering following, or from what that was
/// switched to, and so on; else the covering following's own day 0 (named or carried, as the plot page reads it); else null, the
/// crop season's own start. Nothing else dates a followed day: not an added schedule, not one that became the main one because
/// another was left, not one taken up anew.</item>
/// <item><b>Day 0 of a day nothing covered</b>: the latest one so named by a following that was the main one at the moment it was
/// taken up. None: the day is unknown, and the season's start is not offered for it.</item>
/// </list>
/// </summary>
/// <param name="Followed">The schedule followed on the day; null when none covered it.</param>
/// <param name="ReferenceDate">The day 0 counting that day. Null comes only with a <paramref name="Followed"/>: the season's own start.</param>
/// <param name="StatedLater">True when <paramref name="ReferenceDate"/> was named after the day; false when it is the covering
/// following's own (or the season's start).</param>
public sealed record ScheduleOnDay(ScheduleSubscription? Followed, DateOnly? ReferenceDate, bool StatedLater)
{
    /// <summary>
    /// <paramref name="ofSeason"/> is every following of ONE plot-season, in any state. <c>null</c> = nothing can be said: no schedule
    /// covered the day and no day 0 was named for it since.
    /// </summary>
    public static ScheduleOnDay? Pick(
        IReadOnlyList<ScheduleSubscription> ofSeason,
        DateOnly day,
        Func<ScheduleTemplateId, MainScheduleFacts?> factsOf,
        Guid? plotFarmOwnerUserId)
    {
        ArgumentNullException.ThrowIfNull(ofSeason);
        ArgumentNullException.ThrowIfNull(factsOf);

        var all = ofSeason.Select(Span.Of).ToDictionary(span => span.Following.Id);
        var speaking = all.Values.Where(span => !PutRightAtOnce(span, all)).ToList();
        MainScheduleFacts? AsTheyStood(ScheduleSubscription following) => AsTakenUp(following, factsOf);

        var covering = speaking.Where(span => span.Covers(day)).ToList();
        var heldAtDaysEnd = covering.Where(span => span.Ended is null || span.Ended > day).ToList();
        var followed = MainSchedule.Rank(
            (heldAtDaysEnd.Count > 0 ? heldAtDaysEnd : covering).Select(span => span.Following).ToList(),
            AsTheyStood,
            plotFarmOwnerUserId);

        if (followed is null)
        {
            var since = speaking
                .Where(span => span.NamesAfter(day) && WasMainWhenTakenUp(span, speaking, AsTheyStood, plotFarmOwnerUserId))
                .OrderByDescending(span => span.TakenUp)
                .ThenByDescending(span => span.Following.State == ScheduleSubscriptionState.Active)
                .ThenByDescending(span => span.Following.Id)
                .FirstOrDefault();
            return since is null ? null : new ScheduleOnDay(null, since.Following.ReferenceDate, true);
        }

        // The walk goes on through one put right at once, which itself names nothing.
        var correction = SwitchedOnTo(all[followed.Id], all).LastOrDefault(span => span.NamesAfter(day) && speaking.Contains(span));
        return correction is null
            ? new ScheduleOnDay(followed, followed.ReferenceDate, false)
            : new ScheduleOnDay(followed, correction.Following.ReferenceDate, true);
    }

    /// <summary>Taken and abandoned the same day, or switched away the same day by a switch that names another day 0.</summary>
    private static bool PutRightAtOnce(Span span, IReadOnlyDictionary<Guid, Span> all) =>
        span.Ended <= span.Began
        && (span.Following.State == ScheduleSubscriptionState.Abandoned
            || (SwitchedTo(span, all) is { } next
                && next.Following.StatesItsDayZero
                && next.Following.ReferenceDate != span.Following.ReferenceDate));

    private static Span? SwitchedTo(Span span, IReadOnlyDictionary<Guid, Span> all) =>
        span.Following.MigratedToSubscriptionId is { } next ? all.GetValueOrDefault(next.Value) : null;

    /// <summary>What a following was switched to, then what that was switched to, and so on.</summary>
    private static IEnumerable<Span> SwitchedOnTo(Span from, IReadOnlyDictionary<Guid, Span> all)
    {
        var walked = new HashSet<Guid> { from.Following.Id };
        for (var next = SwitchedTo(from, all); next is not null && walked.Add(next.Following.Id); next = SwitchedTo(next, all))
        {
            yield return next;
        }
    }

    /// <summary>Was it the plot's main one at the moment it was taken up, the moment it named its day 0?</summary>
    private static bool WasMainWhenTakenUp(
        Span span, IReadOnlyList<Span> spans, Func<ScheduleSubscription, MainScheduleFacts?> factsOf, Guid? plotFarmOwnerUserId)
    {
        var held = spans
            .Where(other => ReferenceEquals(other, span)
                || (other.TakenUp <= span.TakenUp && (other.EndedAt is null || other.EndedAt > span.TakenUp)))
            .Select(other => other.Following)
            .ToList();
        return MainSchedule.Rank(held, factsOf, plotFarmOwnerUserId)?.Id == span.Following.Id;
    }

    /// <summary>The schedule's facts as the pick reads them for a past day: its check as it stood when this following was taken up.</summary>
    private static MainScheduleFacts? AsTakenUp(ScheduleSubscription following, Func<ScheduleTemplateId, MainScheduleFacts?> factsOf) =>
        factsOf(following.ScheduleTemplateId) is { } facts
            ? facts with { IsCheckedNow = following.CheckStateAtAdopt == ScheduleCheckState.Checked }
            : null;

    /// <summary>One following from the moment it was taken up to the moment it ended (null = still followed).</summary>
    private sealed record Span(ScheduleSubscription Following, DateTime TakenUp, DateTime? EndedAt)
    {
        public static Span Of(ScheduleSubscription following)
        {
            var takenUp = following.AdoptionDecidedAtUtc ?? following.AdoptedAtUtc;
            return new Span(
                following,
                takenUp,
                following.State == ScheduleSubscriptionState.Active
                    ? null
                    : following.StateDecidedAtUtc ?? following.StateChangedAtUtc ?? takenUp);
        }

        /// <summary>The India day it was taken up.</summary>
        public DateOnly Began => FarmLocalDay.From(TakenUp);

        /// <summary>The India day it ended.</summary>
        public DateOnly? Ended => EndedAt is { } ended ? FarmLocalDay.From(ended) : null;

        public bool Covers(DateOnly day) => Began <= day && (Ended is null || Ended >= day);

        /// <summary>Does it name, after <paramref name="day"/>, a day 0 that is not after that day?</summary>
        public bool NamesAfter(DateOnly day) => Following.StatesItsDayZero && Began > day && Following.ReferenceDate <= day;
    }
}
