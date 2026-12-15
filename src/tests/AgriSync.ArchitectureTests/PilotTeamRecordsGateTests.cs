// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T14, read lists)
using System.Security.Claims;
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Api.Endpoints;
using ShramSafal.Application.Admin;
using ShramSafal.Application.Admin.Ports;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Organizations;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2, T14). The Team records page's seven read routes
/// (<c>GET /admin/pilot/team-records/{research-events|actions|costs|profiles|voice-checks|changes|people}</c>) have the Pilot
/// Overview's gates, in its order: an admin seat, read on tick <c>metrics.nsm</c>, then a Platform seat. The gates live in the route
/// delegate, so these tests run the production mapping on a hand-made route builder, a fixed seat, and the real handler over a reader
/// that records every read (the PilotFarmGateTests harness). No web server, no database. Made-up GUIDs only.
/// </summary>
public sealed class PilotTeamRecordsGateTests
{
    private static readonly Guid Caller = Guid.Parse("99999999-0000-0000-0000-00000000714a");
    private static readonly Guid Org = Guid.Parse("a0000000-0000-0000-0000-00000000714a");

    /// <summary>Each route and the one read it makes.</summary>
    public static TheoryData<string, string> Routes => new()
    {
        { "/shramsafal/admin/pilot/team-records/research-events", "research events 200" },
        { "/shramsafal/admin/pilot/team-records/actions", "actions 200" },
        { "/shramsafal/admin/pilot/team-records/costs", "costs 200" },
        { "/shramsafal/admin/pilot/team-records/profiles", "profiles 200" },
        { "/shramsafal/admin/pilot/team-records/voice-checks", "voice checks 200" },
        { "/shramsafal/admin/pilot/team-records/changes", "changes 200" },
        { "/shramsafal/admin/pilot/team-records/people", "people" },
    };

    private static AdminScope Founder() =>
        new(Org, OrganizationType.Platform, OrganizationRole.Owner,
            EntitlementMatrix.For(OrganizationType.Platform, OrganizationRole.Owner), IsPlatformAdmin: true);

    private static AdminScope TeamSeat(params string[] ticks) =>
        new(Org, OrganizationType.Platform, OrganizationRole.Employee, ControlRoomTicks.ModulesFor(ticks), IsPlatformAdmin: false);

    [Fact]
    public void Each_kind_has_exactly_one_get_route_and_nothing_else_is_mapped_under_team_records()
    {
        var mapped = Endpoints()
            .Where(e => e.RoutePattern.RawText!.StartsWith("/shramsafal/admin/pilot/team-records", StringComparison.Ordinal))
            .Select(e => $"{string.Join(",", e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods)} {e.RoutePattern.RawText}")
            .ToList();

        mapped.Should().BeEquivalentTo(Routes.Select(r => $"GET {r[0]}"),
            "one read route per kind plus the people list, and no write route here (adding rows keeps its own routes)");
    }

    [Theory]
    [MemberData(nameof(Routes))]
    public async Task Without_read_on_metrics_nsm_403_and_nothing_is_read(string route, string _)
    {
        var everyOtherTick = ControlRoomTicks.All.Select(t => t.Key).Where(k => k != ControlRoomTicks.CompanyNumbers).ToArray();
        foreach (var (who, scope) in new[]
                 {
                     ("team seat with every tick but company numbers", TeamSeat(everyOtherTick)),
                     ("team seat with no tick", TeamSeat()),
                 })
        {
            var answer = await Ask(route, scope);

            answer.Status.Should().Be(StatusCodes.Status403Forbidden, $"{route}, {who}");
            Code(answer.Body).Should().Be("admin_module_forbidden", $"{route}, {who}");
            answer.Reads.Should().BeEmpty($"{route}, {who}: nothing is read");
        }
    }

    [Theory]
    [MemberData(nameof(Routes))]
    public async Task A_seat_outside_the_platform_403_and_nothing_is_read(string route, string _)
    {
        var fpoOwner = new AdminScope(Org, OrganizationType.FPO, OrganizationRole.Owner,
            EntitlementMatrix.For(OrganizationType.FPO, OrganizationRole.Owner), IsPlatformAdmin: false);
        fpoOwner.CanRead(ModuleKey.MetricsNsm).Should().BeTrue("an FPO owner reads company numbers, so the seat gate is what refuses");

        var answer = await Ask(route, fpoOwner);

        answer.Status.Should().Be(StatusCodes.Status403Forbidden, route);
        Code(answer.Body).Should().Be("admin_platform_only", route);
        answer.Reads.Should().BeEmpty($"{route}: nothing is read");
    }

    [Theory]
    [MemberData(nameof(Routes))]
    public async Task Founder_and_company_numbers_tick_reach_the_read(string route, string read)
    {
        foreach (var (who, scope) in new[] { ("founder", Founder()), ("team seat with company numbers", TeamSeat(ControlRoomTicks.CompanyNumbers)) })
        {
            var answer = await Ask(route, scope);

            answer.Status.Should().Be(StatusCodes.Status200OK, $"{route}, {who}: {answer.Body}");
            answer.Reads.Should().Equal([read], $"{route}, {who}: the one list the route names, asked for the newest 200");
            using var doc = JsonDocument.Parse(answer.Body);
            if (route.EndsWith("/people", StringComparison.Ordinal))
            {
                doc.RootElement.GetProperty("people").GetArrayLength().Should().Be(0);
            }
            else
            {
                doc.RootElement.GetProperty("kind").GetString().Should().Be(route[(route.LastIndexOf('/') + 1)..]);
                (doc.RootElement.GetProperty("total").GetInt32(), doc.RootElement.GetProperty("cap").GetInt32(),
                    doc.RootElement.GetProperty("shown").GetInt32()).Should().Be((0, 200, 0), "the cap is said in the answer");
            }
        }
    }

