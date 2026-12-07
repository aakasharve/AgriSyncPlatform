// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1)
using System.Text.Json;
using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;

namespace ShramSafal.Domain.Farms;

/// <summary>
/// One measured edge of one plot. A plot has at most one ACTIVE row; measuring again archives it and writes the next
/// <see cref="Version"/>, so what was measured before is kept. The plot's own area is never changed from here.
/// </summary>
public sealed class PlotBoundary : Entity<Guid>
{
    private static readonly JsonSerializerOptions PointJson = new(JsonSerializerDefaults.Web);

    private PlotBoundary() : base(Guid.Empty) { } // EF Core

    private PlotBoundary(Guid id) : base(id) { }

    public FarmId FarmId { get; private set; }
    public OwnerAccountId OwnerAccountId { get; private set; }
    public Guid PlotId { get; private set; }

    /// <summary>The open ring: a JSON array of <see cref="PlotBoundaryPoint"/>.</summary>
    public string PointsJson { get; private set; } = string.Empty;

    public decimal AreaAcres { get; private set; }
    public double CentreLat { get; private set; }
    public double CentreLng { get; private set; }
    public PlotBoundarySource Source { get; private set; }
    public int Version { get; private set; }
    public bool IsActive { get; private set; }
    public UserId CreatedByUserId { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public DateTime? ArchivedAtUtc { get; private set; }

    public static PlotBoundary Create(
        Guid id,
        FarmId farmId,
        OwnerAccountId ownerAccountId,
        Guid plotId,
        PlotBoundaryMeasurement measurement,
        PlotBoundarySource source,
        int version,
        UserId createdByUserId,
        DateTime createdAtUtc)
    {
        ArgumentNullException.ThrowIfNull(measurement);
        if (id == Guid.Empty) throw new ArgumentException("Boundary id is required.", nameof(id));
        if (farmId.IsEmpty) throw new ArgumentException("FarmId is required.", nameof(farmId));
        if (ownerAccountId.IsEmpty) throw new ArgumentException("OwnerAccountId is required.", nameof(ownerAccountId));
        if (plotId == Guid.Empty) throw new ArgumentException("PlotId is required.", nameof(plotId));
        if (createdByUserId.IsEmpty) throw new ArgumentException("The measuring person is required.", nameof(createdByUserId));
        if (version <= 0) throw new ArgumentException("Boundary version must be positive.", nameof(version));

        return new PlotBoundary(id)
        {
            FarmId = farmId,
            OwnerAccountId = ownerAccountId,
            PlotId = plotId,
            PointsJson = JsonSerializer.Serialize(measurement.Ring, PointJson),
            AreaAcres = measurement.AreaAcres,
            CentreLat = measurement.CentreLat,
            CentreLng = measurement.CentreLng,
            Source = source,
            Version = version,
            IsActive = true,
            CreatedByUserId = createdByUserId,
            CreatedAtUtc = createdAtUtc
        };
    }

    public IReadOnlyList<PlotBoundaryPoint> ReadPoints() =>
        JsonSerializer.Deserialize<List<PlotBoundaryPoint>>(PointsJson, PointJson) ?? [];

    public void Archive(DateTime archivedAtUtc)
    {
        if (!IsActive) return;
        IsActive = false;
        ArchivedAtUtc = archivedAtUtc;
    }
}
