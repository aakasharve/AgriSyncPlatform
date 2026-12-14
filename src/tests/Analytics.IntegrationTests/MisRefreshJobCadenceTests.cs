// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — 11 Dec 2026: the MIS refresh runs every interval (default 60 min), not once a day.
using AgriSync.Bootstrapper.Jobs;
using AgriSync.BuildingBlocks.Analytics;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Time.Testing;
using Xunit;

namespace Analytics.IntegrationTests;

/// <summary>
/// The cadence of <see cref="MisRefreshJob"/> on a fake clock: no database and no waiting an hour.
///
/// <para>The job used to refresh once a day at or after 02:00 UTC. The Control Room shows "not measured" for a
/// Company MIS number older than twice <c>CompanyMis:RefreshIntervalMinutes</c>, so a daily refresh would blank the
/// numbers for most of the day. Now: one run as soon as the job starts, then one run per interval.</para>
///
/// <para>Every run here FAILS (the connection string is not one, so the run stops before any network). That is
/// deliberate: it proves a failed run never stops the next one.</para>
/// </summary>
public sealed class MisRefreshJobCadenceTests
{
    private const string RunStartedText = "Starting a Company MIS view refresh run";
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(15);

    [Theory]
    [InlineData(null, 60)]
    [InlineData("15", 15)]
    [InlineData("not-a-number", 60)]
    public async Task Runs_at_start_then_once_per_interval_and_a_failed_run_never_stops_the_next(string? setting, int expectedMinutes)
    {
        var time = new TimerCountingTimeProvider(new DateTimeOffset(2026, 12, 11, 3, 0, 0, TimeSpan.Zero));
        var logger = new ListLogger<MisRefreshJob>();
        var values = new Dictionary<string, string?>
        {
            ["ConnectionStrings:AnalyticsDb"] = "this is not a connection string",
        };
        if (setting is not null)
        {
            values[CompanyMisRefreshSettings.RefreshIntervalMinutesKey] = setting;
        }

        var config = new ConfigurationBuilder().AddInMemoryCollection(values).Build();
        await using var provider = new ServiceCollection().AddSingleton<IConfiguration>(config).BuildServiceProvider();
        using var job = new MisRefreshJob(provider, logger, time);
        var interval = TimeSpan.FromMinutes(expectedMinutes);

        await job.StartAsync(CancellationToken.None);
        try
        {
            // Run 1: as soon as the job starts. No clock time has passed.
            await WaitUntilAsync(() => logger.Count(RunStartedText) == 1, logger, "the first run starts with the job");
            await WaitUntilAsync(() => time.TimersCreated == 1, logger, "after run 1 the job waits for its interval");
            logger.Lines.Should().Contain(
                l => l.Level == LogLevel.Error && l.Text.Contains("NOT refreshed"), "run 1 failed: there is no database");

            // One minute short of the interval: no second run.
            time.Advance(interval - TimeSpan.FromMinutes(1));
            await Task.Delay(250);
            logger.Count(RunStartedText).Should().Be(1, "no run may start before the interval has passed");

            // The interval is reached: run 2, although run 1 failed.
            time.Advance(TimeSpan.FromMinutes(1));
            await WaitUntilAsync(() => logger.Count(RunStartedText) == 2, logger, "a failed run never stops the next one");
            await WaitUntilAsync(() => time.TimersCreated == 2, logger, "after run 2 the job waits again");

            // And again one interval later.
            time.Advance(interval);
            await WaitUntilAsync(() => logger.Count(RunStartedText) == 3, logger, "the job keeps running once per interval");
        }
        finally
        {
            await job.StopAsync(CancellationToken.None);
        }

        logger.Lines.Should().Contain(
            l => l.Level == LogLevel.Information && l.Text.Contains($"every {expectedMinutes} minutes"),
            "the job logs the interval it runs on");
        logger.Lines.Count(l => l.Level == LogLevel.Warning && l.Text.Contains(CompanyMisRefreshSettings.RefreshIntervalMinutesKey))
            .Should().Be(setting == "15" ? 0 : 1, "a missing or invalid setting falls back to 60 with exactly one warning");
    }

    private static async Task WaitUntilAsync(Func<bool> condition, ListLogger<MisRefreshJob> logger, string because)
    {
        var deadline = DateTime.UtcNow + Patience;
        while (!condition())
        {
            if (DateTime.UtcNow > deadline)
            {
                throw new TimeoutException(
                    $"Timed out waiting: {because}. Log: " + string.Join(" | ", logger.Lines.Select(l => $"{l.Level}: {l.Text}")));
            }

            await Task.Delay(10);
        }
    }

    /// <summary>A <see cref="FakeTimeProvider"/> that also counts the timers made from it (one per Task.Delay).</summary>
    private sealed class TimerCountingTimeProvider(DateTimeOffset start) : TimeProvider
    {
        private readonly FakeTimeProvider _inner = new(start);
        private int _timersCreated;

        public int TimersCreated => Volatile.Read(ref _timersCreated);

        public void Advance(TimeSpan by) => _inner.Advance(by);

        public override DateTimeOffset GetUtcNow() => _inner.GetUtcNow();

        public override long GetTimestamp() => _inner.GetTimestamp();

        public override long TimestampFrequency => _inner.TimestampFrequency;

        public override TimeZoneInfo LocalTimeZone => _inner.LocalTimeZone;

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = _inner.CreateTimer(callback, state, dueTime, period);
            Interlocked.Increment(ref _timersCreated);
            return timer;
        }
    }

    private sealed class ListLogger<T> : ILogger<T>
    {
        private readonly object _gate = new();
        private readonly List<(LogLevel Level, string Text)> _lines = [];

        public List<(LogLevel Level, string Text)> Lines
        {
            get
            {
                lock (_gate)
                {
                    return [.. _lines];
                }
            }
        }

        public int Count(string text) => Lines.Count(l => l.Text.Contains(text));

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            lock (_gate)
            {
                _lines.Add((logLevel, formatter(state, exception)));
            }
        }
    }
}
