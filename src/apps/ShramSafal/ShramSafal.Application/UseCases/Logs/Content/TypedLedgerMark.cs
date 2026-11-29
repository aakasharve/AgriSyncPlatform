using System.Text.Json;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Logs.Content;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 2, review H3; doctrine P1) — THE REPAIR PATH for the typed
/// rows of a record with stored content.
///
/// <para>The typed rows are derived from the stored content in an isolated, best-effort step (Phase 2). When that step fails, the
/// record and its content are already saved and the caller is answered "saved", so nothing would ever run it again. So every
/// successful derivation leaves a MARK naming the content version it derived (<see cref="DerivedAction"/>, an insert-only audit
/// row staged inside the isolated step, so it exists only if the rows do), and a failed one leaves <see cref="FailedAction"/>.
/// A version with no <see cref="DerivedAction"/> mark is OWED, and the next time the same document arrives for the record
/// (a resend, or any no-change save) the derivation is run again. A later revision re-derives everything in any case.</para>
/// </summary>
public static class TypedLedgerMark
{
    public const string DerivedAction = "TypedLedgerDerived";
    public const string FailedAction = "TypedLedgerDerivationFailed";

    /// <summary>The repair sweep stopped retrying this version (too many failures, or too old). Written once; it is why the sweep never lists the record again.</summary>
    public const string GaveUpAction = "TypedLedgerRepairGaveUp";

    /// <summary>How many failed marks one content version may collect before it is no longer retried.</summary>
    public const int MaxAttempts = 3;

    /// <summary>The first app version that sends its own content document with a save.</summary>
    private static readonly Version FirstContentVersion = new(1, 0, 18);

    /// <summary>The mark for the record's CURRENT content version.</summary>
    public static AuditEvent Derived(
        DailyLog log, Guid actorUserId, string? actorRole, string? clientCommandId, string appVersion, string deviceId, string ipHash) =>
        Mark(DerivedAction, log, actorUserId, actorRole, clientCommandId, appVersion, deviceId, ipHash, failure: null);

    /// <summary>The mark that the derivation of the record's current version FAILED (it is owed).</summary>
    public static AuditEvent Failed(
        DailyLog log, Guid actorUserId, string? actorRole, string? clientCommandId, string appVersion, string deviceId, string ipHash,
        Exception failure) =>
        Mark(FailedAction, log, actorUserId, actorRole, clientCommandId, appVersion, deviceId, ipHash, failure.GetType().Name);

    /// <summary>The mark that the sweep gave up on the record's current version, and why (<c>attempts</c> or <c>look_back</c>).</summary>
    public static AuditEvent GaveUp(
        DailyLog log, Guid actorUserId, string? actorRole, string? clientCommandId, string appVersion, string deviceId, string ipHash,
        string reason) =>
        Mark(GaveUpAction, log, actorUserId, actorRole, clientCommandId, appVersion, deviceId, ipHash, reason);

    /// <summary>Has the sweep already given up on the record's CURRENT content version (and said so)?</summary>
    public static bool HasGivenUp(DailyLog log, IEnumerable<AuditEvent> auditRowsOfTheRecord)
    {
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(auditRowsOfTheRecord);
        return auditRowsOfTheRecord.Any(a => a.Action == GaveUpAction && VersionOf(a) == log.ContentVersion);
    }

    /// <summary>Are the typed rows of the record's current content version still owed, given the record's audit rows?</summary>
    public static bool IsOwed(DailyLog log, IEnumerable<AuditEvent> auditRowsOfTheRecord)
    {
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(auditRowsOfTheRecord);
        return !auditRowsOfTheRecord.Any(a => a.Action == DerivedAction && VersionOf(a) == log.ContentVersion);
    }

    /// <summary>How many times the derivation of the record's CURRENT content version has failed.</summary>
    public static int FailedAttempts(DailyLog log, IEnumerable<AuditEvent> auditRowsOfTheRecord)
    {
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(auditRowsOfTheRecord);
        return auditRowsOfTheRecord.Count(a => a.Action == FailedAction && VersionOf(a) == log.ContentVersion);
    }

    /// <summary>The content version a mark's payload names; null when it cannot be read.</summary>
    public static int? ContentVersionOf(string markPayload)
    {
        try
        {
            using var payload = JsonDocument.Parse(markPayload);
            return payload.RootElement.ValueKind == JsonValueKind.Object
                && payload.RootElement.TryGetProperty("contentVersion", out var version)
                && version.TryGetInt32(out var number)
                    ? number
                    : null;
        }
        catch (JsonException)
        {
            // A mark whose payload cannot be read marks nothing: the version stays owed. The trace says so.
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("typed_ledger.mark_unreadable"));
            return null;
        }
    }

    /// <summary>
    /// Lane L2 (review M4) — was this record made WITH its own content document (a phone's <c>create</c>, or an older phone's
    /// typed draft stored as its content)? False for a record with no stored document, and for one whose FIRST stored document
    /// is a revision: that record was made without one, and all its documents are rebuilds.
    /// </summary>
    public static bool MadeWithItsOwnDocument(IReadOnlyList<DailyLogContent> storedVersionsOldestFirst) =>
        storedVersionsOldestFirst.Count > 0 && storedVersionsOldestFirst[0].Origin != DailyLogContent.OriginRevision;

    /// <summary>Does this app version send a content document (1.0.18 and later)? An unreadable version says no.</summary>
    public static bool AppSendsContent(string? clientAppVersion) =>
        Version.TryParse(clientAppVersion?.Trim().Split('-', '+')[0], out var version) && version >= FirstContentVersion;

    private static AuditEvent Mark(
        string action, DailyLog log, Guid actorUserId, string? actorRole, string? clientCommandId, string appVersion,
        string deviceId, string ipHash, string? failure) =>
        AuditEventFactory.Create(
            entityType: "DailyLog",
            entityId: log.Id,
            action: action,
            actorUserId: actorUserId,
            actorRole: actorRole ?? "unknown",
            payload: new { logId = log.Id, contentVersion = log.ContentVersion, failure },
            farmId: (Guid)log.FarmId,
            clientCommandId: clientCommandId,
            appVersion: appVersion,
            deviceId: deviceId,
            ipHash: ipHash,
            sourceAiJobId: null);

    private static int? VersionOf(AuditEvent mark) => ContentVersionOf(mark.Payload);
}
