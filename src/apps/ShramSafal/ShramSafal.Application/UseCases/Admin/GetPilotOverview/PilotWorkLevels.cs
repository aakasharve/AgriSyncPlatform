// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T4)
using System.Text.Json;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetWvfdHistory;
using ShramSafal.Application.UseCases.Admin.Shared;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>Where a record's phone day came from (plan v2 §3, the four times).</summary>
public enum PilotPhoneTimeSource
{
    /// <summary>The phone's own time: <c>capturedAtUtc</c> in the record's first content row.</summary>
    Phone = 1,

    /// <summary>No phone time (an old phone; a record sent with no content row): the server receipt is used.</summary>
    ReceiptPhoneMissing = 2,

    /// <summary>A phone time later than the server receipt, or before the farm's start day: the server receipt is used.</summary>
    ReceiptPhoneDoubtful = 3,
}

/// <summary>What became of one voice recording (plan v2 §5 tile 9), linked to records by <c>source_ai_job_id</c>.</summary>
public enum PilotVoiceOutcome
{
    Failed = 1,
    NotSaved = 2,
    SavedNotConfirmed = 3,
    Confirmed = 4,
}

/// <summary>A way of trying to record work that the server sees without a saved record.</summary>
public enum PilotTryKind
{
    /// <summary>A voice recording reached the server (<c>ssf.ai_jobs</c>, voice parse).</summary>
    Voice = 1,

    /// <summary>The typed form was opened (<c>closure.started</c> in <c>analytics.events</c>).</summary>
    Typed = 2,
}

/// <summary>One <c>ssf.verification_events</c> row on a record.</summary>
public sealed record PilotCheckRow(VerificationStatus Status, string? Reason, Guid ByUserId, DateTime OccurredAtUtc);

/// <summary>
/// One <c>ssf.daily_logs</c> row as the pilot reads it, with the four times kept apart: <see cref="WorkDate"/>
/// (<c>daily_logs.log_date</c>), <see cref="PhoneTimeUtc"/> (<c>capturedAtUtc</c> in the record's first
/// <c>daily_log_contents</c> row; null when the phone did not say), the confirmation (on <see cref="Checks"/>:
/// <c>verification_events.occurred_at_utc</c>, the server's clock) and <see cref="ServerReceiptUtc"/>
/// (<c>daily_logs.created_at_utc</c>). <see cref="LiveLines"/> counts the task lines the record's current content stands for
/// (never a superseded one). <see cref="FromSamplePlot"/> is the T5 marker: null until a phone sends it.
/// </summary>
public sealed record PilotLogRow(
    Guid FarmId,
    Guid RecordId,
    Guid OperatorUserId,
    DateOnly WorkDate,
    DateTime ServerReceiptUtc,
    DateTime? PhoneTimeUtc,
    int LiveLines,
    string? DayOutcome,
    bool? FromSamplePlot,
    Guid? SourceAiJobId,
    IReadOnlyList<PilotCheckRow> Checks);

/// <summary>One voice parse job (<c>ssf.ai_jobs</c>, operation VoiceToStructuredLog).</summary>
public sealed record PilotVoiceRow(Guid JobId, Guid FarmId, Guid UserId, DateTime CreatedAtUtc, bool Failed);

/// <summary>
/// One <c>analytics.events</c> row the pilot reads: <c>closure.started</c> (a typed try) or <c>closure_summary.viewed</c>
/// (<see cref="DateKey"/> = the day whose summary was opened).
/// </summary>
public sealed record PilotAppEventRow(Guid FarmId, Guid? UserId, string EventType, DateTime OccurredAtUtc, DateOnly? DateKey);

