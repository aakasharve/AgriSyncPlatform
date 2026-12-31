// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T7, D-213)
using ShramSafal.Application.UseCases.Admin.GetWvfdHistory;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// One week's figures as counted at one instant. A "farm-day" is one eligible farm on one India phone day of the week; it takes
/// the BEST class of its confirmed real-work records (we know &gt; seems &gt; farmer-led &gt; step-by-step &gt; entered by our team
/// &gt; not known), and shows as practice only when practice is all it has. <see cref="Strict"/> and <see cref="Estimate"/> are
/// null when no farm is eligible (never zero: P4).
/// </summary>
public sealed record PilotWeekFigures(
    int EligibleFarms,
    int FarmDaysWeKnow,
    int FarmDaysWeKnowOrSeems,
    decimal? Strict,
    decimal? Estimate,
    int WeKnowAfterAppReminder,
    int WeKnowConfirmedByAnotherPerson,
    int FarmsChecked,
    int FarmerLedDays,
    int StepByStepDays,
    int EnteredByOurTeamDays,
    int NotKnownDays,
    int PracticeOnlyDays,
    int NoFarmWorkDays,
    int PhoneTimeMissingOrDoubtful);

/// <summary>
/// The main number for one week (Monday to Sunday, India days). <see cref="Live"/> counts every row known now;
/// <see cref="AtSettling"/> counts only what was known at <see cref="SettlesAtUtc"/> (Wednesday 00:00 India time after the week),
/// null until then. <see cref="ChangedSinceSettledWeKnowDays"/> and <see cref="ChangedSinceSettledEstimateDays"/> are the late
/// rows' effect, "changed since settled: +N" (null until settled). <see cref="JoinedThisWeek"/> are the farms whose start day is
/// inside the week: shown apart, never averaged in. <see cref="NoFarmsReason"/> says why there is no number.
/// </summary>
public sealed record PilotMainNumberWeek(
    DateOnly WeekStart,
    DateTime SettlesAtUtc,
    bool Settled,
    PilotWeekFigures Live,
    PilotWeekFigures? AtSettling,
    int? ChangedSinceSettledWeKnowDays,
    int? ChangedSinceSettledEstimateDays,
    IReadOnlyList<Guid> JoinedThisWeek,
    string? NoFarmsReason,
    int TestGoalDays);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §3 "Main number", "Late records"; Task T7). Days we know farmers did it on
/// their own, per eligible farm:
/// <list type="bullet">
/// <item><b>Strict</b> = farm-days (by phone day) with at least one "we know" record, added up over ALL eligible farms (start day on
/// or before the week's Monday, inactive farms included) and divided by them. <b>Estimate</b> = the same with "we know" or "seems";
/// never below the strict figure.</item>
/// <item><b>Farms checked</b> = eligible farms with at least one current research answer about a use on a work day of the week
/// with evidence observed or farmer report (the gap between the figures is what nobody has checked).</item>
/// <item><b>Settling</b>: each week settles Wednesday 00:00 India time; there is no snapshot table, the server receipt on every
/// row (and the entry time of every event and confirmation) says what was known then.</item>
/// </list>
/// </summary>
public static class PilotMainNumber
{
    /// <summary>The pilot's test goal: 4 days a week we know a farm did it on its own (v1 choice c).</summary>
    public const int TestGoalDays = 4;

    public const string NoEligibleFarmsReason = "No pilot farm had started by this week's Monday.";

    /// <summary>Wednesday 00:00 India time after the week that starts <paramref name="weekStart"/>.</summary>
    public static DateTime SettlesAtUtc(DateOnly weekStart) =>
        DateTime.SpecifyKind(weekStart.AddDays(9).ToDateTime(TimeOnly.MinValue) - PilotResearchEvent.IstOffset, DateTimeKind.Utc);

    public static PilotMainNumberWeek Week(
        IReadOnlyList<PilotLogRow> rows,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        IReadOnlyList<PilotResearchEvent> events,
        DateOnly weekStart,
        DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(farms);
        ArgumentNullException.ThrowIfNull(excludedUserIds);
        ArgumentNullException.ThrowIfNull(events);
        if (ConfirmedFarmDays.WeekStart(weekStart) != weekStart)
        {
            throw new ArgumentException("A week starts on a Monday.", nameof(weekStart));
        }

        var weekEnd = weekStart.AddDays(6);
        var eligible = farms.Where(f => f.StartDay <= weekStart).ToList();
        var joined = farms.Where(f => f.StartDay > weekStart && f.StartDay <= weekEnd).Select(f => f.FarmId).ToList();
        var settlesAt = SettlesAtUtc(weekStart);

        var live = Figures(rows, eligible, excludedUserIds, events, weekStart, nowUtc);
        var settled = nowUtc >= settlesAt;
        var atSettling = settled ? Figures(rows, eligible, excludedUserIds, events, weekStart, settlesAt) : null;

        return new PilotMainNumberWeek(
            weekStart,
            settlesAt,
            settled,
            live,
            atSettling,
            atSettling is null ? null : live.FarmDaysWeKnow - atSettling.FarmDaysWeKnow,
            atSettling is null ? null : live.FarmDaysWeKnowOrSeems - atSettling.FarmDaysWeKnowOrSeems,
            joined,
            eligible.Count == 0 ? NoEligibleFarmsReason : null,
            TestGoalDays);
    }

