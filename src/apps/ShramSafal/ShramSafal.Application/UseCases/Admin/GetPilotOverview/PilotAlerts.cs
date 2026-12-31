// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9)
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetWvfdHistory;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Finance;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>What an alert box shows.</summary>
public enum PilotAlertShows
{
    /// <summary>The rule was counted: <see cref="PilotAlert.On"/> says whether it is open.</summary>
    Counted = 1,

    /// <summary>Not measured, with its reason; never "off".</summary>
    NotMeasured = 2,

    /// <summary>Not an alarm: the cross-farm tests must pass on every build (<c>alert.otherFarmSeen</c>, T12).</summary>
    ProvenByTests = 3,
}

/// <summary>
/// One alert of plan v2 §5. <see cref="Farms"/> are the pilot farms it is open for (each once, in id order).
/// <see cref="Reports"/> is <c>alert.crash</c>'s count of reports (a report may carry no farm). <see cref="SystemWide"/> is
/// <c>alert.eventsNotRecorded</c>'s state. <see cref="FarmsNotReadable"/> farms could not be read and
/// <see cref="PartsNotMeasured"/> names a part of the rule that was not counted (part, reason): while either is non-zero an
/// alert with nothing found is unknown, never off (P4).
/// </summary>
public sealed record PilotAlert(
    string Key,
    string Row,
    PilotAlertShows Shows,
    IReadOnlyList<Guid> Farms,
    int? Reports,
    bool SystemWide,
    int FarmsNotReadable,
    string? Reason,
    IReadOnlyDictionary<string, string> PartsNotMeasured)
{
    /// <summary>True when open; false when counted and nothing found; null when not measured or not fully readable.</summary>
    public bool? On =>
        Shows != PilotAlertShows.Counted ? null
        : SystemWide || Farms.Count > 0 || Reports > 0 ? true
        : FarmsNotReadable > 0 || PartsNotMeasured.Count > 0 ? null
        : false;
}

