// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T8, D-154)
using System.Text.RegularExpressions;

namespace AgriSync.BuildingBlocks.Analytics;

/// <summary>
/// One work item an otherwise-successful response refused, as the endpoint stamps it on
/// <see cref="RequestObservabilityKeys.RejectedWorkItemList"/> and the request middleware writes it into the
/// <c>sync.mutation_rejected</c> row (<c>props.rejectedItems</c>). It lets the control room say WHICH farm's upload was
/// refused and whether it was accepted later (a later <c>ssf.sync_mutations.client_request_id</c> that matches).
///
/// <para>
/// <b>Ids and codes only.</b> <c>analytics.events</c> is append-only, so nothing written here can be scrubbed later. The
/// client request id is chosen by the phone, so it is kept only when it is id-shaped (<see cref="SafeId"/>); the code
/// only when it is code-shaped. A value that was not kept is null, which the props builder writes as an ABSENT key,
/// never a placeholder (P4).
/// </para>
/// </summary>
/// <param name="ClientRequestId">The phone's id of the refused change; null when absent or not id-shaped.</param>
/// <param name="FarmId">The farm the change's payload names (<c>farmId</c>); null when it names none.</param>
/// <param name="Code">The refusal's error code from the catalogue; null when absent or not code-shaped.</param>
public sealed record RejectedWorkItem(string? ClientRequestId, Guid? FarmId, string? Code)
{
    /// <summary>
    /// The most items one request records. <c>POST /sync/push</c> refuses a batch of more than 200 changes whole
    /// (<c>PushSyncBatchHandler.MaxMutationsPerBatch</c>), so every refused change of an accepted batch fits.
    /// </summary>
    public const int MaxPerRequest = 200;

    /// <summary>The longest id kept: <c>ssf.sync_mutations.client_request_id</c> is <c>varchar(150)</c>.</summary>
    public const int MaxIdLength = 150;

    private static readonly Regex IdShape = new(
        "^[A-Za-z0-9._:-]{1,150}$",
        RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    /// <summary>
    /// The value when it is id- or code-shaped (letters, digits, <c>. _ : -</c>, 1 to 150 characters, trimmed); null
    /// otherwise. Free text never passes.
    /// </summary>
    public static string? SafeId(string? raw)
    {
        if (raw is null)
        {
            return null;
        }

        var trimmed = raw.Trim();
        return trimmed.Length is > 0 and <= MaxIdLength && IdShape.IsMatch(trimmed) ? trimmed : null;
    }
}
