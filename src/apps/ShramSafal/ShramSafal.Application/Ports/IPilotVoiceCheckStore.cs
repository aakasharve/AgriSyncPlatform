// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18)
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18). The team's voice checks,
/// <c>ssf.pilot_voice_checks</c>: append-only (the app role reads and adds, never changes or removes). No farm and no person is in
/// a row, so nothing here reads across farms.
/// </summary>
public interface IPilotVoiceCheckStore
{
    Task<PilotVoiceCheck?> FindAsync(Guid checkId, CancellationToken ct);

    /// <summary>True when a later row already corrects <paramref name="checkId"/>.</summary>
    Task<bool> IsReplacedAsync(Guid checkId, CancellationToken ct);

    /// <summary>Adds the row; false only when another row corrected the same row first (the history never forks).</summary>
    Task<bool> TryAddAsync(PilotVoiceCheck check, CancellationToken ct);

    /// <summary>Every row, corrected ones included, in the order they were entered.</summary>
    Task<IReadOnlyList<PilotVoiceCheck>> ListAsync(CancellationToken ct);
}