/// <summary>Everything the alerts are judged from (T1, T3, T4, T8, T21 and the T9 reader).</summary>
public sealed record PilotAlertInputs(
    IReadOnlyList<PilotFarm> Farms,
    IReadOnlySet<Guid> ExcludedUserIds,
    DateTime CountedAtUtc,
    PilotEventStoreState EventStore,
    IReadOnlyList<PilotRecord> Records,
    IReadOnlyList<PilotVoiceResult> VoiceResults,
    IReadOnlyList<PilotAppEventRow> AppEvents,
    int WorkFarmsNotReadable,
    PilotRefusedResult Refused,
    PilotAlertRows Rows,
    IReadOnlyList<PilotResearchEvent> Events);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (plan v2 §5 <c>alert.*</c>, T9). Every alert rule, pure, over the rows of T1 (the
/// pilot farms), T3 (research events), T4 (records, tries, voice outcomes), T8 (refused uploads), T21 (the event store) and the
/// T9 reader (money entries, voice times, sign-in codes, crash reports). A farm that is not a pilot farm (team, test and demo
/// farms) never alerts, and rows made by a person left out (<c>CompanyMis:ExcludedUserIds</c>) never count. Days are India
/// days; "this week" is the India week (Monday to Sunday) of the counting instant; nothing at or after that instant counts.
/// Rows of the three alert rows, in §5 order: Trust broken (5), Farmer stuck (4), Friction (4).
/// </summary>
public static class PilotAlerts
{
    public const string TrustBroken = "trustBroken";
    public const string FarmerStuck = "farmerStuck";
    public const string Friction = "friction";

    public const string RefusedWaitingKey = "alert.refusedWaiting";
    public const string DoubleMoneyKey = "alert.doubleMoney";
    public const string LostOnPhoneKey = "alert.lostOnPhone";
    public const string OtherFarmSeenKey = "alert.otherFarmSeen";
    public const string EventsNotRecordedKey = PilotEventStore.AlertKey;
    public const string SignInFailedKey = "alert.signInFailed";
    public const string FailedTwiceKey = "alert.failedTwice";
    public const string NoFirstRecordKey = "alert.noFirstRecord";
    public const string CrashKey = "alert.crash";
    public const string StartedNotSavedKey = "alert.startedNotSaved";
    public const string SlowVoiceKey = "alert.slowVoice";
    public const string Quiet3Key = "alert.quiet3";
    public const string NeededHelpKey = "alert.neededHelp";

    /// <summary><c>alert.lostOnPhone</c> (P1-7): our system cannot see a record that never left the phone.</summary>
    public const string LostOnPhoneNotSeen = "lost_on_phone_not_seen";

    /// <summary><c>alert.otherFarmSeen</c> (T12): not an alarm; the cross-farm tests must pass on every build.</summary>
    public const string ProvenByTestsReason = "proven_by_tests";

    /// <summary><c>alert.failedTwice</c>'s refused-upload part and <c>alert.startedNotSaved</c>'s typed part.</summary>
    public const string UploadsPart = "uploads";
    public const string TypedPart = "typed";

    /// <summary>The crash report type that is a crash; an <c>api_failure</c> report is never one.</summary>
    public const string CrashReportType = "js_exception";

    /// <summary>The User context's stored values (<c>OtpPurpose.FarmerApp</c>, <c>OtpChallengeStatus</c>), pinned by a test.</summary>
    public const short FarmerAppPurpose = 1;
    public const int CodeConsumed = 2;
    public const int CodeExpired = 3;
    public const int CodeLockedOut = 4;

    public static readonly TimeSpan FailedTwiceWithin = TimeSpan.FromHours(24);
    public static readonly TimeSpan CrashWithin = TimeSpan.FromHours(24);
    public static readonly TimeSpan SlowVoiceOver = TimeSpan.FromSeconds(30);

    /// <summary>A recording or typed form has "ended" without a saved record once it is this old (tile 9's settling).</summary>
    public static readonly TimeSpan EndedAfter = TimeSpan.FromHours(24);

    /// <summary>The app's own repeat window (<c>AddCostEntryHandler.DuplicateWindowMinutes</c>).</summary>
    public const int RepeatWindowMinutes = 120;

    public const int QuietDays = 3;
    public const int WorkBeforeQuietDays = 14;

    /// <summary>The alerts while the pilot farms cannot be counted: every farm alert carries the cohort's reason.</summary>
    public static IReadOnlyList<PilotAlert> CohortNotMeasured(string reason, PilotEventStoreState eventStore)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(reason);
        ArgumentNullException.ThrowIfNull(eventStore);

        PilotAlert Off(string key, string row) => NotMeasured(key, row, reason);
        return
        [
            Off(RefusedWaitingKey, TrustBroken), Off(DoubleMoneyKey, TrustBroken), LostOnPhone(), OtherFarmSeen(),
            EventsNotRecorded(eventStore),
            Off(SignInFailedKey, FarmerStuck), Off(FailedTwiceKey, FarmerStuck), Off(NoFirstRecordKey, FarmerStuck),
            Off(CrashKey, FarmerStuck),
            Off(StartedNotSavedKey, Friction), Off(SlowVoiceKey, Friction), Off(Quiet3Key, Friction), Off(NeededHelpKey, Friction),
        ];
    }

    /// <summary>All thirteen alerts in §5 order.</summary>
    public static IReadOnlyList<PilotAlert> All(PilotAlertInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var now = input.CountedAtUtc;
        return
        [
            RefusedWaiting(input.Refused, input.EventStore, input.Farms, now),
            DoubleMoney(input.Rows.Money, input.Farms, input.ExcludedUserIds, input.Rows.FarmsNotReadable, now),
            LostOnPhone(),
            OtherFarmSeen(),
            EventsNotRecorded(input.EventStore),
            SignInFailed(input.Rows.SignInCodes, input.Farms, input.ExcludedUserIds, input.Rows.OwnersNotFound, now),
            FailedTwice(input.VoiceResults, input.Refused, input.EventStore, input.Farms, input.WorkFarmsNotReadable, now),
            NoFirstRecord(input.Records, input.Farms, input.WorkFarmsNotReadable, now),
            Crash(input.Rows.Crashes, input.EventStore, input.Farms, now),
            StartedNotSaved(input.VoiceResults, input.AppEvents, input.Records, input.EventStore, input.Farms, input.ExcludedUserIds,
                input.WorkFarmsNotReadable, now),
            SlowVoice(input.Rows.VoiceTimes, input.Farms, input.ExcludedUserIds, input.Rows.FarmsNotReadable, now),
            Quiet3(input.Records, input.Farms, input.WorkFarmsNotReadable, now),
            NeededHelp(input.Events, input.Farms, now),
        ];
    }

    /// <summary>
    /// Farms with a refused upload not accepted later, first refused more than 24 hours ago (T8); a farm with several such
    /// uploads is listed once. Event-fed: not measured while events are not recorded.
    /// </summary>
    public static PilotAlert RefusedWaiting(
        PilotRefusedResult refused, PilotEventStoreState eventStore, IReadOnlyList<PilotFarm> farms, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(refused);
        ArgumentNullException.ThrowIfNull(eventStore);
        ArgumentNullException.ThrowIfNull(farms);

        if (eventStore.AlertOn)
        {
            return NotMeasured(RefusedWaitingKey, TrustBroken, PilotEventStore.EventsNotRecorded);
        }

        var waiting = refused.FarmsWaiting(nowUtc);
        if (refused.NotMeasuredReason is not null || waiting is null)
        {
            return NotMeasured(RefusedWaitingKey, TrustBroken, refused.NotMeasuredReason ?? PilotRefusedUploads.RefusedUploadsNotReadable);
        }

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        return Counted(RefusedWaitingKey, TrustBroken, waiting.Where(pilot.Contains), farmsNotReadable: 0);
    }

    /// <summary>
    /// Farms with two money entries the app's own repeat rule matches (<see cref="DuplicateDetector.Match"/>: same plot, kind
    /// and amount within <see cref="RepeatWindowMinutes"/> minutes), neither a marked repeat standing at nothing. Entries made
    /// since the farm's start day, before the counting instant, by a person not left out; a job card's labour payout is
    /// never asked (the app's rule is asked only of money entered as such).
    /// </summary>
    public static PilotAlert DoubleMoney(
        IReadOnlyList<PilotMoneyFarm> money,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        int farmsNotReadable,
        DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(money);
        ArgumentNullException.ThrowIfNull(farms);
        ArgumentNullException.ThrowIfNull(excludedUserIds);

        var starts = farms.ToDictionary(f => f.FarmId, f => GetCompanyMisHandler.IstDayStartUtc(f.StartDay));
        var open = new List<Guid>();
        foreach (var farm in money)
        {
            if (!starts.TryGetValue(farm.FarmId, out var start))
            {
                continue;
            }

            var entries = farm.Entries
                .Where(e => (Guid)e.FarmId == farm.FarmId
                            && e.JobCardId is null
                            && e.CreatedAtUtc >= start
                            && e.CreatedAtUtc < nowUtc
                            && !excludedUserIds.Contains((Guid)e.CreatedByUserId))
                .ToList();
            var repeated = entries
                .Where(candidate => !farm.StandingRepeats.Contains(candidate.Id))
                .Any(candidate => DuplicateDetector.Match(
                    entries.Where(e => e.Id != candidate.Id).ToList(), candidate, RepeatWindowMinutes, farm.StandingRepeats) is not null);
            if (repeated)
            {
                open.Add(farm.FarmId);
            }
        }

        return Counted(DoubleMoneyKey, TrustBroken, open, farmsNotReadable);
    }

    /// <summary>Not measured (P1-7): our system cannot see a record that never left the phone.</summary>
    public static PilotAlert LostOnPhone() => NotMeasured(LostOnPhoneKey, TrustBroken, LostOnPhoneNotSeen);

    /// <summary>Not an alarm (T12): proven by the cross-farm tests on every build; no alarm is not proof.</summary>
    public static PilotAlert OtherFarmSeen() =>
        new(OtherFarmSeenKey, TrustBroken, PilotAlertShows.ProvenByTests, [], null, false, 0, ProvenByTestsReason, NoParts);

    /// <summary>On when no part of <c>analytics.events</c> covers the current month (T21).</summary>
    public static PilotAlert EventsNotRecorded(PilotEventStoreState eventStore)
    {
        ArgumentNullException.ThrowIfNull(eventStore);
        return new PilotAlert(
            EventsNotRecordedKey, TrustBroken, PilotAlertShows.Counted, [], null, eventStore.AlertOn, 0, null, NoParts);
    }

    /// <summary>
    /// Pilot farms whose owner's phone had a farmer-app sign-in code that ran out (<see cref="CodeExpired"/>) or locked after
    /// wrong tries (<see cref="CodeLockedOut"/>), made since the farm's start day, with no code used (<see cref="CodeConsumed"/>)
    /// made after it, all before the counting instant. An owner whose user row was not found leaves his farms unknown.
    /// </summary>
    public static PilotAlert SignInFailed(
        IReadOnlyList<PilotSignInCode> codes,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        IReadOnlySet<Guid> ownersNotFound,
        DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(codes);
        ArgumentNullException.ThrowIfNull(farms);
        ArgumentNullException.ThrowIfNull(excludedUserIds);
        ArgumentNullException.ThrowIfNull(ownersNotFound);

        var byOwner = codes
            .Where(c => c.Purpose == FarmerAppPurpose && c.CreatedAtUtc < nowUtc)
            .ToLookup(c => c.OwnerUserId);
        var open = new List<Guid>();
        var notReadable = 0;
        foreach (var farm in farms.Where(f => !excludedUserIds.Contains(f.OwnerUserId)))
        {
            if (ownersNotFound.Contains(farm.OwnerUserId))
            {
                notReadable++;
                continue;
            }

            var start = GetCompanyMisHandler.IstDayStartUtc(farm.StartDay);
            var mine = byOwner[farm.OwnerUserId].ToList();
            var stuck = mine
                .Where(c => (c.Status == CodeExpired || c.Status == CodeLockedOut) && c.CreatedAtUtc >= start)
                .Any(failed => !mine.Any(c => c.Status == CodeConsumed && c.CreatedAtUtc > failed.CreatedAtUtc));
            if (stuck)
            {
                open.Add(farm.FarmId);
            }
        }

        return Counted(SignInFailedKey, FarmerStuck, open, notReadable);
    }

    /// <summary>
    /// Farms with 2 failed voice recordings, or 2 refused uploads (each upload once, however often it was refused), in the
    /// 24 hours before the counting instant. The upload part is event-fed: while events are not recorded, or the refusals
    /// could not be read, it is not counted and says why.
    /// </summary>
    public static PilotAlert FailedTwice(
        IReadOnlyList<PilotVoiceResult> voice,
        PilotRefusedResult refused,
        PilotEventStoreState eventStore,
        IReadOnlyList<PilotFarm> farms,
        int workFarmsNotReadable,
        DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(voice);
        ArgumentNullException.ThrowIfNull(refused);
        ArgumentNullException.ThrowIfNull(eventStore);
        ArgumentNullException.ThrowIfNull(farms);

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var from = nowUtc - FailedTwiceWithin;
        bool InWindow(DateTime at) => at >= from && at < nowUtc;

        var open = voice
            .Where(v => v.Outcome == PilotVoiceOutcome.Failed && pilot.Contains(v.FarmId) && InWindow(v.CreatedAtUtc))
            .GroupBy(v => v.FarmId)
            .Where(g => g.Count() >= 2)
            .Select(g => g.Key)
            .ToHashSet();

        var parts = new Dictionary<string, string>(StringComparer.Ordinal);
        if (eventStore.AlertOn)
        {
            parts[UploadsPart] = PilotEventStore.EventsNotRecorded;
        }
        else if (refused.Uploads is not { } uploads)
        {
            parts[UploadsPart] = refused.NotMeasuredReason ?? PilotRefusedUploads.RefusedUploadsNotReadable;
        }
        else
        {
            open.UnionWith(uploads
                .Where(u => pilot.Contains(u.FarmId) && u.RefusedAtUtc.Any(InWindow))
                .GroupBy(u => u.FarmId)
                .Where(g => g.Count() >= 2)
                .Select(g => g.Key));
        }

        return Counted(FailedTwiceKey, FarmerStuck, open, workFarmsNotReadable, parts);
    }

    /// <summary>
    /// Farms past day 2 (the start day is day 1) with no saved real work on or after their start day. Practice and "no work
    /// today" are not real work. The records must be read from on or before the earliest start day.
    /// </summary>
    public static PilotAlert NoFirstRecord(
        IReadOnlyList<PilotRecord> records, IReadOnlyList<PilotFarm> farms, int workFarmsNotReadable, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(records);
        ArgumentNullException.ThrowIfNull(farms);

        var today = GetCompanyMisHandler.IstDay(nowUtc);
        var saved = records.Where(r => r.Saved && r.ServerReceiptUtc < nowUtc).ToLookup(r => r.FarmId);
        var open = farms
            .Where(f => today > f.StartDay.AddDays(1) && !saved[f.FarmId].Any(r => r.PhoneDay >= f.StartDay))
            .Select(f => f.FarmId);
        return Counted(NoFirstRecordKey, FarmerStuck, open, workFarmsNotReadable);
    }

    /// <summary>
    /// Crash reports (<c>client.error</c> with type <see cref="CrashReportType"/> only) sent in the 24 hours before the counting
    /// instant. The farm is shown when the report carries one; a report carrying a farm that is not a pilot farm is left out,
    /// a report carrying none is counted. Event-fed: not measured while events are not recorded.
    /// </summary>
    public static PilotAlert Crash(
        IReadOnlyList<PilotCrashReport> reports, PilotEventStoreState eventStore, IReadOnlyList<PilotFarm> farms, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(reports);
        ArgumentNullException.ThrowIfNull(eventStore);
        ArgumentNullException.ThrowIfNull(farms);

        if (eventStore.AlertOn)
        {
            return NotMeasured(CrashKey, FarmerStuck, PilotEventStore.EventsNotRecorded);
        }

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var from = nowUtc - CrashWithin;
        var kept = reports
            .Where(r => string.Equals(r.Type, CrashReportType, StringComparison.Ordinal)
                        && r.OccurredAtUtc >= from
                        && r.OccurredAtUtc < nowUtc
                        && (r.FarmId is null || pilot.Contains(r.FarmId.Value)))
            .ToList();
        return new PilotAlert(
            CrashKey,
            FarmerStuck,
            PilotAlertShows.Counted,
            Ordered(kept.Where(r => r.FarmId is not null).Select(r => r.FarmId!.Value)),
            kept.Count,
            false,
            0,
            null,
            NoParts);
    }

    /// <summary>
    /// Farms with 2 or more voice recordings or typed forms this week that ended without a saved record. A recording has
    /// ended once it is more than 24 hours old (tile 9's settling); it ended without a saved record when it was not failed and
    /// made no saved real record (a failed one is <c>alert.failedTwice</c>'s). A typed form is a <c>closure.started</c> by a
    /// person not left out, more than 24 hours old; it carries no record id, so per farm and India day the forms opened beyond
    /// the typed records saved (no voice job) on that phone day are counted. The typed part is event-fed.
    /// </summary>
    public static PilotAlert StartedNotSaved(
        IReadOnlyList<PilotVoiceResult> voice,
        IReadOnlyList<PilotAppEventRow> appEvents,
        IReadOnlyList<PilotRecord> records,
        PilotEventStoreState eventStore,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        int workFarmsNotReadable,
        DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(voice);
        ArgumentNullException.ThrowIfNull(appEvents);
        ArgumentNullException.ThrowIfNull(records);
        ArgumentNullException.ThrowIfNull(eventStore);
        ArgumentNullException.ThrowIfNull(farms);
        ArgumentNullException.ThrowIfNull(excludedUserIds);

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var weekStart = ConfirmedFarmDays.WeekStart(GetCompanyMisHandler.IstDay(nowUtc));
        var ended = nowUtc - EndedAfter;
        bool ThisWeekAndEnded(DateTime at) => at < ended && GetCompanyMisHandler.IstDay(at) >= weekStart;

        var counts = voice
            .Where(v => v.Outcome == PilotVoiceOutcome.NotSaved && pilot.Contains(v.FarmId) && ThisWeekAndEnded(v.CreatedAtUtc))
            .GroupBy(v => v.FarmId)
            .ToDictionary(g => g.Key, g => g.Count());

        var parts = new Dictionary<string, string>(StringComparer.Ordinal);
        if (eventStore.AlertOn)
        {
            parts[TypedPart] = PilotEventStore.EventsNotRecorded;
        }
        else
        {
            var typedSaved = records
                .Where(r => r.Saved && r.SourceAiJobId is null && r.ServerReceiptUtc < nowUtc)
                .GroupBy(r => (r.FarmId, r.PhoneDay))
                .ToDictionary(g => g.Key, g => g.Count());
            var opened = appEvents
                .Where(e => e.EventType == PilotWorkLevels.TypedTryEvent
                            && pilot.Contains(e.FarmId)
                            && !(e.UserId is { } u && excludedUserIds.Contains(u))
                            && ThisWeekAndEnded(e.OccurredAtUtc))
                .GroupBy(e => (e.FarmId, Day: GetCompanyMisHandler.IstDay(e.OccurredAtUtc)));
            foreach (var day in opened)
            {
                var unsaved = Math.Max(0, day.Count() - typedSaved.GetValueOrDefault((day.Key.FarmId, day.Key.Day)));
                counts[day.Key.FarmId] = counts.GetValueOrDefault(day.Key.FarmId) + unsaved;
            }
        }

        return Counted(StartedNotSavedKey, Friction, counts.Where(c => c.Value >= 2).Select(c => c.Key), workFarmsNotReadable, parts);
    }

    /// <summary>
    /// Farms with 2 or more voice recordings this week (by the India day the server took them) whose result came more than
    /// 30 seconds after the server took the recording, by a person not left out. A recording with no result yet is not
    /// judged.
    /// </summary>
    public static PilotAlert SlowVoice(
        IReadOnlyList<PilotVoiceTiming> jobs,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        int farmsNotReadable,
        DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(jobs);
        ArgumentNullException.ThrowIfNull(farms);
        ArgumentNullException.ThrowIfNull(excludedUserIds);

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var weekStart = ConfirmedFarmDays.WeekStart(GetCompanyMisHandler.IstDay(nowUtc));
        var open = jobs
            .Where(j => pilot.Contains(j.FarmId)
                        && !excludedUserIds.Contains(j.UserId)
                        && j.CreatedAtUtc < nowUtc
                        && GetCompanyMisHandler.IstDay(j.CreatedAtUtc) >= weekStart
                        && j.CompletedAtUtc is { } done
                        && done < nowUtc
                        && done - j.CreatedAtUtc > SlowVoiceOver)
            .GroupBy(j => j.FarmId)
            .Where(g => g.Count() >= 2)
            .Select(g => g.Key);
        return Counted(SlowVoiceKey, Friction, open, farmsNotReadable);
    }

    /// <summary>
    /// Farms with saved real work in the 14 India days before the last 3 and nothing in the last 3 (today and the two days
    /// before), by phone day. A "no work today" record in the last 3 days is the farm recording, so it is not quiet (a day
    /// with no farm work is never "missed").
    /// </summary>
    public static PilotAlert Quiet3(
        IReadOnlyList<PilotRecord> records, IReadOnlyList<PilotFarm> farms, int workFarmsNotReadable, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(records);
        ArgumentNullException.ThrowIfNull(farms);

        var today = GetCompanyMisHandler.IstDay(nowUtc);
        var quietFrom = today.AddDays(-(QuietDays - 1));
        var workFrom = quietFrom.AddDays(-WorkBeforeQuietDays);
        var mine = records.Where(r => r.ServerReceiptUtc < nowUtc).ToLookup(r => r.FarmId);
        var open = farms
            .Where(f => mine[f.FarmId].Any(r => r.Saved && r.PhoneDay >= workFrom && r.PhoneDay < quietFrom)
                        && !mine[f.FarmId].Any(r => (r.Saved || r.NoFarmWork) && r.PhoneDay >= quietFrom && r.PhoneDay <= today))
            .Select(f => f.FarmId);
        return Counted(Quiet3Key, Friction, open, workFarmsNotReadable);
    }

    /// <summary>
    /// Farms with a research event dated this week answered "step-by-step help" or "our team entered it". An event a later
    /// correction replaced no longer speaks; an event entered at or after the counting instant is not yet known.
    /// </summary>
    public static PilotAlert NeededHelp(IReadOnlyList<PilotResearchEvent> events, IReadOnlyList<PilotFarm> farms, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(events);
        ArgumentNullException.ThrowIfNull(farms);

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var today = GetCompanyMisHandler.IstDay(nowUtc);
        var weekStart = ConfirmedFarmDays.WeekStart(today);
        var known = events.Where(e => e.EnteredAtUtc < nowUtc).ToList();
        var replaced = known.Where(e => e.ReplacesEventId is not null).Select(e => e.ReplacesEventId!.Value).ToHashSet();
        var open = known
            .Where(e => !replaced.Contains(e.Id)
                        && pilot.Contains(e.FarmId)
                        && e.EventDate >= weekStart
                        && e.EventDate <= today
                        && e.Assistance is PilotAssistance.StepByStep or PilotAssistance.TeamCompleted)
            .Select(e => e.FarmId);
        return Counted(NeededHelpKey, Friction, open, farmsNotReadable: 0);
    }

    private static readonly IReadOnlyDictionary<string, string> NoParts = new Dictionary<string, string>();

    private static PilotAlert NotMeasured(string key, string row, string reason) =>
        new(key, row, PilotAlertShows.NotMeasured, [], null, false, 0, reason, NoParts);

    private static PilotAlert Counted(
        string key, string row, IEnumerable<Guid> farms, int farmsNotReadable, IReadOnlyDictionary<string, string>? parts = null) =>
        new(key, row, PilotAlertShows.Counted, Ordered(farms), null, false, farmsNotReadable, null, parts ?? NoParts);

    private static IReadOnlyList<Guid> Ordered(IEnumerable<Guid> farms) => farms.Distinct().Order().ToList();
}
