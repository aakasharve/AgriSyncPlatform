namespace User.Application.UseCases.Auth.StartOtp;

/// <param name="PilotCode">spec: plr-d10 pilot lane A1 - the code a stranger was given. Optional: an old app sends none, and a phone the
/// server already knows needs none.</param>
/// <param name="ClientKey">The caller's network address, for the pilot-code guess limiter only. Set by the route, never read from the body.</param>
public sealed record StartOtpCommand(string Phone, string? PilotCode = null, string? ClientKey = null);

public sealed record StartOtpResult(
    string PhoneNumberNormalized,
    DateTime ExpiresAtUtc,
    int ResendAfterSeconds,
    string ProviderName);
