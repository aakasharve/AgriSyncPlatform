using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Planning;

namespace ShramSafal.Domain.Schedules;

public sealed class ScheduleSubscription : Entity<Guid>
{
    private ScheduleSubscription() : base(Guid.Empty) { } // EF Core

    private ScheduleSubscription(
        Guid id,
        FarmId farmId,
        Guid plotId,
        Guid cropCycleId,
        string cropKey,
        ScheduleTemplateId templateId,
        string scheduleVersionTag,
        DateTime adoptedAtUtc,
        DateOnly? referenceDate,
        ScheduleOrigin? origin,
        ScheduleCheckState? checkStateAtAdopt,
        short? slot)
        : base(id)
    {
        FarmId = farmId;
        PlotId = plotId;
        CropCycleId = cropCycleId;
        CropKey = cropKey;
        ScheduleTemplateId = templateId;
        ScheduleVersionTag = scheduleVersionTag;
        AdoptedAtUtc = adoptedAtUtc;
        ReferenceDate = referenceDate;
        Origin = origin;
        CheckStateAtAdopt = checkStateAtAdopt;
        Slot = slot;
        State = ScheduleSubscriptionState.Active;
    }

    public ScheduleSubscriptionId SubscriptionId => new(Id);
    public FarmId FarmId { get; private set; }
    public Guid PlotId { get; private set; }
    public Guid CropCycleId { get; private set; }
    public string CropKey { get; private set; } = string.Empty;
    public ScheduleTemplateId ScheduleTemplateId { get; private set; }
    public string ScheduleVersionTag { get; private set; } = string.Empty;
    public DateTime AdoptedAtUtc { get; private set; }
    public ScheduleSubscriptionState State { get; private set; }
    public ScheduleSubscriptionId? MigratedFromSubscriptionId { get; private set; }
    public ScheduleSubscriptionId? MigratedToSubscriptionId { get; private set; }
    public ScheduleMigrationReason? MigrationReason { get; private set; }
    public DateTime? StateChangedAtUtc { get; private set; }

    /// <summary>
    /// spec: plr-d10 lane L8b-1 — the plot's day 0 the farmer set in "शेड्यूल बदला" (a pruning or planting day), from which
    /// the schedule's days count. <c>null</c> = the crop cycle's own start date (every subscription made before this lane,
    /// and every phone that does not send one: P11).
    /// </summary>
    public DateOnly? ReferenceDate { get; private set; }

    /// <summary>
    /// spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec) - did the farmer NAME <see cref="ReferenceDate"/>? <c>false</c> = a door
    /// carried it here: a switch that names none, a new version of his own schedule, an added schedule given the very day 0 the
    /// main one already counts, or the phone's one-time carry-over upload. <c>null</c> = there is no day 0, or the row was made
    /// before this and its day 0 counts as named.
    /// </summary>
    public bool? DayZeroIsStatement { get; private set; }

    /// <summary>Is this following's day 0 something the farmer said, which may be read back onto earlier days (<see cref="ScheduleOnDay"/>)?</summary>
    public bool StatesItsDayZero => ReferenceDate is not null && DayZeroIsStatement != false;

    /// <summary>
    /// spec: plr-d10 lane L8b-1F (R5) - whose schedule this is. <c>null</c> = chosen before this lane; read as
    /// <see cref="ScheduleOrigin.Outside"/> (L8b-3 backfills it, so no row has none once that migration has run).
    /// </summary>
    public ScheduleOrigin? Origin { get; private set; }

    /// <summary>
    /// spec: plr-d10 lane L8b-1F (R7) - what ShramSafal's check said when this was chosen: <see cref="ScheduleCheckState.Checked"/> or
    /// <see cref="ScheduleCheckState.NotChecked"/> (a sample, or a choice carried over from a phone). <c>null</c> = chosen before
    /// this lane. A later withdrawal never changes it (R8): the live state is read from the schedule.
    /// </summary>
    public ScheduleCheckState? CheckStateAtAdopt { get; private set; }

    /// <summary>
    /// spec: plr-d10 lane L8b-3 (founder D-74, "3 + 1") - the place this schedule holds on its plot-season: 0 = his own, 1..3 = an
    /// outside schedule (<see cref="ScheduleSlots"/>). <c>null</c> = made by a binary that sets none (a row chosen before this lane
    /// that is not Active any more, or one the deployed 1.0.17 server wrote); the pick reads it after every row that has a place.
    /// The database holds the places of Active rows unique; the place stays on a row that is no longer Active.
    /// </summary>
    public short? Slot { get; private set; }

    /// <summary>How old a stated decision time may be and still be believed: older than this, the server's own time counts (F004).</summary>
    public const int MaxDecisionAgeDays = 90;

    /// <summary>
    /// spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec, R006) - when the farmer DECIDED to take this up, as his phone stated it,
    /// kept only when not after the server's own time of taking it in and not more than <see cref="MaxDecisionAgeDays"/> days before
    /// it. <see cref="AdoptedAtUtc"/> stays the server's time (the pull reads it). <c>null</c> = not stated or not believed (and every
    /// row made before this, and every door that sends none): the server's time counts.
    /// </summary>
    public DateTime? AdoptionDecidedAtUtc { get; private set; }

    /// <summary>
    /// The same for leaving or switching it (<see cref="StateChangedAtUtc"/> stays the server's time): kept under the same two bounds,
    /// and only when not before it was taken up. <c>null</c> = not stated or not believed, or the row is still Active.
    /// </summary>
    public DateTime? StateDecidedAtUtc { get; private set; }

