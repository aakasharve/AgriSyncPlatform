using ShramSafal.Application.Ports;
using ShramSafal.Domain.Finance;

namespace ShramSafal.Application.Services;

/// <summary>
/// spec: D-39 / D-205; doctrine P3, P4, P7 - THE one rule of which splits count. A split states shares of ONE sum. When the bill is
/// corrected, or set to nothing, after it was split, those shares no longer add up to what the bill says: they count on no plot, in no
/// report, and the money is split-pending again. Nothing is rewritten or deleted and no new share is invented; if the bill returns to
/// that sum, the same split stands again. Every reader of share lines asks here first.
/// </summary>
public static class StandingSplits
{
    /// <summary>
    /// Does <paramref name="ledger"/> count against a bill that says <paramref name="billAmountNow"/>? Its current lines add up to it
    /// (<see cref="DayLedger.StandsFor"/>). A row holding no share line at all (the domain cannot make one) states no share that could be
    /// wrong: it counts as it is. The one answer for every door that asks "is this money shared out?".
    /// </summary>
    public static bool Counts(DayLedger ledger, decimal billAmountNow)
    {
        ArgumentNullException.ThrowIfNull(ledger);
        return ledger.Allocations.Count == 0 || ledger.StandsFor(billAmountNow);
    }

    /// <summary>
    /// Of <paramref name="ledgers"/>, those that count (<see cref="Counts"/>) against what their bill says now (its latest correction,
    /// else as made). A ledger whose bill is not found on the ledger's own farm counts nowhere.
    /// </summary>
    public static async Task<List<DayLedger>> OfAsync(
        IShramSafalRepository repository, IReadOnlyCollection<DayLedger> ledgers, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(ledgers);

        if (ledgers.Count == 0)
        {
            return [];
        }

        var billIds = ledgers.Select(l => l.SourceCostEntryId).Distinct().ToList();
        var bills = (await repository.GetCostEntriesByIdsAsync(billIds, ct)).ToDictionary(e => e.Id);
        var corrected = (await repository.GetCorrectionsForEntriesAsync(billIds, ct))
            .GroupBy(c => c.CostEntryId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(c => c.CorrectedAtUtc).First().CorrectedAmount);

        return ledgers
            .Where(l => bills.TryGetValue(l.SourceCostEntryId, out var bill)
                && bill.FarmId == l.FarmId
                && Counts(l, corrected.TryGetValue(bill.Id, out var now) ? now : bill.Amount))
            .ToList();
    }
}
