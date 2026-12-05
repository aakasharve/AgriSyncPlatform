// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205)
namespace ShramSafal.Application.Contracts.Dtos;

/// <summary>
/// One plot's own context of a record over several plots, as the phone receives it (<see cref="DailyLogDto.PlotEntries"/>). Every
/// part but the plot may be <c>null</c>: the server does not know it, or this reader is not told it, and nothing stands in for it
/// (doctrine P4). It carries no quantity, labour or money: those exist once, on the record, and no plot has a part of its own (P7).
/// </summary>
/// <param name="PlotId">The plot (one of the record's).</param>
/// <param name="CropCycleId">The one crop season of that plot covering the record's day; null when none, or two.</param>
/// <param name="CropName">That season's crop.</param>
/// <param name="DayZeroDate">The plot's day 0 as it counts for the record's day; null when that cannot be said.</param>
/// <param name="DayZeroSource"><c>schedule</c> (the own date of the schedule followed that day, and nothing else),
/// <c>stated-later</c> (a date the farmer named after the record's day) or <c>crop-cycle-start</c> (a schedule covered the day and holds
/// no date).</param>
/// <param name="ScheduleTemplateId">The schedule followed on the record's day, which the stage was read from; null when none covered
/// that day, even where the day is counted.</param>
/// <param name="DayOfSeason">The record's day minus day 0 (day 0 is 0); null before day 0 or when unknown.</param>
/// <param name="StageName">The stage that day was in, as the schedule names it.</param>
/// <param name="ScheduleChecks">Verdicts on this plot, matched to lines by task id; a line without one is unknown. null = never
/// checked (no season, or nobody saved the record while the plot had it) or not told to this reader; [] = none to list, which does not
/// by itself mean the record has no line.</param>
/// <param name="DerivedAtUtc">When the server worked this out.</param>
public sealed record DailyLogPlotEntryDto(
    Guid PlotId,
    Guid? CropCycleId,
    string? CropName,
    DateOnly? DayZeroDate,
    string? DayZeroSource,
    Guid? ScheduleTemplateId,
    int? DayOfSeason,
    string? StageName,
    IReadOnlyList<PlotScheduleCheckDto>? ScheduleChecks,
    DateTime DerivedAtUtc);

/// <summary>One work line's schedule verdict on one plot: the same words a one-plot record's line is stamped with.</summary>
/// <param name="TaskId">The line (one of the record's <see cref="DailyLogDto.Tasks"/>).</param>
/// <param name="Outcome"><c>Unscheduled</c>, <c>OnTime</c>, <c>Early</c> or <c>Late</c>.</param>
/// <param name="ScheduleSubscriptionId">The followed schedule it matched, if any.</param>
/// <param name="PrescribedTaskId">The planned step it matched, if any.</param>
/// <param name="DeltaDays">Days after (positive) or before the planned day, if matched.</param>
public sealed record PlotScheduleCheckDto(
    Guid TaskId, string Outcome, Guid? ScheduleSubscriptionId, Guid? PrescribedTaskId, int? DeltaDays);
