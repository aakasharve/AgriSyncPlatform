// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
// The pilot-code gate on the REAL sign-in routes and handlers (TestServer). Only the persistence ports are in memory;
// the code table's one-transaction behaviour is proven on real Postgres (ShramSafal.Sync.IntegrationTests/Pilot).
using System.Text.Json;
using FluentAssertions;
using User.Api.Tests.Auth;
using User.Domain.Security;
using Xunit;

namespace User.Api.Tests.Pilot;

public sealed class PilotRouteTests : IAsyncLifetime
{
    private static readonly string Pepper = "route-test-pepper-" + new string('x', 24);

    private static readonly IReadOnlyDictionary<string, string?> GateOn = new Dictionary<string, string?>
    {
        ["Auth:PilotCodesRequired"] = "true",
        ["Auth:PilotCodePepper"] = Pepper,
    };

    private readonly AuthRouteHost _on = new(GateOn);
    private readonly AuthRouteHost _off = new();

    public async Task InitializeAsync()
    {
        await _on.InitializeAsync();
        await _off.InitializeAsync();
    }

    public async Task DisposeAsync()
    {
        await _on.DisposeAsync();
        await _off.DisposeAsync();
    }

    private string IssueCode(AuthRouteHost host, PilotCodeStatus status = PilotCodeStatus.Issued)
    {
        var shown = PilotCodeFormat.Generate();
        host.Codes.Add(PilotCodeFormat.Hash(shown, Pepper), status);
        return shown;
    }

