// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205)
using System.Text.Json;
using System.Text.Json.Serialization;
using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Schedules;

namespace ShramSafal.Domain.Logs;

/// <summary>One work line's schedule verdict on ONE plot of a shared record: the verdict a one-plot record keeps on the line itself.</summary>
public sealed record PlotScheduleCheck(
    Guid TaskId, ComplianceOutcome Outcome, Guid? ScheduleSubscriptionId, Guid? PrescribedTaskId, int? DeltaDays)
{
    public static PlotScheduleCheck Of(Guid taskId, ComplianceResult result)
    {
        ArgumentNullException.ThrowIfNull(result);
        return new PlotScheduleCheck(taskId, result.Outcome, result.SubscriptionId?.Value, result.MatchedTaskId?.Value, result.DeltaDays);
    }
}

/// <summary>What the server knows about one plot's season on a record's day. Every part but the season itself may be unknown.</summary>
public sealed record PlotDaySeason(
    Guid CropCycleId, string? CropName, DateOnly? DayZeroDate, string? DayZeroSource, Guid? ScheduleTemplateId, string? StageName)
{
    /// <summary><paramref name="day"/> minus day 0; null when day 0 is unknown or the day is before it.</summary>
    public int? DayOn(DateOnly day) => DayZeroDate is { } zero && day >= zero ? day.DayNumber - zero.DayNumber : null;
}

/// <summary>
/// <c>ssf.daily_log_plot_entries</c> — one plot of ONE record over several plots (founder D-205), holding that plot's own context:
/// its crop season, day, stage and each work line's schedule verdict there, only where the server really knows it. A blank value is
/// one it does not know (doctrine P4); nothing here is copied from another plot, and no plot is "the first".
///
/// <para><b>It holds no quantity, labour or money, and has no column for one.</b> What was reported exists once, on the record, and
/// attribution never changes it (P7): no plot has a part of its own until someone states one.</para>
///
/// <para><b>Derived, Phase 2 (P1, P10).</b> Worked out after the record is saved, replaced whole whenever the record is made, changed
/// or moved. Season, crop, day and stage can be rebuilt from the record and the plot's seasons and schedules; a verdict is given only
/// when a person saves the record, so a rebuild keeps the verdicts a row holds and gives none. A row stands for its record only while
/// the record is on that day and names that plot (<see cref="IsFor"/>); a row left behind is never read.</para>
///
/// <para>The farm is read off the record (E4). FORCE row security, the tenant and user-select policies and the app role's grants live
/// in the migration (<c>AddDailyLogPlotEntries</c>), because EF cannot express them.</para>
/// </summary>
public sealed class DailyLogPlotEntry : Entity<Guid>
{
    /// <summary>Day 0 is the followed schedule's own reference date.</summary>
    public const string DayZeroFromSchedule = "schedule";

    /// <summary>Day 0 is the crop season's start: the schedule states no date of its own.</summary>
    public const string DayZeroFromCropCycleStart = "crop-cycle-start";

    /// <summary>
    /// Day 0 is one the farmer named after the record's day and not after it: by switching away from the schedule followed that
    /// day or, where none covered it, on a schedule that was the plot's main one when he named it (<see cref="ScheduleOnDay"/>). A
    /// fact about the plot, said later. A record no schedule covered carries a day only this way, with no schedule and no stage.
    /// </summary>
    public const string DayZeroStatedLater = "stated-later";

    public const int MaxText = 200;