    public static ScheduleSubscription Adopt(
        Guid id,
        FarmId farmId,
        Guid plotId,
        Guid cropCycleId,
        string cropKey,
        ScheduleTemplateId templateId,
        string scheduleVersionTag,
        DateTime adoptedAtUtc,
        DateOnly? referenceDate = null,
        ScheduleOrigin? origin = null,
        ScheduleCheckState? checkStateAtAdopt = null,
        short? slot = null,
        DateTime? decidedAtUtc = null,
        bool dayZeroCarried = false)
    {
        if (id == Guid.Empty)
        {
            throw new ArgumentException("Subscription id is required.", nameof(id));
        }

        if (farmId.IsEmpty)
        {
            throw new ArgumentException("FarmId is required.", nameof(farmId));
        }

        if (plotId == Guid.Empty)
        {
            throw new ArgumentException("PlotId is required.", nameof(plotId));
        }

        if (cropCycleId == Guid.Empty)
        {
            throw new ArgumentException("CropCycleId is required.", nameof(cropCycleId));
        }

        if (string.IsNullOrWhiteSpace(cropKey))
        {
            throw new ArgumentException("Crop key is required.", nameof(cropKey));
        }

        if (templateId.IsEmpty)
        {
            throw new ArgumentException("Template id is required.", nameof(templateId));
        }

        if (string.IsNullOrWhiteSpace(scheduleVersionTag))
        {
            throw new ArgumentException("Version tag is required.", nameof(scheduleVersionTag));
        }

        if (checkStateAtAdopt is not (null or ScheduleCheckState.Checked or ScheduleCheckState.NotChecked))
        {
            throw new ArgumentException("Only Checked or NotChecked can be recorded at adoption.", nameof(checkStateAtAdopt));
        }

        if (slot is { } place)
        {
            if (!ScheduleSlots.IsValid(place))
            {
                throw new ArgumentException("A place is 0 (his own) or 1 to 3 (outside).", nameof(slot));
            }

            // The database says the same (ck_sched_sub_slot_origin): his own schedule is place 0 and nothing else is.
            if (origin is null || (origin == ScheduleOrigin.Own) != (place == ScheduleSlots.OwnSlot))
            {
                throw new ArgumentException("Place 0 is for his own schedule only, and his own schedule holds place 0 only.", nameof(slot));
            }
        }

        return new ScheduleSubscription(
            id,
            farmId,
            plotId,
            cropCycleId,
            cropKey.Trim().ToLowerInvariant(),
            templateId,
            scheduleVersionTag.Trim(),
            adoptedAtUtc,
            referenceDate,
            origin,
            checkStateAtAdopt,
            slot)
        {
            AdoptionDecidedAtUtc = Believed(decidedAtUtc, adoptedAtUtc),
            DayZeroIsStatement = referenceDate is null ? null : !dayZeroCarried,
        };
    }

    /// <summary>
    /// The phone's stated time as UTC, when it is not after the server's own and not more than <see cref="MaxDecisionAgeDays"/> days
    /// before it; else <c>null</c>.
    /// </summary>
    private static DateTime? Believed(DateTime? stated, DateTime serverUtc)
    {
        if (stated is not { } value)
        {
            return null;
        }

        var utc = value.Kind switch
        {
            DateTimeKind.Utc => value,
            DateTimeKind.Local => value.ToUniversalTime(),
            _ => DateTime.SpecifyKind(value, DateTimeKind.Utc),
        };
        return utc <= serverUtc && utc >= serverUtc.AddDays(-MaxDecisionAgeDays) ? utc : null;
    }

    private DateTime? DecidedEnd(DateTime? stated, DateTime serverUtc) =>
        Believed(stated, serverUtc) is { } end && end >= (AdoptionDecidedAtUtc ?? AdoptedAtUtc) ? end : null;

    public void Migrate(
        ScheduleSubscriptionId newSubscriptionId,
        ScheduleMigrationReason reason,
        DateTime utcNow,
        DateTime? decidedAtUtc = null)
    {
        if (State != ScheduleSubscriptionState.Active)
        {
            throw new InvalidOperationException(
                $"Only an Active subscription can be migrated; current state is {State}.");
        }

        if (newSubscriptionId.IsEmpty)
        {
            throw new ArgumentException("New subscription id is required.", nameof(newSubscriptionId));
        }

        if (newSubscriptionId.Value == Id)
        {
            throw new InvalidOperationException("A subscription cannot migrate to itself.");
        }

        State = ScheduleSubscriptionState.Migrated;
        MigrationReason = reason;
        MigratedToSubscriptionId = newSubscriptionId;
        StateChangedAtUtc = utcNow;
        StateDecidedAtUtc = DecidedEnd(decidedAtUtc, utcNow);
    }

    public void Abandon(DateTime utcNow, DateTime? decidedAtUtc = null)
    {
        if (State != ScheduleSubscriptionState.Active)
        {
            throw new InvalidOperationException(
                $"Only an Active subscription can be abandoned; current state is {State}.");
        }

        State = ScheduleSubscriptionState.Abandoned;
        StateChangedAtUtc = utcNow;
        StateDecidedAtUtc = DecidedEnd(decidedAtUtc, utcNow);
    }

    public void Complete(DateTime utcNow)
    {
        if (State != ScheduleSubscriptionState.Active)
        {
            throw new InvalidOperationException(
                $"Only an Active subscription can be completed; current state is {State}.");
        }

        State = ScheduleSubscriptionState.Completed;
        StateChangedAtUtc = utcNow;
    }

    public void AttachMigratedFrom(ScheduleSubscriptionId previousId)
    {
        if (MigratedFromSubscriptionId is not null)
        {
            throw new InvalidOperationException("MigratedFromSubscriptionId is already set.");
        }

        if (previousId.IsEmpty)
        {
            throw new ArgumentException("Previous subscription id is required.", nameof(previousId));
        }

        MigratedFromSubscriptionId = previousId;
    }
}
