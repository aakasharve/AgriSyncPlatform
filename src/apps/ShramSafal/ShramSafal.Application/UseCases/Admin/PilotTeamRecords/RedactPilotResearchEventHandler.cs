// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3, correction 6)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

public sealed record RedactPilotResearchEventCommand(Guid ActorUserId, Guid EventId);

/// <summary>How many rows of the event's correction chain lost their words (0 when they were already gone).</summary>
public sealed record RedactPilotResearchEventResult(Guid EventId, int RowsRedacted);

/// <summary>
/// The privacy exception of the research events ledger (final audit 3, correction 6: ordinary corrections keep history, but an
/// AUTHORISED deletion or anonymisation must be possible when the retention or privacy policy requires it). It follows the repo's
/// one pattern for rewriting an append-only row, the erasure worker's word scrubs: the app role is never given UPDATE; the change
/// runs on the privileged (migration-role) connection, touches ONLY the two free-word columns (and stamps when), proves itself,
/// and leaves an audit row. Here the audit row is the cross-farm factory's own <c>admin_cross_tenant</c> row, which names the
/// event and the founder. The whole correction chain is redacted, since a corrected row holds the same words. The route is the
/// founder's alone (the endpoint's gate).
/// </summary>
public sealed class RedactPilotResearchEventHandler(IPilotResearchEventStore store, IClock clock)
{
    public const string EventNotFound = "pilot.event_not_found";

    public async Task<Result<RedactPilotResearchEventResult>> HandleAsync(
        RedactPilotResearchEventCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        var changed = await store.RedactWordsAsync(command.EventId, command.ActorUserId, clock.UtcNow, ct);
        return changed is { } rows
            ? Result.Success(new RedactPilotResearchEventResult(command.EventId, rows))
            : Result.Failure<RedactPilotResearchEventResult>(Error.NotFound(EventNotFound, "No research event has this id."));
    }
}
