// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 7, sec-backend H3: "no per-account lockout").
//
// The REAL /user/auth/login and /user/auth/verify-otp routes and handlers on a TestServer (AuthRouteHost). A wrong password or a
// wrong sign-in code is now counted per phone number, across addresses and across codes: past the limit the number is refused
// BEFORE the password or the code is checked, so a correct guess made while locked is worth nothing.
using System.Text.Json;
using FluentAssertions;
using User.Application.UseCases.Auth;
using User.Domain.Security;
using Xunit;

namespace User.Api.Tests.Auth;

public sealed class SignInLockoutRouteTests : IAsyncLifetime
{
    private const string Login = "/user/auth/login";
    private const string Verify = "/user/auth/verify-otp";

    private readonly AuthRouteHost _host = new();

    public Task InitializeAsync() => _host.InitializeAsync();

    public Task DisposeAsync() => _host.DisposeAsync();

    private Task<AuthRouteHost.Reply> PasswordAsync(string phone, string password) =>
        _host.PostAsync(Login, new { phone, password }, platformHeader: null, origin: null);

    private Task<AuthRouteHost.Reply> CodeAsync(string phone, string otp) =>
        _host.PostAsync(Verify, new { phone, otp }, platformHeader: null, origin: null);

    private static string ErrorOf(AuthRouteHost.Reply reply) =>
        reply.Body.ValueKind == JsonValueKind.Object && reply.Body.TryGetProperty("error", out var e) ? e.GetString()! : "";

    private static string MessageOf(AuthRouteHost.Reply reply) =>
        reply.Body.ValueKind == JsonValueKind.Object && reply.Body.TryGetProperty("message", out var m) ? m.GetString()! : "";

    // ── password sign-in ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task After_five_wrong_passwords_even_the_right_one_is_refused_with_429_and_the_words_say_why()
    {
        var (phone, _) = _host.SeedUser();
        for (var i = 0; i < SignInLockout.PasswordFailuresAllowed; i++)
        {
            (await PasswordAsync(phone, "wrong-" + i)).Status.Should().Be(401);
        }

        var locked = await PasswordAsync(phone, AuthRouteHost.Password);

        locked.Status.Should().Be(429, locked.Raw);
        ErrorOf(locked).Should().Be(SignInLockout.PasswordLockedCode);
        MessageOf(locked).Should().Be(SignInLockout.PasswordLockedMessage);
        MessageOf(locked).Should().StartWith("Too many wrong passwords for this number.");
        locked.SetsRefreshCookie.Should().BeFalse();
    }

    [Fact]
    public async Task Four_wrong_passwords_then_the_right_one_signs_in_and_starts_the_count_again()
    {
        var (phone, _) = _host.SeedUser();
        for (var i = 0; i < SignInLockout.PasswordFailuresAllowed - 1; i++)
        {
            (await PasswordAsync(phone, "wrong-" + i)).Status.Should().Be(401);
        }

        (await PasswordAsync(phone, AuthRouteHost.Password)).Status.Should().Be(200);

        for (var i = 0; i < SignInLockout.PasswordFailuresAllowed - 1; i++)
        {
            (await PasswordAsync(phone, "again-" + i)).Status.Should().Be(401);
        }

        (await PasswordAsync(phone, AuthRouteHost.Password)).Status.Should().Be(200, "a success forgets the earlier wrong tries");
    }

    [Fact]
    public async Task One_locked_number_does_not_lock_another()
    {
        var (locked, _) = _host.SeedUser();
        var (other, _) = _host.SeedUser();
        for (var i = 0; i <= SignInLockout.PasswordFailuresAllowed; i++)
        {
            await PasswordAsync(locked, "wrong-" + i);
        }

        (await PasswordAsync(other, AuthRouteHost.Password)).Status.Should().Be(200);
    }

    [Fact]
    public async Task A_number_with_no_account_is_counted_the_same_so_the_answers_do_not_tell_who_has_one()
    {
        var phone = AuthRouteHost.NewPhone();
        for (var i = 0; i < SignInLockout.PasswordFailuresAllowed; i++)
        {
            (await PasswordAsync(phone, "wrong-" + i)).Status.Should().Be(401);
        }

        var locked = await PasswordAsync(phone, "wrong-again");

        locked.Status.Should().Be(429);
        ErrorOf(locked).Should().Be(SignInLockout.PasswordLockedCode);
    }

    // ── SMS sign-in codes ────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task After_ten_wrong_codes_over_two_codes_a_new_code_is_refused_before_it_is_checked()
    {
        var (phone, _) = _host.SeedUser();
        var wrong = 0;
        while (wrong < SignInLockout.CodeFailuresAllowed)
        {
            _host.SeedOtpFor(phone); // a fresh code each time the last one is used up (5 tries each)
            for (var i = 0; i < 5 && wrong < SignInLockout.CodeFailuresAllowed; i++, wrong++)
            {
                (await CodeAsync(phone, "000000")).Status.Should().BeOneOf(401, 429);
            }
        }

        _host.SeedOtpFor(phone);
        var fresh = await _host.Otps.GetPendingByPhoneAsync(phone, OtpPurpose.FarmerApp);

        var locked = await CodeAsync(phone, AuthRouteHost.Otp);

        locked.Status.Should().Be(429, locked.Raw);
        ErrorOf(locked).Should().Be("otp.locked_out", "the code every installed phone already reads as 'too many'");
        MessageOf(locked).Should().Be(SignInLockout.CodeLockedMessage);
        MessageOf(locked).Should().StartWith("Too many wrong codes for this number.");
        fresh!.AttemptCount.Should().Be(0, "a locked number's code is not even checked, so it is not used up");
        locked.SetsRefreshCookie.Should().BeFalse();
    }

    [Fact]
    public async Task Nine_wrong_codes_then_the_right_one_signs_in()
    {
        var (phone, _) = _host.SeedUser();
        _host.SeedOtpFor(phone);
        for (var i = 0; i < 5; i++)
        {
            // The fifth wrong try uses the code up (the code's own limit, as before); none of these is the lockout.
            var reply = await CodeAsync(phone, "000000");
            reply.Status.Should().BeOneOf(401, 429);
            MessageOf(reply).Should().NotBe(SignInLockout.CodeLockedMessage);
        }

        _host.SeedOtpFor(phone); // the first code is used up, so this one is the pending code
        for (var i = 0; i < SignInLockout.CodeFailuresAllowed - 1 - 5; i++)
        {
            (await CodeAsync(phone, "000000")).Status.Should().Be(401);
        }

        var right = await CodeAsync(phone, AuthRouteHost.Otp);

        right.Status.Should().Be(200, right.Raw);
    }
}
