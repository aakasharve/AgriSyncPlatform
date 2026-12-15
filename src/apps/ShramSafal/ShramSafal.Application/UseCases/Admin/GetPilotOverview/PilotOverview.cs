// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T10)
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetWvfdHistory;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// One line of a box: a <see cref="Value"/> (a count, or a per-farm figure), with <see cref="Of"/> when it is a share, or no value
/// and the <see cref="NotMeasuredReason"/> (never a zero standing in for an unknown).
/// </summary>
public sealed record PilotLine(string Key, decimal? Value, int? Of, string? NotMeasuredReason)
{
    public static PilotLine Counted(string key, decimal value, int? of = null) => new(key, value, of, null);

    public static PilotLine NotMeasured(string key, string reason) => new(key, null, null, reason);
}

/// <summary>
/// The main number for last week (Monday to Sunday, India days; plan v2 §3, T7). <see cref="Strict"/> and <see cref="Estimate"/>
/// are null exactly when <see cref="NotMeasuredReason"/> is set.
/// </summary>
public sealed record PilotMainDto(
    decimal? Strict,
    decimal? Estimate,
    string? NotMeasuredReason,
    DateOnly WeekStart,
    int? EligibleFarms,
    int? FarmsChecked,
    bool Settled,
    int? ChangedSinceSettled,
    int TestGoalDays,
    IReadOnlyList<PilotLine> Lines);

/// <summary>
/// One of the 12 tiles (§4 order, <see cref="Number"/> 1 to 12). A tile that is counted has no reason and shows its
/// <see cref="Count"/> (of <see cref="Of"/>) or, for the tiles drawn as lines (4, 5, 6), its lines; a tile that is not counted
/// has no count at all and says why. <see cref="Assessed"/> is set on the tiles built from research answers.
/// </summary>
public sealed record PilotTileDto(
    int Number, string Key, int? Count, int? Of, int? Assessed, string? NotMeasuredReason, IReadOnlyList<PilotLine> Lines);

/// <summary>
/// One alert box. <see cref="Shows"/>: <c>counted</c>, <c>notMeasured</c> or <c>provenByTests</c>. <see cref="Count"/> is the
/// farms it is open for (<c>alert.crash</c>: the reports) and is null whenever <see cref="On"/> is null; then
/// <see cref="NotMeasuredReason"/> says why. <c>alert.eventsNotRecorded</c> has no count: it is on or off.
/// </summary>
public sealed record PilotAlertDto(
    string Key,
    string Shows,
    bool? On,
    int? Count,
    IReadOnlyList<Guid> Farms,
    int FarmsNotReadable,
    string? NotMeasuredReason,
    IReadOnlyDictionary<string, string> PartsNotMeasured);

/// <summary>One alert row (Trust broken 5, Farmer stuck 4, Friction 4).</summary>
public sealed record PilotAlertRowDto(string Row, IReadOnlyList<PilotAlertDto> Alerts);

/// <summary>
/// One item of the Today list; <see cref="OwnerName"/> is the team person's name, or the founder's (the name the People page gives
/// its founder row) when <see cref="OwnerIsFounder"/>; null for "No owner yet" (or a founder's name that could not be read). Every
/// item has a <see cref="Due"/> date; <see cref="ReleaseName"/> names the release of a voice check after a release (its app version,
/// else the kind of entry, such as "typed entry"), null on every other item (plan v2 T14, 15 Dec). <see cref="OwnerIsFounder"/> is
/// true when the founder has the item (the CTO's decision of 15 Dec), so Done keeps the founder as its owner; no user id is sent.
/// </summary>
public sealed record PilotTodayItemDto(
    string ItemKey,
    string Kind,
    string Source,
    Guid? FarmId,
    Guid? OwnerPersonId,
    string? OwnerName,
    DateOnly Due,
    string Status,
    string? WhatHappened,
    Guid? LatestActionId,
    string? ReleaseName,
    bool OwnerIsFounder = false);

/// <summary>One of the five Today counts: a count, or no count and the reason.</summary>
public sealed record PilotTodayCountDto(string Kind, int? Count, string? NotMeasuredReason, int FarmsNotReadable);

/// <summary>The Today list. With <see cref="NotMeasuredReason"/> set nothing could be listed and every count says why.</summary>
public sealed record PilotTodayDto(string? NotMeasuredReason, IReadOnlyList<PilotTodayCountDto> Counts, IReadOnlyList<PilotTodayItemDto> Items);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T10). The Pilot Overview: the main number, the Today list, the three alert
/// rows (5, 4, 4) and the 12 tiles, counted at <see cref="CountedAtUtc"/>. <see cref="SettledAtUtc"/> is when last week's figures
/// settle (Wednesday 00:00 India time).
/// </summary>
public sealed record PilotOverviewDto(
    PilotMainDto Main,
    PilotTodayDto Today,
    IReadOnlyList<PilotTileDto> Tiles,
    IReadOnlyList<PilotAlertRowDto> AlertRows,
    DateTime CountedAtUtc,
    DateTime SettledAtUtc);

