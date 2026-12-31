// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3)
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
/// spec: trusted-control-room-2026-11-20 (pilot plan v2, T3). <c>POST /admin/pilot/research-events</c> needs write on tick
/// <c>visits.mine</c> and a Platform seat. The gates live in the route delegate, so these tests run the production mapping
/// on a hand-made route builder, a fixed seat, and the real handler over an in-memory store that counts every call
/// (the ControlRoomPeopleGateTests harness). No web server, no database. Made-up GUIDs only.
/// </summary>
public sealed class PilotResearchEventsGateTests
{
    private static readonly Guid Caller = Guid.Parse("99999999-0000-0000-0000-0000000073e3");
    private static readonly Guid Org = Guid.Parse("a0000000-0000-0000-0000-0000000073e3");
    private static readonly Guid Farm = Guid.Parse("73e30000-0000-0000-0000-0000000000f1");
    private static readonly DateTime Now = new(2026, 12, 11, 6, 0, 0, DateTimeKind.Utc);
    private const string Route = "/shramsafal/admin/pilot/research-events";

    private static readonly string Body =
        $$"""{"farmId":"{{Farm}}","eventDate":"2026-12-11","kind":"visit","aboutUse":true,"workDay":"2026-12-10","trigger":"they_did","assistance":"alone","jobsNoted":3,"jobsFound":2,"part":"voice_diary","teamMinutes":20,"outcome":"solved","whatHappened":"Example: watched him record the spray."}""";

    private static AdminScope Founder() =>
        new(Org, OrganizationType.Platform, OrganizationRole.Owner,
            EntitlementMatrix.For(OrganizationType.Platform, OrganizationRole.Owner), IsPlatformAdmin: true);

    private static AdminScope TeamSeat(params string[] ticks) =>
        new(Org, OrganizationType.Platform, OrganizationRole.Employee, ControlRoomTicks.ModulesFor(ticks), IsPlatformAdmin: false);

