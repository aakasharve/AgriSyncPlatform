using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.Ports;

/// <summary>What the audited cross-farm read found for a research event's farm and record.</summary>
public enum PilotFarmCheck
{
    Ok = 1,
    FarmMissing = 2,

    /// <summary>The named record does not exist on that farm.</summary>
    RecordNotOnFarm = 3,
}

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3). The research
/// events ledger, <c>ssf.pilot_research_events</c>: a staff record, append-only by GRANT (the app role reads and adds, never changes
/// or removes). The one change a row can ever take is the privacy exception, <see cref="RedactWordsAsync"/>, on the privileged
/// connection. Catches nothing except the one outcome <see cref="TryAddAsync"/> names.
/// </summary>
public interface IPilotResearchEventStore
{
    /// <summary>
    /// Whether the farm exists and, when <paramref name="recordId"/> is given, whether that saved record is on it. Read through the
    /// audited cross-farm factory (one <c>admin_cross_tenant</c> audit row naming <paramref name="adminUserId"/>), since a staff
    /// member holds no farm's own scope.
    /// </summary>
    Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct);

    Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct);

    /// <summary>True when a later row already names <paramref name="eventId"/> as the event it replaces.</summary>
    Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct);

    /// <summary>
    /// Adds and saves the event. False (nothing saved) only when another correction of the same event was saved first (the
    /// one-correction-per-event unique index); every other failure escapes.
    /// </summary>
    Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct);

    /// <summary>
    /// Every event (corrected and correcting rows alike) on these farms whose event date or work day is on or after
    /// <paramref name="fromDay"/>, oldest entry first.
    /// </summary>
    Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(
        IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct);

    /// <summary>
    /// The privacy exception (final audit 3, correction 6): removes the free words (<c>what_happened</c>, <c>follow_up</c>) of the
    /// event AND of every row of its correction chain, stamping <c>words_erased_at_utc</c>, on the privileged (migration-role)
    /// connection opened through the audited cross-farm factory, whose <c>admin_cross_tenant</c> row names the event and
    /// <paramref name="adminUserId"/>. Every closed answer stays. Null when no such event exists; otherwise the rows changed
    /// (0 when the words were already gone).
    /// </summary>
    Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct);
}
