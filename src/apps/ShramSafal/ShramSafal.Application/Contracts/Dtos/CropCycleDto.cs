namespace ShramSafal.Application.Contracts.Dtos;

public sealed record CropCycleDto(
    Guid Id,
    Guid FarmId,
    Guid PlotId,
    string CropName,
    string Stage,
    DateOnly StartDate,
    DateOnly? EndDate,
    DateTime CreatedAtUtc,
    DateTime ModifiedAtUtc,
    // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - additive, last (P11): the day land preparation started (then
    // StartDate is that day) and the crop's day 1 told after it. Both null for an ordinary season, whose day 1 is StartDate.
    DateOnly? PreparationStartedOn = null,
    DateOnly? DayOneOn = null);