    private static readonly JsonSerializerOptions CheckJson = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() },
    };

    private DailyLogPlotEntry() : base(Guid.Empty) { } // EF Core

    private DailyLogPlotEntry(Guid id, DailyLog log, Guid plotId, DateTime derivedAtUtc)
        : base(id)
    {
        FarmId = log.FarmId;
        DailyLogId = log.Id;
        PlotId = plotId;
        RecordDate = log.LogDate;
        DerivedAtUtc = derivedAtUtc;
    }

    public FarmId FarmId { get; private set; }

    public Guid DailyLogId { get; private set; }

    public Guid PlotId { get; private set; }

    /// <summary>The record's day this context was worked out for.</summary>
    public DateOnly RecordDate { get; private set; }

    /// <summary>The ONE crop season on this plot covering the record's day; null when none, or two (never guessed).</summary>
    public Guid? CropCycleId { get; private set; }

    public string? CropName { get; private set; }

    /// <summary>The plot's day 0 as it counts for the record's day (<see cref="ScheduleOnDay"/>); null = unknown.</summary>
    public DateOnly? DayZeroDate { get; private set; }

    /// <summary><see cref="DayZeroFromSchedule"/>, <see cref="DayZeroFromCropCycleStart"/> or <see cref="DayZeroStatedLater"/> (P8).</summary>
    public string? DayZeroSource { get; private set; }

    public Guid? ScheduleTemplateId { get; private set; }

    /// <summary>The record's day minus day 0; null when day 0 is unknown or the record is dated before it.</summary>
    public int? DayOfSeason { get; private set; }

    public string? StageName { get; private set; }

    /// <summary><see cref="ScheduleChecks"/> as stored (a <c>jsonb</c> column), the verdicts by name.</summary>
    public string? ScheduleChecksJson { get; private set; }

    /// <summary>
    /// Each work line's verdict on this plot, given only when a person saved the record. <c>null</c> = nobody checked (no season was
    /// known for the plot when he did, or the row was worked out without him); empty = checked, the record had no line. A line with
    /// no verdict here is unknown.
    /// </summary>
    public IReadOnlyList<PlotScheduleCheck>? ScheduleChecks =>
        ScheduleChecksJson is null ? null : JsonSerializer.Deserialize<List<PlotScheduleCheck>>(ScheduleChecksJson, CheckJson);

    public DateTime DerivedAtUtc { get; private set; }

    /// <summary>
    /// The context of <paramref name="plotId"/> for <paramref name="log"/> as it stands. <paramref name="season"/> null = nothing is
    /// known of the plot that day (and then nothing was checked). A day, and the stage read with it, are kept only from day 0 on.
    /// </summary>
    public static DailyLogPlotEntry Derive(
        Guid id, DailyLog log, Guid plotId, PlotDaySeason? season, IReadOnlyList<PlotScheduleCheck>? checks, DateTime derivedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(log);
        if (id == Guid.Empty)
        {
            throw new ArgumentException("Entry id is required.", nameof(id));
        }

        if (log.Scope != DailyLogScope.MultiPlot || !log.NamesPlot(plotId))
        {
            throw new InvalidOperationException("A per-plot context row belongs to one of the plots of a record over several plots.");
        }

        var entry = new DailyLogPlotEntry(id, log, plotId, derivedAtUtc);
        if (season is null)
        {
            if (checks is not null)
            {
                throw new ArgumentException("Nothing is checked on a plot whose season is not known.", nameof(checks));
            }

            return entry;
        }

        if (season.CropCycleId == Guid.Empty)
        {
            throw new ArgumentException("A season names its crop cycle.", nameof(season));
        }

        if (season.DayZeroDate is null)
        {
            if (season.DayZeroSource is not null || season.ScheduleTemplateId is not null || season.StageName is not null)
            {
                throw new ArgumentException("A schedule, a source or a stage is stated only with the day 0 it is read from.", nameof(season));
            }
        }
        else if (season.DayZeroSource is not (DayZeroFromSchedule or DayZeroFromCropCycleStart or DayZeroStatedLater))
        {
            throw new ArgumentException("A day 0 says where it came from.", nameof(season));
        }

        entry.CropCycleId = season.CropCycleId;
        entry.CropName = Clip(season.CropName);
        entry.DayZeroDate = season.DayZeroDate;
        entry.DayZeroSource = season.DayZeroSource;
        entry.ScheduleTemplateId = season.ScheduleTemplateId;
        entry.DayOfSeason = season.DayOn(log.LogDate);
        entry.StageName = entry.DayOfSeason is null ? null : Clip(season.StageName);
        entry.ScheduleChecksJson = checks is null
            ? null
            : JsonSerializer.Serialize(checks.OrderBy(c => c.TaskId).ToList(), CheckJson);
        return entry;
    }

    /// <summary>Does this row still stand for <paramref name="log"/>: the same record, shared, on the same day, naming this plot?</summary>
    public bool IsFor(DailyLog log)
    {
        ArgumentNullException.ThrowIfNull(log);
        return log.Id == DailyLogId
            && log.FarmId == FarmId
            && log.Scope == DailyLogScope.MultiPlot
            && log.LogDate == RecordDate
            && log.NamesPlot(PlotId);
    }

    /// <summary>The same statement about the same plot of the same record, whenever it was worked out.</summary>
    public bool SaysTheSameAs(DailyLogPlotEntry other)
    {
        ArgumentNullException.ThrowIfNull(other);
        if (other.FarmId != FarmId || other.DailyLogId != DailyLogId || other.PlotId != PlotId || other.RecordDate != RecordDate
            || other.CropCycleId != CropCycleId || other.CropName != CropName || other.DayZeroDate != DayZeroDate
            || other.DayZeroSource != DayZeroSource || other.ScheduleTemplateId != ScheduleTemplateId
            || other.DayOfSeason != DayOfSeason || other.StageName != StageName)
        {
            return false;
        }

        // Compared as read, not as text: the database re-writes a jsonb value's spacing and key order.
        var mine = ScheduleChecks;
        var theirs = other.ScheduleChecks;
        return mine is null || theirs is null
            ? mine is null && theirs is null
            : mine.OrderBy(c => c.TaskId).SequenceEqual(theirs.OrderBy(c => c.TaskId));
    }

    /// <summary>The rows that still stand for <paramref name="log"/>, one per plot, in the record's own plot order.</summary>
    public static IReadOnlyList<DailyLogPlotEntry> CurrentFor(DailyLog log, IEnumerable<DailyLogPlotEntry> rows)
    {
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(rows);
        var order = log.PlotIds.ToList();
        return rows
            .Where(row => row.IsFor(log))
            .GroupBy(row => row.PlotId)
            .Select(g => g.OrderByDescending(row => row.DerivedAtUtc).First())
            .OrderBy(row => order.IndexOf(row.PlotId))
            .ToList();
    }

    private static string? Clip(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        var trimmed = text.Trim();
        return trimmed.Length <= MaxText ? trimmed : trimmed[..MaxText];
    }
}