/// <summary>
/// One record, classified (plan v2 §3). <see cref="PhoneDay"/> is the India day behaviour is counted on: of
/// <see cref="PhoneTimeUtc"/>, or of <see cref="ServerReceiptUtc"/> when <see cref="PhoneTimeSource"/> says the phone time
/// is missing or doubtful. <see cref="ConfirmationUtc"/> is the earliest confirmation that counts. A practice record is
/// left out of every level.
/// </summary>
public sealed record PilotRecord(
    Guid FarmId,
    Guid RecordId,
    DateOnly WorkDate,
    DateTime? PhoneTimeUtc,
    DateOnly PhoneDay,
    PilotPhoneTimeSource PhoneTimeSource,
    DateTime? ConfirmationUtc,
    DateTime ServerReceiptUtc,
    bool Tried,
    bool Saved,
    bool ConfirmedSelf,
    bool ConfirmedOther,
    bool Practice,
    bool NoFarmWork,
    Guid? SourceAiJobId)
{
    public bool Confirmed => ConfirmedSelf || ConfirmedOther;
}

/// <summary>A try the server saw, on the India day it was made.</summary>
public sealed record PilotTry(Guid FarmId, DateOnly PhoneDay, PilotTryKind Kind);

/// <summary>
/// One farm's week (Monday to Sunday, India days): days actually used at each level (by phone day), work-days recorded (by
/// work date, real saved records only), no-farm-work days (work dates with only "no work today"), and how many of the week's
/// records had their phone time missing or doubtful (never silent). Each day count is 7 at most.
/// </summary>
public sealed record PilotFarmWeek(
    Guid FarmId,
    DateOnly WeekStart,
    int DaysTried,
    int DaysSaved,
    int DaysConfirmed,
    int WorkDaysRecorded,
    int NoFarmWorkDays,
    int PhoneTimeMissingOrDoubtful);

/// <summary>What became of one voice recording.</summary>
public sealed record PilotVoiceResult(Guid JobId, Guid FarmId, DateTime CreatedAtUtc, PilotVoiceOutcome Outcome);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §3, frozen 11 Dec; Task T4). Levels of real work, the four times and
/// practice, as pure functions over the rows the reader hands over. The plan's meanings, one place:
/// <list type="bullet">
/// <item><b>Saved (real work):</b> a record of a pilot farm, by a person who is not excluded, with at least one live task line,
/// not practice. Only "no work today" (<c>DailyLog.DayOutcome</c>, no live line) is a no-farm-work record, never "missed".</item>
/// <item><b>Confirmed:</b> a Confirmed or Verified event within <see cref="ConfirmedFarmDays.CheckWindow"/> of the server
/// receipt, before the counting instant, by a person who is not excluded, never a backfilled mark. <b>By the farmer himself</b>:
/// the person who saved it, by his own save (<c>self-attested-at-creation</c>, which the domain gives only the primary owner's
/// own typed save) or his own deliberate confirm (a voice save needs it: the domain never self-attests one).
/// <b>By another person</b>: a deliberate check (<see cref="DeliberateCheck.IsDeliberateCheck"/>) by someone else
/// (<c>ConfirmedFarmDays</c>'s Checked).</item>
/// <item><b>Practice is per record (final correction 2):</b> <c>from_sample_plot</c>, or the one record a current "Demo"
/// research event names. Nothing makes a farm-day practice: another record of the demo day stays real.</item>
/// <item><b>Phone day:</b> the India day of the phone time; the server receipt when the phone time is missing, later than the
/// receipt, or before the farm's start day, and then the record says so.</item>
/// </list>
/// Independence (who helped) is not decided here (T6).
/// </summary>
public static class PilotWorkLevels
{
    public const string TypedTryEvent = "closure.started";

    public const string SummaryViewedEvent = "closure_summary.viewed";

