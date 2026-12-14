// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19)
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
/// spec: trusted-control-room-2026-11-20 (pilot plan v2, T19). <c>POST /admin/pilot/changes</c> and
/// <c>POST /admin/pilot/changes/from-manifest</c> each need an admin seat, write on tick <c>visits.mine</c> and a Platform seat (the
/// T15 gates). The gates live in the route delegate, so these tests run the production mapping on a hand-made route builder, a fixed
/// seat, and the real handler over an in-memory store that counts every call (the PilotResearchEventsGateTests harness). No web
/// server, no database. Made-up GUIDs and values only.
/// </summary>
public sealed class PilotChangesGateTests
{
    private static readonly Guid Caller = Guid.Parse("99999999-0000-0000-0000-0000000073e9");
    private static readonly Guid Org = Guid.Parse("a0000000-0000-0000-0000-0000000073e9");
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private const string TypedRoute = "/shramsafal/admin/pilot/changes";
    private const string ManifestRoute = "/shramsafal/admin/pilot/changes/from-manifest";

    private const string TypedBody =
        """
        {"promptVersion":"Example: sorting prompt 8","reachedFarmersOn":"2026-12-13","hopedToImprove":"Example: fewer amounts read as workers.",
         "partAffected":"voice_diary"}
        """;

    private const string ManifestBody =
        """
        {"appVersion":"1.0.0-example","versionCode":1,"gitSha":"0000000000000000000000000000000000000000","builtAtUtc":"2026-12-14T00:00:00.000Z",
         "buildMode":"fieldtest","flags":{"VITE_EXAMPLE_ON":true,"VITE_EXAMPLE_OFF":false},"voiceModel":"server-config",
         "sortingModel":"server-config","promptVersion":"server-config"}
        """;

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