    // ------------------------------------------------------------------
    // Harness (as PilotFarmGateTests)
    // ------------------------------------------------------------------

    private sealed record Answer(int Status, string Body, IReadOnlyList<string> Reads);

    private static IReadOnlyList<RouteEndpoint> Endpoints()
    {
        var routes = new TestRouteBuilder(
            new RouteBuildingServices(new ServiceCollection().AddLogging().BuildServiceProvider()));
        routes.MapGroup("/shramsafal").MapPilotEndpoints();
        return routes.DataSources.SelectMany(source => source.Endpoints).OfType<RouteEndpoint>().ToList();
    }

    private static RouteEndpoint Endpoint(string pattern)
    {
        var matches = Endpoints()
            .Where(e => e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Contains("GET") && e.RoutePattern.RawText == pattern)
            .ToList();
        matches.Should().ContainSingle($"exactly one GET {pattern}");
        return matches[0];
    }

    private static async Task<Answer> Ask(string route, AdminScope scope)
    {
        var endpoint = Endpoint(route);
        var reader = new RecordingReader();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IEntitlementResolver>(new FixedSeatResolver(ResolveResult.Resolved(scope, Array.Empty<MembershipSummary>())));
        services.AddSingleton(new GetPilotTeamRecordsHandler(reader));

        var ctx = new DefaultHttpContext
        {
            RequestServices = services.BuildServiceProvider(),
            Response = { Body = new MemoryStream() },
            Request = { Method = "GET", Path = route },
            User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("sub", Caller.ToString("D")) }, authenticationType: "Test")),
        };

        ctx.SetEndpoint(endpoint);
        await endpoint.RequestDelegate!(ctx);
        await ctx.Response.Body.FlushAsync();

        ctx.Response.Body.Position = 0;
        using var body = new StreamReader(ctx.Response.Body);
        return new Answer(ctx.Response.StatusCode, await body.ReadToEndAsync(), reader.Reads);
    }

    private static string Code(string body)
    {
        using var doc = JsonDocument.Parse(body);
        return doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("code", out var code)
            ? code.GetString() ?? "(null)"
            : "(no code in the body)";
    }

    /// <summary>The Team records reader, recording each read and the cap it was asked for; every list is empty.</summary>
    private sealed class RecordingReader : IPilotTeamRecordsReader
    {
        public List<string> Reads { get; } = [];

        public Task<PilotTeamRows<PilotResearchEvent>> ResearchEventsAsync(int cap, CancellationToken ct) => Empty<PilotResearchEvent>("research events", cap);
        public Task<PilotTeamRows<PilotAction>> ActionsAsync(int cap, CancellationToken ct) => Empty<PilotAction>("actions", cap);
        public Task<PilotTeamRows<PilotMonthlyCost>> CostsAsync(int cap, CancellationToken ct) => Empty<PilotMonthlyCost>("costs", cap);
        public Task<PilotTeamRows<PilotFarmProfile>> ProfilesAsync(int cap, CancellationToken ct) => Empty<PilotFarmProfile>("profiles", cap);
        public Task<PilotTeamRows<PilotVoiceCheck>> VoiceChecksAsync(int cap, CancellationToken ct) => Empty<PilotVoiceCheck>("voice checks", cap);
        public Task<PilotTeamRows<PilotChange>> ChangesAsync(int cap, CancellationToken ct) => Empty<PilotChange>("changes", cap);

        public Task<IReadOnlyList<PilotTeamPerson>> PeopleAsync(CancellationToken ct)
        {
            Reads.Add("people");
            return Task.FromResult<IReadOnlyList<PilotTeamPerson>>([]);
        }

        private Task<PilotTeamRows<T>> Empty<T>(string what, int cap)
        {
            Reads.Add($"{what} {cap}");
            return Task.FromResult(new PilotTeamRows<T>([], 0, new Dictionary<Guid, Guid>()));
        }
    }

    private sealed class FixedSeatResolver(ResolveResult result) : IEntitlementResolver
    {
        public Task<ResolveResult> ResolveAsync(UserId userId, Guid? activeOrgId, CancellationToken ct) => Task.FromResult(result);
    }

    private sealed class TestRouteBuilder(IServiceProvider services) : IEndpointRouteBuilder
    {
        public IServiceProvider ServiceProvider { get; } = services;

        public ICollection<EndpointDataSource> DataSources { get; } = new List<EndpointDataSource>();

        public IApplicationBuilder CreateApplicationBuilder() => new ApplicationBuilder(ServiceProvider);
    }

    private sealed class RouteBuildingServices(IServiceProvider inner) : IServiceProvider, IServiceProviderIsService
    {
        public object? GetService(Type serviceType) =>
            serviceType == typeof(IServiceProviderIsService) ? this : inner.GetService(serviceType);

        public bool IsService(Type serviceType) => serviceType.IsInterface || serviceType.Name.EndsWith("Handler", StringComparison.Ordinal);
    }
}
