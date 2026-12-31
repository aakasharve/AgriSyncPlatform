using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using User.Application.Ports;
using User.Domain.Security;

namespace User.Application.UseCases.Auth;

/// <summary>
/// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 7, sec-backend H3: "password login no lockout") -
/// the per-NUMBER lockout on password sign-in and on SMS sign-in codes. Counted per normalised phone number, so changing address
/// (or IPv6 address, or phone) does not reset it; a success clears it. Past the limit the number is refused BEFORE the password or
/// the code is checked, so a correct guess made while locked is worth nothing and a locked number's code is not used up.
///
/// <para><b>The numbers.</b> Password: <see cref="PasswordFailuresAllowed"/> wrong in <see cref="PasswordWindow"/> (only test
/// accounts sign in with a password; a person who forgot it is not helped by a sixth try). Codes: <see cref="CodeFailuresAllowed"/>
/// wrong in <see cref="CodeWindow"/>, i.e. two whole codes' worth of tries (each code already allows 5). A farmer who mistypes
/// once or twice never meets it; a guesser gets 10 of a million per hour per number instead of every code's 5 over and over.
/// The window slides: the number opens again as soon as the oldest counted failure is older than the window.</para>
///
/// <para><b>Old phones.</b> The code refusal is the existing <c>otp.locked_out</c> (HTTP 429), which every installed phone already
/// shows as "too many tries" (doctrine P11). The password refusal is a new string <see cref="PasswordLockedCode"/> on HTTP 429; the
/// only password sign-in caller is the test tooling, which reads the status.</para>
///
/// <para>In-process memory, like the pilot-code guess limiter and the ASP.NET limiter (one API process serves the pilot): a restart
/// forgets, which only ever gives a guesser a fresh budget, never a farmer a refusal.</para>
/// </summary>
public sealed class SignInLockout(ISignInFailureLog log, IClock clock)
{
    public const int PasswordFailuresAllowed = 5;
    public static readonly TimeSpan PasswordWindow = TimeSpan.FromMinutes(15);

    public const int CodeFailuresAllowed = 10;
    public static readonly TimeSpan CodeWindow = TimeSpan.FromHours(1);

    public const string PasswordLockedCode = "auth.locked_out";

    public const string PasswordLockedMessage =
        "Too many wrong passwords for this number. Wait 15 minutes, then try again.";

    public const string CodeLockedMessage =
        "Too many wrong codes for this number. Wait an hour, then ask for a new code.";

    public static readonly Error PasswordLocked = Error.Unauthenticated(PasswordLockedCode, PasswordLockedMessage);

    public static readonly Error CodeLocked = Error.Unauthenticated("otp.locked_out", CodeLockedMessage);

    public bool IsPasswordLocked(string normalisedPhone) =>
        log.CountSince(PasswordKey(normalisedPhone), clock.UtcNow - PasswordWindow) >= PasswordFailuresAllowed;

    public void PasswordFailed(string normalisedPhone) => log.Record(PasswordKey(normalisedPhone), clock.UtcNow);

    public void PasswordSucceeded(string normalisedPhone) => log.Clear(PasswordKey(normalisedPhone));

    public bool IsCodeLocked(string normalisedPhone, OtpPurpose purpose) =>
        log.CountSince(CodeKey(normalisedPhone, purpose), clock.UtcNow - CodeWindow) >= CodeFailuresAllowed;

    public void CodeFailed(string normalisedPhone, OtpPurpose purpose) => log.Record(CodeKey(normalisedPhone, purpose), clock.UtcNow);

    public void CodeSucceeded(string normalisedPhone, OtpPurpose purpose) => log.Clear(CodeKey(normalisedPhone, purpose));

    private static string PasswordKey(string phone) => $"password:{phone}";

    // Each door counts only its own codes, as the code limits do (CR-3 fix wave S-A1).
    private static string CodeKey(string phone, OtpPurpose purpose) => $"code:{purpose}:{phone}";
}
