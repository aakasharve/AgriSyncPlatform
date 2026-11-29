using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using User.Application.Ports;
using User.Application.Ports.External;
using User.Application.UseCases.Auth;
using User.Application.UseCases.Auth.StartOtp;
using User.Domain.Security;
using Xunit;

namespace UserDomainTests.Auth;

/// <summary>
/// In-app test of 30 Nov, fault 10: the "ask again after N seconds" the phone is told must be what the policy really does.
/// Through the REAL <see cref="StartOtpHandler"/> on a repository double that counts as the real one does (issued at or after
/// the window's start), with the DEFAULT policy: 3 per 15 minutes, 6 per 24 hours, no minimum gap. Every hint is checked against
/// the handler itself: one second before the hinted moment the next code is refused, at the hinted moment it is issued.
/// </summary>
public sealed class StartOtpResendHintTests
{
    private const string Phone = "9876543210";
    private static readonly DateTime T0 = new(2026, 11, 30, 6, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task The_default_policy_is_the_one_the_hint_is_checked_against()
    {
        var policy = new OtpPolicyOptions();
        policy.MaxShortWindowRequests.Should().Be(3);
        policy.ShortWindow.Should().Be(TimeSpan.FromMinutes(15));
        policy.MaxLongWindowRequests.Should().Be(6);
        policy.LongWindow.Should().Be(TimeSpan.FromHours(24));
        await Task.CompletedTask;
    }

    [Fact]
    public async Task The_first_and_second_code_say_zero_because_no_minimum_gap_exists_and_the_next_one_is_really_allowed_at_once()
    {
        var world = new World(T0);

        var first = await world.StartAsync();
        first.IsSuccess.Should().BeTrue();
        first.Value!.ResendAfterSeconds.Should().Be(0, "it used to say 300; the policy has no minimum gap");

        var second = await world.StartAsync();
        second.IsSuccess.Should().BeTrue("the hint said 0: the very next request, in the same instant, is issued");
        second.Value!.ResendAfterSeconds.Should().Be(0);
    }

    [Fact]
    public async Task The_third_code_in_fifteen_minutes_says_the_real_wait_until_the_first_one_leaves_the_window()
    {
        var world = new World(T0);
        (await world.StartAsync()).IsSuccess.Should().BeTrue();
        world.Now = T0.AddSeconds(60);
        (await world.StartAsync()).IsSuccess.Should().BeTrue();
        world.Now = T0.AddSeconds(120);

        var third = await world.StartAsync();

        third.IsSuccess.Should().BeTrue();
        // The first code (T0) leaves the 15-minute window strictly after T0 + 900 s; now is T0 + 120 s: 780 s is still refused, 781 is not.
        third.Value!.ResendAfterSeconds.Should().Be(781);

        world.Now = T0.AddSeconds(120 + 780);
        var early = await world.StartAsync();
        early.IsFailure.Should().BeTrue("one second before the hinted moment the real policy still refuses");
        early.Error.Code.Should().Be("otp.rate_limited");

        world.Now = T0.AddSeconds(120 + 781);
        (await world.StartAsync()).IsSuccess.Should().BeTrue("at the hinted moment the real policy issues the code");
    }

    [Fact]
    public async Task The_sixth_code_in_a_day_says_the_real_wait_until_the_first_one_leaves_the_day()
    {
        var world = new World(T0);
        for (var i = 0; i < 5; i++)
        {
            world.Now = T0.AddMinutes(20 * i);
            var earlier = await world.StartAsync();
            earlier.IsSuccess.Should().BeTrue();
            earlier.Value!.ResendAfterSeconds.Should().Be(0, "twenty minutes apart: neither window is full yet");
        }

        world.Now = T0.AddMinutes(100);
        var sixth = await world.StartAsync();

        sixth.IsSuccess.Should().BeTrue();
        // The 15-minute window holds one code; the day holds six. The first (T0) leaves the day strictly after T0 + 24 h.
        // 24 h - 100 min = 80 400 s is still refused; 80 401 is not.
        sixth.Value!.ResendAfterSeconds.Should().Be(80_401);

        world.Now = T0.AddMinutes(100).AddSeconds(80_400);
        var early = await world.StartAsync();
        early.IsFailure.Should().BeTrue();
        early.Error.Code.Should().Be("otp.rate_limited_daily");

        world.Now = T0.AddMinutes(100).AddSeconds(80_401);
        (await world.StartAsync()).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public void The_longer_of_the_two_waits_is_the_answer_and_another_phones_codes_are_not_this_phones()
    {
        var policy = new OtpPolicyOptions();
        var now = T0.AddHours(10);
        // Six in the day (the oldest at T0) and three of them in the last fifteen minutes (the oldest of those at now - 10 min).
        DateTime[] issued =
        [
            T0, T0.AddHours(1), T0.AddHours(2), now.AddMinutes(-10), now.AddMinutes(-5), now,
        ];

        // Short window frees at (now - 10 min) + 15 min = 300 s -> 301. Long window frees at T0 + 24 h = 14 h = 50 400 s -> 50 401.
        OtpResendHint.SecondsUntilNextAllowed(issued, now, policy).Should().Be(50_401);
        OtpResendHint.SecondsUntilNextAllowed(issued.Skip(1), now, policy).Should().Be(301, "five in the day: only the fifteen minutes hold him");
        OtpResendHint.SecondsUntilNextAllowed([now], now, policy).Should().Be(0);
        OtpResendHint.SecondsUntilNextAllowed([], now, policy).Should().Be(0);
    }

    private sealed class World(DateTime start)
    {
        private readonly CountingOtps _otps = new();

        public DateTime Now { get; set; } = start;

        public Task<Result<StartOtpResult>> StartAsync() =>
            new StartOtpHandler(
                _otps, new SentSms(), new PlainHasher(), Options.Create(new OtpPolicyOptions()), new MovingClock(() => Now),
                NullLogger<StartOtpHandler>.Instance, new NoAnalytics())
                .HandleAsync(new StartOtpCommand(Phone));
    }

    /// <summary>Counts exactly as <c>OtpChallengeRepository</c> does: this phone's rows issued at or after the window's start.</summary>
    private sealed class CountingOtps : IOtpChallengeRepository
    {
        private readonly List<OtpChallenge> _rows = [];

        public Task AddAsync(OtpChallenge challenge, CancellationToken ct = default)
        {
            _rows.Add(challenge);
            return Task.CompletedTask;
        }

        public Task<OtpChallenge?> GetPendingByPhoneAsync(string p, CancellationToken ct = default) =>
            Task.FromResult(_rows.LastOrDefault(r => r.PhoneNumberNormalized == p && r.Status == OtpChallengeStatus.Pending));

        public Task<int> CountIssuedSinceAsync(string p, DateTime since, CancellationToken ct = default) =>
            Task.FromResult(_rows.Count(r => r.PhoneNumberNormalized == p && r.CreatedAtUtc >= since));

        public Task<IReadOnlyList<DateTime>> GetIssuedAtSinceAsync(string p, DateTime since, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<DateTime>>(
                _rows.Where(r => r.PhoneNumberNormalized == p && r.CreatedAtUtc >= since).Select(r => r.CreatedAtUtc).ToList());

        public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class SentSms : ISmsSender
    {
        public Task<Result<SmsDispatchReceipt>> SendOtpAsync(string phoneNumberInternational, string otpCode, CancellationToken cancellationToken = default) =>
            Task.FromResult(Result.Success(new SmsDispatchReceipt("req-1", "test")));
    }

    private sealed class PlainHasher : IPasswordHasher
    {
        public string Hash(string plainText) => "h:" + plainText;
        public bool Verify(string plainText, string hash) => hash == "h:" + plainText;
    }

    private sealed class MovingClock(Func<DateTime> now) : IClock
    {
        public DateTime UtcNow => now();
    }

    private sealed class NoAnalytics : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent analyticsEvent, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }
}
