// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1)
using ShramSafal.Domain.Farms;

namespace ShramSafal.Application.UseCases.Farms.SetPlotBoundary;

/// <summary>
/// Saves the measured edge of ONE plot of ONE farm. <see cref="Boundary"/> is the open ring as the phone sent it;
/// <see cref="Source"/> is the contract's word; <see cref="UseAsPlotArea"/> is the person's own choice to take the measured
/// area as the plot's area. No area is taken from the caller.
/// </summary>
public sealed record SetPlotBoundaryCommand(
    Guid FarmId,
    Guid PlotId,
    IReadOnlyList<PlotBoundaryPoint> Boundary,
    string Source,
    bool UseAsPlotArea,
    Guid ActorUserId,
    string? ClientCommandId = null,
    string ClientAppVersion = "unknown",
    string AuditDeviceId = "unknown",
    string AuditIpHash = "sha256:unknown");
