using System.Net;
using System.Text;
using System.Text.Json;
using AgriSync.Bootstrapper;
using AgriSync.BuildingBlocks.Analytics;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Analytics.IntegrationTests;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pre-pilot gate, "trust"; CTO call 11 Dec 2026).
/// <c>POST /telemetry/client-error</c> is anonymous, so the SERVER caps what a caller can make it store: a body over
/// 4 KB is refused with 413 and nothing is stored; the fields that are stored are trimmed. The per-IP limit stays.
/// </summary>
public sealed class ClientErrorTelemetryEndpointTests
{
    [Fact]
    public async Task An_8KB_body_is_refused_with_413_and_nothing_is_stored()
    {
        await using var harness = await Harness.CreateAsync();

        var body = JsonSerializer.Serialize(new { type = "js_exception", message = new string('x', 8 * 1024) });
        var response = await harness.Client.PostAsync("/telemetry/client-error", Json(body));

        response.StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);
        (await harness.StoredAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task A_normal_report_is_stored_as_sent()
    {
        await using var harness = await Harness.CreateAsync();

        var body = JsonSerializer.Serialize(new { type = "api_failure", endpoint = "/sync/push", statusCode = 500, message = "boom" });
        var response = await harness.Client.PostAsync("/telemetry/client-error", Json(body));

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
        var stored = (await harness.StoredAsync()).Should().ContainSingle().Subject;
        stored.EventType.Should().Be(AnalyticsEventType.ClientError);
        using var props = JsonDocument.Parse(stored.PropsJson);
        props.RootElement.GetProperty("type").GetString().Should().Be("api_failure");
        props.RootElement.GetProperty("endpoint").GetString().Should().Be("/sync/push");
        props.RootElement.GetProperty("statusCode").GetInt32().Should().Be(500);
        props.RootElement.GetProperty("message").GetString().Should().Be("boom");
    }

    [Fact]
    public async Task A_long_message_under_the_cap_is_stored_trimmed_and_unknown_fields_are_dropped()
    {
        await using var harness = await Harness.CreateAsync();

        var body = JsonSerializer.Serialize(new { type = "js_exception", message = new string('m', 3000), extra = "not ours" });
        var response = await harness.Client.PostAsync("/telemetry/client-error", Json(body));

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
        var stored = (await harness.StoredAsync()).Should().ContainSingle().Subject;
        using var props = JsonDocument.Parse(stored.PropsJson);
        props.RootElement.GetProperty("message").GetString()!.Length.Should().Be(ClientErrorTelemetryEndpoints.MaxStoredMessageChars);
        props.RootElement.TryGetProperty("extra", out _).Should().BeFalse();
    }

    [Fact]
    public async Task The_eleventh_report_in_a_minute_from_one_caller_is_refused()
    {
        await using var harness = await Harness.CreateAsync();

        var codes = new List<HttpStatusCode>();
        for (var i = 0; i < 11; i++)
        {
            var r = await harness.Client.PostAsync("/telemetry/client-error", Json("{\"type\":\"js_exception\",\"message\":\"m\"}"));
            codes.Add(r.StatusCode);
        }

        codes.Take(10).Should().OnlyContain(c => c == HttpStatusCode.NoContent);
        codes[10].Should().Be((HttpStatusCode)429);
        (await harness.StoredAsync()).Should().HaveCount(10);
    }

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");

    private sealed class Harness(WebApplication app, HttpClient client) : IAsyncDisposable
    {
        public HttpClient Client { get; } = client;

        public static async Task<Harness> CreateAsync()
        {
            var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
            builder.WebHost.UseTestServer();
            builder.Services.AddLogging();
            var dbName = $"client-error-tests-{Guid.NewGuid():N}";
            var dbRoot = new InMemoryDatabaseRoot();
            builder.Services.AddAnalytics(options => options.UseInMemoryDatabase(dbName, dbRoot));

            var app = builder.Build();
            app.MapClientErrorTelemetry();
            await app.StartAsync();
            return new Harness(app, app.GetTestClient());
        }

        public async Task<List<AnalyticsEvent>> StoredAsync()
        {
            await using var scope = app.Services.CreateAsyncScope();
            var ctx = scope.ServiceProvider.GetRequiredService<AnalyticsDbContext>();
            return await ctx.Events.AsNoTracking().ToListAsync();
        }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }
}
