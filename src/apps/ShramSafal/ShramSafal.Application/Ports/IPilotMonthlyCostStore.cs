// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13)
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13). The team's monthly pilot
/// costs, <c>ssf.pilot_monthly_costs</c>: a staff record with no farm and no person in it, append-only by GRANT (the app role reads
/// and adds, never changes or removes). Catches nothing except the one outcome <see cref="TryAddAsync"/> names.
/// </summary>
public interface IPilotMonthlyCostStore
{
    /// <summary>The row with this id; null when there is none.</summary>
    Task<PilotMonthlyCost?> FindAsync(Guid costId, CancellationToken ct);

    /// <summary>Whether a later row already replaces the row with this id.</summary>
    Task<bool> IsReplacedAsync(Guid costId, CancellationToken ct);

    /// <summary>
    /// Adds and saves the row. False (nothing saved) only when another row replacing the same row was saved first (one correction
    /// per row); every other failure escapes.
    /// </summary>
    Task<bool> TryAddAsync(PilotMonthlyCost cost, CancellationToken ct);

    /// <summary>Every row, oldest entry first (a staff list: a few rows a month).</summary>
    Task<IReadOnlyList<PilotMonthlyCost>> ListAsync(CancellationToken ct);
}
