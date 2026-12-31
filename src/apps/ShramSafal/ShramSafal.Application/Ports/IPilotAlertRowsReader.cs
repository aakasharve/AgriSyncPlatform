// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9)
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.Finance;

namespace ShramSafal.Application.Ports;

/// <summary>
/// Hands over the rows the alerts need beyond T4's and T8's (<see cref="PilotAlerts"/>). Every rule lives there; the reader
/// decides nothing and catches nothing (a failed read escapes, never "no alert").
/// <list type="number">
/// <item>Each pilot farm as the app login on the SCOPED context, one farm per transaction, inside
/// <c>RlsIdentityScope.RunAsFarmAsync</c> (the T4 pattern): its money entries made in the window, the marked repeats standing
/// at nothing among them (<c>SamePurchase.StandingRepeatsAsync</c>, the app's own reading), and its voice jobs' sending and
/// result times. A farm with no owner account, or whose farm row does not come back, is counted as not readable.</item>
/// <item>The farmer-app sign-in codes of the pilot owners' phones (<c>public.otp_challenges</c> joined to
/// <c>public.users</c> on the stored phone) on the analytics connection. The code's hash and the phone are never handed
/// over; an owner whose user row is not found is counted apart.</item>
/// <item>Every <c>client.error</c> report of the window with its type as stored and the farm when one is carried (the rule keeps
/// <c>js_exception</c> only; the message is never handed over).</item>
/// </list>
/// </summary>
public interface IPilotAlertRowsReader
{
    Task<PilotAlertRows> ReadAsync(
        IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default);
}

/// <summary>
/// The rows. <see cref="FarmsNotReadable"/> farms gave no money or voice rows, and the owners in <see cref="OwnersNotFound"/>
/// gave no sign-in codes: their alerts are then not "off".
/// </summary>
public sealed record PilotAlertRows(
    IReadOnlyList<PilotMoneyFarm> Money,
    IReadOnlyList<PilotVoiceTiming> VoiceTimes,
    IReadOnlyList<PilotSignInCode> SignInCodes,
    IReadOnlyList<PilotCrashReport> Crashes,
    int FarmsNotReadable,
    IReadOnlySet<Guid> OwnersNotFound);

/// <summary>One farm's money entries of the window and the ids among them that are marked repeats standing at nothing.</summary>
public sealed record PilotMoneyFarm(Guid FarmId, IReadOnlyList<CostEntry> Entries, IReadOnlySet<Guid> StandingRepeats);

/// <summary>One voice job: <see cref="CreatedAtUtc"/> is when the server took the recording, <see cref="CompletedAtUtc"/> when its result was ready (null while it is not).</summary>
public sealed record PilotVoiceTiming(Guid JobId, Guid FarmId, Guid UserId, DateTime CreatedAtUtc, DateTime? CompletedAtUtc);

/// <summary>
/// One sign-in code of a pilot owner's phone: <see cref="Purpose"/> and <see cref="Status"/> as stored (the User context's
/// <c>OtpPurpose</c> and <c>OtpChallengeStatus</c> values, pinned by a test).
/// </summary>
public sealed record PilotSignInCode(Guid OwnerUserId, DateTime CreatedAtUtc, short Purpose, int Status);

/// <summary>One <c>client.error</c> report: its <see cref="Type"/> as stored (null when it sent none); <see cref="FarmId"/> only when the report carried one.</summary>
public sealed record PilotCrashReport(DateTime OccurredAtUtc, Guid? FarmId, string? Type);
