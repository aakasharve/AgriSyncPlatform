// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1, architect C2) - fail closed when the gate is ON without its key.
using FluentAssertions;
using User.Application.UseCases.Auth.PilotCodes;
using Xunit;

namespace UserDomainTests.Pilot;

public sealed class PilotCodeStartupGuardTests
{
    private static readonly string GoodPepper = new('p', PilotCodeOptions.MinimumPepperLength);

    [Fact]
    public void The_gate_is_off_by_default_and_needs_no_key()
    {
        var options = new PilotCodeOptions();

        options.PilotCodesRequired.Should().BeFalse("the gate is off unless it is switched on, so demo and e2e logins work");
        var act = () => PilotCodeStartupGuard.EnsureSafe(options);
        act.Should().NotThrow();
    }

    [Fact]
    public void With_the_gate_off_a_missing_or_short_key_is_fine()
    {
        var act = () => PilotCodeStartupGuard.EnsureSafe(new PilotCodeOptions { PilotCodesRequired = false, PilotCodePepper = "short" });
        act.Should().NotThrow();
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void With_the_gate_on_a_missing_key_stops_the_start(string? pepper)
    {
        var act = () => PilotCodeStartupGuard.EnsureSafe(new PilotCodeOptions { PilotCodesRequired = true, PilotCodePepper = pepper });

        act.Should().Throw<InvalidOperationException>().WithMessage("*Auth:PilotCodePepper*");
    }

    [Fact]
    public void With_the_gate_on_a_key_one_character_short_stops_the_start_and_the_message_does_not_carry_the_key()
    {
        var shortKey = new string('k', PilotCodeOptions.MinimumPepperLength - 1);

        var act = () => PilotCodeStartupGuard.EnsureSafe(new PilotCodeOptions { PilotCodesRequired = true, PilotCodePepper = shortKey });

        var thrown = act.Should().Throw<InvalidOperationException>().Which;
        thrown.Message.Should().Contain("Auth:PilotCodePepper").And.Contain("32");
        thrown.Message.Should().NotContain(shortKey, "a message names the setting, never a value");
    }

    [Fact]
    public void With_the_gate_on_a_key_of_exactly_the_minimum_length_starts()
    {
        var act = () => PilotCodeStartupGuard.EnsureSafe(new PilotCodeOptions { PilotCodesRequired = true, PilotCodePepper = GoodPepper });
        act.Should().NotThrow();
    }

    [Fact]
    public void The_production_placeholder_is_not_a_key()
    {
        // "OVERRIDE_VIA_ENVIRONMENT_VARIABLE" is 34 characters: long enough to pass a length test, and still not a key.
        var act = () => PilotCodeStartupGuard.EnsureSafe(
            new PilotCodeOptions { PilotCodesRequired = true, PilotCodePepper = "OVERRIDE_VIA_ENVIRONMENT_VARIABLE" });

        act.Should().Throw<InvalidOperationException>().WithMessage("*Auth:PilotCodePepper*");
    }
}
