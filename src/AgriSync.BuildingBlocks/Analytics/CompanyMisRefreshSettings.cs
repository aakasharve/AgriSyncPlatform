using System;
using System.Globalization;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace AgriSync.BuildingBlocks.Analytics;

/// <summary>
/// How often the Company MIS views are refreshed: the setting <c>CompanyMis:RefreshIntervalMinutes</c>, a whole
/// number of minutes from 1 to 1440 (one day), default 60.
///
/// <para>
/// Two readers, one parse: <c>MisRefreshJob</c> refreshes on this cadence, and the Control Room calls a Company MIS
/// number stale ("not measured") when it is older than twice this interval. Both must read it the same way, so the
/// rule lives here, in BuildingBlocks, where every context can reach it.
/// </para>
///
/// <para>
/// A missing, non-numeric, below-1 or above-1440 value falls back to 60 minutes, with one Warning naming the setting
/// and the value. The upper bound exists because <c>Task.Delay</c> refuses waits of about 49 days or more, and an
/// exception there would stop the host; a day was the old cadence, so nothing sensible lies beyond it.
/// </para>
///
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22
/// </summary>
public static class CompanyMisRefreshSettings
{
    /// <summary>The configuration key (environment variable <c>CompanyMis__RefreshIntervalMinutes</c>).</summary>
    public const string RefreshIntervalMinutesKey = "CompanyMis:RefreshIntervalMinutes";

    /// <summary>The interval used when the setting is missing or invalid.</summary>
    public const int DefaultRefreshIntervalMinutes = 60;

    /// <summary>The shortest accepted interval.</summary>
    public const int MinRefreshIntervalMinutes = 1;

    /// <summary>The longest accepted interval: one day, the old cadence.</summary>
    public const int MaxRefreshIntervalMinutes = 1440;

    /// <summary>The fallback interval as a <see cref="TimeSpan"/>.</summary>
    public static TimeSpan DefaultRefreshInterval { get; } = TimeSpan.FromMinutes(DefaultRefreshIntervalMinutes);

    /// <summary>
    /// Parses a raw setting value. Pure: no logging. <see cref="CompanyMisRefreshInterval.Problem"/> is null when the
    /// value was used, and says what was wrong when the default was used instead.
    /// </summary>
    public static CompanyMisRefreshInterval ParseRefreshInterval(string? raw)
    {
        if (raw is null)
        {
            return Fallback("is not set");
        }

        if (!int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var minutes))
        {
            return Fallback($"'{raw.Trim()}' is not a whole number of minutes");
        }

        if (minutes < MinRefreshIntervalMinutes)
        {
            return Fallback($"{minutes} is below the minimum of {MinRefreshIntervalMinutes}");
        }

        if (minutes > MaxRefreshIntervalMinutes)
        {
            return Fallback($"{minutes} is above the maximum of {MaxRefreshIntervalMinutes} (one day)");
        }

        return new CompanyMisRefreshInterval(TimeSpan.FromMinutes(minutes), Problem: null);
    }

    /// <summary>
    /// Reads <see cref="RefreshIntervalMinutesKey"/> from <paramref name="configuration"/>. When the default is used
    /// instead, logs exactly one Warning saying why.
    /// </summary>
    public static TimeSpan ResolveRefreshInterval(IConfiguration? configuration, ILogger logger)
    {
        ArgumentNullException.ThrowIfNull(logger);

        var parsed = ParseRefreshInterval(configuration?[RefreshIntervalMinutesKey]);
        if (parsed.Problem is not null)
        {
            logger.LogWarning(
                "Setting {Setting} {Problem}; using the default of {DefaultMinutes} minutes.",
                RefreshIntervalMinutesKey,
                parsed.Problem,
                DefaultRefreshIntervalMinutes);
        }

        return parsed.Interval;
    }

    private static CompanyMisRefreshInterval Fallback(string problem) => new(DefaultRefreshInterval, problem);
}

/// <summary>The parsed refresh interval, and why the default was used when it was.</summary>
/// <param name="Interval">The interval to use.</param>
/// <param name="Problem">Null when the setting was valid; otherwise what was wrong with it.</param>
public readonly record struct CompanyMisRefreshInterval(TimeSpan Interval, string? Problem);
