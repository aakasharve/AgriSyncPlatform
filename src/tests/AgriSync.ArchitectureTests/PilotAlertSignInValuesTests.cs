// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9)
using FluentAssertions;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using User.Domain.Security;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// <c>alert.signInFailed</c> reads <c>public.otp_challenges</c> as stored, and ShramSafal may not import the User context, so
/// the alert keeps its own copy of the stored values. This pins the copy to the User context's enums: a renumbering there
/// fails here instead of silently turning the alert off.
/// </summary>
public sealed class PilotAlertSignInValuesTests
{
    [Fact]
    public void Sign_in_code_values_match_the_user_context()
    {
        PilotAlerts.FarmerAppPurpose.Should().Be((short)OtpPurpose.FarmerApp);
        PilotAlerts.CodeConsumed.Should().Be((int)OtpChallengeStatus.Consumed);
        PilotAlerts.CodeExpired.Should().Be((int)OtpChallengeStatus.Expired);
        PilotAlerts.CodeLockedOut.Should().Be((int)OtpChallengeStatus.LockedOut);
    }
}
