using User.Domain.Security;

namespace User.Application.UseCases.Auth.StartOtp;

/// <param name="Phone">The number as typed.</param>
/// <param name="PilotCode">spec: plr-d10 pilot lane A1 - the code a stranger was given. Optional: an old app sends none, and a phone the
/// server already knows needs none.</param>
/// <param name="ClientKey">The caller's network address, for the pilot-code guess limiter only. Set by the route, never read from the body.</param>
/// <param name="Purpose">spec: trusted-control-room-2026-11-20 (fix wave S-A1): the door the code is for. The farmer
/// route never names one (the farmer app); only the control room's background code sender names
/// <see cref="OtpPurpose.ControlRoomDoor"/>.</param>
public sealed record StartOtpCommand(
    string Phone, string? PilotCode = null, string? ClientKey = null, OtpPurpose Purpose = OtpPurpose.FarmerApp);

public sealed record StartOtpResult(
    string PhoneNumberNormalized,
    DateTime ExpiresAtUtc,
    int ResendAfterSeconds,
    string ProviderName);
