// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B5-server; D-218 + D-223, round 2 card 8 = B)
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Domain.Consent;
using ShramSafal.Infrastructure.Persistence;
using User.Application.Ports;

namespace AgriSync.Bootstrapper.Adapters;

/// <summary>
/// Whether a person already agreed to one of the asked notice versions, read from ShramSafal's <c>ssf.consent_grant_events</c> by this
/// composition root (the User context never references ShramSafal), exactly as <see cref="MePictureSnapshotReader"/> reads a picture.
/// The ledger is FORCE-RLS and self-only (<c>p_self_consent_grant_events</c>), and the consent check is an anonymous route, so the read
/// runs inside <see cref="RlsIdentityScope.RunAsUserAsync{T}"/> with the id the SERVER resolved from the number (never a value from the
/// request), in its own short transaction. It reads; it never writes.
///
/// <para>The answer is the person's NEWEST row (by <c>recorded_at_utc</c>) and only when that row is a linked, granted core consent
/// (<see cref="ConsentGrantEvent.CoreConsentLinkedEventType"/>, <see cref="ConsentRecordStatus.Granted"/>) of a version asked. Any
/// other newest row gives <c>null</c>: a later withdrawal, a denial, or a kind of row this reader does not know (fail closed). An
/// acceptance that never finished signing in has only an unlinked <c>CORE_DPDP_CONSENT_GRANTED</c> row (normally with no user at all,
/// so RLS shows it to nobody), and is not on file. Two rows at the same instant count as "newest" together, and every one of them must
/// be such a grant.</para>
/// </summary>
public sealed class ConsentOnFileReader(ShramSafalDbContext ssfDb) : IConsentOnFileReader
{
    public async Task<string?> FindAgreedNoticeVersionAsync(
        UserId userId, IReadOnlyCollection<string> noticeVersions, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(noticeVersions);
        if (userId == UserId.Empty || noticeVersions.Count == 0)
        {
            return null;
        }

        var id = userId.Value;
        var newest = await RlsIdentityScope.RunAsUserAsync(
            ssfDb,
            id,
            async token =>
            {
                var latestAt = await ssfDb.ConsentGrantEvents
                    .AsNoTracking()
                    .Where(e => e.UserId == id)
                    .OrderByDescending(e => e.RecordedAtUtc)
                    .Select(e => (DateTime?)e.RecordedAtUtc)
                    .FirstOrDefaultAsync(token);
                if (latestAt is null)
                {
                    return new List<NewestRow>();
                }

                return await ssfDb.ConsentGrantEvents
                    .AsNoTracking()
                    .Where(e => e.UserId == id && e.RecordedAtUtc == latestAt.Value)
                    .Select(e => new NewestRow(e.EventType, e.Status, e.NoticeVersion))
                    .ToListAsync(token);
            },
            ct);

        return Decide(newest, noticeVersions);
    }

    /// <summary>The rule on the newest rows alone: one asked version, only when every newest row is a linked grant of it.</summary>
    internal static string? Decide(IReadOnlyList<NewestRow> newest, IReadOnlyCollection<string> noticeVersions)
    {
        if (newest.Count == 0)
        {
            return null;
        }

        var allLinkedGrants = newest.All(r =>
            string.Equals(r.EventType, ConsentGrantEvent.CoreConsentLinkedEventType, StringComparison.Ordinal)
            && r.Status == ConsentRecordStatus.Granted);
        if (!allLinkedGrants)
        {
            return null;
        }

        var versions = newest.Select(r => r.NoticeVersion).Distinct(StringComparer.Ordinal).ToList();
        return versions.Count == 1 && noticeVersions.Contains(versions[0], StringComparer.Ordinal) ? versions[0] : null;
    }

    internal sealed record NewestRow(string EventType, ConsentRecordStatus Status, string NoticeVersion);
}
