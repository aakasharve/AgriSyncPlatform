// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using FluentAssertions;
using User.Domain.Security;
using Xunit;

namespace UserDomainTests.Pilot;

public sealed class PilotCodeEntityTests
{
    private static readonly DateTime Now = new(2026, 12, 10, 6, 0, 0, DateTimeKind.Utc);
    private const string Hash = "19fd6b6126cf98f144c7c774166d42d3a8c0afaa4197ecfd7f29d7be54eb9549";

    [Fact]
    public void An_issued_code_waits_with_no_redeemer()
    {
        var code = PilotCode.Issue(Guid.NewGuid(), Hash, "pilot-1", Now);

        code.Status.Should().Be(PilotCodeStatus.Issued);
        code.CodeHash.Should().Be(Hash);
        code.BatchLabel.Should().Be("pilot-1");
        code.CreatedAtUtc.Should().Be(Now);
        code.RedeemedByUserId.Should().BeNull();
        code.RedeemedAtUtc.Should().BeNull();
    }

    [Fact]
    public void The_status_numbers_are_the_stored_numbers()
    {
        ((short)PilotCodeStatus.Issued).Should().Be(0);
        ((short)PilotCodeStatus.Redeemed).Should().Be(1);
        ((short)PilotCodeStatus.Revoked).Should().Be(2);
    }

    [Fact]
    public void Redeeming_records_who_and_when()
    {
        var code = PilotCode.Issue(Guid.NewGuid(), Hash, "pilot-1", Now);
        var user = Guid.NewGuid();

        code.Redeem(user, Now.AddMinutes(5));

        code.Status.Should().Be(PilotCodeStatus.Redeemed);
        code.RedeemedByUserId.Should().Be(user);
        code.RedeemedAtUtc.Should().Be(Now.AddMinutes(5));
    }

    [Fact]
    public void A_redeemed_code_cannot_be_redeemed_again_by_anyone()
    {
        var code = PilotCode.Issue(Guid.NewGuid(), Hash, "pilot-1", Now);
        var first = Guid.NewGuid();
        code.Redeem(first, Now);

        var again = () => code.Redeem(Guid.NewGuid(), Now.AddMinutes(1));

        again.Should().Throw<InvalidOperationException>();
        code.RedeemedByUserId.Should().Be(first, "the first redeemer keeps it for life");
    }

    [Fact]
    public void A_revoked_code_cannot_be_redeemed()
    {
        var code = PilotCode.Issue(Guid.NewGuid(), Hash, "pilot-1", Now);
        code.Revoke();

        var act = () => code.Redeem(Guid.NewGuid(), Now);

        code.Status.Should().Be(PilotCodeStatus.Revoked);
        act.Should().Throw<InvalidOperationException>();
    }

    [Fact]
    public void A_redeemed_code_cannot_be_revoked_because_its_account_exists()
    {
        var code = PilotCode.Issue(Guid.NewGuid(), Hash, "pilot-1", Now);
        code.Redeem(Guid.NewGuid(), Now);

        var act = () => code.Revoke();

        act.Should().Throw<InvalidOperationException>();
        code.Status.Should().Be(PilotCodeStatus.Redeemed);
    }
}
