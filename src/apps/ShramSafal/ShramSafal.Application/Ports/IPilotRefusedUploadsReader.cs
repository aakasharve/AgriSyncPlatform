// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T8, D-154)
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;

namespace ShramSafal.Application.Ports;

/// <summary>
/// Hands over the raw rows "refused uploads per farm" is counted from (<see cref="PilotRefusedUploads"/>). Every rule lives
/// there; the reader decides nothing.
/// <list type="number">
/// <item>The refused items the server itself wrote: every entry of <c>props.rejectedItems</c> on the
/// <c>sync.mutation_rejected</c> rows of <c>analytics.events</c> (no actor, role <c>system</c>: the client ingest route can
/// never write that pair) in the window, on the analytics connection. Ids and codes only (client request id, farm, code),
/// with the row's person (<c>props.personId</c>) and time.</item>
/// <item>Which of those client request ids were accepted: <c>ssf.sync_mutations.client_request_id</c> rows processed before
/// the counting instant, on the scoped context as the app login (the table has no farm column and no row-level
/// security).</item>
/// <item>A database refusal of either read is not a zero: the answer carries <see cref="PilotRefusedRows.NotReadableReason"/>
/// and no rows, so the box says why it is blank.</item>
/// </list>
/// </summary>
public interface IPilotRefusedUploadsReader
{
    Task<PilotRefusedRows> ReadAsync(DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default);
}

/// <summary>
/// The refused items in the window and the client request ids among them that were accepted. When
/// <see cref="NotReadableReason"/> is set both lists are empty and say nothing.
/// </summary>
public sealed record PilotRefusedRows(
    IReadOnlyList<PilotRefusalRow> Refusals,
    IReadOnlySet<string> AcceptedRequestIds,
    string? NotReadableReason)
{
    public static PilotRefusedRows NotReadable(string reason) =>
        new(Array.Empty<PilotRefusalRow>(), new HashSet<string>(StringComparer.Ordinal), reason);
}

/// <summary>
/// One refused item: when the server refused it, the person who sent it (<c>props.personId</c>; null when the row names
/// nobody), and the item's client request id, farm and code (each null when the server did not keep it).
/// </summary>
public sealed record PilotRefusalRow(
    DateTime RefusedAtUtc, Guid? PersonId, string? ClientRequestId, Guid? FarmId, string? Code);
