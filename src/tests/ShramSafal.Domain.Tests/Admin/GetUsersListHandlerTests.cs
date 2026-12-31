// spec: control-room-app-versions-2026-11-12 (ADR 0028; founder, 31 Dec 2026)
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetUsersList;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

/// <summary>
/// The Users list names the app version each person last used, by the App Versions page's own rule, and tells "not seen yet"
/// (counting has begun, this person has no row) apart from "not measured" (nothing counted, or nothing being recorded).
/// </summary>
public sealed class GetUsersListHandlerTests
{
    private static readonly DateTime Now = new(2026, 12, 31, 6, 0, 0, DateTimeKind.Utc);
    private static readonly Guid Updated = Guid.Parse("00000000-0000-0000-0000-0000000000a1");
    private static readonly Guid Behind = Guid.Parse("00000000-0000-0000-0000-0000000000a2");
    private static readonly Guid OnlyBrowser = Guid.Parse("00000000-0000-0000-0000-0000000000a3");
    private static readonly Guid NotSeen = Guid.Parse("00000000-0000-0000-0000-0000000000a4");

    [Fact]
    public async Task Each_person_carries_the_version_last_used_on_the_phone()
    {
        var versions = new Versions(Now.AddDays(-30),
            new(Updated, "0.9.0", Now.AddDays(-9), "android"),
            new(Updated, "1.0.18", Now.AddDays(-1), "android"),
            new(Behind, "0.9.0", Now.AddDays(-3), "android"),
            new(Behind, "1.0.18", Now.AddHours(-1), null),
            new(OnlyBrowser, "1.0.18", Now.AddDays(-2), null));

        var list = (await Ask(versions, AnalyticsRecording.Recording)).Data;

        Of(list, Updated).Should().Be(new UserAppVersionDto("1.0.18", Now.AddDays(-1), OnPhone: true));
        Of(list, Behind).Should().Be(new UserAppVersionDto("0.9.0", Now.AddDays(-3), OnPhone: true),
            "a later browser visit does not mean the phone was updated");
        Of(list, OnlyBrowser).Should().Be(new UserAppVersionDto("1.0.18", Now.AddDays(-2), OnPhone: false));
        Of(list, NotSeen).Should().BeNull();
        list.AppVersionsCountedSinceUtc.Should().Be(Now.AddDays(-30));
        list.LegacyAppVersionNumber.Should().Be("0.9.0");
        versions.Asked.Should().BeEquivalentTo([Updated, Behind, OnlyBrowser, NotSeen], "only the people on the page are read");
    }

    [Fact]
    public async Task Before_anything_is_counted_no_version_is_sent()
    {
        var versions = new Versions(null);

        var list = (await Ask(versions, AnalyticsRecording.Recording)).Data;

        list.AppVersionsCountedSinceUtc.Should().BeNull();
        list.Items.Should().OnlyContain(u => u.AppVersion == null);
        versions.Asked.Should().BeNull();
    }

    [Fact]
    public async Task While_events_are_not_recorded_the_answer_says_so_and_sends_no_version()
    {
        var versions = new Versions(Now.AddDays(-30), new AppSeenRow(Behind, "0.9.0", Now.AddDays(-3), "android"));

        var answer = await Ask(versions, new AnalyticsRecording(false, Now.AddDays(-2)));

        answer.Meta.AnalyticsNotMeasuredReason.Should().Be(AnalyticsRecording.NotRecordingReason);
        answer.Data.AppVersionsCountedSinceUtc.Should().BeNull();
        answer.Data.Items.Should().OnlyContain(u => u.AppVersion == null);
    }

    private static UserAppVersionDto? Of(UsersListDto list, Guid person) => list.Items.Single(u => u.UserId == person).AppVersion;

    private static async Task<AdminResponseDto<UsersListDto>> Ask(Versions versions, AnalyticsRecording state)
    {
        var handler = new GetUsersListHandler(
            new FourPeople(), new RecordingControlRoomHistory(), new FixedControlRoomStore(), versions, new Recording(state));
        var result = await handler.HandleAsync(new GetUsersListQuery(1, 50, null, Guid.NewGuid(), false, "dev", "ip"));
        return result.Value!;
    }

    private sealed class Recording(AnalyticsRecording state) : IAnalyticsRecordingCheck
    {
        public Task<AnalyticsRecording> CheckAsync(Guid readerUserId, CancellationToken ct) => Task.FromResult(state);
    }

    private sealed class Versions(DateTime? since, params AppSeenRow[] rows) : IPersonAppVersionReader
    {
        public IReadOnlyCollection<Guid>? Asked { get; private set; }

        public Task<IReadOnlyList<AppSeenRow>> ReadAsync(IReadOnlyCollection<Guid> personIds, CancellationToken ct = default)
        {
            Asked = personIds;
            return Task.FromResult<IReadOnlyList<AppSeenRow>>(rows);
        }

        public Task<DateTime?> CountedSinceUtcAsync(CancellationToken ct = default) => Task.FromResult(since);
    }

    private sealed class FourPeople : IAdminMisRepository
    {
        public Task<UsersListDto> GetUsersListAsync(
            int page, int pageSize, string? search, bool matchPhone, CancellationToken ct = default) =>
            Task.FromResult(new UsersListDto(
                new[] { Updated, Behind, OnlyBrowser, NotSeen }
                    .Select(id => new UserSummaryDto(id, string.Empty, "Example", null, [], Now.AddDays(-40), null)).ToList(),
                4, page, pageSize));

        public Task<IReadOnlyList<SufferingItemDto>> GetSufferingAsync(CancellationToken ct = default) => throw new NotSupportedException();

        public Task<FarmsListDto> GetFarmsListAsync(
            Guid adminUserId, int page, int pageSize, string? search, string? tier, CancellationToken ct = default) =>
            throw new NotSupportedException();

        public Task<IReadOnlyList<FarmContactDto>> GetFarmContactsAsync(
            Guid adminUserId, IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) => throw new NotSupportedException();

        public Task<IReadOnlyList<FarmNameDto>> GetFarmNamesAsync(
            Guid adminUserId, IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) => throw new NotSupportedException();

        public Task<IReadOnlyDictionary<Guid, Guid>> GetFarmOwnersAsync(
            Guid adminUserId, IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) => throw new NotSupportedException();
    }
}
