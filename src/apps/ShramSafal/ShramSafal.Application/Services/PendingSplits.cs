// spec: D-39 / D-205; doctrine P3, P4, P5 - a split its bill has left behind counts in no total, and a report says so
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.RecordPrivacy;

namespace ShramSafal.Application.Services;

/// <summary>
/// The bills of an export's period whose split counts nowhere (<see cref="StandingSplits"/>: corrected since it was split) and that
/// still say money: named as split pending, so a period whose only cost is such a bill never reads as having none. Under the reader's
/// own rules: a bill its audience keeps from him is not named (the W4 line says something is left out); a seat that held a share but
/// may not read the bill is told that it waits, without the amount; one that held no share is told nothing. A bill that says nothing
/// any more waits for no split.
/// </summary>
public static class PendingSplits
{
    public static async Task<ExportLedgers> SayAsync(
        IShramSafalRepository repository,
        ExportLedgers counted,
        IReadOnlyCollection<DayLedger> leftBehind,
        RecordVisibility visibility,
        Guid farmId,
        Guid readerUserId,
        DateTime atUtc,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(counted);
        ArgumentNullException.ThrowIfNull(leftBehind);
        ArgumentNullException.ThrowIfNull(visibility);

        if (leftBehind.Count == 0)
        {
            return counted;
        }

        var billIds = leftBehind.Select(l => l.SourceCostEntryId).Distinct().ToList();
        var bills = (await repository.GetCostEntriesByIdsAsync(billIds, ct)).ToDictionary(e => e.Id);
        var corrected = (await repository.GetCorrectionsForEntriesAsync(billIds, ct))
            .GroupBy(c => c.CostEntryId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(c => c.CorrectedAtUtc).First().CorrectedAmount);
        var scope = await FarmReadGate.ScopeAsync(repository, farmId, readerUserId, atUtc, ct);

        var ruleNote = counted.RuleNote;
        var pending = new List<PendingSplit>();
        foreach (var ledger in leftBehind.OrderBy(l => l.LedgerDate).ThenBy(l => l.SourceCostEntryId))
        {
            // E4: a split is trusted only on its own bill's farm.
            if (!bills.TryGetValue(ledger.SourceCostEntryId, out var bill) || bill.FarmId != ledger.FarmId)
            {
                continue;
            }

            var amountNow = corrected.TryGetValue(bill.Id, out var now) ? now : bill.Amount;
            if (amountNow <= 0m)
            {
                continue;
            }

            var row = ledger.ToDtoOfEveryLine();
            if (visibility.HiddenByAudience(RecordKinds.CostEntry, bill.Id))
            {
                if (visibility.LedgerInPlace(row))
                {
                    ruleNote = ExportVisibility.RuleNotCountedEn;
                }

                continue;
            }

            if (visibility.Ledger(row) is null || DayWageMoney.HiddenFrom(scope, bill, readerUserId))
            {
                continue;
            }

            pending.Add(new PendingSplit(
                bill.Id, ledger.LedgerDate, visibility.MaySeeCost(bill.Id) ? amountNow : null, bill.CurrencyCode));
        }

        return counted with { RuleNote = ruleNote, Pending = pending };
    }
}
