// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14; the CTO's decision of 15 Dec)
using ShramSafal.Application.Ports;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// The founder as an owner of Today items (the CTO's decision of 15 Dec: an action's owner is a team person OR the founder, who
/// holds the Platform Owner seat and never has a person row). The founder is whoever holds an active Owner seat in the Platform
/// organisation, read with <see cref="IControlRoomStore.PlatformOwnerUserIdsAsync"/>, the read the People page finds its founder
/// rows with, and named as the People page names its founder row: the account's display name, else "Founder".
/// <see cref="UserIds"/> is empty when nobody holds the seat now; then <see cref="DisplayName"/> is null. No user id leaves the
/// server: the routes send only whether the caller is the founder.
/// </summary>
public sealed record PilotFounder(IReadOnlySet<Guid> UserIds, string? DisplayName)
{
    /// <summary>The People page's name for a founder row whose account has no display name.</summary>
    public const string FallbackName = "Founder";

    /// <summary>True while someone holds the Platform Owner seat.</summary>
    public bool HoldsSeat => UserIds.Count > 0;

    /// <summary>True when <paramref name="userId"/> holds the Platform Owner seat now.</summary>
    public bool Is(Guid userId) => userId != Guid.Empty && UserIds.Contains(userId);

    /// <summary>
    /// The founder now. With more than one Owner seat (the People page then lists a founder row for each), the name is the one of
    /// the lowest user id, so it is the same on every read; any of them is "the founder" for <see cref="Is"/>.
    /// </summary>
    public static async Task<PilotFounder> ReadAsync(IControlRoomStore store, IControlRoomPhoneDirectory directory, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(store);
        ArgumentNullException.ThrowIfNull(directory);
        var ids = (await store.PlatformOwnerUserIdsAsync(ct)).Order().ToList();
        if (ids.Count == 0)
        {
            return new PilotFounder(new HashSet<Guid>(), null);
        }

        var account = await directory.FindByUserAsync(ids[0], ct);
        return new PilotFounder(ids.ToHashSet(), account?.DisplayName ?? FallbackName);
    }
}
