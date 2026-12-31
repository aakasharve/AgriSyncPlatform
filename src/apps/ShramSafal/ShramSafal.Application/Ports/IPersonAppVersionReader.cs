namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: control-room-app-versions-2026-11-12 (ADR 0028; founder, 31 Dec 2026: see which app version each farmer's phone is on).
/// The versions these people were ever seen on. Which one counts for a person is a counting rule
/// (<c>AppVersionRules.LatestPerPerson</c>), not this reader's.
/// </summary>
public interface IPersonAppVersionReader
{
    /// <summary>
    /// One row per person, version and platform, at its latest time, with no limit on how long ago; nobody asked about, nothing
    /// read. A failure escapes: a missing answer must not read as "never seen".
    /// </summary>
    Task<IReadOnlyList<AppSeenRow>> ReadAsync(IReadOnlyCollection<Guid> personIds, CancellationToken ct = default);

    /// <summary>When the first app version was recorded, or null when none ever was.</summary>
    Task<DateTime?> CountedSinceUtcAsync(CancellationToken ct = default);
}
