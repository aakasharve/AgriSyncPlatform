// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19)
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19). The pilot's change log,
/// <c>ssf.pilot_changes</c>: a staff record with no farm and no person in it, append-only by GRANT (the app role reads and adds,
/// never changes or removes). Catches nothing except the one outcome <see cref="TryAddAsync"/> names.
/// </summary>
public interface IPilotChangeStore
{
    /// <summary>The row with this id; null when there is none.</summary>
    Task<PilotChange?> FindAsync(Guid changeId, CancellationToken ct);

    /// <summary>Whether a later row already replaces the row with this id.</summary>
    Task<bool> IsReplacedAsync(Guid changeId, CancellationToken ct);

    /// <summary>
    /// Adds and saves the row. False (nothing saved) only when another row replacing the same row was saved first (one correction
    /// per row); every other failure escapes.
    /// </summary>
    Task<bool> TryAddAsync(PilotChange change, CancellationToken ct);

    /// <summary>Every row, oldest entry first (a staff list: a few rows a week).</summary>
    Task<IReadOnlyList<PilotChange>> ListAsync(CancellationToken ct);
}
