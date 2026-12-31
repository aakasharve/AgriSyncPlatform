namespace ShramSafal.Application.Contracts.Dtos;

/// <param name="AppVersionsCountedSinceUtc">
/// When the first app version was recorded. Null: no version has been recorded, or none is being recorded now, so a person
/// without one is "not measured", never "not seen" (P4).
/// </param>
/// <param name="LegacyAppVersionNumber">The number every release up to 1.0.17 reports (see <see cref="AppVersionsDto"/>).</param>
public sealed record UsersListDto(
    IReadOnlyList<UserSummaryDto> Items,
    int TotalCount,
    int Page,
    int PageSize,
    DateTime? AppVersionsCountedSinceUtc = null,
    string? LegacyAppVersionNumber = null);

/// <summary>
/// The app version this person last used, whenever that was: their phone's when the phone app was ever seen, else the
/// browser's (<paramref name="OnPhone"/> false). One version per person: no device id is stored with it (ADR 0028), so a person
/// with two phones shows the one used last.
/// </summary>
public sealed record UserAppVersionDto(string AppVersion, DateTime LastUsedUtc, bool OnPhone);

public sealed record UserSummaryDto(
    Guid UserId,
    string Phone,
    string? DisplayName,
    string? Email,
    IReadOnlyList<string> Apps,
    DateTime CreatedAt,
    DateTime? LastLoginAt,
    UserAppVersionDto? AppVersion = null);
