// spec: D-39 / D-205; doctrine P3, P7 - the split bills the pull sends, and what each one says
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Finance;

namespace ShramSafal.Application.UseCases.Sync.PullSyncChanges;

/// <summary>
/// The split bills (day ledger rows) of a pull. The changed-since read stays in the handler; here is what a split needs beyond it.
///
/// <para><b>Read again whatever its own clock:</b> the split of a bill re-admitted to him (as its photos and corrections are), and
/// of every bill corrected since his cursor - a correction moves no clock on the split row, yet it decides whether the split
/// still counts. That holds for a bill he is NOT sent too: a seat on chosen plots holds his share of a bill that is on no plot of his,
/// and is never given the bill or its corrections. Such a correction only chooses which rows are read; nothing of it, and nothing of
/// the bill, is put on the wire.</para>
///
/// <para><b>What it says:</b> the current lines of a split that stands (<see cref="StandingSplits"/>). One the bill has left behind
/// travels with NO lines, so a phone that holds it is told there are none now. Earlier lines a re-split keeps never travel.</para>
///
/// <para><b>Whose it is</b> is asked of every line the row has held (<see cref="RecordVisibility.Ledger"/>): a chosen-plots seat
/// that was sent a share is sent the row again when that share is gone, with only what is his now.</para>
/// </summary>
internal static class PullDayLedgers
{
    public static async Task<IReadOnlyList<DayLedger>> ReadAgainAsync(
        IShramSafalRepository repository,
        PullReadWindow window,
        IReadOnlyCollection<Guid> readmittedCostIds,
        IReadOnlyCollection<FinanceCorrection> correctedSince,
        CancellationToken ct)
    {
        var billIds = readmittedCostIds.Union(correctedSince.Select(c => c.CostEntryId)).ToList();
        if (billIds.Count == 0)
        {
            return [];
        }

        var readmitted = readmittedCostIds.ToHashSet();
        var rows = (await repository.GetDayLedgersBySourceCostEntryIdsAsync(billIds, ct))
            // A corrected bill brings its split only to a seat the pull gives splits at all (see money).
            .Where(l => readmitted.Contains(l.SourceCostEntryId) || window.ScopeOf((Guid)l.FarmId) is { SeeMoney: true })
            .ToList();
        if (rows.Count == 0)
        {
            return rows;
        }

        // E4: a split is trusted only on its own bill's farm. The bills are read for that one fact, whether or not he is sent them.
        var billFarm = (await repository.GetCostEntriesByIdsAsync(rows.Select(l => l.SourceCostEntryId).Distinct().ToList(), ct))
            .ToDictionary(e => e.Id, e => (Guid)e.FarmId);
        return rows.Where(l => billFarm.TryGetValue(l.SourceCostEntryId, out var farm) && farm == (Guid)l.FarmId).ToList();
    }

    /// <summary>
    /// The cursor passes the correction that brought a row sent: such a row's own clock is old, and a seat that is not sent the correction
    /// would otherwise be brought the same row by every pull.
    /// </summary>
    public static DateTime AdvanceCursor(
        DateTime cursorUtc, IReadOnlyCollection<DayLedger> sent, IReadOnlyCollection<FinanceCorrection> correctedSince)
    {
        var sentBills = sent.Select(l => l.SourceCostEntryId).ToHashSet();
        return correctedSince
            .Where(c => sentBills.Contains(c.CostEntryId))
            .Select(c => c.ModifiedAtUtc)
            .Append(cursorUtc)
            .Max();
    }

    public static bool Reaches(RecordVisibility visibility, DayLedger ledger) =>
        visibility.Ledger(ledger.ToDtoOfEveryLine()) is not null;

    /// <summary>The rows as this seat receives them. Every one of <paramref name="ledgers"/> must <see cref="Reaches"/> him.</summary>
    public static async Task<List<DayLedgerDto>> AsSentAsync(
        IShramSafalRepository repository, RecordVisibility visibility, IReadOnlyCollection<DayLedger> ledgers, CancellationToken ct)
    {
        var standing = (await StandingSplits.OfAsync(repository, ledgers, ct)).Select(l => l.Id).ToHashSet();
        return ledgers
            .Select(ledger =>
            {
                var counting = standing.Contains(ledger.Id) ? ledger.CurrentAllocations().Select(a => a.Id).ToHashSet() : [];
                var his = visibility.Ledger(ledger.ToDtoOfEveryLine())!;
                return his with { Allocations = his.Allocations.Where(a => counting.Contains(a.Id)).ToList() };
            })
            .ToList();
    }
}