    [Fact]
    public async Task Post_without_visits_mine_403()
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
            answer.Store.Calls.Should().BeEmpty($"{who}: nothing is read or written, and no cross-farm audit row is made");
        }
    }

    [Fact]
    public async Task Post_with_my_visits_adds_one_row()
    {
        foreach (var (who, scope) in new[] { ("founder", Founder()), ("team seat with my visits", TeamSeat(ControlRoomTicks.MyVisits)) })
        {
            var answer = await Ask(Body, scope);

            answer.Status.Should().Be(StatusCodes.Status201Created, $"{who}: {answer.Body}");
            answer.Store.Rows.Should().ContainSingle(who);
            var row = answer.Store.Rows[0];
            row.EnteredByUserId.Should().Be(Caller, "the row names who entered it");
            row.FarmId.Should().Be(Farm);
            row.JobsNoted.Should().Be(3);
            row.JobsFound.Should().Be(2);

            using var doc = JsonDocument.Parse(answer.Body);
            doc.RootElement.GetProperty("eventId").GetGuid().Should().Be(row.Id);
            doc.RootElement.GetProperty("kind").GetString().Should().Be("visit");
            doc.RootElement.GetProperty("reason").GetString().Should().Be("not_established");
            doc.RootElement.GetProperty("helped").GetString().Should().Be("not_seen");
            doc.RootElement.GetProperty("wordsErased").GetBoolean().Should().BeFalse();
        }
    }

    [Fact]
    public async Task Redaction_is_founder_only_and_audited()
    {
        var eventId = Guid.Parse("73e30000-0000-0000-0000-0000000000e1");
        var redactRoute = $"{Route}/{eventId}/redact";
        var everyTick = ControlRoomTicks.All.Select(t => t.Key).ToArray();

        foreach (var (who, scope) in new[] { ("team seat with every tick", TeamSeat(everyTick)), ("team seat with my visits", TeamSeat(ControlRoomTicks.MyVisits)) })
        {
            var refused = await Ask(null, scope, redactRoute, eventId);
            refused.Status.Should().Be(StatusCodes.Status403Forbidden, who);
            Code(refused.Body).Should().Be("admin_platform_only", who);
            refused.Store.Calls.Should().BeEmpty($"{who}: nothing is read or changed");
        }

        var founder = await Ask(null, Founder(), redactRoute, eventId);
        founder.Status.Should().Be(StatusCodes.Status200OK, founder.Body);
        founder.Store.Calls.Should().Equal("RedactWordsAsync");
        founder.Store.Redacted.Should().Equal(
            new[] { (eventId, Caller) }, "the store's audited cross-farm open names the founder (its audit row is proved on real Postgres)");
        using var doc = JsonDocument.Parse(founder.Body);
        doc.RootElement.GetProperty("rowsRedacted").GetInt32().Should().Be(1);

        var missing = await Ask(null, Founder(), $"{Route}/73e30000-0000-0000-0000-0000000000ee/redact",
            Guid.Parse("73e30000-0000-0000-0000-0000000000ee"));
        missing.Status.Should().Be(StatusCodes.Status404NotFound);
        Code(missing.Body).Should().Be("pilot.event_not_found");
    }

    [Fact]
    public async Task A_refusal_is_a_code_and_writes_nothing()
    {
        var overNoted = Body.Replace("\"jobsFound\":2", "\"jobsFound\":4", StringComparison.Ordinal);
        var answer = await Ask(overNoted, Founder());

        answer.Status.Should().Be(StatusCodes.Status400BadRequest, answer.Body);
        Code(answer.Body).Should().Be("pilot.found_over_noted");
        answer.Store.Calls.Should().BeEmpty("refused before the farm is even looked up");

        var unknownFarm = Body.Replace(Farm.ToString(), "73e30000-0000-0000-0000-0000000000f9", StringComparison.Ordinal);
        var missing = await Ask(unknownFarm, Founder());
        missing.Status.Should().Be(StatusCodes.Status404NotFound);
        Code(missing.Body).Should().Be("pilot.farm_not_found");
        missing.Store.Rows.Should().BeEmpty();
    }

    // ------------------------------------------------------------------
    // Harness (as ControlRoomPeopleGateTests)
    // ------------------------------------------------------------------

    private sealed record Answer(int Status, string Body, RecordingStore Store);

    private static RouteEndpoint Endpoint(string pattern)
    {
        var routes = new TestRouteBuilder(
            new RouteBuildingServices(new ServiceCollection().AddLogging().BuildServiceProvider()));
        routes.MapGroup("/shramsafal").MapPilotEndpoints();

        var matches = routes.DataSources
            .SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>()
            .Where(e => e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Contains("POST")
                && e.RoutePattern.RawText == pattern)
            .ToList();
        matches.Should().ContainSingle($"exactly one POST {pattern}");
        return matches[0];
    }

    private static async Task<Answer> Ask(string? body, AdminScope scope, string path = Route, Guid? id = null)
    {
        var endpoint = Endpoint(id is null ? Route : Route + "/{id:guid}/redact");
        var store = new RecordingStore([Farm]);

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IEntitlementResolver>(new FixedSeatResolver(ResolveResult.Resolved(scope, Array.Empty<MembershipSummary>())));
        services.AddSingleton(new AddPilotResearchEventHandler(store, new FixedClock()));
        services.AddSingleton(new RedactPilotResearchEventHandler(store, new FixedClock()));

        var ctx = new DefaultHttpContext
        {
            RequestServices = services.BuildServiceProvider(),
            Response = { Body = new MemoryStream() },
            Request = { Method = "POST", Path = path },
            User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("sub", Caller.ToString("D")) }, authenticationType: "Test")),
        };
        if (body is not null)
        {
            ctx.Features.Set<Microsoft.AspNetCore.Http.Features.IHttpRequestBodyDetectionFeature>(new BodyFeature());
            ctx.Request.ContentType = "application/json";
            ctx.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
            ctx.Request.ContentLength = ctx.Request.Body.Length;
        }

        if (id is { } routeId)
        {
            ctx.Request.RouteValues["id"] = routeId.ToString("D");
        }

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

    private sealed class RecordingStore(IReadOnlyCollection<Guid> farms) : IPilotResearchEventStore
    {
        public List<string> Calls { get; } = [];

        public List<PilotResearchEvent> Rows { get; } = [];

        public List<(Guid EventId, Guid Admin)> Redacted { get; } = [];

        public Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct)
        {
            Calls.Add(nameof(CheckFarmAsync));
            return Task.FromResult(farms.Contains(farmId) ? PilotFarmCheck.Ok : PilotFarmCheck.FarmMissing);
        }

        public Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct)
        {
            Calls.Add(nameof(RedactWordsAsync));
            if (eventId != Guid.Parse("73e30000-0000-0000-0000-0000000000e1")) return Task.FromResult<int?>(null);
            Redacted.Add((eventId, adminUserId));
            return Task.FromResult<int?>(1);
        }

        public Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct)
        {
            Calls.Add(nameof(FindAsync));
            return Task.FromResult(Rows.SingleOrDefault(r => r.Id == eventId));
        }

        public Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct)
        {
            Calls.Add(nameof(IsReplacedAsync));
            return Task.FromResult(Rows.Any(r => r.ReplacesEventId == eventId));
        }

        public Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct)
        {
            Calls.Add(nameof(TryAddAsync));
            Rows.Add(researchEvent);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(
            IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct)
        {
            Calls.Add(nameof(ListForFarmsAsync));
            return Task.FromResult<IReadOnlyList<PilotResearchEvent>>(Rows);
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
