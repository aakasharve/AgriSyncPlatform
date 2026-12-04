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
/// of a bill whose correction travels in this pull - a correction moves no clock on the split row, yet it decides whether the split
/// still counts.</para>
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
        IReadOnlyCollection<Guid> correctedCostIds,
        IReadOnlyDictionary<Guid, Guid> costEntryFarm,
        CancellationToken ct)
    {
        var billIds = readmittedCostIds.Union(correctedCostIds).ToList();
        if (billIds.Count == 0)
        {
            return [];
        }

        var readmitted = readmittedCostIds.ToHashSet();
        return (await repository.GetDayLedgersBySourceCostEntryIdsAsync(billIds, ct))
            // E4: a split is trusted only on its own bill's farm.
            .Where(l => costEntryFarm.TryGetValue(l.SourceCostEntryId, out var farm) && farm == (Guid)l.FarmId)
            // A corrected bill brings its split only to a seat the pull gives splits at all (see money).
            .Where(l => readmitted.Contains(l.SourceCostEntryId) || window.ScopeOf((Guid)l.FarmId) is { SeeMoney: true })
            .ToList();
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
