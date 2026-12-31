using ShramSafal.Application.UseCases.Admin.GetAppVersions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: r18-build-plan-2026-12-31 (Task S3.1, P11) - "is this call from a Play Store phone older than 1.0.18?". Play 1.0.17 sends
/// <c>X-App-Version: 0.9.0</c> on its axios calls (<see cref="GetAppVersionsHandler.LegacyVersionNumber"/>) and no header at all on its
/// <c>fetch</c> calls; it cannot show a privacy notice to a person who is already signed in. From 1.0.18 every call says its real version.
/// So a caller with no acceptance on record is served as before only when it is such a phone; every caller that reports a real version is
/// gated as R17 made it. It decides the voice and typed-words notice rule only: never OpenAI, never a photo.
/// </summary>
internal static class LegacyApp
{
    /// <summary>What the voice-parse and typed-words paths are handed when the request carried no <c>X-App-Version</c> header.</summary>
    public const string UnknownVersion = "unknown";

    /// <summary>No header, or the version Play 1.0.17 and older send.</summary>
    public static bool IsLegacy(string? appVersion) =>
        string.IsNullOrWhiteSpace(appVersion) || appVersion.Trim() == GetAppVersionsHandler.LegacyVersionNumber;

    /// <summary><see cref="IsLegacy"/>, or the <see cref="UnknownVersion"/> the voice-parse endpoint puts in place of a missing header.</summary>
    public static bool IsLegacyOrUnknown(string? appVersion) =>
        IsLegacy(appVersion) || appVersion!.Trim() == UnknownVersion;

    /// <summary>The version as the log line names it. Called only for a legacy caller, so it is one of three fixed words.</summary>
    public static string LogLabel(string? appVersion) =>
        string.IsNullOrWhiteSpace(appVersion) ? "none" : appVersion.Trim();
}
