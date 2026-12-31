using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Admin;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetAppVersions;

namespace ShramSafal.Application.UseCases.Admin.GetUsersList;

/// <summary>
/// MayReadPhones is the farmer_phones tick (or the founder). Without it the search matches display names only (a
/// phone number typed in the search finds nothing) and every phone is hidden. The audit fields are the request's
/// device and IP hash, written on the History row of a phone look.
/// </summary>
public sealed record GetUsersListQuery(
    int Page,
    int PageSize,
    string? Search,
    Guid ActorId,
    bool MayReadPhones,
    string AuditDeviceId,
    string AuditIpHash);

/// <summary>
/// The accounts, each with the app version its person last used (spec: control-room-app-versions-2026-11-12; founder, 31 Dec
/// 2026). The version is chosen by the App Versions page's own rule (<see cref="AppVersionRules"/>), so the two pages never
/// disagree about a person. While app events are not being recorded no version is sent, and the meta says why.
/// </summary>
/// <remarks>The last two services are optional only for hand-built test handlers; the container always supplies them.</remarks>
public sealed class GetUsersListHandler(
    IAdminMisRepository misRepo, IControlRoomHistory history, IControlRoomStore controlRoomStore,
    IPersonAppVersionReader? appVersions = null, IAnalyticsRecordingCheck? recording = null)
{
    public async Task<Result<AdminResponseDto<UsersListDto>>> HandleAsync(
        GetUsersListQuery q, CancellationToken ct = default)
    {
        var users = await misRepo.GetUsersListAsync(q.Page, q.PageSize, q.Search, matchPhone: q.MayReadPhones, ct);

        if (!q.MayReadPhones)
        {
            users = users with { Items = users.Items.Select(u => u with { Phone = ControlRoomPhones.Hidden }).ToList() };
        }
        else
        {
            // The look is written to History BEFORE the page is returned; a History failure sends no phone.
            var seen = users.Items.Count(u => ControlRoomPhones.IsReal(u.Phone));
            if (seen > 0)
            {
                await ControlRoomPhones.RecordLookAsync(
                    history, controlRoomStore, q.ActorId, q.AuditDeviceId, q.AuditIpHash,
                    "users", farmIds: null, personCount: seen, count: seen, ct);
            }
        }

        var meta = new AdminMetaDto("live", "current", DateTime.UtcNow, 60);
        if (recording is not null)
        {
            meta = meta.WithAnalytics(await recording.CheckAsync(q.ActorId, ct));
        }

        if (appVersions is not null && meta.AnalyticsNotMeasuredReason is null)
        {
            users = await WithAppVersionsAsync(users, appVersions, ct);
        }

        return Result.Success(new AdminResponseDto<UsersListDto>(users, meta));
    }

    private static async Task<UsersListDto> WithAppVersionsAsync(
        UsersListDto users, IPersonAppVersionReader appVersions, CancellationToken ct)
    {
        if (await appVersions.CountedSinceUtcAsync(ct) is not { } since)
        {
            return users;
        }

        var seen = await appVersions.ReadAsync(users.Items.Select(u => u.UserId).ToArray(), ct);
        var byPerson = AppVersionRules
            .LatestPerPerson(seen, r => r.PersonId, r => r.SeenAtUtc, r => r.AppVersion, r => r.Platform)
            .ToDictionary(r => r.PersonId, r => new UserAppVersionDto(r.AppVersion, r.SeenAtUtc, AppVersionRules.IsPhone(r.Platform)));

        return users with
        {
            Items = users.Items.Select(u => u with { AppVersion = byPerson.GetValueOrDefault(u.UserId) }).ToList(),
            AppVersionsCountedSinceUtc = since,
            LegacyAppVersionNumber = GetAppVersionsHandler.LegacyVersionNumber,
        };
    }
}
