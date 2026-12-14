// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15)
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15). The Today items' owners and
/// outcomes, <c>ssf.pilot_actions</c>: a staff record, append-only by GRANT (the app role reads and adds, never changes or removes).
/// Catches nothing except the one outcome <see cref="TryAddAsync"/> names.
/// </summary>
public interface IPilotActionStore
{
    /// <summary>
    /// Whether the farm exists, read through the audited cross-farm factory (one <c>admin_cross_tenant</c> audit row naming
    /// <paramref name="adminUserId"/>), since a staff member holds no farm's own scope.
    /// </summary>
    Task<bool> FarmExistsAsync(Guid farmId, Guid adminUserId, CancellationToken ct);

    /// <summary>The newest row of the item (the one no other row follows); null when nobody has taken it yet.</summary>
    Task<PilotAction?> LatestForItemAsync(string itemKey, CancellationToken ct);

    /// <summary>
    /// Adds and saves the row. False (nothing saved) only when another row of the same item was saved first (one first row per
    /// item, one follower per row); every other failure escapes.
    /// </summary>
    Task<bool> TryAddAsync(PilotAction action, CancellationToken ct);

    /// <summary>Every row, oldest entry first (a staff list: tens of rows in the pilot).</summary>
    Task<IReadOnlyList<PilotAction>> ListAsync(CancellationToken ct);
}
