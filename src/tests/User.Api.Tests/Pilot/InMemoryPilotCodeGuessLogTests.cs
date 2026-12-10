// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using FluentAssertions;
using User.Infrastructure.Security;
using Xunit;

namespace User.Api.Tests.Pilot;

public sealed class InMemoryPilotCodeGuessLogTests
{
    private static readonly DateTime T0 = new(2026, 12, 10, 6, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void It_counts_only_guesses_at_or_after_the_start_of_the_window_and_only_for_that_client()
    {
        var log = new InMemoryPilotCodeGuessLog();
        log.Record("ip:a", T0);
        log.Record("ip:a", T0.AddMinutes(30));
        log.Record("ip:b", T0.AddMinutes(30));

        log.CountSince("ip:a", T0).Should().Be(2);
        log.CountSince("ip:a", T0.AddMinutes(1)).Should().Be(1);
        log.CountSince("ip:a", T0.AddMinutes(31)).Should().Be(0);
        log.CountSince("ip:b", T0).Should().Be(1);
        log.CountSince("ip:never-seen", T0).Should().Be(0);
    }

    [Fact]
    public void It_stays_bounded_for_one_client_that_keeps_guessing()
    {
        var log = new InMemoryPilotCodeGuessLog();
        for (var i = 0; i < 10_000; i++)
        {
            log.Record("ip:a", T0.AddSeconds(i));
        }

        log.CountSince("ip:a", T0).Should().BeLessThanOrEqualTo(InMemoryPilotCodeGuessLog.MaxEntriesPerClient);
        log.CountSince("ip:a", T0).Should().BeGreaterThanOrEqualTo(10, "far more than the ten that close the gate are still remembered");
    }

    [Fact]
    public async Task It_is_safe_when_many_requests_record_at_once()
    {
        var log = new InMemoryPilotCodeGuessLog();

        await Task.WhenAll(Enumerable.Range(0, 200).Select(i => Task.Run(() => log.Record("ip:a", T0.AddMilliseconds(i)))));

        log.CountSince("ip:a", T0).Should().Be(InMemoryPilotCodeGuessLog.MaxEntriesPerClient);
    }
}
