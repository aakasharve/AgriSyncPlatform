// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1, architect C2)
namespace User.Application.UseCases.Auth.PilotCodes;

/// <summary>
/// The pilot-code gate's two settings, bound from configuration section <c>Auth</c> (the section of
/// <c>PasswordRegistrationOptions</c>): <c>Auth:PilotCodesRequired</c> (env <c>Auth__PilotCodesRequired</c>) and
/// <c>Auth:PilotCodePepper</c> (env <c>Auth__PilotCodePepper</c>, at least <see cref="MinimumPepperLength"/> characters).
///
/// <para><b>Off by default</b> in every environment so demo and e2e sign-ins keep working; ON on the pilot test stack and later live.
/// When ON, a phone number the server has never seen needs a valid, unused pilot code to open an account; a known phone signs in
/// with no code. With the gate ON and no usable key the host REFUSES TO START (<see cref="PilotCodeStartupGuard"/>).</para>
/// </summary>
public sealed class PilotCodeOptions
{
    public const string SectionName = "Auth";

    /// <summary>The shortest key the gate accepts. 32 characters of a random value is 128+ bits.</summary>
    public const int MinimumPepperLength = 32;

    public bool PilotCodesRequired { get; set; }

    /// <summary>Key of the code hash. Never committed: the test stack takes it from its environment script, live from AWS Secrets Manager.</summary>
    public string? PilotCodePepper { get; set; }
}
