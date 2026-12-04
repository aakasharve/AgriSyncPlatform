using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;

namespace ShramSafal.Domain.Finance;

public sealed class DayLedger : Entity<Guid>
{
    private readonly List<DayLedgerAllocation> _allocations = [];

    private DayLedger() : base(Guid.Empty) { } // EF Core

    private DayLedger(
        Guid id,
        FarmId farmId,
        Guid sourceCostEntryId,
        DateOnly ledgerDate,
        string allocationBasis,
        UserId createdByUserId,
        DateTime createdAtUtc,
        IEnumerable<DayLedgerAllocation> allocations)
        : base(id)
    {
        FarmId = farmId;
        SourceCostEntryId = sourceCostEntryId;
        LedgerDate = ledgerDate;
        AllocationBasis = allocationBasis;
        CreatedByUserId = createdByUserId;
        CreatedAtUtc = createdAtUtc;
        ModifiedAtUtc = createdAtUtc;
        _allocations.AddRange(allocations);
    }

    public FarmId FarmId { get; private set; }
    public Guid SourceCostEntryId { get; private set; }
    public DateOnly LedgerDate { get; private set; }
    public string AllocationBasis { get; private set; } = string.Empty;
    public UserId CreatedByUserId { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public DateTime ModifiedAtUtc { get; private set; }

    /// <summary>EVERY share line this row has held. What the split says now is <see cref="CurrentAllocations"/>; never sum this.</summary>
    public IReadOnlyCollection<DayLedgerAllocation> Allocations => _allocations.AsReadOnly();

    /// <summary>
    /// spec: D-39 / P3 - the share lines of the split as it is stated NOW. A split stated again (<see cref="SplitAgain"/>) adds a new set of
    /// lines, each stamped with the row's new <see cref="ModifiedAtUtc"/>; the earlier sets stay on the row as history and count nowhere.
    /// A row never split again: all its lines (whatever their own stamps).
    /// </summary>
    public IReadOnlyList<DayLedgerAllocation> CurrentAllocations()
    {
        if (ModifiedAtUtc > CreatedAtUtc)
        {
            var newest = _allocations.Where(a => a.AllocatedAtUtc == ModifiedAtUtc).ToList();
            if (newest.Count > 0)
            {
                return newest;
            }
        }

        return _allocations.AsReadOnly();
    }

    /// <summary>The mark <see cref="AllocationBasis"/> carries once <see cref="LeaveBehindForMove"/> has retired the current lines.</summary>
    private const string MovedAwayMark = "moved:";

    /// <summary>
    /// spec: D-39 / P4, P7 - does the split still state shares of what the bill says now? Shares that add up to any other sum count nowhere
    /// (the money is split-pending again); no share of the new sum is invented from them. Nor do shares the bill has moved away from.
    /// </summary>
    public bool StandsFor(decimal billAmount) =>
        billAmount > 0m
        && !AllocationBasis.StartsWith(MovedAwayMark, StringComparison.Ordinal)
        && CurrentAllocations().Sum(a => a.AllocatedAmount) == decimal.Round(billAmount, 2, MidpointRounding.AwayFromZero);

    /// <summary>
    /// spec: D-39 / P3, P7 - the bill's record moved (other plots, or another day) while this split counted nowhere. Its shares were stated
    /// about the place the record left: they never stand again, not even if the bill returns to their sum. The lines are kept and the row
    /// follows the bill's day. <see cref="ModifiedAtUtc"/> marks the newest set of lines (<see cref="CurrentAllocations"/>) and stays;
    /// the next <see cref="SplitAgain"/> states a split that can stand again.
    /// </summary>
    public void LeaveBehindForMove(DateOnly billDate)
    {
        if (!AllocationBasis.StartsWith(MovedAwayMark, StringComparison.Ordinal))
        {
            AllocationBasis = MovedAwayMark + AllocationBasis;
        }

        LedgerDate = billDate;
    }

    /// <summary>The stamp of a new set of lines: whole microseconds (all the database keeps), always later than the last change.</summary>
    public DateTime NextSplitStamp(DateTime nowUtc)
    {
        var whole = nowUtc.AddTicks(-(nowUtc.Ticks % TimeSpan.TicksPerMicrosecond));
        return whole > ModifiedAtUtc ? whole : ModifiedAtUtc.AddTicks(TimeSpan.TicksPerMicrosecond);
    }

    /// <summary>
    /// spec: D-39 / P3 - the bill's split stated again, after the bill left the earlier one behind. The new lines are added beside the old
    /// ones, which are kept. One bill has one ledger row; who first split it and when stay as they were (the audit row names this one).
    /// </summary>
    public void SplitAgain(
        string allocationBasis, IReadOnlyCollection<DayLedgerAllocation> allocations, DateOnly billDate, DateTime splitAtUtc)
    {
        ArgumentNullException.ThrowIfNull(allocations);

        if (string.IsNullOrWhiteSpace(allocationBasis))
        {
            throw new ArgumentException("Allocation basis is required.", nameof(allocationBasis));
        }

        if (allocations.Count == 0 || allocations.Any(a => a.AllocatedAmount <= 0))
        {
            throw new ArgumentException("At least one allocation, each greater than zero, is required.", nameof(allocations));
        }

        if (splitAtUtc <= ModifiedAtUtc || allocations.Any(a => a.AllocatedAtUtc != splitAtUtc))
        {
            throw new ArgumentException("A new split's lines carry one stamp, later than the last change.", nameof(splitAtUtc));
        }

        _allocations.AddRange(allocations);
        AllocationBasis = allocationBasis.Trim();
        LedgerDate = billDate;
        ModifiedAtUtc = splitAtUtc;
    }

    public static DayLedger Create(
        Guid id,
        FarmId farmId,
        Guid sourceCostEntryId,
        DateOnly ledgerDate,
        string allocationBasis,
        UserId createdByUserId,
        IReadOnlyCollection<DayLedgerAllocation> allocations,
        DateTime createdAtUtc)
    {
        if (sourceCostEntryId == Guid.Empty)
        {
            throw new ArgumentException("Source cost entry id is required.", nameof(sourceCostEntryId));
        }

        if (string.IsNullOrWhiteSpace(allocationBasis))
        {
            throw new ArgumentException("Allocation basis is required.", nameof(allocationBasis));
        }

        if (allocations.Count == 0)
        {
            throw new ArgumentException("At least one allocation is required.", nameof(allocations));
        }

        var normalizedAllocations = allocations
            .Where(x => x.AllocatedAmount > 0)
            .ToList();

        if (normalizedAllocations.Count != allocations.Count)
        {
            throw new ArgumentException("Allocation amount must be greater than zero.", nameof(allocations));
        }

        return new DayLedger(
            id,
            farmId,
            sourceCostEntryId,
            ledgerDate,
            allocationBasis.Trim(),
            createdByUserId,
            createdAtUtc,
            normalizedAllocations);
    }
}