        foreach (var (route, body) in new[] { (TypedRoute, TypedBody), (ManifestRoute, ManifestBody) })
        {
            foreach (var (who, scope) in seats)
            {
                var answer = await Ask(route, body, scope);

                answer.Status.Should().Be(StatusCodes.Status403Forbidden, $"{route}, {who}");
                Code(answer.Body).Should().Be("admin_module_forbidden", $"{route}, {who}");
                answer.Store.Calls.Should().BeEmpty($"{route}, {who}: nothing is read or written");
            }
        }
    }

    [Fact]
    public async Task Post_with_my_visits_adds_one_row()
    {
        foreach (var (who, scope) in new[] { ("founder", Founder()), ("team seat with my visits", TeamSeat(ControlRoomTicks.MyVisits)) })
        {
            var typed = await Ask(TypedRoute, TypedBody, scope);
            typed.Status.Should().Be(StatusCodes.Status201Created, $"{who}: {typed.Body}");
            typed.Store.Calls.Should().Equal("TryAddAsync");
            var row = typed.Store.Rows.Should().ContainSingle(who).Subject;
            row.EnteredByUserId.Should().Be(Caller, "the row names who entered it");
            row.Source.Should().Be(PilotChangeSource.Typed);
            row.PromptVersion.Should().Be("Example: sorting prompt 8");
            row.ReachedFarmersOn.Should().Be(new DateOnly(2026, 12, 13));

            var built = await Ask(ManifestRoute, ManifestBody, scope);
            built.Status.Should().Be(StatusCodes.Status201Created, $"{who}: {built.Body}");
            built.Store.Calls.Should().Equal("TryAddAsync");
            var fromFile = built.Store.Rows.Should().ContainSingle(who).Subject;
            fromFile.Source.Should().Be(PilotChangeSource.Manifest);
            fromFile.BuiltAtUtc.Should().Be("2026-12-14T00:00:00.000Z", "kept as the file wrote it");
            fromFile.Flags.Should().BeEquivalentTo(new Dictionary<string, bool> { ["VITE_EXAMPLE_ON"] = true, ["VITE_EXAMPLE_OFF"] = false });

            using var doc = JsonDocument.Parse(built.Body);
            doc.RootElement.GetProperty("changeId").GetGuid().Should().Be(fromFile.Id);
            doc.RootElement.GetProperty("source").GetString().Should().Be("manifest");
            doc.RootElement.GetProperty("versionCode").GetInt64().Should().Be(1);
        }
    }

    [Fact]
    public async Task A_refusal_is_a_code_and_writes_nothing()
    {
        var unknownKey = await Ask(ManifestRoute, ManifestBody.Replace("\"buildMode\"", "\"apk_sha256\":\"Example\",\"buildMode\"", StringComparison.Ordinal), Founder());
        unknownKey.Status.Should().Be(StatusCodes.Status400BadRequest, unknownKey.Body);
        Code(unknownKey.Body).Should().Be(PilotReleaseManifest.KeyUnknown);
        unknownKey.Store.Calls.Should().BeEmpty("refused before anything is read or written");

        var notBoolean = await Ask(ManifestRoute, ManifestBody.Replace("\"VITE_EXAMPLE_ON\":true", "\"VITE_EXAMPLE_ON\":\"yes\"", StringComparison.Ordinal), Founder());
        notBoolean.Status.Should().Be(StatusCodes.Status400BadRequest, notBoolean.Body);
        Code(notBoolean.Body).Should().Be(PilotReleaseManifest.FlagNotBoolean);
        notBoolean.Store.Calls.Should().BeEmpty();

        var empty = await Ask(TypedRoute, "{}", Founder());
        empty.Status.Should().Be(StatusCodes.Status400BadRequest, empty.Body);
        Code(empty.Body).Should().Be(PilotChange.Empty);
        empty.Store.Calls.Should().BeEmpty();

        var badPart = await Ask(TypedRoute, TypedBody.Replace("\"voice_diary\"", "\"everything\"", StringComparison.Ordinal), Founder());
        badPart.Status.Should().Be(StatusCodes.Status400BadRequest, badPart.Body);
        Code(badPart.Body).Should().Be(AddPilotChangeHandler.WordUnknown);
        badPart.Store.Calls.Should().BeEmpty();

        var missing = await Ask(TypedRoute, "{\"whatWeSaw\":\"Example.\",\"replacesChangeId\":\"73e90000-0000-0000-0000-0000000000c9\"}", Founder());
        missing.Status.Should().Be(StatusCodes.Status404NotFound, missing.Body);
        Code(missing.Body).Should().Be(AddPilotChangeHandler.ChangeNotFound);
        missing.Store.Rows.Should().BeEmpty();
    }

    // ------------------------------------------------------------------
    // Harness (as PilotResearchEventsGateTests)
    // ------------------------------------------------------------------

    private sealed record Answer(int Status, string Body, RecordingStore Store);

    private static RouteEndpoint Endpoint(string route)
    {
        var routes = new TestRouteBuilder(
            new RouteBuildingServices(new ServiceCollection().AddLogging().BuildServiceProvider()));
        routes.MapGroup("/shramsafal").MapPilotEndpoints();

        var matches = routes.DataSources
            .SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>()
            .Where(e => e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Contains("POST")
                && e.RoutePattern.RawText == route)
            .ToList();
        matches.Should().ContainSingle($"exactly one POST {route}");
        return matches[0];
    }

    private static async Task<Answer> Ask(string route, string body, AdminScope scope)
    {
        var endpoint = Endpoint(route);
        var store = new RecordingStore();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IEntitlementResolver>(new FixedSeatResolver(ResolveResult.Resolved(scope, Array.Empty<MembershipSummary>())));
        services.AddSingleton(new AddPilotChangeHandler(store, new FixedClock()));

        var ctx = new DefaultHttpContext
        {
            RequestServices = services.BuildServiceProvider(),
            Response = { Body = new MemoryStream() },
            Request = { Method = "POST", Path = route },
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

    private sealed class RecordingStore : IPilotChangeStore
    {
        public List<string> Calls { get; } = [];

        public List<PilotChange> Rows { get; } = [];

        public Task<PilotChange?> FindAsync(Guid changeId, CancellationToken ct)
        {
            Calls.Add(nameof(FindAsync));
            return Task.FromResult(Rows.SingleOrDefault(r => r.Id == changeId));
        }

        public Task<bool> IsReplacedAsync(Guid changeId, CancellationToken ct)
        {
            Calls.Add(nameof(IsReplacedAsync));
            return Task.FromResult(Rows.Any(r => r.ReplacesChangeId == changeId));
        }

        public Task<bool> TryAddAsync(PilotChange change, CancellationToken ct)
        {
            Calls.Add(nameof(TryAddAsync));
            Rows.Add(change);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotChange>> ListAsync(CancellationToken ct)
        {
            Calls.Add(nameof(ListAsync));
            return Task.FromResult<IReadOnlyList<PilotChange>>(Rows);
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