    /// <summary>
    /// A record's phone time: <c>capturedAtUtc</c> in its FIRST content row (the lowest version, written when the record was
    /// created; a revision's own capture time is not the record's). Null when there is no content row, the first one does not
    /// say, or it is not readable.
    /// </summary>
    public static DateTime? PhoneTimeFromContents(IEnumerable<(int ContentVersion, string DocumentJson)> contents)
    {
        ArgumentNullException.ThrowIfNull(contents);

        var first = contents.OrderBy(c => c.ContentVersion).Select(c => c.DocumentJson).FirstOrDefault();
        if (string.IsNullOrWhiteSpace(first))
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(first);
            return LogContentDocument.CapturedAtUtc(document.RootElement);
        }
        catch (JsonException)
        {
            // A first version that is not JSON gives no phone time: the record falls back to the server receipt and is counted
            // in "phone time missing or doubtful"; the trace says why.
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("pilot.phone_time.first_version_unreadable"));
            return null;
        }
    }

    /// <summary>Every record of a pilot farm saved before the counting instant by a person who is not excluded, classified.</summary>
    public static IReadOnlyList<PilotRecord> Records(
        IReadOnlyList<PilotLogRow> rows,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        IReadOnlyList<PilotResearchEvent> events,
        DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(farms);
        ArgumentNullException.ThrowIfNull(excludedUserIds);
        ArgumentNullException.ThrowIfNull(events);

        var startDays = farms.ToDictionary(f => f.FarmId, f => f.StartDay);
        var demoRecords = DemoRecords(events, countedAtUtc);

        var records = new List<PilotRecord>();
        foreach (var row in rows)
        {
            if (!startDays.TryGetValue(row.FarmId, out var startDay)
                || excludedUserIds.Contains(row.OperatorUserId)
                || row.ServerReceiptUtc >= countedAtUtc)
            {
                continue;
            }

            var (phoneDay, source) = PhoneDayOf(row, startDay);
            var practice = row.FromSamplePlot == true || demoRecords.Contains((row.FarmId, row.RecordId));
            var saved = !practice && row.LiveLines > 0;
            var noFarmWork = !practice && row.LiveLines == 0 && row.DayOutcome is not null;

            DateTime? confirmationUtc = null;
            var self = false;
            var other = false;
            if (saved)
            {
                var deadline = row.ServerReceiptUtc + ConfirmedFarmDays.CheckWindow;
                foreach (var check in row.Checks.OrderBy(c => c.OccurredAtUtc))
                {
                    if ((check.Status != VerificationStatus.Confirmed && check.Status != VerificationStatus.Verified)
                        || check.OccurredAtUtc >= countedAtUtc
                        || check.OccurredAtUtc > deadline
                        || check.Reason == DailyLog.BackfilledAttestationReason
                        || excludedUserIds.Contains(check.ByUserId))
                    {
                        continue;
                    }

                    var deliberate = DeliberateCheck.IsDeliberateCheck(check.Status, check.Reason);
                    var bySaver = check.ByUserId == row.OperatorUserId;
                    var counts = false;
                    if (bySaver && (deliberate || check.Reason == DailyLog.SelfAttestationReason))
                    {
                        self = true;
                        counts = true;
                    }
                    else if (!bySaver && deliberate)
                    {
                        other = true;
                        counts = true;
                    }

                    if (counts && confirmationUtc is null)
                    {
                        confirmationUtc = check.OccurredAtUtc;
                    }
                }
            }

            records.Add(new PilotRecord(
                row.FarmId,
                row.RecordId,
                row.WorkDate,
                row.PhoneTimeUtc,
                phoneDay,
                source,
                confirmationUtc,
                row.ServerReceiptUtc,
                Tried: !practice,
                Saved: saved,
                ConfirmedSelf: self,
                ConfirmedOther: other,
                Practice: practice,
                NoFarmWork: noFarmWork,
                row.SourceAiJobId));
        }

        return records;
    }

    /// <summary>
    /// The tries the server saw without a record: every voice recording, and every typed form opened (<see cref="TypedTryEvent"/>),
    /// of a pilot farm, by a person who is not excluded, before the counting instant. A voice try's day is the India day of
    /// <c>ai_jobs.created_at_utc</c> (the phone's own time is not stored on the job).
    /// </summary>
    public static IReadOnlyList<PilotTry> Tries(
        IReadOnlyList<PilotVoiceRow> voice,
        IReadOnlyList<PilotAppEventRow> appEvents,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(voice);
        ArgumentNullException.ThrowIfNull(appEvents);

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var tries = voice
            .Where(v => pilot.Contains(v.FarmId) && !excludedUserIds.Contains(v.UserId) && v.CreatedAtUtc < countedAtUtc)
            .Select(v => new PilotTry(v.FarmId, GetCompanyMisHandler.IstDay(v.CreatedAtUtc), PilotTryKind.Voice))
            .ToList();
        tries.AddRange(appEvents
            .Where(e => e.EventType == TypedTryEvent
                        && pilot.Contains(e.FarmId)
                        && !(e.UserId is { } u && excludedUserIds.Contains(u))
                        && e.OccurredAtUtc < countedAtUtc)
            .Select(e => new PilotTry(e.FarmId, GetCompanyMisHandler.IstDay(e.OccurredAtUtc), PilotTryKind.Typed)));
        return tries;
    }

    /// <summary>
    /// Every pilot farm's week starting <paramref name="weekStart"/> (a Monday): a farm with nothing that week is a row of
    /// zeros (it was read; "divided by all pilot farms" counts it).
    /// </summary>
    public static IReadOnlyList<PilotFarmWeek> Week(
        IReadOnlyList<PilotRecord> records, IReadOnlyList<PilotTry> tries, IReadOnlyList<PilotFarm> farms, DateOnly weekStart)
    {
        ArgumentNullException.ThrowIfNull(records);
        ArgumentNullException.ThrowIfNull(tries);
        if (ConfirmedFarmDays.WeekStart(weekStart) != weekStart)
        {
            throw new ArgumentException("A week starts on a Monday.", nameof(weekStart));
        }

        var weekEnd = weekStart.AddDays(6);
        bool InWeek(DateOnly day) => day >= weekStart && day <= weekEnd;

        return farms.Select(farm =>
        {
            var mine = records.Where(r => r.FarmId == farm.FarmId && !r.Practice).ToList();
            var used = mine.Where(r => InWeek(r.PhoneDay)).ToList();
            var tried = used.Where(r => r.Tried).Select(r => r.PhoneDay)
                .Concat(tries.Where(t => t.FarmId == farm.FarmId && InWeek(t.PhoneDay)).Select(t => t.PhoneDay))
                .ToHashSet();
            var savedWorkDates = mine.Where(r => r.Saved && InWeek(r.WorkDate)).Select(r => r.WorkDate).ToHashSet();
            var noWorkDates = mine.Where(r => r.NoFarmWork && InWeek(r.WorkDate)).Select(r => r.WorkDate).ToHashSet();
            noWorkDates.ExceptWith(savedWorkDates);

            return new PilotFarmWeek(
                farm.FarmId,
                weekStart,
                DaysTried: tried.Count,
                DaysSaved: used.Where(r => r.Saved).Select(r => r.PhoneDay).Distinct().Count(),
                DaysConfirmed: used.Where(r => r.Confirmed).Select(r => r.PhoneDay).Distinct().Count(),
                WorkDaysRecorded: savedWorkDates.Count,
                NoFarmWorkDays: noWorkDates.Count,
                PhoneTimeMissingOrDoubtful: used.Count(r => r.PhoneTimeSource != PilotPhoneTimeSource.Phone));
        }).ToList();
    }

    /// <summary>
    /// Tile 6's app signal, per pilot farm: how many times, on India days <paramref name="fromDay"/> to
    /// <paramref name="toDay"/>, someone not excluded opened an EARLIER day's record (<see cref="SummaryViewedEvent"/> whose
    /// date key is before the India day it was sent). Today's own summary is not looking back; a view with no date key is not
    /// counted. Every pilot farm is in the answer.
    /// </summary>
    public static IReadOnlyDictionary<Guid, int> LookedBack(
        IReadOnlyList<PilotAppEventRow> appEvents,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        DateOnly fromDay,
        DateOnly toDay)
    {
        ArgumentNullException.ThrowIfNull(appEvents);

        var views = appEvents
            .Where(e => e.EventType == SummaryViewedEvent
                        && !(e.UserId is { } u && excludedUserIds.Contains(u))
                        && e.DateKey is { } key
                        && GetCompanyMisHandler.IstDay(e.OccurredAtUtc) is var sentDay
                        && sentDay >= fromDay && sentDay <= toDay
                        && key < sentDay)
            .GroupBy(e => e.FarmId)
            .ToDictionary(g => g.Key, g => g.Count());
        return farms.ToDictionary(f => f.FarmId, f => views.GetValueOrDefault(f.FarmId));
    }

    /// <summary>
    /// What became of each voice recording of a pilot farm by a person who is not excluded, made before the counting instant:
    /// failed; no saved real record; saved but not confirmed; confirmed. A recording whose only records are practice is left out.
    /// </summary>
    public static IReadOnlyList<PilotVoiceResult> VoiceOutcomes(
        IReadOnlyList<PilotVoiceRow> voice,
        IReadOnlyList<PilotRecord> records,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> excludedUserIds,
        DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(voice);
        ArgumentNullException.ThrowIfNull(records);

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var byJob = records.Where(r => r.SourceAiJobId is not null).ToLookup(r => r.SourceAiJobId!.Value);
        var results = new List<PilotVoiceResult>();
        foreach (var job in voice)
        {
            if (!pilot.Contains(job.FarmId) || excludedUserIds.Contains(job.UserId) || job.CreatedAtUtc >= countedAtUtc)
            {
                continue;
            }

            var made = byJob[job.JobId].ToList();
            if (made.Count > 0 && made.All(r => r.Practice))
            {
                continue;
            }

            var outcome = job.Failed ? PilotVoiceOutcome.Failed
                : made.Any(r => r.Confirmed) ? PilotVoiceOutcome.Confirmed
                : made.Any(r => r.Saved) ? PilotVoiceOutcome.SavedNotConfirmed
                : PilotVoiceOutcome.NotSaved;
            results.Add(new PilotVoiceResult(job.JobId, job.FarmId, job.CreatedAtUtc, outcome));
        }

        return results;
    }

    /// <summary>
    /// The records current "Demo" research events name, by farm: an event a later correction replaced no longer speaks (its
    /// correction does), and an event entered at or after the counting instant is not yet known.
    /// </summary>
    private static HashSet<(Guid FarmId, Guid RecordId)> DemoRecords(IReadOnlyList<PilotResearchEvent> events, DateTime countedAtUtc)
    {
        var known = events.Where(e => e.EnteredAtUtc < countedAtUtc).ToList();
        var replaced = known.Where(e => e.ReplacesEventId is not null).Select(e => e.ReplacesEventId!.Value).ToHashSet();
        return known
            .Where(e => !replaced.Contains(e.Id) && e.Kind == PilotEventKind.Demo && e.RecordId is not null)
            .Select(e => (e.FarmId, e.RecordId!.Value))
            .ToHashSet();
    }

    private static (DateOnly Day, PilotPhoneTimeSource Source) PhoneDayOf(PilotLogRow row, DateOnly startDay)
    {
        var receiptDay = GetCompanyMisHandler.IstDay(row.ServerReceiptUtc);
        if (row.PhoneTimeUtc is not { } phone)
        {
            return (receiptDay, PilotPhoneTimeSource.ReceiptPhoneMissing);
        }

        var phoneDay = GetCompanyMisHandler.IstDay(phone);
        return phone > row.ServerReceiptUtc || phoneDay < startDay
            ? (receiptDay, PilotPhoneTimeSource.ReceiptPhoneDoubtful)
            : (phoneDay, PilotPhoneTimeSource.Phone);
    }
}