    private static string[] KeysOf(JsonElement body) => body.EnumerateObject().Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal).ToArray();

    // ───────────── start-otp ─────────────

    [Fact]
    public async Task Start_otp_for_a_stranger_with_no_code_is_403_PILOT_CODE_REQUIRED_and_sends_nothing()
    {
        var phone = AuthRouteHost.NewPhone();

        var reply = await _on.PostAsync("/user/auth/start-otp", new { phone }, null, null);

        reply.Status.Should().Be(403, reply.Raw);
        reply.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_REQUIRED");
        reply.Body.GetProperty("message").GetString().Should().NotBeNullOrWhiteSpace();
        (await _on.Otps.GetPendingByPhoneAsync(phone, OtpPurpose.FarmerApp)).Should().BeNull("no challenge, so no SMS, was made");
    }

    [Fact]
    public async Task Start_otp_for_a_stranger_with_a_wrong_code_is_403_PILOT_CODE_INVALID()
    {
        var reply = await _on.PostAsync("/user/auth/start-otp", new { phone = AuthRouteHost.NewPhone(), pilotCode = "SS-ZZZZ-ZZZZ" }, null, null);

        reply.Status.Should().Be(403, reply.Raw);
        reply.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_INVALID");
    }

    [Fact]
    public async Task Start_otp_for_a_stranger_with_a_used_code_is_403_PILOT_CODE_USED()
    {
        var spent = IssueCode(_on, PilotCodeStatus.Redeemed);

        var reply = await _on.PostAsync("/user/auth/start-otp", new { phone = AuthRouteHost.NewPhone(), pilotCode = spent }, null, null);

        reply.Status.Should().Be(403, reply.Raw);
        reply.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_USED");
    }

    [Fact]
    public async Task Start_otp_for_a_stranger_with_a_good_code_is_200_with_exactly_the_old_fields_and_the_code_is_not_used_up()
    {
        var code = IssueCode(_on);
        var phone = AuthRouteHost.NewPhone();

        var reply = await _on.PostAsync("/user/auth/start-otp", new { phone, pilotCode = code }, null, null);

        reply.Status.Should().Be(200, reply.Raw);
        KeysOf(reply.Body).Should().Equal("expiresAtUtc", "phoneNumberNormalized", "provider", "resendAfterSeconds");
        _on.Codes.StatusOf(PilotCodeFormat.Hash(code, Pepper)).Should().Be(PilotCodeStatus.Issued);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task P11_an_old_style_start_otp_body_from_a_known_phone_works_with_the_gate_on_and_off(bool gateOn)
    {
        var host = gateOn ? _on : _off;
        var (phone, _) = host.SeedUser();

        var reply = await host.PostAsync("/user/auth/start-otp", new { phone }, null, null);

        reply.Status.Should().Be(200, reply.Raw);
        KeysOf(reply.Body).Should().Equal("expiresAtUtc", "phoneNumberNormalized", "provider", "resendAfterSeconds");
    }

    [Fact]
    public async Task With_the_gate_off_a_stranger_needs_no_code()
    {
        var reply = await _off.PostAsync("/user/auth/start-otp", new { phone = AuthRouteHost.NewPhone() }, null, null);

        reply.Status.Should().Be(200, reply.Raw);
    }

    // ───────────── verify-otp ─────────────

    [Fact]
    public async Task Verify_otp_for_a_stranger_with_no_code_is_403_and_the_same_sms_code_then_signs_him_up_with_a_good_one()
    {
        var phone = _on.SeedOtpFor(AuthRouteHost.NewPhone());

        var refused = await _on.PostAsync("/user/auth/verify-otp", new { phone, otp = AuthRouteHost.Otp }, null, null);
        refused.Status.Should().Be(403, refused.Raw);
        refused.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_REQUIRED");
        (await _on.Users.GetByPhoneAsync(DomainPhone(phone))).Should().BeNull("no account was made");

        var code = IssueCode(_on);
        var ok = await _on.PostAsync("/user/auth/verify-otp", new { phone, otp = AuthRouteHost.Otp, pilotCode = code }, null, null);

        ok.Status.Should().Be(200, "the refusal did not burn the SMS code: " + ok.Raw);
        ok.Body.GetProperty("createdNewUser").GetBoolean().Should().BeTrue();
        _on.Codes.StatusOf(PilotCodeFormat.Hash(code, Pepper)).Should().Be(PilotCodeStatus.Redeemed);
    }

    [Fact]
    public async Task Verify_otp_success_adds_no_field_to_the_old_web_or_android_response_P11()
    {
        var webPhone = _on.SeedOtpFor(AuthRouteHost.NewPhone());
        var web = await _on.PostAsync(
            "/user/auth/verify-otp", new { phone = webPhone, otp = AuthRouteHost.Otp, pilotCode = IssueCode(_on) }, null, "https://app.shramsafal.in");
        web.Status.Should().Be(200, web.Raw);
        KeysOf(web.Body).Should().Equal("accessToken", "accountName", "createdNewUser", "deviceCheckRequired", "expiresAtUtc", "userId");

        var nativePhone = _on.SeedOtpFor(AuthRouteHost.NewPhone());
        var native = await _on.PostAsync(
            "/user/auth/verify-otp", new { phone = nativePhone, otp = AuthRouteHost.Otp, pilotCode = IssueCode(_on) }, "android", "https://localhost");
        native.Status.Should().Be(200, native.Raw);
        KeysOf(native.Body).Should().Equal("accessToken", "accountName", "createdNewUser", "deviceCheckRequired", "expiresAtUtc", "refreshToken", "userId");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task P11_an_old_style_verify_otp_body_from_a_known_phone_signs_in_with_the_gate_on_and_off(bool gateOn)
    {
        var host = gateOn ? _on : _off;
        var (phone, userId) = host.SeedUser();
        host.SeedOtpFor(phone);

        var reply = await host.PostAsync("/user/auth/verify-otp", new { phone, otp = AuthRouteHost.Otp }, null, null);

        reply.Status.Should().Be(200, reply.Raw);
        reply.Body.GetProperty("userId").GetGuid().Should().Be(userId);
        reply.Body.GetProperty("createdNewUser").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task A_returning_phone_signs_in_with_or_without_its_spent_code()
    {
        var code = IssueCode(_on);
        var phone = _on.SeedOtpFor(AuthRouteHost.NewPhone());
        (await _on.PostAsync("/user/auth/verify-otp", new { phone, otp = AuthRouteHost.Otp, pilotCode = code }, null, null))
            .Status.Should().Be(200);

        // Back again later: a fresh SMS code, no pilot code.
        _on.SeedOtpFor(phone);
        var noCode = await _on.PostAsync("/user/auth/verify-otp", new { phone, otp = AuthRouteHost.Otp }, null, null);
        noCode.Status.Should().Be(200, noCode.Raw);
        noCode.Body.GetProperty("createdNewUser").GetBoolean().Should().BeFalse();

        // And once more typing the code he was given.
        _on.SeedOtpFor(phone);
        var withCode = await _on.PostAsync("/user/auth/verify-otp", new { phone, otp = AuthRouteHost.Otp, pilotCode = code }, null, null);
        withCode.Status.Should().Be(200, withCode.Raw);
    }

    [Fact]
    public async Task A_second_stranger_with_the_same_code_is_403_USED()
    {
        var code = IssueCode(_on);
        var first = _on.SeedOtpFor(AuthRouteHost.NewPhone());
        (await _on.PostAsync("/user/auth/verify-otp", new { phone = first, otp = AuthRouteHost.Otp, pilotCode = code }, null, null)).Status.Should().Be(200);

        var second = await _on.PostAsync("/user/auth/start-otp", new { phone = AuthRouteHost.NewPhone(), pilotCode = code }, null, null);

        second.Status.Should().Be(403, second.Raw);
        second.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_USED");
    }

    // ───────────── register ─────────────

    [Fact]
    public async Task Register_is_403_for_a_stranger_with_no_code_when_the_gate_is_on_and_works_with_one()
    {
        var phone = AuthRouteHost.NewPhone();

        var refused = await _on.PostAsync("/user/auth/register", new { phone, password = AuthRouteHost.Password, displayName = "Test User" }, null, null);
        refused.Status.Should().Be(403, refused.Raw);
        refused.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_REQUIRED");
        (await _on.Users.ExistsByPhoneAsync(DomainPhone(phone))).Should().BeFalse();

        var code = IssueCode(_on);
        var ok = await _on.PostAsync(
            "/user/auth/register", new { phone, password = AuthRouteHost.Password, displayName = "Test User", pilotCode = code }, null, null);
        ok.Status.Should().Be(200, ok.Raw);
        _on.Codes.StatusOf(PilotCodeFormat.Hash(code, Pepper)).Should().Be(PilotCodeStatus.Redeemed);
    }

    [Fact]
    public async Task P11_an_old_style_register_body_still_works_with_the_gate_off()
    {
        var reply = await _off.PostAsync(
            "/user/auth/register", new { phone = AuthRouteHost.NewPhone(), password = AuthRouteHost.Password, displayName = "Test User" }, null, null);

        reply.Status.Should().Be(200, reply.Raw);
    }

    // ───────────── guess limiter ─────────────

    [Fact]
    public async Task Ten_wrong_codes_close_the_door_with_429_and_that_includes_a_right_code_but_not_a_known_phone()
    {
        await using var fresh = new FreshHost(GateOn);
        var host = fresh.Host;
        var (known, _) = host.SeedUser();

        for (var i = 0; i < 10; i++)
        {
            var wrong = await host.PostAsync("/user/auth/start-otp", new { phone = AuthRouteHost.NewPhone(), pilotCode = "SS-WRNG-" + i.ToString("0000") }, null, null);
            wrong.Status.Should().Be(403, wrong.Raw);
        }

        var code = IssueCode(host);
        var blocked = await host.PostAsync("/user/auth/start-otp", new { phone = AuthRouteHost.NewPhone(), pilotCode = code }, null, null);
        blocked.Status.Should().Be(429, blocked.Raw);
        blocked.Body.GetProperty("error").GetString().Should().Be("otp.rate_limited_pilot_code");

        var blockedVerify = await host.PostAsync("/user/auth/verify-otp", new { phone = host.SeedOtpFor(AuthRouteHost.NewPhone()), otp = AuthRouteHost.Otp, pilotCode = code }, null, null);
        blockedVerify.Status.Should().Be(429, blockedVerify.Raw);

        var knownPhone = await host.PostAsync("/user/auth/start-otp", new { phone = known }, null, null);
        knownPhone.Status.Should().Be(200, "a farmer with an account is not locked out by guessers: " + knownPhone.Raw);
    }

    private static string DomainPhone(string phone) => global::User.Domain.Identity.PhoneNumber.Create(phone).Value;

    /// <summary>A host of its own, so the guess log of the limiter test starts empty and no other test spends its ten.</summary>
    private sealed class FreshHost : IAsyncDisposable
    {
        public FreshHost(IReadOnlyDictionary<string, string?> settings)
        {
            Host = new AuthRouteHost(settings);
            Host.InitializeAsync().GetAwaiter().GetResult();
        }

        public AuthRouteHost Host { get; }

        public async ValueTask DisposeAsync() => await Host.DisposeAsync();
    }
}
