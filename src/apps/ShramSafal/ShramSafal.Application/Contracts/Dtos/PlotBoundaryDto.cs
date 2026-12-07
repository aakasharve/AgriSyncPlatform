// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1)
using ShramSafal.Domain.Farms;

namespace ShramSafal.Application.Contracts.Dtos;

/// <summary>A plot's active measured edge. Area and centre are the server's own figures; the source is the contract's word.</summary>
public sealed record PlotBoundaryDto(
    Guid Id,
    Guid FarmId,
    Guid PlotId,
    IReadOnlyList<PlotBoundaryPoint> Boundary,
    decimal AreaAcres,
    double CentreLat,
    double CentreLng,
    string Source,
    int Version,
    Guid CreatedByUserId,
    DateTime CreatedAtUtc)
{
    public static PlotBoundaryDto From(PlotBoundary boundary) => new(
        boundary.Id,
        (Guid)boundary.FarmId,
        boundary.PlotId,
        boundary.ReadPoints(),
        boundary.AreaAcres,
        boundary.CentreLat,
        boundary.CentreLng,
        PlotBoundarySourceNames.NameOf(boundary.Source),
        boundary.Version,
        (Guid)boundary.CreatedByUserId,
        boundary.CreatedAtUtc);
}
