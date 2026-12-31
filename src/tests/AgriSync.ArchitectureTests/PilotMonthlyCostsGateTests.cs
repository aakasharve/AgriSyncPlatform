// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13)
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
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
/// spec: trusted-control-room-2026-11-20 (pilot plan v2, T13). <c>POST /admin/pilot/costs</c> needs an admin seat, write on tick
/// <c>visits.mine</c> and a Platform seat (the T15 gates). The gates live in the route delegate, so these tests run the production
/// mapping on a hand-made route builder, a fixed seat, and the real handler over an in-memory store that counts every call (the
/// PilotResearchEventsGateTests harness). No web server, no database. Made-up GUIDs only.
/// </summary>
public sealed class PilotMonthlyCostsGateTests
{
    private static readonly Guid Caller = Guid.Parse("99999999-0000-0000-0000-0000000073e4");
    private static readonly Guid Org = Guid.Parse("a0000000-0000-0000-0000-0000000073e4");
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private const string Route = "/shramsafal/admin/pilot/costs";

    private const string Body =
        """{"month":"2026-12-01","kind":"technology","rupees":4200,"oneOffResearch":false,"note":"Example: phone data packs for the team."}""";

    private static AdminScope Founder() =>
        new(Org, OrganizationType.Platform, OrganizationRole.Owner,
            EntitlementMatrix.For(OrganizationType.Platform, OrganizationRole.Owner), IsPlatformAdmin: true);

    private static AdminScope TeamSeat(params string[] ticks) =>
        new(Org, OrganizationType.Platform, OrganizationRole.Employee, ControlRoomTicks.ModulesFor(ticks), IsPlatformAdmin: false);

    [Fact]
    public async Task Post_without_visits_mine_403_and_nothing_is_read_or_written()
    {
        var everyOtherTick = ControlRoomTicks.All.Select(t => t.Key).Where(k => k != ControlRoomTicks.MyVisits).ToArray();
        var seats = new (string Who, AdminScope Scope)[]
        {
            ("team seat with every tick but my visits", TeamSeat(everyOtherTick)),
            ("team seat with no tick", TeamSeat()),
            ("platform analyst", new AdminScope(Org, OrganizationType.Platform, OrganizationRole.Analyst,
                EntitlementMatrix.For(OrganizationType.Platform, OrganizationRole.Analyst), IsPlatformAdmin: false)),
            ("fpo owner", new AdminScope(Org, OrganizationType.FPO, OrganizationRole.Owner,
                EntitlementMatrix.For(OrganizationType.FPO, OrganizationRole.Owner), IsPlatformAdmin: false)),
        };

        foreach (var (who, scope) in seats)
        {
            var answer = await Ask(Body, scope);

            answer.Status.Should().Be(StatusCodes.Status403Forbidden, who);
            Code(answer.Body).Should().Be("admin_module_forbidden", who);
            answer.Store.Calls.Should().BeEmpty($"{who}: nothing is read or written");
        }
    }

    [Fact]
    public async Task Post_with_my_visits_adds_one_row()
    {
        foreach (var (who, scope) in new[] { ("founder", Founder()), ("team seat with my visits", TeamSeat(ControlRoomTicks.MyVisits)) })
        {
            var answer = await Ask(Body, scope);

            answer.Status.Should().Be(StatusCodes.Status201Created, $"{who}: {answer.Body}");
            answer.Store.Calls.Should().Equal("TryAddAsync");
            var row = answer.Store.Rows.Should().ContainSingle(who).Subject;
            row.EnteredByUserId.Should().Be(Caller, "the row names who entered it");
            row.Month.Should().Be(new DateOnly(2026, 12, 1));
            row.Kind.Should().Be(PilotCostKind.Technology);
            row.Rupees.Should().Be(4200);
            row.OneOffResearch.Should().BeFalse();

            using var doc = JsonDocument.Parse(answer.Body);
            doc.RootElement.GetProperty("costId").GetGuid().Should().Be(row.Id);
            doc.RootElement.GetProperty("kind").GetString().Should().Be("technology");
            doc.RootElement.GetProperty("rupees").GetInt64().Should().Be(4200);
        }
    }

