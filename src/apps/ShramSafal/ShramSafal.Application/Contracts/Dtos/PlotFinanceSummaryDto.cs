using System.Text.Json.Serialization;

namespace ShramSafal.Application.Contracts.Dtos;

public sealed record PlotFinanceSummaryDto(
    Guid PlotId,
    DateOnly? FromDate,
    DateOnly? ToDate,
    decimal DirectCosts,
    decimal AllocatedCosts,
    decimal TotalCosts,
    // spec: plr-d10 lane PRV — money records (and day-ledger rows made from them) this total leaves out by rule (W4).
    int RecordsNotCounted = 0,
    // spec: D-205 (register S4, audit A2) — money of records that cover this plot AND others, with no split stated
    // ("वाटणी बाकी"). It is NOT part of DirectCosts, AllocatedCosts or TotalCosts, and the same rupees are answered for every
    // plot of the record: never add it into a plot's total or across plots. The farm's total holds it once. Additive and
    // left out when there is none (P11).
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] decimal SharedUnsplitCosts = 0m,
    // The entries SharedUnsplitCosts is the sum of, each with its record and how many plots share it. Left out when none.
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<SharedPlotCostDto>? SharedUnsplit = null);

/// <summary>spec: D-205 — one money entry shared by several plots, whole: no part of it is any one plot's.</summary>
/// <param name="CostEntryId">The entry (the same id under every plot of the record: count it once).</param>
/// <param name="DailyLogId">The one record whose line made it.</param>
/// <param name="EntryDate">The entry's day.</param>
/// <param name="Amount">The WHOLE amount as it stands now (its latest correction, else as made).</param>
/// <param name="CurrencyCode">The entry's currency.</param>
/// <param name="SharedPlotCount">How many plots the record covers (two or more).</param>
/// <param name="PlotIds">Those plots, narrowed to the ones this reader covers.</param>
public sealed record SharedPlotCostDto(
    Guid CostEntryId,
    Guid DailyLogId,
    DateOnly EntryDate,
    decimal Amount,
    string CurrencyCode,
    int SharedPlotCount,
    IReadOnlyList<Guid> PlotIds,
    // spec: D-205 (register S4 slice 2) — THIS plot's own crop season for that shared record, where the server knows it; LEFT OUT
    // otherwise. It says which season the money's record belongs to on this plot; it never gives the plot a part of the money.
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    Guid? CropCycleId = null);
