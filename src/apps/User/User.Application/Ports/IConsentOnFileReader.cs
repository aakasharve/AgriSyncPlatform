// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B5-server; D-218 + D-223, round 2 card 8 = B)
using AgriSync.SharedKernel.Contracts.Ids;

namespace User.Application.Ports;

/// <summary>
/// Whether a person already agreed to one of the notice versions a phone asks about. The consent ledger lives in ShramSafal
/// (<c>ssf.consent_grant_events</c>, self-only under RLS), so the reader is implemented in the composition root, like
/// <see cref="IMePictureSnapshotReader"/>: this context never references ShramSafal.
/// </summary>
public interface IConsentOnFileReader
{
    /// <summary>
    /// The notice version of the person's NEWEST ledger row when that row is a linked, granted core consent
    /// (<c>CORE_DPDP_CONSENT_LINKED</c>, <c>Granted</c>) of a version in <paramref name="noticeVersions"/>; otherwise <c>null</c>
    /// (no row, an unlinked acceptance, a later withdrawal or any other later row, or a version not asked). Reads only; writes nothing.
    /// </summary>
    Task<string?> FindAgreedNoticeVersionAsync(UserId userId, IReadOnlyCollection<string> noticeVersions, CancellationToken ct = default);
}

/// <summary>
/// The consent check's budget store: when each client address asked, newest last. In-process, like <see cref="IPilotCodeGuessLog"/>
/// (one API process serves the pilot); it holds the address and the time only, never a phone number. The 10-an-hour decision lives in
/// the handler; this only counts.
/// </summary>
public interface IConsentCheckLog
{
    /// <summary>How many checks this client made at or after <paramref name="sinceUtc"/>.</summary>
    int CountSince(string clientKey, DateTime sinceUtc);

    void Record(string clientKey, DateTime utcNow);
}
