// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17)
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17). The pilot farms' starting
/// profiles, <c>ssf.pilot_farm_profiles</c>: a staff record about farms, append-only by GRANT (the app role reads and adds, never
/// changes or removes). Rows are read by farm id only. Catches nothing except the one outcome <see cref="TryAddAsync"/> names.
/// </summary>
public interface IPilotFarmProfileStore
{
    /// <summary>The row with this id; null when there is none.</summary>
    Task<PilotFarmProfile?> FindAsync(Guid profileId, CancellationToken ct);

    /// <summary>Whether a later row already replaces the row with this id.</summary>
    Task<bool> IsReplacedAsync(Guid profileId, CancellationToken ct);

    /// <summary>Whether the farm has any profile row at all (a second first profile must be a correction instead).</summary>
    Task<bool> FarmHasProfileAsync(Guid farmId, CancellationToken ct);

    /// <summary>
    /// Adds and saves the row. False (nothing saved) only when a racing row was saved first: another first profile of the same farm,
    /// or another correction of the same row (each farm's history stays one line); every other failure escapes.
    /// </summary>
    Task<bool> TryAddAsync(PilotFarmProfile profile, CancellationToken ct);

    /// <summary>Every row of these farms (history included), oldest entry first; no row of any other farm.</summary>
    Task<IReadOnlyList<PilotFarmProfile>> ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct);
}
