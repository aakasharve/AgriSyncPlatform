// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 7) - the per-number lockout's own rules.
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using User.Application.UseCases.Auth;
using User.Domain.Security;
using Xunit;

namespace UserDomainTests.Auth;

public sealed class SignInLockoutTests
{
    private const string Phone = "9876543210";
    private static readonly DateTime Start = new(2026, 12, 31, 4, 0, 0, DateTimeKind.Utc);

    private sealed class MovingClock : IClock
    {
        public DateTime UtcNow { get; set; } = Start;
    }

    private static (SignInLockout Lockout, MovingClock Clock) Build()
    {
        var clock = new MovingClock();
        return (SignInLockoutTestKit.Over(new SignInLockoutTestKit.ListFailureLog(), clock), clock);
    }

    [Fact]
    public void The_password_lock_opens_again_once_the_oldest_wrong_try_is_older_than_the_window()
    {
        var (lockout, clock) = Build();
        for (var i = 0; i < SignInLockout.PasswordFailuresAllowed; i++)
        {
            lockout.PasswordFailed(Phone);
            clock.UtcNow = clock.UtcNow.AddMinutes(1);
        }

        lockout.IsPasswordLocked(Phone).Should().BeTrue();

        // The first wrong try was at Start; one minute past Start + window it no longer counts: 4 left in the window.
        clock.UtcNow = Start + SignInLockout.PasswordWindow + TimeSpan.FromSeconds(1);
        lockout.IsPasswordLocked(Phone).Should().BeFalse();
    }

    [Fact]
    public void Codes_count_per_door_so_the_control_room_door_does_not_lock_the_farmer_app()
    {
        var (lockout, _) = Build();
        for (var i = 0; i < SignInLockout.CodeFailuresAllowed; i++)
        {
            lockout.CodeFailed(Phone, OtpPurpose.ControlRoomDoor);
        }

        lockout.IsCodeLocked(Phone, OtpPurpose.ControlRoomDoor).Should().BeTrue();
        lockout.IsCodeLocked(Phone, OtpPurpose.FarmerApp).Should().BeFalse();
        lockout.IsPasswordLocked(Phone).Should().BeFalse("a wrong code is not a wrong password");
    }

    [Fact]
    public void A_right_code_forgets_the_wrong_ones_of_that_door()
    {
        var (lockout, _) = Build();
        for (var i = 0; i < SignInLockout.CodeFailuresAllowed - 1; i++)
        {
            lockout.CodeFailed(Phone, OtpPurpose.FarmerApp);
        }

        lockout.CodeSucceeded(Phone, OtpPurpose.FarmerApp);
        lockout.CodeFailed(Phone, OtpPurpose.FarmerApp);

        lockout.IsCodeLocked(Phone, OtpPurpose.FarmerApp).Should().BeFalse();
    }

    [Fact]
    public void The_refusals_reuse_the_codes_the_phones_already_know_and_say_why()
    {
        SignInLockout.CodeLocked.Code.Should().Be("otp.locked_out", "every installed phone already reads it as too many tries (P11)");
        SignInLockout.CodeLocked.Description.Should().Be("Too many wrong codes for this number. Wait an hour, then ask for a new code.");
        SignInLockout.PasswordLocked.Code.Should().Be("auth.locked_out");
        SignInLockout.PasswordLocked.Description.Should().Be("Too many wrong passwords for this number. Wait 15 minutes, then try again.");
    }
}