/// <summary>
/// Everything the overview is counted from. A null part could not be read: every box that needs it says so with its own reason,
/// never a zero, and the rest of the page is still counted.
/// </summary>
public sealed record PilotOverviewInputs(
    DateTime CountedAtUtc,
    PilotCohortResult Cohort,
    IReadOnlySet<Guid> ExcludedUserIds,
    IReadOnlySet<Guid> PilotPeople,
    PilotEventStoreState? EventStore,
    PilotWorkRows? Work,
    PilotAlertRows? AlertRows,
    PilotRefusedRows Refused,
    IReadOnlyList<PilotResearchEvent>? Events,
    IReadOnlyList<PilotAction>? Actions,
    IReadOnlyList<ControlRoomPerson>? People,
    IReadOnlyList<PilotMonthlyCost>? Costs,
    PilotPlotRows? Plots,
    IReadOnlyList<PilotFarmProfile>? Profiles,
    IReadOnlyList<PilotVoiceCheck>? VoiceChecks,
    IReadOnlyList<PilotChange>? Changes)
{
    /// <summary>
    /// The founder (who holds the Platform Owner seat now, and the name the People page gives them), for the Today items the founder
    /// owns; null when it was not read (those items keep the founder as owner, with no name).
    /// </summary>
    public PilotFounder? Founder { get; init; }
}

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §3, §4, §5; Task T10). The Pilot Overview, pure: it composes T1 (pilot
/// farms), T3 (research events), T4 (levels), T6 and T7 (the main number), T8 (refused uploads), T9 (alerts), T15 (Today) and T21
/// (the event store) into <see cref="PilotOverviewDto"/>. Rules of the page:
/// <list type="bullet">
/// <item>Every box prints a real count or a reason; an unknown is never a zero (P4). A count that would rest on a farm that could
/// not be read is not printed.</item>
/// <item>Behaviour uses the phone day, coverage the work date (§3). "Last week" is the India week before this one; eligible farms
/// for a week started on or before its Monday.</item>
/// <item>Numbers built from research answers show the farms assessed; an unknown or missing answer is left out of both sides.</item>
/// </list>
/// </summary>
public static class PilotOverview
{
    public const string NoPilotFarmYet = "no_pilot_farm_yet";
    public const string NoFarmStartedByMonday = "no_farm_started_by_monday";
    public const string NoFarmOldEnough = "no_farm_old_enough";
    public const string NoFarmAssessed = "no_farm_assessed";
    public const string NoJobNoted = "no_job_noted";
    public const string NoRecordingInWindow = "no_recording_in_window";
    public const string NoSamples = "no_samples";
    public const string FarmsNotReadable = "farms_not_readable";
    public const string PilotRowsNotReadable = "pilot_rows_not_readable";
    public const string WorkRowsNotReadable = "work_rows_not_readable";
    public const string AlertRowsNotReadable = "alert_rows_not_readable";
    public const string EventStoreNotReadable = "event_store_not_readable";
    public const string ResearchEventsNotReadable = "research_events_not_readable";
    public const string ActionsNotReadable = "actions_not_readable";
    public const string InvitationsNotReadable = "invitations_not_readable";
    public const string AlertsNotMeasured = "alerts_not_measured";
    public const string NotCountedYet = "not_counted_yet";
    public const string VoiceChecksNotEntered = "voice_checks_not_entered";
    public const string VoiceChecksNotReadable = "voice_checks_not_readable";
    public const string NoPaymentsInPilot = "no_payments_in_pilot";
    public const string CostsNotEntered = "costs_not_entered";
    public const string CostsNotReadable = "costs_not_readable";
    public const string StartingProfilesNotReadable = "starting_profiles_not_readable";
    public const string ChangeLogNotReadable = "change_log_not_readable";
    public const string PlotsNotReadable = "plots_not_readable";
    public const string NoActiveFarmThisMonth = "no_active_farm_this_month";
    public const string NoPlotArea = "no_plot_area";
    public const string NoResearchCostThisMonth = "no_research_cost_this_month";

    /// <summary>Tiles 6 and 7 look back this many India days, today included.</summary>
    public const int RecentDays = 14;

    /// <summary>Tile 9 counts recordings from the last 7 days that are more than a day old.</summary>
    public static readonly TimeSpan VoiceWindow = TimeSpan.FromDays(7);

    public static readonly IReadOnlyList<string> TileKeys =
    [
        "pilot.farms", "pilot.firstConfirmed",
        "pilot.onTheirOwn", "pilot.realWorkDays", "pilot.cameBack", "pilot.lookedBack",
        "pilot.workFound", "pilot.voiceChecked", "pilot.voiceToRecord", "pilot.needHelp",
        "pilot.paying", "pilot.costPerFarm",
    ];

    /// <summary>The India week before the one <paramref name="countedAtUtc"/> is in: the main number's and tiles 3 and 4's week.</summary>
    public static DateOnly LastWeekStart(DateTime countedAtUtc) =>
        ConfirmedFarmDays.WeekStart(GetCompanyMisHandler.IstDay(countedAtUtc)).AddDays(-7);

    /// <summary>The first India day any box reads rows from: the earliest pilot start day, or last week's Monday if earlier.</summary>
    public static DateOnly ReadFrom(IReadOnlyList<PilotFarm> farms, DateTime countedAtUtc)
    {
        var lastWeek = LastWeekStart(countedAtUtc);
        return farms.Count == 0 ? lastWeek : new[] { lastWeek, farms.Min(f => f.StartDay) }.Min();
    }

    public static PilotOverviewDto Compose(PilotOverviewInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var now = input.CountedAtUtc;
        var weekStart = LastWeekStart(now);
        var settlesAt = PilotMainNumber.SettlesAtUtc(weekStart);

        if (input.Cohort.Farms is not { } farms)
        {
            var reason = input.Cohort.NotMeasuredReason ?? PilotRowsNotReadable;
            var store = input.EventStore ?? PilotEventStore.State([], now);
            var alerts = PilotAlerts.CohortNotMeasured(reason, store);
            if (input.EventStore is null)
            {
                alerts = alerts.Select(EventStoreUnreadable).ToList();
            }

            return new PilotOverviewDto(
                MainNotMeasured(reason, weekStart, now),
                TodayNotMeasured(reason),
                TileKeys.Select((key, i) => OwnReason(i + 1, key, input) ?? TileNotMeasured(i + 1, key, reason)).ToList(),
                AlertRowsOf(alerts),
                now,
                settlesAt);
        }

        var c = new Context(input, farms, weekStart);
        var allAlerts = Alerts(c);
        return new PilotOverviewDto(
            Main(c),
            Today(c, allAlerts),
            [
                Tile1(c), Tile2(c), Tile3(c), Tile4(c), Tile5(c), Tile6(c), Tile7(c),
                OwnReason(8, TileKeys[7], input)!, Tile9(c), Tile10(c, allAlerts),
                OwnReason(11, TileKeys[10], input)!, Tile12(c),
            ],
            AlertRowsOf(allAlerts),
            now,
            settlesAt);
    }

    /// <summary>Everything worked out once and shared by the boxes.</summary>
    private sealed class Context
    {
        public Context(PilotOverviewInputs input, IReadOnlyList<PilotFarm> farms, DateOnly weekStart)
        {
            Input = input;
            Farms = farms;
            Now = input.CountedAtUtc;
            Today = GetCompanyMisHandler.IstDay(Now);
            WeekStart = weekStart;
            ThisWeekStart = ConfirmedFarmDays.WeekStart(Today);
            Eligible = farms.Where(f => f.StartDay <= weekStart).ToList();
            KnownEvents = input.Events?.Where(e => e.EnteredAtUtc < Now).ToList();
            Records = input.Work is { } work && KnownEvents is { } known
                ? PilotWorkLevels.Records(work.Logs, farms, input.ExcludedUserIds, known, Now)
                : null;
            RecordsNoEvents = input.Work is { } w
                ? PilotWorkLevels.Records(w.Logs, farms, input.ExcludedUserIds, KnownEvents ?? [], Now)
                : null;
            EventFedReason = input.EventStore is null ? EventStoreNotReadable : input.EventStore.NotMeasuredReason;
        }

        public PilotOverviewInputs Input { get; }
        public IReadOnlyList<PilotFarm> Farms { get; }
        public DateTime Now { get; }
        public DateOnly Today { get; }
        public DateOnly WeekStart { get; }
        public DateOnly ThisWeekStart { get; }
        public IReadOnlyList<PilotFarm> Eligible { get; }
        public IReadOnlyList<PilotResearchEvent>? KnownEvents { get; }

        /// <summary>Records with demo practice applied; null when the work rows or the research events could not be read.</summary>
        public IReadOnlyList<PilotRecord>? Records { get; }

        /// <summary>Records for the boxes that need no independence class (demo practice applied when the events were read).</summary>
        public IReadOnlyList<PilotRecord>? RecordsNoEvents { get; }

        public string? EventFedReason { get; }

        /// <summary>The reason a box built on the saved records cannot be counted, or null.</summary>
        public string? WorkReason =>
            Input.Work is null ? WorkRowsNotReadable
            : Input.Work.FarmsNotReadable > 0 ? FarmsNotReadable
            : null;

        /// <summary>The reason a box built on records AND research answers cannot be counted, or null.</summary>
        public string? WorkAndEventsReason => WorkReason ?? (Input.Events is null ? ResearchEventsNotReadable : null);
    }

    // ── the main number ─────────────────────────────────────────────────────

    private static PilotMainDto Main(Context c)
    {
        if (c.Farms.Count == 0)
        {
            return MainNotMeasured(NoPilotFarmYet, c.WeekStart, c.Now);
        }

        if (c.WorkAndEventsReason is { } reason)
        {
            return MainNotMeasured(reason, c.WeekStart, c.Now);
        }

        var week = PilotMainNumber.Week(c.Input.Work!.Logs, c.Farms, c.Input.ExcludedUserIds, c.Input.Events!, c.WeekStart, c.Now);
        if (week.NoFarmsReason is not null)
        {
            return MainNotMeasured(NoFarmStartedByMonday, c.WeekStart, c.Now) with { EligibleFarms = 0 };
        }

        var f = week.Live;
        return new PilotMainDto(
            f.Strict,
            f.Estimate,
            null,
            c.WeekStart,
            f.EligibleFarms,
            f.FarmsChecked,
            week.Settled,
            week.ChangedSinceSettledWeKnowDays,
            week.TestGoalDays,
            [
                PilotLine.Counted("farmDaysWeKnow", f.FarmDaysWeKnow, f.EligibleFarms),
                PilotLine.Counted("afterAppReminder", f.WeKnowAfterAppReminder),
                PilotLine.Counted("confirmedByAnotherPerson", f.WeKnowConfirmedByAnotherPerson),
                PilotLine.Counted("farmDaysSeem", f.FarmDaysWeKnowOrSeems - f.FarmDaysWeKnow),
                PilotLine.Counted("farmerLed", f.FarmerLedDays),
                PilotLine.Counted("stepByStepOrEnteredByOurTeam", f.StepByStepDays + f.EnteredByOurTeamDays),
                PilotLine.Counted("notKnown", f.NotKnownDays),
                PilotLine.Counted("noFarmWork", f.NoFarmWorkDays),
                PilotLine.Counted("joinedThisWeek", week.JoinedThisWeek.Count),
                PilotLine.Counted("phoneTimeMissingOrDoubtful", f.PhoneTimeMissingOrDoubtful),
            ]);
    }

    private static PilotMainDto MainNotMeasured(string reason, DateOnly weekStart, DateTime now) =>
        new(null, null, reason, weekStart, null, null, now >= PilotMainNumber.SettlesAtUtc(weekStart), null,
            PilotMainNumber.TestGoalDays, []);

    // ── the tiles ───────────────────────────────────────────────────────────

    private static PilotTileDto TileNotMeasured(int number, string key, string reason) =>
        new(number, key, null, null, null, reason, []);

    /// <summary>
    /// The tiles counted from their own rows, whatever the pilot farms' rows say: 8 from the team's voice checks (no farm in them),
    /// 11 always its own reason.
    /// </summary>
    private static PilotTileDto? OwnReason(int number, string key, PilotOverviewInputs input) => number switch
    {
        8 => Tile8(key, input),
        11 => TileNotMeasured(number, key, NoPaymentsInPilot),
        _ => null,
    };

    /// <summary>
    /// Tile 8 (T18): the checks with every key detail right (once per check: none wrong, at least one right), of all the checks still
    /// counted (a corrected check is left out, its correction counts); team test recordings only for now. The lines give how many
    /// were checked and the checks by kind of miss. Until the first check: its reason, never 0.
    /// </summary>
    private static PilotTileDto Tile8(string key, PilotOverviewInputs input)
    {
        const int number = 8;
        if (input.VoiceChecks is not { } rows) return TileNotMeasured(number, key, VoiceChecksNotReadable);

        var checks = PilotVoiceCheck.Current(rows, input.CountedAtUtc);
        if (checks.Count == 0) return TileNotMeasured(number, key, VoiceChecksNotEntered);

        int Missed(PilotVoiceMiss kind) => checks.Count(c => c.KindOfMiss == kind);
        return new PilotTileDto(
            number, key, checks.Count(c => c.EveryDetailRight), checks.Count, null, null,
            [
                PilotLine.Counted("checked", checks.Count),
                PilotLine.Counted("heardWrong", Missed(PilotVoiceMiss.HeardWrong)),
                PilotLine.Counted("understoodWrong", Missed(PilotVoiceMiss.UnderstoodWrong)),
                PilotLine.Counted("added", Missed(PilotVoiceMiss.Added)),
                PilotLine.Counted("missing", Missed(PilotVoiceMiss.Missing)),
            ]);
    }

    /// <summary>Tile 12: cost per pilot farm this month, with per active farm and per active acre beside it (<see cref="PilotCosts"/>).</summary>
    private static PilotTileDto Tile12(Context c) => PilotCosts.Tile(
        12,
        TileKeys[11],
        new PilotCostInputs(c.Farms, c.RecordsNoEvents, c.WorkReason, c.Input.Costs, c.Input.Plots, c.Now));

    /// <summary>Tile 1: pilot farms; a cohort with no farm is a real 0.</summary>
    private static PilotTileDto Tile1(Context c) => new(
        1, TileKeys[0], c.Farms.Count, null, null, null,
        [
            PilotLine.Counted("newThisWeek", c.Farms.Count(f => f.StartDay >= c.ThisWeekStart)),
            PilotLine.Counted("leftOutAsTest", c.Input.Cohort.ExcludedFarms ?? 0),
            PilotLine.Counted("codesCancelled", c.Input.Cohort.RevokedCodes ?? 0),
        ]);

    /// <summary>Tile 2: farms with confirmed real work on pilot day 1 or 2, of the farms whose day 2 is over.</summary>
    private static PilotTileDto Tile2(Context c)
    {
        const int number = 2;
        var key = TileKeys[number - 1];
        if (c.Farms.Count == 0) return TileNotMeasured(number, key, NoPilotFarmYet);
        if (c.WorkReason is { } reason) return TileNotMeasured(number, key, reason);

        var old = c.Farms.Where(f => c.Today.DayNumber - f.StartDay.DayNumber >= 2).ToList();
        if (old.Count == 0) return TileNotMeasured(number, key, NoFarmOldEnough);

        var confirmed = ConfirmedReal(c.RecordsNoEvents!);
        var count = old.Count(f => confirmed.Any(r => r.FarmId == f.FarmId && r.PhoneDay >= f.StartDay && r.PhoneDay <= f.StartDay.AddDays(1)));
        return new PilotTileDto(number, key, count, old.Count, null, null, []);
    }

    /// <summary>
    /// Tile 3: farms with at least one "we know" day last week, of the farms eligible for it; the lines are farms whose best day
    /// only seems so, was farmer-led, or is not known. Farms assessed = farms checked that week (T7).
    /// </summary>
    private static PilotTileDto Tile3(Context c)
    {
        const int number = 3;
        var key = TileKeys[number - 1];
        if (c.Farms.Count == 0) return TileNotMeasured(number, key, NoPilotFarmYet);
        if (c.WorkAndEventsReason is { } reason) return TileNotMeasured(number, key, reason);
        if (c.Eligible.Count == 0) return TileNotMeasured(number, key, NoFarmStartedByMonday);

        var best = BestClassPerFarm(c);
        var week = PilotMainNumber.Week(c.Input.Work!.Logs, c.Farms, c.Input.ExcludedUserIds, c.Input.Events!, c.WeekStart, c.Now);
        int Farms(PilotIndependenceClass cls) => best.Values.Count(v => v == cls);
        return new PilotTileDto(
            number, key, Farms(PilotIndependenceClass.WeKnow), c.Eligible.Count, week.Live.FarmsChecked, null,
            [
                PilotLine.Counted("onlySeem", Farms(PilotIndependenceClass.Seems)),
                PilotLine.Counted("farmerLed", Farms(PilotIndependenceClass.FarmerLed)),
                PilotLine.Counted("notKnown", Farms(PilotIndependenceClass.NotKnown)),
            ]);
    }

    /// <summary>
    /// Tile 4: per eligible farm, last week, days actually used (phone day, saved level) and work-days recorded (work date); the
    /// lines give days used at each level. The tried level counts typed tries, so it is blank while events are not recorded.
    /// </summary>
    private static PilotTileDto Tile4(Context c)
    {
        const int number = 4;
        var key = TileKeys[number - 1];
        if (c.Farms.Count == 0) return TileNotMeasured(number, key, NoPilotFarmYet);
        if (c.WorkReason is { } reason) return TileNotMeasured(number, key, reason);
        if (c.Eligible.Count == 0) return TileNotMeasured(number, key, NoFarmStartedByMonday);

        var work = c.Input.Work!;
        var tries = PilotWorkLevels.Tries(work.Voice, work.AppEvents, c.Eligible, c.Input.ExcludedUserIds, c.Now);
        var weeks = PilotWorkLevels.Week(c.RecordsNoEvents!, tries, c.Eligible, c.WeekStart);
        decimal PerFarm(Func<PilotFarmWeek, int> pick) => Math.Round((decimal)weeks.Sum(pick) / c.Eligible.Count, 2);
        return new PilotTileDto(
            number, key, null, c.Eligible.Count, null, null,
            [
                PilotLine.Counted("daysUsed", PerFarm(w => w.DaysSaved), c.Eligible.Count),
                PilotLine.Counted("workDaysRecorded", PerFarm(w => w.WorkDaysRecorded), c.Eligible.Count),
                c.EventFedReason is { } fed
                    ? PilotLine.NotMeasured("tried", fed)
                    : PilotLine.Counted("tried", PerFarm(w => w.DaysTried), c.Eligible.Count),
                PilotLine.Counted("saved", PerFarm(w => w.DaysSaved), c.Eligible.Count),
                PilotLine.Counted("confirmed", PerFarm(w => w.DaysConfirmed), c.Eligible.Count),
            ]);
    }

    /// <summary>
    /// Tile 5: farms still confirming real work on pilot days 8 to 14 (or 15 to 21), of the farms at least 14 (or 21) days in.
    /// </summary>
    private static PilotTileDto Tile5(Context c)
    {
        const int number = 5;
        var key = TileKeys[number - 1];
        if (c.Farms.Count == 0) return TileNotMeasured(number, key, NoPilotFarmYet);
        if (c.WorkReason is { } reason) return TileNotMeasured(number, key, reason);

        var confirmed = ConfirmedReal(c.RecordsNoEvents!);
        PilotLine Week(string line, int fromDay, int daysIn)
        {
            var old = c.Farms.Where(f => c.Today.DayNumber - f.StartDay.DayNumber >= daysIn).ToList();
            if (old.Count == 0) return PilotLine.NotMeasured(line, NoFarmOldEnough);
            var back = old.Count(f => confirmed.Any(r => r.FarmId == f.FarmId
                                                         && r.PhoneDay >= f.StartDay.AddDays(fromDay - 1)
                                                         && r.PhoneDay <= f.StartDay.AddDays(fromDay + 5)));
            return PilotLine.Counted(line, back, old.Count);
        }

        return new PilotTileDto(number, key, null, null, null, null, [Week("week2", 8, 14), Week("week3", 15, 21)]);
    }

    /// <summary>
    /// Tile 6: farms that opened an earlier day's record in the last 14 days (app events; blank while events are not recorded), and
    /// farms whose latest answer says the records were used for a real decision / replaced a notebook, memory or calls, of the farms
    /// with an answer (unknown left out of both sides).
    /// </summary>
    private static PilotTileDto Tile6(Context c)
    {
        const int number = 6;
        var key = TileKeys[number - 1];
        if (c.Farms.Count == 0) return TileNotMeasured(number, key, NoPilotFarmYet);

        PilotLine opened;
        if (c.EventFedReason is { } fed) opened = PilotLine.NotMeasured("openedPastInformation", fed);
        else if (c.WorkReason is { } workReason) opened = PilotLine.NotMeasured("openedPastInformation", workReason);
        else
        {
            var looked = PilotWorkLevels.LookedBack(
                c.Input.Work!.AppEvents, c.Farms, c.Input.ExcludedUserIds, c.Today.AddDays(-(RecentDays - 1)), c.Today);
            opened = PilotLine.Counted("openedPastInformation", looked.Values.Count(n => n > 0), c.Farms.Count);
        }

        if (c.Input.Events is null)
        {
            return new PilotTileDto(number, key, null, null, null, null,
            [
                opened,
                PilotLine.NotMeasured("usedForDecision", ResearchEventsNotReadable),
                PilotLine.NotMeasured("replacedNotebook", ResearchEventsNotReadable),
            ]);
        }

        var current = Current(c.KnownEvents!, c.Farms);
        (PilotLine Line, IReadOnlySet<Guid> Assessed) Answer(string line, Func<PilotResearchEvent, bool?> pick)
        {
            var latest = current
                .Where(e => pick(e) is not null)
                .GroupBy(e => e.FarmId)
                .ToDictionary(g => g.Key, g => pick(g.OrderByDescending(e => e.EventDate).ThenByDescending(e => e.EnteredAtUtc).First())!.Value);
            return (latest.Count == 0
                    ? PilotLine.NotMeasured(line, NoFarmAssessed)
                    : PilotLine.Counted(line, latest.Values.Count(yes => yes), latest.Count),
                latest.Keys.ToHashSet());
        }

        var decision = Answer("usedForDecision", e => e.UsedForDecision);
        var notebook = Answer("replacedNotebook", e => e.ReplacedNotebookMemoryOrCalls);
        var assessed = decision.Assessed.Union(notebook.Assessed).Count();
        return new PilotTileDto(number, key, null, null, assessed, null, [opened, decision.Line, notebook.Line]);
    }

    /// <summary>
    /// Tile 7: of the jobs our team saw or the farmer told us about in the last 14 days (by work day), how many are in the app; one
    /// event per farm and work day (seen beats told; the latest if equal).
    /// </summary>
    private static PilotTileDto Tile7(Context c)
    {
        const int number = 7;
        var key = TileKeys[number - 1];
        if (c.Farms.Count == 0) return TileNotMeasured(number, key, NoPilotFarmYet);
        if (c.Input.Events is null) return TileNotMeasured(number, key, ResearchEventsNotReadable);

        var from = c.Today.AddDays(-(RecentDays - 1));
        var picked = Current(c.KnownEvents!, c.Farms)
            .Where(e => e.JobsNoted is not null && e.JobsFound is not null
                        && e.Evidence is PilotEvidence.Observed or PilotEvidence.FarmerReport)
            .Select(e => (Event: e, Day: e.WorkDay ?? e.EventDate))
            .Where(x => x.Day >= from && x.Day <= c.Today)
            .GroupBy(x => (x.Event.FarmId, x.Day))
            .Select(g => g
                .OrderBy(x => x.Event.Evidence == PilotEvidence.Observed ? 0 : 1)
                .ThenByDescending(x => x.Event.EnteredAtUtc)
                .ThenByDescending(x => x.Event.Id)
                .First().Event)
            .ToList();

        var assessed = picked.Select(e => e.FarmId).Distinct().Count();
        if (assessed == 0) return new PilotTileDto(number, key, null, null, 0, NoFarmAssessed, []);

        var seen = picked.Where(e => e.Evidence == PilotEvidence.Observed).ToList();
        var told = picked.Where(e => e.Evidence == PilotEvidence.FarmerReport).ToList();
        var noted = picked.Sum(e => e.JobsNoted!.Value);
        var lines = new List<PilotLine>
        {
            PilotLine.Counted("seen", seen.Sum(e => e.JobsFound!.Value), seen.Sum(e => e.JobsNoted!.Value)),
            PilotLine.Counted("told", told.Sum(e => e.JobsFound!.Value), told.Sum(e => e.JobsNoted!.Value)),
        };
        return noted == 0
            ? new PilotTileDto(number, key, null, null, assessed, NoJobNoted, lines)
            : new PilotTileDto(number, key, picked.Sum(e => e.JobsFound!.Value), noted, assessed, null, lines);
    }

    /// <summary>
    /// Tile 9: voice recordings of the last 7 days that are more than 24 hours old and became a confirmed record, of all such
    /// recordings; lines say where the rest stopped and the usual wait for a result.
    /// </summary>
    private static PilotTileDto Tile9(Context c)
    {
        const int number = 9;
        var key = TileKeys[number - 1];
        if (c.Farms.Count == 0) return TileNotMeasured(number, key, NoPilotFarmYet);
        if (c.WorkReason is { } reason) return TileNotMeasured(number, key, reason);

        var from = c.Now - VoiceWindow;
        var to = c.Now - PilotAlerts.EndedAfter;
        var results = PilotWorkLevels.VoiceOutcomes(c.Input.Work!.Voice, c.RecordsNoEvents!, c.Farms, c.Input.ExcludedUserIds, c.Now)
            .Where(v => v.CreatedAtUtc >= from && v.CreatedAtUtc < to)
            .ToList();

        PilotLine wait;
        if (c.Input.AlertRows is null) wait = PilotLine.NotMeasured("usualWaitSeconds", AlertRowsNotReadable);
        else if (c.Input.AlertRows.FarmsNotReadable > 0) wait = PilotLine.NotMeasured("usualWaitSeconds", FarmsNotReadable);
        else
        {
            var pilot = c.Farms.Select(f => f.FarmId).ToHashSet();
            var waits = c.Input.AlertRows.VoiceTimes
                .Where(v => pilot.Contains(v.FarmId) && !c.Input.ExcludedUserIds.Contains(v.UserId)
                            && v.CreatedAtUtc >= from && v.CreatedAtUtc < c.Now && v.CompletedAtUtc is not null)
                .Select(v => (decimal)(v.CompletedAtUtc!.Value - v.CreatedAtUtc).TotalSeconds)
                .Order()
                .ToList();
            wait = waits.Count == 0
                ? PilotLine.NotMeasured("usualWaitSeconds", NoSamples)
                : PilotLine.Counted("usualWaitSeconds", Math.Round(Median(waits), 1));
        }

        int Count(PilotVoiceOutcome o) => results.Count(r => r.Outcome == o);
        var lines = new List<PilotLine>
        {
            PilotLine.Counted("failed", Count(PilotVoiceOutcome.Failed)),
            PilotLine.Counted("notSaved", Count(PilotVoiceOutcome.NotSaved)),
            PilotLine.Counted("savedNotConfirmed", Count(PilotVoiceOutcome.SavedNotConfirmed)),
            PilotLine.NotMeasured("correctedLater", NotCountedYet),
            wait,
        };
        return results.Count == 0
            ? new PilotTileDto(number, key, null, null, null, NoRecordingInWindow, lines)
            : new PilotTileDto(number, key, Count(PilotVoiceOutcome.Confirmed), results.Count, null, null, lines);
    }

    /// <summary>
    /// Tile 10: farms with an open alert in the first two rows today, of all pilot farms. An alert of those rows that could not be
    /// counted leaves the count a floor: it is printed with the line "alerts not measured", and when nothing was found among the
    /// measured ones no number is printed (an unknown is never "no farm needs help"). The two boxes that are never a count by design
    /// (a record lost on a phone, another farm's records seen) and the system-wide events alert do not name farms.
    /// </summary>
    private static PilotTileDto Tile10(Context c, IReadOnlyList<PilotAlert> alerts)
    {
        const int number = 10;
        var key = TileKeys[number - 1];
        if (c.Farms.Count == 0) return TileNotMeasured(number, key, NoPilotFarmYet);

        var farmAlerts = alerts
            .Where(a => a.Row is PilotAlerts.TrustBroken or PilotAlerts.FarmerStuck)
            .Where(a => a.Key is not (PilotAlerts.LostOnPhoneKey or PilotAlerts.OtherFarmSeenKey or PilotAlerts.EventsNotRecordedKey))
            .ToList();
        var farms = farmAlerts.Where(a => a.On == true).SelectMany(a => a.Farms).Distinct().Count();
        var unknown = farmAlerts.Count(a => a.On is null);
        var neededHelp = alerts.Single(a => a.Key == PilotAlerts.NeededHelpKey);

        var lines = new List<PilotLine>
        {
            neededHelp.On is null
                ? PilotLine.NotMeasured("neededHelp", neededHelp.Reason ?? ResearchEventsNotReadable)
                : PilotLine.Counted("neededHelp", neededHelp.Farms.Count),
            PilotLine.Counted("alertsNotMeasured", unknown),
        };
        return farms == 0 && unknown > 0
            ? new PilotTileDto(number, key, null, null, null, AlertsNotMeasured, lines)
            : new PilotTileDto(number, key, farms, c.Farms.Count, null, null, lines);
    }

    // ── the alerts ──────────────────────────────────────────────────────────

    private static IReadOnlyList<PilotAlert> Alerts(Context c)
    {
        var input = c.Input;
        var farms = c.Farms;
        var store = input.EventStore ?? PilotEventStore.State([], c.Now);
        var work = input.Work ?? new PilotWorkRows([], [], [], farms.Count);
        var rows = input.AlertRows ?? new PilotAlertRows([], [], [], [], farms.Count, farms.Select(f => f.OwnerUserId).ToHashSet());
        var records = c.RecordsNoEvents ?? [];
        var voice = PilotWorkLevels.VoiceOutcomes(work.Voice, records, farms, input.ExcludedUserIds, c.Now);
        var refused = PilotRefusedUploads.Count(input.Refused, farms, input.PilotPeople, input.ExcludedUserIds, c.Now);

        var all = PilotAlerts.All(new PilotAlertInputs(
            farms, input.ExcludedUserIds, c.Now, store, records, voice, work.AppEvents, work.FarmsNotReadable, refused, rows,
            c.KnownEvents ?? []));

        return all.Select(a =>
        {
            if (input.EventStore is null) a = EventStoreUnreadable(a);
            if (input.AlertRows is null
                && a.Key is PilotAlerts.DoubleMoneyKey or PilotAlerts.SignInFailedKey or PilotAlerts.CrashKey or PilotAlerts.SlowVoiceKey)
            {
                a = Unknown(a, AlertRowsNotReadable);
            }

            if (input.Work is null
                && a.Key is PilotAlerts.FailedTwiceKey or PilotAlerts.NoFirstRecordKey or PilotAlerts.StartedNotSavedKey or PilotAlerts.Quiet3Key)
            {
                a = Unknown(a, WorkRowsNotReadable);
            }

            if (input.Events is null && a.Key == PilotAlerts.NeededHelpKey)
            {
                a = Unknown(a, ResearchEventsNotReadable);
            }

            return a;
        }).ToList();
    }

    private static PilotAlert Unknown(PilotAlert alert, string reason) => alert with
    {
        Shows = PilotAlertShows.NotMeasured,
        Farms = [],
        Reports = null,
        SystemWide = false,
        Reason = reason,
        PartsNotMeasured = new Dictionary<string, string>(),
    };

    /// <summary>The event store's parts could not be read: "events are not recorded" would be a claim, so every event-fed part says why.</summary>
    private static PilotAlert EventStoreUnreadable(PilotAlert alert)
    {
        if (alert.Key == PilotAlerts.EventsNotRecordedKey)
        {
            return Unknown(alert, EventStoreNotReadable);
        }

        return alert with
        {
            Reason = alert.Reason == PilotEventStore.EventsNotRecorded ? EventStoreNotReadable : alert.Reason,
            PartsNotMeasured = alert.PartsNotMeasured.ToDictionary(
                p => p.Key, p => p.Value == PilotEventStore.EventsNotRecorded ? EventStoreNotReadable : p.Value),
        };
    }

    private static IReadOnlyList<PilotAlertRowDto> AlertRowsOf(IReadOnlyList<PilotAlert> alerts) =>
    [
        new(PilotAlerts.TrustBroken, alerts.Where(a => a.Row == PilotAlerts.TrustBroken).Select(AlertDto).ToList()),
        new(PilotAlerts.FarmerStuck, alerts.Where(a => a.Row == PilotAlerts.FarmerStuck).Select(AlertDto).ToList()),
        new(PilotAlerts.Friction, alerts.Where(a => a.Row == PilotAlerts.Friction).Select(AlertDto).ToList()),
    ];

    private static PilotAlertDto AlertDto(PilotAlert a)
    {
        var shows = a.Shows switch
        {
            PilotAlertShows.Counted => "counted",
            PilotAlertShows.ProvenByTests => "provenByTests",
            _ => "notMeasured",
        };
        var on = a.On;
        int? count = on is null || a.Key == PilotAlerts.EventsNotRecordedKey ? null
            : a.Key == PilotAlerts.CrashKey ? a.Reports
            : a.Farms.Count;
        var reason = a.Reason
                     ?? (on is null
                         ? a.FarmsNotReadable > 0 ? FarmsNotReadable : a.PartsNotMeasured.Values.FirstOrDefault() ?? FarmsNotReadable
                         : null);
        return new PilotAlertDto(a.Key, shows, on, count, a.Farms, a.FarmsNotReadable, reason, a.PartsNotMeasured);
    }

    // ── Today ───────────────────────────────────────────────────────────────

    private static PilotTodayDto TodayNotMeasured(string reason) => new(
        reason,
        Enum.GetValues<PilotTodayKind>().Select(k => new PilotTodayCountDto(KindWord(k), null, reason, 0)).ToList(),
        []);

    private static PilotTodayDto Today(Context c, IReadOnlyList<PilotAlert> alerts)
    {
        if (c.Input.Actions is null || c.Input.People is null)
        {
            return TodayNotMeasured(ActionsNotReadable);
        }

        // T17: the farms whose starting profile was taken (a recorded no counts: the farmer was asked), from the team's own list.
        var profiled = c.Input.Profiles is { } profiles ? PilotFarmProfile.FarmsWithProfile(profiles, c.Now) : null;

        // T19: the releases that changed the voice model, the sorting model or the prompt version with no voice check since they reached
        // farmers, from the change log and the team's voice checks (neither names a farm). Either list unread: the count says which.
        var releases = c.Input.Changes is { } changes && c.Input.VoiceChecks is { } checks
            ? PilotChange.ReleasesNeedingVoiceCheck(changes, checks, c.Now)
            : null;
        var result = PilotToday.Items(new PilotTodayInputs(
            c.Farms, c.Now, alerts, c.Records ?? c.RecordsNoEvents ?? [], c.Input.Work?.FarmsNotReadable ?? c.Farms.Count,
            c.KnownEvents ?? [], c.Input.Actions, c.Input.People, profiled, releases)
        {
            StartingProfilesReason = StartingProfilesNotReadable,
            ReleasesReason = c.Input.Changes is null ? ChangeLogNotReadable : VoiceChecksNotReadable,
            FounderHoldsSeat = c.Input.Founder?.HoldsSeat ?? true,
        });

        // A list that rests on rows that could not be read is not shown as complete: its count says why and its items are left out.
        string? Blocked(PilotTodayKind kind) => kind switch
        {
            PilotTodayKind.ReadyForVisit => c.WorkAndEventsReason,
            PilotTodayKind.FollowUpDue => c.Input.Events is null ? ResearchEventsNotReadable : null,
            _ => null,
        };

        var names = c.Input.People.ToDictionary(p => p.Id, p => p.DisplayName);
        var items = result.Items
            .Where(i => Blocked(i.Kind) is null)
            .Select(i => new PilotTodayItemDto(
                i.ItemKey, KindWord(i.Kind), i.Source, i.FarmId, i.OwnerPersonId,
                i.OwnerIsFounder ? c.Input.Founder?.DisplayName
                    : i.OwnerPersonId is { } owner && names.TryGetValue(owner, out var name) ? name : null,
                i.Due, i.Status, i.WhatHappened, i.LatestActionId, i.ReleaseName, i.OwnerIsFounder))
            .ToList();
        var counts = result.Counts
            .Select(n => Blocked(n.Kind) is { } blocked
                ? new PilotTodayCountDto(KindWord(n.Kind), null, blocked, n.FarmsNotReadable)
                : new PilotTodayCountDto(KindWord(n.Kind), n.Count, n.NotMeasuredReason, n.FarmsNotReadable))
            .ToList();
        return new PilotTodayDto(null, counts, items);
    }

    public static string KindWord(PilotTodayKind kind) => kind switch
    {
        PilotTodayKind.UrgentProblem => "urgentProblem",
        PilotTodayKind.FarmerToContact => "farmerToContact",
        PilotTodayKind.ReadyForVisit => "readyForVisit",
        PilotTodayKind.FollowUpDue => "followUpDue",
        PilotTodayKind.ResearchCheckDue => "researchCheckDue",
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null),
    };

    // ── shared ──────────────────────────────────────────────────────────────

    private static List<PilotRecord> ConfirmedReal(IReadOnlyList<PilotRecord> records) =>
        records.Where(r => r.Saved && r.Confirmed && !r.Practice).ToList();

    /// <summary>The research events of pilot farms no later row replaces.</summary>
    private static List<PilotResearchEvent> Current(IReadOnlyList<PilotResearchEvent> events, IReadOnlyList<PilotFarm> farms)
    {
        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var replaced = events.Where(e => e.ReplacesEventId is not null).Select(e => e.ReplacesEventId!.Value).ToHashSet();
        return events.Where(e => pilot.Contains(e.FarmId) && !replaced.Contains(e.Id)).ToList();
    }

    /// <summary>Per eligible farm with a confirmed real record last week, the best class of its days (T6, T7's order).</summary>
    private static Dictionary<Guid, PilotIndependenceClass> BestClassPerFarm(Context c)
    {
        var weekEnd = c.WeekStart.AddDays(6);
        var known = c.KnownEvents!;
        var eligible = c.Eligible.Select(f => f.FarmId).ToHashSet();
        return c.Records!
            .Where(r => eligible.Contains(r.FarmId) && r.PhoneDay >= c.WeekStart && r.PhoneDay <= weekEnd)
            .Select(r => (Record: r, Verdict: PilotIndependence.Classify(r, PilotIndependence.Relevant(r, known))))
            .Where(x => x.Verdict is not null && x.Verdict.Class != PilotIndependenceClass.Practice)
            .GroupBy(x => x.Record.FarmId)
            .ToDictionary(g => g.Key, g => g.Min(x => x.Verdict!.Class));
    }

    private static decimal Median(IReadOnlyList<decimal> sorted) =>
        sorted.Count % 2 == 1 ? sorted[sorted.Count / 2] : (sorted[(sorted.Count / 2) - 1] + sorted[sorted.Count / 2]) / 2;
}
