// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; T16 decision of 14 Dec, built with T12)
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Application.Ports;

/// <summary>
/// Hands over the raw rows "Invited, not joined yet" is counted from (<see cref="PilotCollaboration"/>): each pilot farm's personal
/// invitations (<c>ssf.farm_personal_invitations</c>). Every rule lives there; the reader decides nothing and catches nothing (a failed
/// read escapes, never an empty or zero answer).
/// <list type="number">
/// <item>The farms are the pilot cohort's (T1), whose reader made the one audited cross-farm open; this reader opens none.</item>
/// <item>Each farm is read as the app login on the SCOPED context, one farm per transaction, inside
/// <c>RlsIdentityScope.RunAsFarmAsync</c>: the table has FORCE row-level security on its own <c>farm_id</c>
/// (<c>p_tenant_farm_personal_invitations</c>, migration <c>AddPersonalInvitations</c>), so only that farm's invitations are seen.
/// The two invitee doors (<c>agrisync.invitee_phone</c>, <c>agrisync.invite_code</c>) are never set here, so they show nothing.</item>
/// <item>Only what a count needs is read: the invitation's id, status, when it was made and ends, and whether someone claimed it.
/// Never the person's name, the phone number, the code or the farm's name.</item>
/// <item>A farm with no owner account, or whose farm row does not come back under its own scope, is counted as not readable.</item>
/// </list>
/// </summary>
public interface IPilotInvitationsReader
{
    Task<PilotInvitationRows> ReadAsync(IReadOnlyList<PilotFarm> farms, DateTime countedAtUtc, CancellationToken ct = default);
}

/// <summary>The invitations made before the counting instant, and how many farms could not be read (their lines say why).</summary>
public sealed record PilotInvitationRows(IReadOnlyList<PilotInvitationRow> Invitations, int FarmsNotReadable);

/// <summary>
/// One <c>ssf.farm_personal_invitations</c> row, counts only. <see cref="Status"/> is the STORED status (never Expired: an expired
/// invitation is a waiting one past <see cref="ExpiresAtUtc"/>); <see cref="Claimed"/> is true when someone claimed it.
/// </summary>
public sealed record PilotInvitationRow(
    Guid FarmId,
    Guid InvitationId,
    PersonalInvitationStatus Status,
    DateTime CreatedAtUtc,
    DateTime ExpiresAtUtc,
    bool Claimed);
