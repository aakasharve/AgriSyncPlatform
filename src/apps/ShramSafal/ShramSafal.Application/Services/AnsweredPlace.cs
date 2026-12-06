// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G59; founder D-204; doctrine P1, P3, P4, P7)
using System.Text.Json;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.Services;

/// <summary>
/// "Which plot" has just been answered (<see cref="OpenPlace"/>: not decided before this change, decided after it). What was
/// made for the record while it named no plot takes the record's place now:
/// <list type="bullet">
/// <item>the money of its lines that names no plot, when the record names exactly one (several plots or the whole farm: money
/// has no plot, as before). Only the place and its crop season: the amount and the day never change (P7). Money that is shared
/// out, or is a job card's payout, is left as it is;</item>
/// <item>the reminders made from it that have no place at all (<see cref="SpokenReminders.PlaceWaitingAsync"/>).</item>
/// </list>
/// Anything that already has a place is never moved here. One audit row on the record says what was placed, by whom and when
/// (P3). Staged into the change that answered, never saved here.
/// </summary>
internal static class AnsweredPlace
{
    public const string PlacedAction = "RecordPlaceAnswered";

    /// <summary>The money of the record's lines placed on its one plot, entry by entry. Empty when it names no single plot.</summary>
    public static async Task<IReadOnlyList<CostEntry>> PlaceMoneyAsync(
        IShramSafalRepository repository, DailyLog log, DateTime nowUtc, ILogger logger, CancellationToken ct)
    {
        if (RecordMoneyPlace.PlotOf(log) is not { } plot)
        {
            return [];
        }

        var lines = await RecordFirstMoney.OfAsync(repository, log, logger, ct);
        // Held before it is read, as a move and an edit hold it: a money-book change in flight finishes first.
        var waiting = (await repository.GetCostEntriesForChangeAsync(lines.LookFor, ct))
            .Where(entry => entry.FarmId == log.FarmId && entry.PlotId is null && entry.JobCardId is null) // E4
            .OrderBy(entry => entry.Id)
            .ToList();
        var placed = new List<CostEntry>(waiting.Count);
        foreach (var entry in waiting)
        {
            if (await repository.GetDayLedgerBySourceCostEntryIdAsync(entry.Id, ct) is { } split)
            {
                var amountNow = (await repository.GetCorrectionsForEntriesAsync([entry.Id], ct))
                    .OrderByDescending(c => c.CorrectedAtUtc)
                    .Select(c => (decimal?)c.CorrectedAmount)
                    .FirstOrDefault() ?? entry.Amount;
                if (StandingSplits.Counts(split, amountNow))
                {
                    logger.LogWarning(
                        "Record {LogId} got its plot: its money entry {CostEntryId} is shared out and stays as shared.", log.Id, entry.Id);
                    continue;
                }

                // D-39 - shares the bill has left behind never stand again once its place has changed (the move's rule).
                split.LeaveBehindForMove(entry.EntryDate);
            }

            entry.FollowRecord(
                plot,
                await RecordMoneyPlace.SeasonAsync(repository, (Guid)log.FarmId, plot, entry.EntryDate, ct),
                entry.EntryDate,
                nowUtc);
            placed.Add(entry);
        }

        return placed;
    }

    /// <summary>Was "which plot" open on the plots the record is on now, in any stored version of its content?</summary>
    public static async Task<bool> WasOpenHereAsync(IShramSafalRepository repository, DailyLog log, CancellationToken ct) =>
        (await repository.GetDailyLogContentVersionsAsync(log.Id, ct))
            .Any(version => version.FarmId == log.FarmId && OpenPlace.AnyWaiting(log, version.DocumentJson)); // E4

    /// <summary>
    /// register G59, fix round 3 (M4; D-204) - the line that waited has been removed since, so nothing is left to mark. Is there
    /// still something <see cref="ApplyAsync"/> would place: money of the record's lines and crews that counts and names no plot
    /// (a record of one plot; not a job card's, not shared out), or a reminder of it that <paramref name="documentJson"/> can
    /// still give a place? Only for a record that was open on these plots: other money with no plot is nobody's answer.
    /// </summary>
    public static async Task<bool> LeftWaitingAsync(
        IShramSafalRepository repository, DailyLog log, string documentJson, ILogger logger, CancellationToken ct)
    {
        if (!await WasOpenHereAsync(repository, log, ct))
        {
            return false;
        }

        using var content = JsonDocument.Parse(documentJson);
        if (await SpokenReminders.AnyToPlaceAsync(repository, log, content.RootElement, ct))
        {
            return true;
        }

        if (RecordMoneyPlace.PlotOf(log) is null)
        {
            return false;
        }

        var lines = await RecordFirstMoney.OfAsync(repository, log, logger, ct);
        var money = (await repository.GetCostEntriesByIdsAsync(lines.LookFor, ct))
            .Where(entry => entry.FarmId == log.FarmId && entry.PlotId is null && entry.JobCardId is null) // E4
            .ToList();
        var corrected = await SamePurchase.CorrectedAmountsAsync(repository, money, ct);
        foreach (var entry in money)
        {
            var amountNow = corrected.TryGetValue(entry.Id, out var latest) ? latest : entry.Amount;
            if (amountNow > 0m
                && !(await repository.GetDayLedgerBySourceCostEntryIdAsync(entry.Id, ct) is { } split && StandingSplits.Counts(split, amountNow)))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// For an edit that answered, or a choice of the very plot the record is kept on: its money, its reminders and the one
    /// audit row. Returns the money placed, for the answer the phone writes. (A move to another plot places its money with
    /// the record and its reminders itself.)
    /// </summary>
    public static async Task<IReadOnlyList<CostEntry>> ApplyAsync(
        IShramSafalRepository repository, DailyLog log, string documentJson, ContentAuditStamp stamp, DateTime nowUtc,
        ILogger logger, CancellationToken ct)
    {
        var money = await PlaceMoneyAsync(repository, log, nowUtc, logger, ct);
        using var content = JsonDocument.Parse(documentJson);
        var reminders = await SpokenReminders.PlaceWaitingAsync(repository, log, content.RootElement, [], nowUtc, stamp, ct);
        if (money.Count == 0 && reminders.Count == 0)
        {
            return money;
        }

        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "DailyLog",
                entityId: log.Id,
                action: PlacedAction,
                actorUserId: stamp.ActorUserId,
                actorRole: stamp.ActorRole ?? "unknown",
                payload: new
                {
                    logId = log.Id,
                    toVersion = log.ContentVersion,
                    plotIds = log.PlotIds,
                    moneyPlaced = money.Select(e => new { costEntryId = e.Id, toPlotId = e.PlotId, toCropCycleId = e.CropCycleId }),
                    remindersPlaced = reminders.Select(r => r.Id),
                },
                farmId: (Guid)log.FarmId,
                clientCommandId: stamp.ClientCommandId,
                appVersion: stamp.AppVersion,
                deviceId: stamp.DeviceId,
                ipHash: stamp.IpHash,
                sourceAiJobId: null),
            ct);
        return money;
    }
}
