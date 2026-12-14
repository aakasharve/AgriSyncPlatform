// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B5-server; D-218 + D-223, round 2 card 8 = B)
namespace User.Application.UseCases.Auth.ConsentCheck;

/// <param name="Phone">The number typed on the phone, before any sign-in. Used only to find the person; never stored or logged.</param>
/// <param name="NoticeVersions">The notice versions the phone still accepts as current (1..10, each 1..64 characters).</param>
/// <param name="ClientKey">The caller's network address key (<c>AuthEndpoints.ClientKeyOf</c>), for the budget only.</param>
public sealed record ConsentCheckCommand(string Phone, IReadOnlyList<string>? NoticeVersions, string? ClientKey);

/// <summary>The one answer shape: the version that person agreed to, or <c>null</c> for anything else (never "unknown number").</summary>
public sealed record ConsentCheckResult(string? AgreedVersion);
