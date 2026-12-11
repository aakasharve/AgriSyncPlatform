using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T1). Hands over the raw
/// rows the pilot cohort is counted from. Every rule lives in <c>PilotCohort</c>; the reader decides nothing and
/// catches nothing (a failed read escapes and the route answers 500, never an empty or zero answer).
/// <list type="number">
/// <item>Every pilot code (status, batch label, who redeemed it and when) from <c>public.pilot_codes</c> on the
/// analytics connection, as <c>public.users</c> is read for the admin lists. The code's hash is never read.</item>
/// <item>When no code is redeemed no farm can be a pilot farm: no farm is read and no cross-farm factory is opened.</item>
/// <item>Otherwise farm keys (id, owner account) ONCE through the audited cross-farm factory (one
/// <c>admin_cross_tenant</c> audit row naming the admin); nothing else is read through that context.</item>
/// <item>Each farm's own row and its seats are read as the app login on the SCOPED context, one farm per transaction,
/// inside <c>RlsIdentityScope.RunAsFarmAsync</c>, so row-level security decides what is seen. A key whose owner
/// account is empty, or whose farm row does not come back under its own scope, is counted as not readable.</item>
/// <item>Above the live-count ceiling (<c>GetCompanyMisHandler.MaxFarmsForLiveCount</c>) no farm row is read and
/// <see cref="PilotFarmKeys.LiveCountSkipped"/> is true.</item>
/// </list>
/// </summary>
public interface IPilotRowsReader
{
    Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default);
}

/// <summary>Stored as smallint in <c>public.pilot_codes.status</c>: 0 Issued, 1 Redeemed, 2 Revoked (User context).</summary>
public enum PilotCodeState : short
{
    Issued = 0,
    Redeemed = 1,
    Revoked = 2,
}

/// <summary>Every pilot code row (issued, redeemed and revoked) and the farm rows.</summary>
public sealed record PilotRows(IReadOnlyList<PilotCodeRow> Redemptions, PilotFarmKeys FarmKeys);

/// <summary>
/// One <c>public.pilot_codes</c> row, without its hash. <see cref="RedeemedByUserId"/> and <see cref="RedeemedAtUtc"/>
/// are set exactly when the code is Redeemed (<c>ck_pilot_codes_redeemed</c>).
/// </summary>
public sealed record PilotCodeRow(
    PilotCodeState Status, string BatchLabel, Guid? RedeemedByUserId, DateTime? RedeemedAtUtc);

/// <summary>
/// The readable farms, with how many keys could not be read. When <see cref="LiveCountSkipped"/> is true no farm row
/// was read.
/// </summary>
public sealed record PilotFarmKeys(
    IReadOnlyList<PilotFarmRow> Farms, int FarmsNotReadable, bool LiveCountSkipped);

/// <summary>One <c>ssf.farms</c> row read under its own scope, and every seat on it.</summary>
public sealed record PilotFarmRow(
    Guid FarmId, Guid OwnerUserId, Guid OwnerAccountId, DateTime CreatedAtUtc, IReadOnlyList<PilotMemberRow> Members);

/// <summary>One <c>ssf.farm_memberships</c> row: who, in which role, in which state.</summary>
public sealed record PilotMemberRow(Guid UserId, AppRole Role, MembershipStatus Status);
