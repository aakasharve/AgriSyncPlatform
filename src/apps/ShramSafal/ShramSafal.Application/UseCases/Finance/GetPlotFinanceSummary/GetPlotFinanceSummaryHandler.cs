using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.RecordPrivacy;

namespace ShramSafal.Application.UseCases.Finance.GetPlotFinanceSummary;

/// <summary>
/// One plot's money. lane MU-3 (founder D-22 / D-26): only for a seat that sees the farm's money.
/// <para>spec: D-205 (register S4, audit A2) — beside the plot's OWN money (direct entries and its share lines of split bills)
/// stands the money of records that cover this plot and others with no split stated: whole, marked shared, and in none of the
/// plot's totals (<see cref="SharedRecordMoney"/>).</para>
/// </summary>
public sealed class GetPlotFinanceSummaryHandler(
    IShramSafalRepository repository, IClock? clock = null, ILogger<GetPlotFinanceSummaryHandler>? logger = null)
{
    public async Task<Result<PlotFinanceSummaryDto>> HandleAsync(GetPlotFinanceSummaryQuery query, CancellationToken ct = default)
    {
        if (query.ActorUserId == Guid.Empty || query.PlotId == Guid.Empty)
        {
            return Result.Failure<PlotFinanceSummaryDto>(ShramSafalErrors.InvalidCommand);
        }

        if (query.FromDate is not null && query.ToDate is not null && query.FromDate > query.ToDate)
        {
            return Result.Failure<PlotFinanceSummaryDto>(ShramSafalErrors.InvalidCommand);
        }

        var plot = await repository.GetPlotByIdAsync(query.PlotId, ct);
        if (plot is null)
        {
            return Result.Failure<PlotFinanceSummaryDto>(ShramSafalErrors.PlotNotFound);
        }

        var canReadFarm = await repository.IsUserMemberOfFarmAsync((Guid)plot.FarmId, query.ActorUserId, ct);
        if (!canReadFarm
            || !await FarmReadGate.MaySeeMoneyAsync(
                repository, (Guid)plot.FarmId, query.ActorUserId, clock?.UtcNow ?? DateTime.UtcNow, ct))
        {
            return Result.Failure<PlotFinanceSummaryDto>(ShramSafalErrors.Forbidden);
        }

        // spec: plr-d10 lane MU-4 (§11.6) — a plot he does not cover is not his to total (Forbidden, never a 0).
        var readScope = await FarmReadGate.ScopeAsync(
            repository, (Guid)plot.FarmId, query.ActorUserId, clock?.UtcNow ?? DateTime.UtcNow, ct);
        if (readScope is null || !readScope.CoversPlot(query.PlotId))
        {
            return Result.Failure<PlotFinanceSummaryDto>(ShramSafalErrors.Forbidden);
        }

        // spec: plr-d10 lane PRV (founder D-26) — only the money records he may see; the rest are counted out loud (W4).
        var visibility = await RecordVisibility.ForFarmAsync(
            repository, (Guid)plot.FarmId, query.ActorUserId, clock?.UtcNow ?? DateTime.UtcNow, ct);
        var allEntries = await repository.GetCostEntriesAsync(query.FromDate, query.ToDate, ct);
        var plotEntries = allEntries
            .Where(entry => entry.PlotId == query.PlotId)
            .ToList();
        // spec: plr-d10 lane MU-1 fix round 1 (D-70 option 2; review HIGH-1) - a crew's total (a labour_misc entry) is the day
        // wage times the headcount: a chosen-plots seat that holds see wages does not add it up.
        var costEntries = plotEntries
            .Where(entry => visibility.MaySeeCost(entry.Id))
            .Where(entry => !DayWageMoney.HiddenFrom(readScope, entry, query.ActorUserId))
            .ToList();
        // spec: D-205 (audit A2) — the unsplit money of records over several plots that name this one, under the same rules of
        // sight: the money record, the work record it came from, and the day-wage rule.
        var sharedHere = await SharedRecordMoney.NamingPlotAsync(
            repository, (Guid)plot.FarmId, query.PlotId, allEntries, logger ?? NullLogger<GetPlotFinanceSummaryHandler>.Instance, ct);
        var sharedSeen = sharedHere
            .Where(shared => visibility.MaySeeCost(shared.Entry.Id) && visibility.MaySeeLog(shared.Record.Id))
            .Where(shared => !DayWageMoney.HiddenFrom(readScope, shared.Entry, query.ActorUserId))
            .ToList();
        // lane OF-M fix pass 1 (review 9) — what each entry says NOW: its latest correction, else as made (₹0 = no longer
        // spent), the rule every other money reader follows.
        var latest = (await repository.GetCorrectionsForEntriesAsync(
                costEntries.Select(entry => entry.Id).Concat(sharedSeen.Select(shared => shared.Entry.Id)).ToList(), ct))
            .GroupBy(correction => correction.CostEntryId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(correction => correction.CorrectedAtUtc).First().CorrectedAmount);
        var directCosts = decimal.Round(
            costEntries.Sum(entry => latest.TryGetValue(entry.Id, out var now) ? now : entry.Amount),
            2,
            MidpointRounding.AwayFromZero);
        // spec: D-205 (register S4 slice 2) — beside each shared entry, THIS plot's own season for its record, where the server knows
        // it (only a row that still stands for the record). It names the season; it gives the plot no part of the money.
        var rowsHere = (await repository.GetPlotEntriesForDailyLogsAsync(sharedSeen.Select(shared => shared.Record.Id).Distinct().ToList(), ct))
            .Where(row => row.PlotId == query.PlotId)
            .ToLookup(row => row.DailyLogId);
        // Each shared entry WHOLE: never divided by the plots, never added into this plot's own figures (P4, P7).
        var sharedUnsplit = sharedSeen
            .Select(shared => new SharedPlotCostDto(
                shared.Entry.Id,
                shared.Record.Id,
                shared.Entry.EntryDate,
                decimal.Round(
                    latest.TryGetValue(shared.Entry.Id, out var now) ? now : shared.Entry.Amount, 2, MidpointRounding.AwayFromZero),
                shared.Entry.CurrencyCode,
                shared.Record.SharedPlotCount()!.Value,
                shared.Record.PlotIds.Where(readScope.CoversPlot).ToList(),
                DailyLogPlotEntry.CurrentFor(shared.Record, rowsHere[shared.Record.Id]).FirstOrDefault()?.CropCycleId))
            .Where(shared => shared.Amount != 0m)
            .OrderBy(shared => shared.EntryDate)
            .ThenBy(shared => shared.CostEntryId)
            .ToList();

        var from = query.FromDate ?? DateOnly.MinValue;
        var to = query.ToDate ?? DateOnly.MaxValue;
        // spec: D-39 / P7 — only a split that still adds up to what its bill says now puts a share on a plot (StandingSplits).
        var farmLedgers = await StandingSplits.OfAsync(repository, await repository.GetDayLedgersForFarm(plot.FarmId, from, to, ct), ct);
        // lane MU-4 (D-39) — a bill split across plots counts here by ITS SHARE on this plot (RecordVisibility.Ledger): the
        // share lines he may see, never the whole bill; a bill kept by its audience not at all (PRV).
        var keptFromHim = await DayWageMoney.HiddenSourcesAsync(
            repository, readScope, query.ActorUserId, farmLedgers.Select(ledger => ledger.SourceCostEntryId), ct);
        var ledgers = farmLedgers
            .Where(ledger => !keptFromHim.Contains(ledger.SourceCostEntryId))
            .Select(ledger => visibility.Ledger(ledger.ToDto()))
            .Where(ledger => ledger is not null)
            .ToList();

        var allocatedCosts = decimal.Round(
            ledgers.Sum(ledger =>
                ledger!.Allocations
                    .Where(allocation => allocation.PlotId == query.PlotId)
                    .Sum(allocation => allocation.AllocatedAmount)),
            2,
            MidpointRounding.AwayFromZero);

        return Result.Success(new PlotFinanceSummaryDto(
            query.PlotId,
            query.FromDate,
            query.ToDate,
            directCosts,
            allocatedCosts,
            decimal.Round(directCosts + allocatedCosts, 2, MidpointRounding.AwayFromZero),
            // lane MU-4 — "not counted by rule" (W4) is the AUDIENCE's alone; this plot is his, so nothing of it is out of place.
            RecordsNotCounted: plotEntries.Count(entry => visibility.HiddenByAudience(RecordKinds.CostEntry, entry.Id))
                + farmLedgers.Count(ledger => visibility.HiddenByAudience(RecordKinds.CostEntry, ledger.SourceCostEntryId)
                    && ledger.CurrentAllocations().Any(allocation => allocation.PlotId == query.PlotId))
                // D-205 — a shared entry its audience keeps from him is left out of the shared figure by rule, and said so (never
                // one that his place alone hides: that is not his to count).
                + sharedHere.Count(shared => visibility.HiddenByAudience(RecordKinds.CostEntry, shared.Entry.Id)
                    && !visibility.IsOutOfPlace(RecordKinds.CostEntry, shared.Entry.Id)),
            SharedUnsplitCosts: sharedUnsplit.Sum(shared => shared.Amount),
            SharedUnsplit: sharedUnsplit.Count == 0 ? null : sharedUnsplit));
    }
}
