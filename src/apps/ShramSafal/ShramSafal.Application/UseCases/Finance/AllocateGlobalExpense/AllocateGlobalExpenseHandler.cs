using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Application.Services;

namespace ShramSafal.Application.UseCases.Finance.AllocateGlobalExpense;

public sealed class AllocateGlobalExpenseHandler(
    IShramSafalRepository repository,
    IIdGenerator idGenerator,
    IClock clock,
    IEntitlementPolicy entitlementPolicy,
    IAnalyticsWriter analytics,
    ILogger<AllocateGlobalExpenseHandler>? logger = null)
{
    private const decimal MaxSupportedAmount = 999_999_999m;

    public async Task<Result<DayLedgerDto>> HandleAsync(AllocateGlobalExpenseCommand command, CancellationToken ct = default)
    {
        if (command.CostEntryId == Guid.Empty ||
            command.CreatedByUserId == Guid.Empty ||
            string.IsNullOrWhiteSpace(command.AllocationBasis))
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.InvalidCommand);
        }

        if (command.DayLedgerId.HasValue && command.DayLedgerId.Value == Guid.Empty)
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.InvalidCommand);
        }

        // spec: D-39 / P7 - read under the bill's row hold (the correction door's read): a correction in flight and a split never
        // both work from a sum the other is about to change, and two splits of one bill take their turns.
        var costEntry = await repository.GetCostEntryForChangeAsync(command.CostEntryId, ct);
        if (costEntry is null)
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.CostEntryNotFound);
        }

        // spec: plr-d10 lane BILL-1 add-on (re-review 2, N1) — THE place rule the read side uses, for every seat it narrows: an
        // own-records seat (स्वतःचं काम, कामगार) holding review money splits only its own money, a chosen-plots seat only money it
        // may see (REST too: the push's shared gate covers only the push). Asked first, before any amount is read or an earlier
        // split is handed back: a bill his pull never sends him is not there, exactly as a bill of another farm.
        if (await CostEntryPlaceGate.HiddenFromAsync(repository, costEntry, command.CreatedByUserId, clock.UtcNow, ct))
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.CostEntryNotFound);
        }

        // spec: plr-d10 lane PRV fix pass 1 (H2) — a money record kept from him is not his to share out.
        if (!await Services.RecordAudienceGate.MaySeeCostAsync(repository, costEntry, command.CreatedByUserId, clock.UtcNow, ct))
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.RecordAudienceClosed);
        }

        // lane OF-M fix pass 1 (review 9) — the amount spread is what the entry says NOW (its latest correction, else as
        // made). An entry corrected to ₹0 (no longer spent) is never spread: the existing invalid-amount answer, so what the
        // released mutation accepts and answers does not change; only what the server reads does.
        var corrections = await repository.GetCorrectionsForEntriesAsync([costEntry.Id], ct);
        var amountNow = corrections.Count == 0
            ? costEntry.Amount
            : corrections.OrderByDescending(correction => correction.CorrectedAtUtc).First().CorrectedAmount;
        if (IsAmountOutOfRange(amountNow))
        {
            return Result.Failure<DayLedgerDto>(CreateInvalidAmountError());
        }

        var canWriteFarm = await repository.IsUserMemberOfFarmAsync(costEntry.FarmId, command.CreatedByUserId, ct);
        if (!canWriteFarm)
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.Forbidden);
        }

        // spec: plr-d10 lane MU-4 fix pass 1 (H1) — a seat on chosen plots writes only on his plots (REST and sync alike): every
        //    share of the split lands on a plot, so every plot must be his.
        if (await Services.PlotScopeGate.RefuseAsync(
                repository,
                (Guid)costEntry.FarmId,
                (command.Allocations ?? []).Select(a => (Guid?)a.PlotId),
                command.CreatedByUserId,
                clock.UtcNow,
                ct) is { } outsidePlots)
        {
            return Result.Failure<DayLedgerDto>(outsidePlots);
        }

        // spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — spreading a whole-farm cost over plots is
        // CHANGING money: the AddCost permission (the primary owner, or someone he stored it for).
        // Recording a cost stays open to every Active member (AddCostEntry).
        // lane 2b — the review-money-entries authority (stored as AddCost; needs see money), at this moment.
        if (!await FarmAuthorityGate.HoldsAsync(
                repository, (Guid)costEntry.FarmId, command.CreatedByUserId, FarmAuthority.ReviewMoney, clock.UtcNow, ct))
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.Forbidden);
        }

        // Phase 5 entitlement gate (PaidFeature.EditFinance).
        var gate = await EntitlementGate.CheckAsync<DayLedgerDto>(
            entitlementPolicy, new UserId(command.CreatedByUserId), costEntry.FarmId,
            PaidFeature.EditFinance, ct);
        if (gate is not null) return gate;

        var normalizedBasis = NormalizeAllocationBasis(command.AllocationBasis);
        if (normalizedBasis is null)
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.InvalidCommand);
        }

        // spec: D-39 / P3 - one bill, one split row. While its lines add up to what the bill says now it IS the split: the same
        // split sent again is answered as it stands, any other is refused (never answered as done). Once the bill has left them
        // behind (corrected after the split) they count nowhere (StandingSplits) and the split may be stated again, new lines on
        // the same row with the old ones kept - by amounts only (P4: "equal" would write amounts nobody stated).
        var existing = await repository.GetDayLedgerBySourceCostEntryIdAsync(command.CostEntryId, ct);
        var nowUtc = existing?.NextSplitStamp(clock.UtcNow) ?? clock.UtcNow;
        if (existing is not null && existing.StandsFor(amountNow))
        {
            var asked = await LinesAskedForAsync(command, costEntry, normalizedBasis, amountNow, nowUtc, ct);
            return IsTheSameSplit(existing, normalizedBasis, command.Allocations, asked.IsSuccess ? asked.Value : null)
                ? Result.Success(existing.ToDto())
                : Result.Failure<DayLedgerDto>(ShramSafalErrors.SplitAlreadyStands);
        }

        // G25 (D-204) - the money of an entry whose "which plot" is not answered goes onto no plot: no kind of split, over one
        // plot or several, and a split stored before is left as it is. Asked before anything about plots or amounts, so the one
        // thing he is told is to answer the plot.
        if (await SharedRecordMoney.OfAnUndecidedRecordAsync(
                repository, costEntry, logger ?? NullLogger<AllocateGlobalExpenseHandler>.Instance, ct))
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.SplitPlotNotDecided);
        }

        if (existing is not null && normalizedBasis != "custom")
        {
            return Result.Failure<DayLedgerDto>(ShramSafalErrors.SplitMustBeStated);
        }

        var lined = await LinesAskedForAsync(command, costEntry, normalizedBasis, amountNow, nowUtc, ct);
        if (lined.IsFailure || lined.Value is not { } allocations)
        {
            return Result.Failure<DayLedgerDto>(lined.Error);
        }

        Domain.Finance.DayLedger dayLedger;
        object? replaced = null;
        if (existing is null)
        {
            dayLedger = Domain.Finance.DayLedger.Create(
                command.DayLedgerId ?? idGenerator.New(),
                costEntry.FarmId,
                costEntry.Id,
                costEntry.EntryDate,
                normalizedBasis,
                command.CreatedByUserId,
                allocations,
                nowUtc);

            // Repository add methods only stage entities; the single SaveChangesAsync call below is
            // the atomic EF Core commit point for both the ledger and its audit event.
            await repository.AddDayLedgerAsync(dayLedger, ct);
        }
        else
        {
            // The row is tracked (read above): its new lines and its audit row commit in the same SaveChangesAsync. A
            // DayLedgerId in the command is not used - the bill's row keeps the id it has, and the answer names it.
            replaced = new
            {
                existing.AllocationBasis,
                Allocations = existing.CurrentAllocations()
                    .Select(a => new { a.Id, a.PlotId, a.AllocatedAmount, a.CurrencyCode })
                    .ToList()
            };
            existing.SplitAgain(normalizedBasis, allocations, costEntry.EntryDate, nowUtc);
            dayLedger = existing;
        }

        var lines = dayLedger.CurrentAllocations();
        // DATA_PRINCIPLE_SPINE sub-phase 04.3b — migrate from AuditEvent.Create
        // (sentinel provenance) to AuditEventFactory.Create with the real
        // X-Device-Id / IP hash / X-App-Version sourced from the endpoint's
        // AuditContextAccessor. Allocation is owner-initiated (manual) — no
        // SourceAiJobId.
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "DayLedger",
                entityId: dayLedger.Id,
                action: replaced is null ? "Allocated" : "Reallocated",
                actorUserId: command.CreatedByUserId,
                actorRole: command.ActorRole ?? "unknown",
                payload: new
                {
                    dayLedger.Id,
                    dayLedger.FarmId,
                    dayLedger.SourceCostEntryId,
                    dayLedger.LedgerDate,
                    dayLedger.AllocationBasis,
                    TotalAmount = amountNow,
                    CurrencyCode = costEntry.CurrencyCode,
                    Allocations = lines.Select(a => new
                    {
                        a.Id,
                        a.PlotId,
                        a.AllocatedAmount,
                        a.CurrencyCode
                    }).ToList(),
                    // The split this one is stated in place of (P3); null for a bill's first split.
                    Replaced = replaced
                },
                farmId: costEntry.FarmId,
                clientCommandId: command.ClientCommandId,
                appVersion: string.IsNullOrWhiteSpace(command.ClientAppVersion)
                    ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
                    : command.ClientAppVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: null),
            ct);

        await repository.SaveChangesAsync(ct);

        // Analytics (Phase 2 Batch D): emit after the final SaveChangesAsync.
        // Allocation policy is upper-cased to match the plan's EQUAL / BY_ACREAGE / CUSTOM tokens.
        var totalAllocatedAmount = lines.Sum(a => a.AllocatedAmount);
        await analytics.EmitAsync(new AnalyticsEvent(
            EventId: Guid.NewGuid(),
            EventType: AnalyticsEventType.GlobalExpenseAllocated,
            OccurredAtUtc: clock.UtcNow,
            ActorUserId: new UserId(command.CreatedByUserId),
            FarmId: costEntry.FarmId,
            OwnerAccountId: null,
            ActorRole: command.ActorRole ?? "operator",
            Trigger: "manual",
            DeviceOccurredAtUtc: null,
            SchemaVersion: "v1",
            PropsJson: System.Text.Json.JsonSerializer.Serialize(new
            {
                costEntryId = costEntry.Id,
                farmId = (Guid)costEntry.FarmId,
                dayLedgerId = dayLedger.Id,
                allocationPolicy = normalizedBasis.ToUpperInvariant(),
                plotCount = lines.Count,
                totalAllocated = totalAllocatedAmount,
                currencyCode = costEntry.CurrencyCode
            })), ct);

        return Result.Success(dayLedger.ToDto());
    }

    /// <summary>The share lines this request states for the bill as it is now, or why it states none.</summary>
    private async Task<Result<IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>>> LinesAskedForAsync(
        AllocateGlobalExpenseCommand command,
        Domain.Finance.CostEntry costEntry,
        string basis,
        decimal amountNow,
        DateTime atUtc,
        CancellationToken ct)
    {
        var farmPlots = await repository.GetPlotsByFarmIdAsync(costEntry.FarmId, ct);
        if (farmPlots.Count == 0)
        {
            return Result.Failure<IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>>(ShramSafalErrors.PlotNotFound);
        }

        // spec: D-205 / D-39 - money of ONE record over several plots is split among the plots he named, never over the rest of
        // the farm: "equal" and "by acreage" spread over those, an amount put anywhere else is refused. Money no such record made
        // (a farm's own bill) keeps the whole farm.
        var splitPlots = farmPlots;
        if (await SharedRecordMoney.RecordOverPlotsOfAsync(
                repository, costEntry, logger ?? NullLogger<AllocateGlobalExpenseHandler>.Instance, ct) is { } record)
        {
            splitPlots = farmPlots.Where(p => record.NamesPlot(p.Id)).ToList();
            if (splitPlots.Count != record.PlotIds.Distinct().Count())
            {
                // A plot of the record that the farm no longer lists: its part is never moved onto the others.
                return Result.Failure<IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>>(ShramSafalErrors.PlotNotFound);
            }

            if (basis == "custom" && (command.Allocations ?? []).Any(a => !record.NamesPlot(a.PlotId)))
            {
                return Result.Failure<IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>>(ShramSafalErrors.SplitPlotNotInRecord);
            }
        }

        var lines = basis switch
        {
            "equal" => BuildEqualAllocations(amountNow, costEntry.CurrencyCode, splitPlots, atUtc),
            "by_acreage" => BuildAcreageAllocations(amountNow, costEntry.CurrencyCode, splitPlots, atUtc),
            "custom" => BuildCustomAllocations(amountNow, costEntry.CurrencyCode, splitPlots, command.Allocations, atUtc),
            _ => null
        };

        return lines is null || lines.Count == 0
            ? Result.Failure<IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>>(ShramSafalErrors.InvalidCommand)
            : Result.Success(lines);
    }

    /// <summary>
    /// Does the request state the split that already stands: the same plots with the same amounts, to the paisa? For "custom" its
    /// own amounts are what it states. For "equal" and "by acreage" the released contract does not read the amounts sent (the
    /// phone sends none), so what the request would write now is what it states; the amounts sent beside the same basis count too.
    /// </summary>
    private static bool IsTheSameSplit(
        Domain.Finance.DayLedger standing,
        string basis,
        IReadOnlyList<AllocateGlobalExpenseAllocationCommand>? sent,
        IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>? wouldWrite)
    {
        var holds = Shares(standing.CurrentAllocations().Select(a => (a.PlotId, a.AllocatedAmount)));
        var stated = Shares((sent ?? []).Select(a => (a.PlotId, a.Amount)));
        if (basis == "custom")
        {
            return holds.SequenceEqual(stated);
        }

        return (wouldWrite is not null && holds.SequenceEqual(Shares(wouldWrite.Select(a => (a.PlotId, a.AllocatedAmount)))))
            || (basis == standing.AllocationBasis && holds.SequenceEqual(stated));
    }

    private static List<(Guid PlotId, decimal Amount)> Shares(IEnumerable<(Guid PlotId, decimal Amount)> lines) =>
        lines.Select(l => (l.PlotId, Amount: decimal.Round(l.Amount, 2, MidpointRounding.AwayFromZero)))
            .OrderBy(l => l.PlotId)
            .ThenBy(l => l.Amount)
            .ToList();

    private static string? NormalizeAllocationBasis(string rawBasis)
    {
        var normalized = rawBasis.Trim().ToLowerInvariant();
        return normalized switch
        {
            "equal" => "equal",
            "by_acreage" => "by_acreage",
            "custom" => "custom",
            _ => null
        };
    }

    private static IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>? BuildEqualAllocations(
        decimal totalAmount,
        string currencyCode,
        IReadOnlyList<Plot> plots,
        DateTime allocatedAtUtc)
    {
        var totalCents = ToCents(totalAmount);
        if (totalCents < plots.Count)
        {
            return null;
        }

        var baseCents = totalCents / plots.Count;
        var remainder = totalCents % plots.Count;
        var allocations = new List<Domain.Finance.DayLedgerAllocation>(plots.Count);

        for (var index = 0; index < plots.Count; index++)
        {
            var cents = baseCents + (index < remainder ? 1L : 0L);
            allocations.Add(Domain.Finance.DayLedgerAllocation.Create(
                Guid.NewGuid(),
                plots[index].Id,
                FromCents(cents),
                currencyCode,
                allocatedAtUtc));
        }

        return allocations;
    }

    private static IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>? BuildAcreageAllocations(
        decimal totalAmount,
        string currencyCode,
        IReadOnlyList<Plot> plots,
        DateTime allocatedAtUtc)
    {
        if (plots.Any(p => p.AreaInAcres <= 0))
        {
            return null;
        }

        var totalArea = plots.Sum(p => p.AreaInAcres);
        if (totalArea <= 0)
        {
            return null;
        }

        var totalCents = ToCents(totalAmount);
        if (totalCents < plots.Count)
        {
            return null;
        }

        var allocatedCents = 0L;
        var allocations = new List<Domain.Finance.DayLedgerAllocation>(plots.Count);
        for (var index = 0; index < plots.Count; index++)
        {
            var plot = plots[index];
            long cents;
            if (index == plots.Count - 1)
            {
                cents = totalCents - allocatedCents;
            }
            else
            {
                var ratio = plot.AreaInAcres / totalArea;
                cents = Math.Max(1L, (long)Math.Floor((double)(totalCents * ratio)));
                allocatedCents += cents;
            }

            allocations.Add(Domain.Finance.DayLedgerAllocation.Create(
                Guid.NewGuid(),
                plot.Id,
                FromCents(cents),
                currencyCode,
                allocatedAtUtc));
        }

        return allocations;
    }

    private static IReadOnlyCollection<Domain.Finance.DayLedgerAllocation>? BuildCustomAllocations(
        decimal totalAmount,
        string currencyCode,
        IReadOnlyList<Plot> plots,
        IReadOnlyList<AllocateGlobalExpenseAllocationCommand>? requestedAllocations,
        DateTime allocatedAtUtc)
    {
        if (requestedAllocations is null || requestedAllocations.Count == 0)
        {
            return null;
        }

        var plotIds = plots.Select(p => p.Id).ToHashSet();
        if (requestedAllocations.Any(a => a.PlotId == Guid.Empty || a.Amount <= 0 || !plotIds.Contains(a.PlotId)))
        {
            return null;
        }

        var duplicatePlotId = requestedAllocations
            .GroupBy(a => a.PlotId)
            .Any(g => g.Count() > 1);
        if (duplicatePlotId)
        {
            return null;
        }

        // Each line is kept to the paisa, so it is the lines AS KEPT that must add up to the bill, and none may be nothing (P7).
        var kept = requestedAllocations.Select(a => decimal.Round(a.Amount, 2, MidpointRounding.AwayFromZero)).ToList();
        if (kept.Any(amount => amount <= 0) || kept.Sum() != decimal.Round(totalAmount, 2, MidpointRounding.AwayFromZero))
        {
            return null;
        }

        return requestedAllocations
            .Select(a => Domain.Finance.DayLedgerAllocation.Create(
                Guid.NewGuid(),
                a.PlotId,
                a.Amount,
                currencyCode,
                allocatedAtUtc))
            .ToList();
    }

    private static bool IsAmountOutOfRange(decimal amount) =>
        amount <= 0 || amount > MaxSupportedAmount;

    private static Error CreateInvalidAmountError() =>
        new("ShramSafal.InvalidAmount", "Amount must be greater than zero and no more than 999999999.");

    private static long ToCents(decimal amount)
    {
        checked
        {
            return (long)decimal.Round(amount * 100m, 0, MidpointRounding.AwayFromZero);
        }
    }

    private static decimal FromCents(long cents) =>
        decimal.Round(cents / 100m, 2, MidpointRounding.AwayFromZero);
}
