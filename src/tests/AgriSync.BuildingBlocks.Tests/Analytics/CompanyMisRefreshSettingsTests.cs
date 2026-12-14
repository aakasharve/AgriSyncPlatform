// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — 11 Dec 2026: the MIS refresh interval is a setting, default 60 minutes.
using AgriSync.BuildingBlocks.Analytics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Xunit;

namespace AgriSync.BuildingBlocks.Tests.Analytics;

/// <summary>
/// <c>CompanyMis:RefreshIntervalMinutes</c>: how often <c>MisRefreshJob</c> refreshes the Company MIS views, and the
/// setting the Control Room reads to call a number stale (older than twice the interval). A missing, non-numeric,
/// below-1 or above-one-day value falls back to 60 minutes with exactly one Warning.
/// </summary>
public sealed class CompanyMisRefreshSettingsTests
{
    [Fact]
    public void The_setting_name_and_default_are_the_ones_the_control_room_reads()
    {
        Assert.Equal("CompanyMis:RefreshIntervalMinutes", CompanyMisRefreshSettings.RefreshIntervalMinutesKey);
        Assert.Equal(60, CompanyMisRefreshSettings.DefaultRefreshIntervalMinutes);
    }

    [Fact]
    public void A_missing_setting_falls_back_to_60_minutes_with_one_warning()
    {
        var logger = new ListLogger();

        var interval = CompanyMisRefreshSettings.ResolveRefreshInterval(Config(value: null), logger);

        Assert.Equal(TimeSpan.FromMinutes(60), interval);
        var warning = Assert.Single(logger.Lines);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Contains("CompanyMis:RefreshIntervalMinutes", warning.Text);
        Assert.Contains("not set", warning.Text);
    }

    [Fact]
    public void No_configuration_at_all_falls_back_to_60_minutes_with_one_warning()
    {
        var logger = new ListLogger();

        var interval = CompanyMisRefreshSettings.ResolveRefreshInterval(configuration: null, logger);

        Assert.Equal(TimeSpan.FromMinutes(60), interval);
        Assert.Equal(LogLevel.Warning, Assert.Single(logger.Lines).Level);
    }

    [Theory]
    [InlineData("1", 1)]
    [InlineData("15", 15)]
    [InlineData("60", 60)]
    [InlineData(" 90 ", 90)]
    [InlineData("1440", 1440)]
    public void A_valid_whole_number_of_minutes_is_used_and_logs_nothing(string value, int expectedMinutes)
    {
        var logger = new ListLogger();

        var interval = CompanyMisRefreshSettings.ResolveRefreshInterval(Config(value), logger);

        Assert.Equal(TimeSpan.FromMinutes(expectedMinutes), interval);
        Assert.Empty(logger.Lines);
        Assert.Null(CompanyMisRefreshSettings.ParseRefreshInterval(value).Problem);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("abc")]
    [InlineData("1.5")]
    [InlineData("60m")]
    [InlineData("0")]
    [InlineData("-5")]
    [InlineData("1441")]
    [InlineData("99999999999")]
    public void An_invalid_value_falls_back_to_60_minutes_with_one_warning_naming_the_value(string value)
    {
        var logger = new ListLogger();

        var interval = CompanyMisRefreshSettings.ResolveRefreshInterval(Config(value), logger);

        Assert.Equal(TimeSpan.FromMinutes(60), interval);
        var warning = Assert.Single(logger.Lines);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Contains("CompanyMis:RefreshIntervalMinutes", warning.Text);
        Assert.Contains(value.Trim(), warning.Text);
        Assert.Contains("60", warning.Text);
        Assert.NotNull(CompanyMisRefreshSettings.ParseRefreshInterval(value).Problem);
    }

    private static IConfiguration Config(string? value)
    {
        var values = new Dictionary<string, string?>();
        if (value is not null)
        {
            values[CompanyMisRefreshSettings.RefreshIntervalMinutesKey] = value;
        }

        return new ConfigurationBuilder().AddInMemoryCollection(values).Build();
    }

    private sealed class ListLogger : ILogger
    {
        public List<(LogLevel Level, string Text)> Lines { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Add((logLevel, formatter(state, exception)));
    }
}
