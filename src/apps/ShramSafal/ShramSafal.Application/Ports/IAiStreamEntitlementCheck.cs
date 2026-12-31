using AgriSync.BuildingBlocks.Results;

namespace ShramSafal.Application.Ports;

/// <summary>
/// spec R-11 (d) (pre-launch repair, N-1: "Two AI doors have no trial check") — the trial / plan
/// gate for the live-caption route <c>POST /shramsafal/ai/transcribe-stream</c>, the same check as
/// the non-streaming <c>/ai/voice-parse</c> (<see cref="PaidFeature.AiParse"/> on the caller's farm).
///
/// <para>Why a port and not three lines in the endpoint: that route is on the
/// <c>TenantTransactionMiddleware</c> skip-list (it reads only the global provider config), so it
/// has no request transaction, and the farm scope the policy's reads need is transaction-local.
/// The implementation opens a short read-only transaction just for this question, establishes the
/// caller's membership-validated farm scope, asks the policy, and rolls back.</para>
/// </summary>
public interface IAiStreamEntitlementCheck
{
    /// <returns>null when allowed; otherwise the refusal — <c>ShramSafal.Forbidden</c> for a farm the
    /// caller is not an active member of, or <c>entitlement.&lt;reason&gt;</c> (e.g.
    /// <c>entitlement.subscriptionexpired</c>) exactly as the non-streaming AI routes send it.</returns>
    Task<Error?> CheckAsync(Guid farmId, Guid userId, CancellationToken ct = default);

    /// <summary>
    /// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 8) - the same check for a route that sends his
    /// VOICE to Sarvam (<c>/ai/live-words</c>, <c>/ai/answer-words</c>, <c>/ai/transcribe-stream</c>), and one more: a privacy
    /// notice accepted on this account (any version; every one the app has shown names speech processing). Without it the
    /// answer is <c>ShramSafal.Forbidden</c> (an existing code, so every installed phone reads it) with words that say why, and
    /// no audio is sent.
    /// <para>spec: r18-build-plan-2026-12-31 (Task S3.1, P11) - <paramref name="appVersion"/> is the request's <c>X-App-Version</c>
    /// header as sent (null when absent). A Play 1.0.17 phone (no header on a <c>fetch</c> call, <c>0.9.0</c> on axios) cannot show
    /// the notice to a person already signed in, so with no acceptance on record it is served as before; a caller that reports a real
    /// version is refused as above.</para>
    /// </summary>
    Task<Error?> CheckVoiceAsync(Guid farmId, Guid userId, string? appVersion, CancellationToken ct = default);
}
