namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: control-room-app-versions-2026-11-12. The farmer-app version the team announced as released: the same setting
/// (<c>AppRelease:LatestVersion</c>) the phones are told on <c>/version/app</c>, so the control room and the phones can never
/// name two different newest versions. Null when none was announced; the server never guesses one (P4).
/// </summary>
public interface IPublishedAppVersion
{
    string? Version { get; }
}
