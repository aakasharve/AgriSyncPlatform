using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.Services;

/// <summary>A money entry made by a line of ONE record that covers several plots, whose split nobody has stated.</summary>
public sealed record SharedRecordCost(CostEntry Entry, DailyLog Record);

/// <summary>
/// spec: D-205 (register S4, first slice; audit A2; D-39) — the money of a record over several plots is NO single plot's until
/// someone states a split. Such an entry is stored once, with no plot (<see cref="RecordMoneyPlace.PlotOf"/>). This finds the
/// ones a plot's page must SHOW beside its own money, as shared and unsplit ("वाटणी बाकी"):
/// <list type="bullet">
/// <item>this farm's entry with no plot,</item>
/// <item>made by a line of a record over several plots that names this plot — told by the entry's derived id
/// (<see cref="RecordFirstMoney"/>), never guessed from words, day or amount,</item>
/// <item>that no STANDING split covers (<see cref="StandingSplits"/>: a split entry counts by its share lines, on the plots they
/// name; a split the bill has since left behind counts nowhere, so the money is shared and unsplit again).</item>
/// </list>
/// Nothing is divided: the caller gets the whole entry and must never add it into a plot's total (P4, P7). An entry whose
/// record cannot be told (not made from a record's line, or made by a phone older than the derived ids) stays the farm's
/// money, counted once in the farm total, and is shown on no plot.
/// </summary>
public static class SharedRecordMoney
{
    /// <summary>
    /// Of <paramref name="entries"/>, the unsplit money of records over several plots that name <paramref name="plotId"/>.
    /// Who may SEE each one is the caller's question: this answers only what is shared.
    /// </summary>
    public static async Task<IReadOnlyList<SharedRecordCost>> NamingPlotAsync(
        IShramSafalRepository repository,
        Guid farmId,
        Guid plotId,
        IReadOnlyCollection<CostEntry> entries,
        ILogger logger,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(entries);

        var open = entries.Where(e => (Guid)e.FarmId == farmId && e.PlotId is null).ToDictionary(e => e.Id);
        if (open.Count == 0)
        {
            return [];
        }

        // Asked of the entry itself, whatever the ledger's own day: while its split stands, it is not "split pending" any more.
        var ledgers = await repository.GetDayLedgersBySourceCostEntryIdsAsync([.. open.Keys], ct);
        foreach (var ledger in await StandingSplits.OfAsync(repository, ledgers, ct))
        {
            open.Remove(ledger.SourceCostEntryId);
        }

        if (open.Count == 0)
        {
            return [];
        }

        // A line's money carries its record's day (RecordMoneyPlace), so only those days' records are asked.
        var days = open.Values.Select(e => e.EntryDate).Distinct().ToList();
        var records = await repository.GetMultiPlotLogsNamingPlotAsync(farmId, plotId, days, ct);
        // G25 (D-204) - the money of a record whose "which plot" is not answered is shown on none of the plots it is kept on.
        var undecided = await OpenPlaceRecords.AmongAsync(repository, records, ct);
        var found = new List<SharedRecordCost>();
        foreach (var record in records.Where(r =>
                     (Guid)r.FarmId == farmId && r.Scope == DailyLogScope.MultiPlot && r.NamesPlot(plotId) && !undecided.Contains(r.Id)))
        {
            if (open.Count == 0)
            {
                break;
            }

            var money = await RecordFirstMoney.OfAsync(repository, record, logger, ct);
            foreach (var id in money.LookFor)
            {
                if (open.Remove(id, out var entry))
                {
                    found.Add(new SharedRecordCost(entry, record));
                }
            }
        }

        return found;
    }

    /// <summary>
    /// G25 (D-204) - was <paramref name="entry"/> made by a line of a record whose "which plot" is not answered, over one plot
    /// or several? Told the same way as below, by the derived id among that day's records of the entry's farm. Such money is no
    /// plot's yet, so no share of it may be put on one.
    /// </summary>
    public static async Task<bool> OfAnUndecidedRecordAsync(
        IShramSafalRepository repository, CostEntry entry, ILogger logger, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(entry);

        var records = (await repository.GetDailyLogsForFarmDateAsync((Guid)entry.FarmId, entry.EntryDate, ct))
            .Where(r => r.FarmId == entry.FarmId)
            .ToList();
        var undecided = await OpenPlaceRecords.AmongAsync(repository, records, ct);
        foreach (var record in records.Where(r => undecided.Contains(r.Id)))
        {
            if ((await RecordFirstMoney.OfAsync(repository, record, logger, ct)).Known.ContainsKey(entry.Id))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// The record over several plots whose line made <paramref name="entry"/>, or null: told by the entry's derived id among that
    /// day's records (a line's money carries its record's day), never guessed from words or amount. Null too for money no record
    /// made, for a record of one plot or of the whole farm, and for money made by a phone older than the derived ids.
    /// </summary>
    public static async Task<DailyLog?> RecordOverPlotsOfAsync(
        IShramSafalRepository repository, CostEntry entry, ILogger logger, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(entry);

        var records = await repository.GetDailyLogsForFarmDateAsync((Guid)entry.FarmId, entry.EntryDate, ct);
        foreach (var record in records.Where(r => r.FarmId == entry.FarmId && r.Scope == DailyLogScope.MultiPlot))
        {
            if ((await RecordFirstMoney.OfAsync(repository, record, logger, ct)).Known.ContainsKey(entry.Id))
            {
                return record;
            }
        }

        return null;
    }
}
