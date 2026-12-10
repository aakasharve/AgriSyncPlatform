// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1, architect C2)
namespace User.Application.UseCases.Auth.PilotCodes;

/// <summary>
/// Startup check, the pattern of <c>SmsGatewayStartupGuard</c>: with the gate ON and no usable key the server refuses to start,
/// instead of running a gate that hashes with an empty key (a code anyone could rebuild) or one that was meant to be on and is off.
/// Fail closed. The message names the setting, never a value.
/// </summary>
public static class PilotCodeStartupGuard
{
    private const string PlaceholderValue = "OVERRIDE_VIA_ENVIRONMENT_VARIABLE";

    public static void EnsureSafe(PilotCodeOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);

        if (!options.PilotCodesRequired)
        {
            return;
        }

        var pepper = options.PilotCodePepper;
        var usable = !string.IsNullOrWhiteSpace(pepper)
            && !string.Equals(pepper.Trim(), PlaceholderValue, StringComparison.Ordinal)
            && pepper.Length >= PilotCodeOptions.MinimumPepperLength;
        if (usable)
        {
            return;
        }

        throw new InvalidOperationException(
            "Auth:PilotCodesRequired is on but Auth:PilotCodePepper is missing, a placeholder or shorter than "
            + $"{PilotCodeOptions.MinimumPepperLength} characters. Set Auth__PilotCodePepper to a random value of at least "
            + $"{PilotCodeOptions.MinimumPepperLength} characters (the code hash key) before starting the API; the gate does not start without it.");
    }
}
