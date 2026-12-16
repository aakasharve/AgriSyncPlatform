using System.Diagnostics.CodeAnalysis;
using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Dfes;

namespace ShramSafal.Domain.Crops;

public sealed class CropCycle : Entity<Guid>
{
    /// <summary>
    /// spec: plr-d10-redesign-real-integration-2026-10-25 (I9 — X3). The stage a phone sends for a
    /// plot the farmer added without saying its stage (the server requires one). An explicit
    /// "nobody said", never a stage: it must not be read as a confirmed stage anywhere (P4).
    /// Mirrored by <c>UNSTATED_STAGE</c> in the mobile client's <c>registerNewPlotOnServer.ts</c>.
    /// </summary>
    public const string UnstatedStage = "unstated";

    /// <summary>True when <paramref name="stage"/> states nothing: blank, or <see cref="UnstatedStage"/>.</summary>
    public static bool IsUnstatedStage([NotNullWhen(false)] string? stage) =>
        string.IsNullOrWhiteSpace(stage) || string.Equals(stage.Trim(), UnstatedStage, StringComparison.OrdinalIgnoreCase);

    private CropCycle() : base(Guid.Empty) { } // EF Core

    private CropCycle(
        Guid id,
        FarmId farmId,
        Guid plotId,
        string cropName,
        string stage,
        DateOnly startDate,
        DateOnly? endDate,
        DateTime createdAtUtc,
        DateOnly? preparationStartedOn,
        DateOnly? dayOneOn)
        : base(id)
    {
        FarmId = farmId;
        PlotId = plotId;
        CropName = cropName;
        Stage = stage;
        StartDate = startDate;
        EndDate = endDate;
        CreatedAtUtc = createdAtUtc;
        ModifiedAtUtc = createdAtUtc;
        PreparationStartedOn = preparationStartedOn;
        DayOneOn = dayOneOn;
    }

    public FarmId FarmId { get; private set; }
    public Guid PlotId { get; private set; }
    public string CropName { get; private set; } = string.Empty;
    public string Stage { get; private set; } = string.Empty;
    /// <summary>
    /// The first day of this crop's season: the window that says which records, costs and moves belong to it. For an ordinary
    /// season it is day 1 (as it always was); for a season that began with land preparation (R16 L5) it is the preparation day.
    /// It never changes after creation - the phone's date containment and every window reader depend on that.
    /// </summary>
    public DateOnly StartDate { get; private set; }
    public DateOnly? EndDate { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public DateTime ModifiedAtUtc { get; private set; }

    /// <summary>
    /// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5, founder picture r16-prep) - the day land preparation for this crop
    /// started, as the farmer told it; null when he told no preparation time. When set it equals <see cref="StartDate"/>.
    /// </summary>
    public DateOnly? PreparationStartedOn { get; private set; }

    /// <summary>
    /// The crop's day 1 told after a preparation start (the planting, pruning or sowing day). Null while the plot is still in
    /// preparation; always null for a season with no preparation (its day 1 is <see cref="StartDate"/>). Recorded once.
    /// </summary>
    public DateOnly? DayOneOn { get; private set; }

    /// <summary>The crop's day 1 (day 0 of every count), or null while the land is still being made ready. Never invented (P4).</summary>
    public DateOnly? DayOne => PreparationStartedOn is null ? StartDate : DayOneOn;

    /// <summary>True while the season has a preparation start and no day 1 yet (तयारी): no day count, no schedule.</summary>
    public bool InPreparation => PreparationStartedOn is not null && DayOneOn is null;

    public static CropCycle Create(
        Guid id,
        FarmId farmId,
        Guid plotId,
        string cropName,
        string stage,
        DateOnly startDate,
        DateOnly? endDate,
        DateTime createdAtUtc,
        DateOnly? preparationStartedOn = null,
        DateOnly? dayOneOn = null)
    {
        if (string.IsNullOrWhiteSpace(cropName))
        {
            throw new ArgumentException("Crop name is required.", nameof(cropName));
        }

        if (string.IsNullOrWhiteSpace(stage))
        {
            throw new ArgumentException("Crop stage is required.", nameof(stage));
        }

        if (endDate is not null && endDate.Value < startDate)
        {
            throw new ArgumentException("End date cannot be before start date.", nameof(endDate));
        }

        // R16 L5 - the preparation day and a day 1 told with it. Only a new phone sends them; an ordinary season is unchanged.
        var farmToday = FarmLocalDay.From(createdAtUtc);
        if (dayOneOn is not null && preparationStartedOn is null)
        {
            throw new ArgumentException("Day 1 is told separately only after a preparation day.", nameof(dayOneOn));
        }

        if (preparationStartedOn is { } prep)
        {
            if (prep != startDate)
            {
                throw new ArgumentException("Preparation day must be the season's start date.", nameof(preparationStartedOn));
            }

            if (prep > farmToday)
            {
                throw new ArgumentException("Preparation day cannot be in the future.", nameof(preparationStartedOn));
            }
        }

        if (dayOneOn is { } one)
        {
            if (one < preparationStartedOn!.Value)
            {
                throw new ArgumentException("Day 1 cannot be before the preparation day.", nameof(dayOneOn));
            }

            if (one > farmToday)
            {
                throw new ArgumentException("Day 1 cannot be in the future.", nameof(dayOneOn));
            }

            if (endDate is not null && one > endDate.Value)
            {
                throw new ArgumentException("Day 1 cannot be after the season's end.", nameof(dayOneOn));
            }
        }

        return new CropCycle(
            id,
            farmId,
            plotId,
            cropName.Trim(),
            stage.Trim(),
            startDate,
            endDate,
            createdAtUtc,
            preparationStartedOn,
            dayOneOn);
    }

    /// <summary>
    /// R16 L5 - "लागवड झाली? दिवस १ निवडा": records the crop's day 1 on a season that began with preparation. Once: the same day
    /// again changes nothing (a sync retry); another day after one is recorded is refused (a change of day 1 is a correction, P3).
    /// <see cref="StartDate"/> never moves, so every record already placed in the season stays in it.
    /// </summary>
    public DayOneOutcome RecordDayOne(DateOnly dayOne, DateTime nowUtc)
    {
        if (PreparationStartedOn is not { } prep)
        {
            return DayOneOutcome.NoPreparation;
        }

        if (DayOneOn is { } recorded)
        {
            return recorded == dayOne ? DayOneOutcome.AlreadyThisDay : DayOneOutcome.AlreadyRecorded;
        }

        if (dayOne < prep)
        {
            return DayOneOutcome.BeforePreparation;
        }

        if (dayOne > FarmLocalDay.From(nowUtc))
        {
            return DayOneOutcome.AfterToday;
        }

        if (EndDate is not null && dayOne > EndDate.Value)
        {
            return DayOneOutcome.AfterSeasonEnd;
        }

        DayOneOn = dayOne;
        ModifiedAtUtc = nowUtc;
        return DayOneOutcome.Recorded;
    }
}

/// <summary>What <see cref="CropCycle.RecordDayOne"/> did.</summary>
public enum DayOneOutcome
{
    Recorded,
    AlreadyThisDay,
    AlreadyRecorded,
    NoPreparation,
    BeforePreparation,
    AfterToday,
    AfterSeasonEnd,
}