    private static PilotWeekFigures Figures(
        IReadOnlyList<PilotLogRow> rows,
        IReadOnlyList<PilotFarm> eligible,
        IReadOnlySet<Guid> excludedUserIds,
        IReadOnlyList<PilotResearchEvent> events,
        DateOnly weekStart,
        DateTime countedAtUtc)
    {
        var weekEnd = weekStart.AddDays(6);
        bool InWeek(DateOnly day) => day >= weekStart && day <= weekEnd;

        // What was known at the counting instant: rows received, confirmations made, demos and answers entered before it.
        var known = events.Where(e => e.EnteredAtUtc < countedAtUtc).ToList();
        var records = PilotWorkLevels.Records(rows, eligible, excludedUserIds, known, countedAtUtc)
            .Where(r => InWeek(r.PhoneDay))
            .ToList();

        var classified = records
            .Select(r => (Record: r, Verdict: PilotIndependence.Classify(r, PilotIndependence.Relevant(r, known))))
            .Where(x => x.Verdict is not null)
            .ToList();

        var weKnowDays = 0;
        var estimateDays = 0;
        var afterAppReminder = 0;
        var confirmedByOther = 0;
        var farmerLed = 0;
        var stepByStep = 0;
        var byOurTeam = 0;
        var notKnown = 0;
        var practiceOnly = 0;
        foreach (var day in classified.GroupBy(x => (x.Record.FarmId, x.Record.PhoneDay)))
        {
            var real = day.Where(x => x.Verdict!.Class != PilotIndependenceClass.Practice).ToList();
            if (real.Count == 0)
            {
                practiceOnly++;
                continue;
            }

            var best = real.Min(x => x.Verdict!.Class);
            switch (best)
            {
                case PilotIndependenceClass.WeKnow:
                    weKnowDays++;
                    estimateDays++;
                    var weKnow = real.Where(x => x.Verdict!.Class == PilotIndependenceClass.WeKnow).ToList();
                    if (weKnow.Any(x => x.Verdict!.AppReminder))
                    {
                        afterAppReminder++;
                    }

                    if (weKnow.Any(x => x.Record.ConfirmedOther))
                    {
                        confirmedByOther++;
                    }

                    break;
                case PilotIndependenceClass.Seems:
                    estimateDays++;
                    break;
                case PilotIndependenceClass.FarmerLed:
                    farmerLed++;
                    break;
                case PilotIndependenceClass.StepByStep:
                    stepByStep++;
                    break;
                case PilotIndependenceClass.EnteredByOurTeam:
                    byOurTeam++;
                    break;
                default:
                    notKnown++;
                    break;
            }
        }

        // No-farm-work days on the phone day, like every behaviour figure here: a day whose only entries say "no work today".
        var savedDays = records.Where(r => r.Saved).Select(r => (r.FarmId, r.PhoneDay)).ToHashSet();
        var noFarmWorkDays = records.Where(r => r.NoFarmWork).Select(r => (r.FarmId, r.PhoneDay)).Distinct().Count(d => !savedDays.Contains(d));

        var eligibleIds = eligible.Select(f => f.FarmId).ToHashSet();
        var replaced = known.Where(e => e.ReplacesEventId is not null).Select(e => e.ReplacesEventId!.Value).ToHashSet();
        var farmsChecked = known
            .Where(e => !replaced.Contains(e.Id)
                        && eligibleIds.Contains(e.FarmId)
                        && e.AboutUse
                        && e.WorkDay is { } workDay && InWeek(workDay)
                        && e.Evidence is PilotEvidence.Observed or PilotEvidence.FarmerReport)
            .Select(e => e.FarmId)
            .Distinct()
            .Count();

        decimal? PerFarm(int days) => eligible.Count == 0 ? null : (decimal)days / eligible.Count;

        return new PilotWeekFigures(
            eligible.Count,
            weKnowDays,
            estimateDays,
            PerFarm(weKnowDays),
            PerFarm(estimateDays),
            afterAppReminder,
            confirmedByOther,
            farmsChecked,
            farmerLed,
            stepByStep,
            byOurTeam,
            notKnown,
            practiceOnly,
            noFarmWorkDays,
            records.Count(r => !r.Practice && r.PhoneTimeSource != PilotPhoneTimeSource.Phone));
    }
}
