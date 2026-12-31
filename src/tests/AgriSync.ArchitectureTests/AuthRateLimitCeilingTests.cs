// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 18: "all /user/auth/* share 10 requests/min per IP").
using AgriSync.Bootstrapper.Composition;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// The host's REAL "auth" policy (<see cref="RateLimitingConfig.AddAgriSyncRateLimiting"/>), on a route that carries it, every
/// call from one network (the test server's, as a village Wi-Fi or a carrier's shared address would be). It was 10 a minute
/// for all sign-in calls together; it is now a ceiling of 120, the tight limits being per phone number (User.Api).
/// </summary>
public sealed class AuthRateLimitCeilingTests
{
    private static async Task<int[]> FireAsync(int count, bool e2eHarnessEnabled = false)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseTestServer();
        builder.Services.AddAgriSyncRateLimiting(e2eHarnessEnabled);
        await using var app = builder.Build();
        app.UseRateLimiter();
        app.MapPost("/user/auth/refresh", () => Results.Ok()).RequireRateLimiting("auth");
        await app.StartAsync();
        using var client = app.GetTestClient();

        var statuses = new int[count];
        for (var i = 0; i < count; i++)
        {
            using var response = await client.PostAsync("/user/auth/refresh", content: null);
            statuses[i] = (int)response.StatusCode;
        }

        return statuses;
    }

    [Fact]
    public async Task One_network_gets_120_sign_in_calls_a_minute_and_the_121st_is_refused()
    {
        var statuses = await FireAsync(121);

        statuses.Take(120).Should().OnlyContain(s => s == 200, "100 phones behind one address refresh and sign in through it");
        statuses[120].Should().Be(429, "it is still a ceiling");
    }

    [Fact]
    public async Task The_e2e_harness_is_still_not_throttled()
    {
        (await FireAsync(130, e2eHarnessEnabled: true)).Should().OnlyContain(s => s == 200);
    }
}
