// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9b)
//
// A number read from mis.* views says how fresh it is: "as of <time>" (India time), or "Not up to date: last refreshed
// <time>" when its last good refresh is more than twice the refresh interval old, or "Not up to date: never refreshed".
// The number itself is never touched here.

using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class CompanyMisFreshnessTests
{
    // 14 Dec 2026, 16:00 India time.
    private static readonly DateTime Now = new(2026, 12, 14, 10, 30, 0, DateTimeKind.Utc);
    private static readonly TimeSpan Hourly = TimeSpan.FromMinutes(60);
    private static readonly string[] Wvfd = ["mis.wvfd_weekly"];

    [Fact]
    public void Fresh_view_shows_as_of()
    {
        var freshness = CompanyMisFreshness.Of(Wvfd, [Row("mis.wvfd_weekly", Now.AddMinutes(-45), ok: true)], Now, Hourly);

        freshness.Stale.Should().BeFalse();
        freshness.AsOfUtc.Should().Be(Now.AddMinutes(-45));
        freshness.Line.Should().Be("as of 14 Dec 2026, 15:15");
        CompanyMisFreshness.Of(Wvfd, [Row("mis.wvfd_weekly", Now.AddMinutes(-120), ok: true)], Now, Hourly).Stale
            .Should().BeFalse("exactly twice the interval is not older than it");
    }

    [Fact]
    public void Old_refresh_says_not_up_to_date()
    {
        var freshness = CompanyMisFreshness.Of(Wvfd, [Row("mis.wvfd_weekly", Now.AddMinutes(-121), ok: true)], Now, Hourly);

        freshness.Stale.Should().BeTrue();
        freshness.AsOfUtc.Should().Be(Now.AddMinutes(-121));
        freshness.Line.Should().Be("Not up to date: last refreshed 14 Dec 2026, 13:59");
        CompanyMisFreshness.Of(Wvfd, [Row("mis.wvfd_weekly", Now.AddMinutes(-121), ok: true)], Now, TimeSpan.FromMinutes(61)).Stale
            .Should().BeFalse("the interval comes from CompanyMis:RefreshIntervalMinutes");
    }

    [Fact]
    public void Never_refreshed_says_so()
    {
        CompanyMisFreshness.Of(Wvfd, [], Now, Hourly)
            .Should().Be(new MisFreshness(null, true, "Not up to date: never refreshed"));
        CompanyMisFreshness.Of(Wvfd, [Row("mis.wvfd_weekly", Now.AddMinutes(-5), ok: false)], Now, Hourly).Line
            .Should().Be("Not up to date: never refreshed", "a refresh that failed is not a refresh");

        var twoViews = CompanyMisFreshness.Of(
            ["mis.wvfd_weekly", "mis.log_verify_lag"], [Row("mis.wvfd_weekly", Now.AddMinutes(-5), ok: true)], Now, Hourly);
        twoViews.Line.Should().Be("Not up to date: never refreshed", "one of the views the number reads never refreshed");
    }

    [Fact]
    public void Failed_refresh_keeps_last_ok_time()
    {
        var rows = new[]
        {
            Row("mis.wvfd_weekly", Now.AddMinutes(-150), ok: true),
            Row("mis.wvfd_weekly", Now.AddMinutes(-90), ok: false),
            Row("mis.wvfd_weekly", Now.AddMinutes(-30), ok: false),
        };

        var freshness = CompanyMisFreshness.Of(Wvfd, rows, Now, Hourly);

        freshness.AsOfUtc.Should().Be(Now.AddMinutes(-150), "the data is still as of the last refresh that went right");
        freshness.Line.Should().Be("Not up to date: last refreshed 14 Dec 2026, 13:30");

        var stalest = CompanyMisFreshness.Of(
            ["mis.wvfd_weekly", "mis.log_verify_lag"],
            [Row("mis.wvfd_weekly", Now.AddMinutes(-10), ok: true), Row("mis.log_verify_lag", Now.AddMinutes(-50), ok: true)],
            Now,
            Hourly);
        stalest.Line.Should().Be("as of 14 Dec 2026, 15:10", "a number from two views is as old as the older one");
    }

    private static MisViewRefreshRow Row(string view, DateTime at, bool ok) => new(view, at, ok);
}