    [Fact]
    public async Task A_refusal_is_a_code_and_writes_nothing()
    {
        var below = await Ask(Body.Replace("4200", "-1", StringComparison.Ordinal), Founder());
        below.Status.Should().Be(StatusCodes.Status400BadRequest, below.Body);
        Code(below.Body).Should().Be(PilotMonthlyCost.RupeesNegative);
        below.Store.Calls.Should().BeEmpty("refused before anything is read");

        var unknownKind = await Ask(Body.Replace("\"technology\"", "\"rent\"", StringComparison.Ordinal), Founder());
        unknownKind.Status.Should().Be(StatusCodes.Status400BadRequest, unknownKind.Body);
        Code(unknownKind.Body).Should().Be(AddPilotMonthlyCostHandler.WordUnknown);
        unknownKind.Store.Calls.Should().BeEmpty();

        var missing = await Ask(Body.Replace("}", ",\"replacesCostId\":\"73e40000-0000-0000-0000-0000000000c9\"}", StringComparison.Ordinal), Founder());
        missing.Status.Should().Be(StatusCodes.Status404NotFound, missing.Body);
        Code(missing.Body).Should().Be(AddPilotMonthlyCostHandler.CostNotFound);
        missing.Store.Rows.Should().BeEmpty();
    }

    // ------------------------------------------------------------------
    // Harness (as PilotResearchEventsGateTests)
    // ------------------------------------------------------------------

    private sealed record Answer(int Status, string Body, RecordingStore Store);

    private static RouteEndpoint Endpoint()
    {
        var routes = new TestRouteBuilder(
            new RouteBuildingServices(new ServiceCollection().AddLogging().BuildServiceProvider()));
        routes.MapGroup("/shramsafal").MapPilotEndpoints();

        var matches = routes.DataSources
            .SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>()
            .Where(e => e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Contains("POST")
                && e.RoutePattern.RawText == Route)
            .ToList();
        matches.Should().ContainSingle($"exactly one POST {Route}");
        return matches[0];
    }

    private static async Task<Answer> Ask(string body, AdminScope scope)
    {
        var endpoint = Endpoint();
        var store = new RecordingStore();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IEntitlementResolver>(new FixedSeatResolver(ResolveResult.Resolved(scope, Array.Empty<MembershipSummary>())));
        services.AddSingleton(new AddPilotMonthlyCostHandler(store, new FixedClock()));

        var ctx = new DefaultHttpContext
        {
            RequestServices = services.BuildServiceProvider(),
            Response = { Body = new MemoryStream() },
            Request = { Method = "POST", Path = Route },
            User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("sub", Caller.ToString("D")) }, authenticationType: "Test")),
        };
        ctx.Features.Set<Microsoft.AspNetCore.Http.Features.IHttpRequestBodyDetectionFeature>(new BodyFeature());
        ctx.Request.ContentType = "application/json";
        ctx.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        ctx.Request.ContentLength = ctx.Request.Body.Length;

        ctx.SetEndpoint(endpoint);
        await endpoint.RequestDelegate!(ctx);
        await ctx.Response.Body.FlushAsync();

        ctx.Response.Body.Position = 0;
        using var reader = new StreamReader(ctx.Response.Body);
        return new Answer(ctx.Response.StatusCode, await reader.ReadToEndAsync(), store);
    }

    private static string Code(string body)
    {
        using var doc = JsonDocument.Parse(body);
        return doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("code", out var code)
            ? code.GetString() ?? "(null)"
            : "(no code in the body)";
    }

    private sealed class BodyFeature : Microsoft.AspNetCore.Http.Features.IHttpRequestBodyDetectionFeature
    {
        public bool CanHaveBody => true;
    }

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }

    private sealed class RecordingStore : IPilotMonthlyCostStore
    {
        public List<string> Calls { get; } = [];

        public List<PilotMonthlyCost> Rows { get; } = [];

        public Task<PilotMonthlyCost?> FindAsync(Guid costId, CancellationToken ct)
        {
            Calls.Add(nameof(FindAsync));
            return Task.FromResult(Rows.SingleOrDefault(r => r.Id == costId));
        }

        public Task<bool> IsReplacedAsync(Guid costId, CancellationToken ct)
        {
            Calls.Add(nameof(IsReplacedAsync));
            return Task.FromResult(Rows.Any(r => r.ReplacesCostId == costId));
        }

        public Task<bool> TryAddAsync(PilotMonthlyCost cost, CancellationToken ct)
        {
            Calls.Add(nameof(TryAddAsync));
            Rows.Add(cost);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotMonthlyCost>> ListAsync(CancellationToken ct)
        {
            Calls.Add(nameof(ListAsync));
            return Task.FromResult<IReadOnlyList<PilotMonthlyCost>>(Rows);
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
