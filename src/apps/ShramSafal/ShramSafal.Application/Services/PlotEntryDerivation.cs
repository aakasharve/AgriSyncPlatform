// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205; CTO rulings 5 Dec)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Persistence;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;

namespace ShramSafal.Application.Services;

/// <summary>
/// Writes each plot's own context of a record over several plots (<see cref="DailyLogPlotEntry"/>). Every method is called AFTER
/// whatever it follows is saved and is isolated from it: a failure is logged and answered, never thrown (doctrine P1). Safe to
/// repeat: rows already saying the truth are left alone and that record's clock does not move; a record whose rows change has its
/// clock moved, so phones read it again.
/// </summary>
public interface IPlotEntryDerivation
{
    /// <summary>
    /// Makes the rows of one record say what is true of it: one per plot of a record over several plots, none for any other. Called
    /// when a PERSON saves the record - makes it, adds a work line, revises or moves it - and so the one place where a work line gets
    /// its verdict on a plot: against what that plot's season followed on the record's day, and where nothing covered that day, as
    /// saving the record for that plot alone would judge it now.
    /// </summary>
    Task<bool> DeriveForLogAsync(Guid dailyLogId, CancellationToken ct = default);

    /// <summary>
    /// Works out again every record over several plots that a change of this season can reach: those naming its plot, dated inside
    /// it. Called after the season is made, or what it follows changes. Gives no verdict, it keeps those already given. Takes no
    /// cancellation: the change it follows is made, and a caller who goes away must not take it back. <c>false</c> = at least one
    /// record was not written.
    /// </summary>
    Task<bool> DeriveForSeasonAsync(Guid farmId, CropCycle season);

    /// <summary>
    /// The same for every record over several plots of the farm dated in the range (a missing end is open): the owner's rebuild, which
    /// writes what a failed write left owed. Gives no verdict either. Answers how many records it could not write; <c>null</c> = it
    /// could not even list them.
    /// </summary>
    Task<int?> RebuildFarmAsync(Guid farmId, DateOnly? from, DateOnly? to, CancellationToken ct = default);
}

