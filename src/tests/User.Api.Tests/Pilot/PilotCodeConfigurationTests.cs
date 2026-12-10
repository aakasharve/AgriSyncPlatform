// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1, architect C2)
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using User.Application.UseCases.Auth.PilotCodes;
using Xunit;

namespace User.Api.Tests.Pilot;

public sealed class PilotCodeConfigurationTests
{
    private static readonly string GoodPepper = new('p', PilotCodeOptions.MinimumPepperLength);

    [Fact]
    public void The_options_read_the_two_settings_from_the_Auth_section()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Auth:PilotCodesRequired"] = "true",
            ["Auth:PilotCodePepper"] = GoodPepper,
        }).Build();

        var options = configuration.GetSection(PilotCodeOptions.SectionName).Get<PilotCodeOptions>()!;

        options.PilotCodesRequired.Should().BeTrue();
        options.PilotCodePepper.Should().Be(GoodPepper);
    }

    [Fact]
    public void The_shipped_appsettings_carry_the_gate_off_and_an_empty_key()
    {
        var path = Path.Combine(RepoRoot(), "src", "AgriSync.Bootstrapper", "appsettings.json");
        var configuration = new ConfigurationBuilder().AddJsonFile(path, optional: false).Build();

        configuration["Auth:PilotCodesRequired"].Should().Be("False", "the gate ships off");
        configuration["Auth:PilotCodePepper"].Should().BeEmpty("only an empty placeholder is committed: the key comes from the environment");
    }

    [Fact]
    public void AddUserApi_refuses_to_build_the_host_when_the_gate_is_on_and_the_key_is_missing()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Auth:PilotCodesRequired"] = "true",
        }).Build();

        var act = () => User.Api.DependencyInjection.AddUserApi(new Microsoft.Extensions.DependencyInjection.ServiceCollection(), configuration);

        act.Should().Throw<InvalidOperationException>().WithMessage("*Auth:PilotCodePepper*");
    }

    [Fact]
    public void AddUserApi_refuses_a_key_that_is_too_short_when_the_gate_is_on()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Auth:PilotCodesRequired"] = "true",
            ["Auth:PilotCodePepper"] = new string('k', PilotCodeOptions.MinimumPepperLength - 1),
        }).Build();

        var act = () => User.Api.DependencyInjection.AddUserApi(new Microsoft.Extensions.DependencyInjection.ServiceCollection(), configuration);

        act.Should().Throw<InvalidOperationException>().WithMessage("*Auth:PilotCodePepper*");
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "src", "AgriSync.Bootstrapper", "appsettings.json")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new InvalidOperationException("repo root not found");
    }
}
