// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13)
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;

namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T13). The plots of the pilot farms, for tile 12's acres: each farm read
/// under its OWN row-level security scope (the owner's), never a cross-farm read. Only the farm, the plot and its area: no name.
/// </summary>
public interface IPilotPlotsReader
{
    /// <summary>
    /// The plots of <paramref name="farms"/> made before <paramref name="countedAtUtc"/>. A farm whose plots the database would not
    /// give is named in <see cref="PilotPlotRows.FarmsNotReadable"/>, never read as a farm with no plots.
    /// </summary>
    Task<PilotPlotRows> ReadAsync(IReadOnlyList<PilotFarm> farms, DateTime countedAtUtc, CancellationToken ct = default);
}

/// <summary>The pilot farms' plots, and the farms whose plots could not be read.</summary>
public sealed record PilotPlotRows(IReadOnlyList<PilotPlotRow> Plots, IReadOnlySet<Guid> FarmsNotReadable);

/// <summary>One plot: its farm, its id and its area in acres as stored (<c>ssf.plots.area_in_acres</c>).</summary>
public sealed record PilotPlotRow(Guid FarmId, Guid PlotId, decimal AreaInAcres);