/// <summary>
/// <see cref="IPlotEntryDerivation"/> from what the server really holds about each plot, and nothing else (P4). Everything is read
/// for THE RECORD'S DATE, never for "now":
/// <list type="bullet">
/// <item><b>Season and crop</b> - the ONE crop season of that plot covering the record's day (<see cref="RecordMoneyPlace"/>'s rule:
/// none or two means unknown, never the newest and never another plot's).</item>
/// <item><b>Day, schedule and stage</b> - from what that season's followings say about the record's day
/// (<see cref="IPlotSeasonsByDate"/>, <see cref="ScheduleOnDay"/>). A later season, or leaving or completing a schedule later,
/// takes nothing away; a day 0 the farmer names later replaces a value only as that rule allows (by switching the schedule followed
/// that day; where none covered it, on one then the main one), and never on a record dated before that day 0.</item>
/// <item><b>Each work line's verdict</b> - given only when a person saves the record: the question a one-plot record's line is
/// stamped with (<see cref="IScheduleComplianceService"/>), asked once per plot against what that plot's season followed on the
/// record's day, and, where nothing covered that day, exactly as a one-plot record's would be asked now. A verdict once given for a
/// line, plot, day and season stands, as the stamp does (I-17). Working a record out again without a person gives none. The line
/// itself stays unstamped: it belongs to no one plot (O-2).</item>
/// </list>
/// A farm's schedule library is read once per call, however many records and plots it covers. No quantity, labour or money is read
/// here at all (P7).
/// </summary>
public sealed class PlotEntryDerivation(
    IShramSafalRepository repository,
    IPlotSeasonsByDate seasons,
    IScheduleComplianceService compliance,
    IIdGenerator idGenerator,
    IClock clock,
    ILogger<PlotEntryDerivation> logger,
    // Set on a web request, so that its caller going away cannot undo the season or schedule change a walk follows.
    CommitDespiteAbort? commitDespiteAbort = null)
    : IPlotEntryDerivation
{
    public Task<bool> DeriveForLogAsync(Guid dailyLogId, CancellationToken ct = default) =>
        DeriveOneAsync(dailyLogId, new SeasonsOnce(seasons), aPersonSaved: true, ct);

    public async Task<bool> DeriveForSeasonAsync(Guid farmId, CropCycle season)
    {
        ArgumentNullException.ThrowIfNull(season);
        commitDespiteAbort?.Require();
        return await DeriveManyAsync(farmId, season.PlotId, season.StartDate, season.EndDate, CancellationToken.None) == 0;
    }

    public Task<int?> RebuildFarmAsync(Guid farmId, DateOnly? from, DateOnly? to, CancellationToken ct = default) =>
        DeriveManyAsync(farmId, plotId: null, from, to, ct);

    /// <summary>How many of the listed records were not written; <c>null</c> = they could not be listed.</summary>
    private async Task<int?> DeriveManyAsync(Guid farmId, Guid? plotId, DateOnly? from, DateOnly? to, CancellationToken ct)
    {
        IReadOnlyList<Guid> logIds = [];
        var failure = await repository.RunPlotEntryDerivationAsync(
            async token => logIds = await repository.GetSharedDailyLogIdsAsync(farmId, plotId, from, to, token), ct);
        if (failure is not null)
        {
            logger.LogWarning(
                failure,
                "Per-plot context not re-derived for farm {FarmId} plot {PlotId} (non-blocking): its shared records could not be listed. "
                + "The owner's input-use rebuild writes them.",
                farmId, plotId);
            return null;
        }

        // One savepoint per record: one that cannot be written never takes the others with it.
        var once = new SeasonsOnce(seasons);
        var notWritten = 0;
        foreach (var logId in logIds)
        {
            if (!await DeriveOneAsync(logId, once, aPersonSaved: false, ct))
            {
                notWritten++;
            }
        }

        return notWritten;
    }

    private async Task<bool> DeriveOneAsync(Guid dailyLogId, SeasonsOnce once, bool aPersonSaved, CancellationToken ct)
    {
        var failure = await repository.RunPlotEntryDerivationAsync(token => WriteAsync(dailyLogId, once, aPersonSaved, token), ct);
        if (failure is null)
        {
            return true;
        }

        logger.LogWarning(
            failure,
            "Per-plot context not written for daily log {LogId} (non-blocking); what was saved is durable. Its rows stay as they were until "
            + "the record changes, a season or followed schedule of its plots changes, or the owner runs the input-use rebuild.",
            dailyLogId);
        return false;
    }

    private async Task WriteAsync(Guid dailyLogId, SeasonsOnce once, bool aPersonSaved, CancellationToken ct)
    {
        if (await repository.GetDailyLogByIdAsync(dailyLogId, ct) is not { } log)
        {
            return;
        }

        var held = await repository.GetPlotEntriesForDailyLogsAsync([log.Id], ct);
        IReadOnlyList<DailyLogPlotEntry> fresh =
            log.Scope == DailyLogScope.MultiPlot ? await ReadPlotsAsync(log, held, once, aPersonSaved, ct) : [];
        if (held.Count == fresh.Count && fresh.All(row => held.Any(row.SaysTheSameAs)))
        {
            return;
        }

        await repository.ReplacePlotEntriesAsync(log.Id, fresh, ct);
        log.MarkPlotContextDerived(clock.UtcNow);
    }

    private async Task<List<DailyLogPlotEntry>> ReadPlotsAsync(
        DailyLog log, IReadOnlyList<DailyLogPlotEntry> held, SeasonsOnce once, bool aPersonSaved, CancellationToken ct)
    {
        var farmId = (Guid)log.FarmId;
        var farm = await repository.GetFarmByIdAsync(farmId, ct)
            ?? throw new InvalidOperationException($"The farm of daily log {log.Id} was not found.");
        var rows = new List<DailyLogPlotEntry>();
        foreach (var plotId in log.PlotIds)
        {
            // E4 - a plot is only described when it is a plot of the record's own farm.
            if (await repository.GetPlotByIdAsync(plotId, ct) is not { } plot || (Guid)plot.FarmId != farmId)
            {
                logger.LogWarning("Per-plot context skipped: daily log {LogId} names a plot that is not on its farm.", log.Id);
                continue;
            }

            var cycle = await RecordMoneyPlace.SeasonAsync(repository, farmId, plotId, log.LogDate, ct) is { } cycleId
                ? await repository.GetCropCycleByIdAsync(cycleId, ct)
                : null;
            PlotDaySeason? season = null;
            List<PlotScheduleCheck>? checks = null;
            if (cycle is not null)
            {
                var read = (await once.OfAsync(farmId, farm.OwnerUserId.Value, ct)).On(cycle, log.LogDate);
                season = OnTheRecordsDay(log, cycle, read);
                var given = held
                    .FirstOrDefault(row => row.PlotId == plotId && row.CropCycleId == cycle.Id && row.IsFor(log))
                    ?.ScheduleChecks;
                checks = aPersonSaved ? await JudgedAsync(log, cycle, read, given, ct) : Kept(log, given);
            }

            rows.Add(DailyLogPlotEntry.Derive(idGenerator.New(), log, plotId, season, checks, clock.UtcNow));
        }

        return rows;
    }

    private static PlotDaySeason OnTheRecordsDay(DailyLog log, CropCycle cycle, PlotSeason read) =>
        read.DayZero is { } dayZero
            ? new PlotDaySeason(
                cycle.Id, cycle.CropName, dayZero, read.DayZeroSource, read.TemplateId,
                log.LogDate >= dayZero ? read.StageOn(log.LogDate) : null)
            : new PlotDaySeason(cycle.Id, cycle.CropName, null, null, null, null);

    /// <summary>Every live line's verdict on this plot after a person saved the record: one already given stands, another is given now.</summary>
    private async Task<List<PlotScheduleCheck>> JudgedAsync(
        DailyLog log, CropCycle cycle, PlotSeason read, IReadOnlyList<PlotScheduleCheck>? given, CancellationToken ct)
    {
        var standing = given?.ToDictionary(check => check.TaskId);
        var checks = new List<PlotScheduleCheck>();
        foreach (var task in log.LiveTasks)
        {
            if (standing is not null && standing.TryGetValue(task.Id, out var stands))
            {
                checks.Add(stands);
                continue;
            }

            // Against what covered the record's day. Nothing covered it: no following is named, so the question is the one a one-plot
            // save of this record asks today (what the season follows now, else "Unscheduled").
            var against = read is { FollowedThen: { } then, DayZero: { } dayZero } ? new ScheduleFollowingOnDay(then, dayZero) : null;
            var verdict = await compliance.EvaluateAsync(
                new ScheduleComplianceQuery(cycle.Id, task.ActivityType, cycle.Stage, log.LogDate, against), ct);
            checks.Add(PlotScheduleCheck.Of(task.Id, verdict));
        }

        return checks;
    }

    /// <summary>
    /// What working a record out again without a person may say: the verdicts already given for lines still live. A line without one
    /// gets none, and where nothing was given at all nobody has checked (<c>null</c>).
    /// </summary>
    private static List<PlotScheduleCheck>? Kept(DailyLog log, IReadOnlyList<PlotScheduleCheck>? given)
    {
        if (given is null)
        {
            return null;
        }

        var standing = given.ToDictionary(check => check.TaskId);
        var live = log.LiveTasks.ToList();
        var kept = live.Where(task => standing.ContainsKey(task.Id)).Select(task => standing[task.Id]).ToList();
        return kept.Count > 0 || (given.Count == 0 && live.Count == 0) ? kept : null;
    }

    /// <summary>
    /// The farm's schedules for ONE call: read when a plot first needs them and never again, a failed read included (every record of
    /// that call then stays as it was). One call covers one farm.
    /// </summary>
    private sealed class SeasonsOnce(IPlotSeasonsByDate seasons)
    {
        private Task<IPlotSeasonBook>? _book;

        public Task<IPlotSeasonBook> OfAsync(Guid farmId, Guid ownerUserId, CancellationToken ct) =>
            _book ??= seasons.OpenAsync(farmId, ownerUserId, ct);
    }
}
