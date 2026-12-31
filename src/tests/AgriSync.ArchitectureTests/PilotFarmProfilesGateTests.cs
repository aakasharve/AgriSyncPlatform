// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17)
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Api.Endpoints;
using ShramSafal.Application.Admin;
using ShramSafal.Application.Admin.Ports;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Organizations;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2, T17). <c>POST /admin/pilot/profiles</c> needs an admin seat, write on tick
/// <c>visits.mine</c> and a Platform seat (the T15 gates). The gates live in the route delegate, so these tests run the production
/// mapping on a hand-made route builder, a fixed seat, and the real handler over an in-memory store and a one-farm pilot read that
/// count every call (the PilotMonthlyCostsGateTests harness). No web server, no database. Made-up GUIDs and words only.
/// </summary>
public sealed class PilotFarmProfilesGateTests
{
    private static readonly Guid Caller = Guid.Parse("99999999-0000-0000-0000-0000000073e5");
    private static readonly Guid Org = Guid.Parse("a0000000-0000-0000-0000-0000000073e5");
    private static readonly Guid Farm = Guid.Parse("73e50000-0000-0000-0000-0000000000fa");
    private static readonly Guid Owner = Guid.Parse("73e50000-0000-0000-0000-0000000000a1");
    private static readonly Guid TestAccount = Guid.Parse("73e50000-0000-0000-0000-000000007e57");
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private const string Route = "/shramsafal/admin/pilot/profiles";

    private const string Body =
        """{"farmId":"73e50000-0000-0000-0000-0000000000fa","recordedOn":"2026-12-14","farmerSaidYes":true,"ageGroup":"Example: 40 to 50","mainCropAndStage":"Example: grapes, after pruning","whyTheyTriedIt":"Example: wanted the workers' days written down."}""";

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
            answer.Pilot.Farms.Should().BeEmpty($"{who}: no farm is read, so no cross-farm audit row");
        }
    }

    [Fact]
    public async Task Post_with_my_visits_adds_one_row()
    {
        foreach (var (who, scope) in new[] { ("founder", Founder()), ("team seat with my visits", TeamSeat(ControlRoomTicks.MyVisits)) })
        {
            var answer = await Ask(Body, scope);

            answer.Status.Should().Be(StatusCodes.Status201Created, $"{who}: {answer.Body}");
            answer.Store.Calls.Should().Equal("FarmHasProfileAsync", "TryAddAsync");
            answer.Pilot.Farms.Should().Equal([Farm], "only the farm named is read, once");
            var row = answer.Store.Rows.Should().ContainSingle(who).Subject;
            row.EnteredByUserId.Should().Be(Caller, "the row names who entered it");
            row.FarmId.Should().Be(Farm);
            row.RecordedOn.Should().Be(new DateOnly(2026, 12, 14));
            row.FarmerSaidYes.Should().BeTrue();
            row.AgeGroup.Should().Be("Example: 40 to 50");
            row.PhoneComfort.Should().BeNull("not answered");

            using var doc = JsonDocument.Parse(answer.Body);
            doc.RootElement.GetProperty("profileId").GetGuid().Should().Be(row.Id);
            doc.RootElement.GetProperty("farmerSaidYes").GetBoolean().Should().BeTrue();
            doc.RootElement.GetProperty("mainCropAndStage").GetString().Should().Be("Example: grapes, after pruning");
        }
    }

    [Fact]
    public async Task A_refusal_is_a_code_and_writes_nothing()
    {
        var noYes = await Ask(Body.Replace("\"farmerSaidYes\":true", "\"farmerSaidYes\":false", StringComparison.Ordinal), Founder());
        noYes.Status.Should().Be(StatusCodes.Status400BadRequest, noYes.Body);
        Code(noYes.Body).Should().Be(PilotFarmProfile.AnswersWithoutYes);
        noYes.Store.Calls.Should().BeEmpty("refused before anything is read");
        noYes.Pilot.Farms.Should().BeEmpty();

        var unknown = await Ask(Body.Replace("\"farmerSaidYes\":true,", "", StringComparison.Ordinal), Founder());
        unknown.Status.Should().Be(StatusCodes.Status400BadRequest, unknown.Body);
        Code(unknown.Body).Should().Be(PilotFarmProfile.YesOrNoRequired, "not knowing is never a no");

        var notPilot = await Ask(Body.Replace("0000000000fa", "0000000000fb", StringComparison.Ordinal), Founder());
        notPilot.Status.Should().Be(StatusCodes.Status404NotFound, notPilot.Body);
        Code(notPilot.Body).Should().Be(AddPilotFarmProfileHandler.FarmNotPilot);
        notPilot.Store.Rows.Should().BeEmpty();

        var missing = await Ask(Body.Replace("}", ",\"replacesProfileId\":\"73e50000-0000-0000-0000-0000000000c9\"}", StringComparison.Ordinal), Founder());
        missing.Status.Should().Be(StatusCodes.Status404NotFound, missing.Body);
        Code(missing.Body).Should().Be(AddPilotFarmProfileHandler.ProfileNotFound);
        missing.Store.Rows.Should().BeEmpty();
        missing.Pilot.Farms.Should().BeEmpty("refused on the team's own list, before any farm is read");
    }

    // ------------------------------------------------------------------
    // Harness (as PilotResearchEventsGateTests)
    // ------------------------------------------------------------------

    private sealed record Answer(int Status, string Body, RecordingStore Store, PilotFarmReads Pilot);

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
        var pilot = new PilotFarmReads();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IEntitlementResolver>(new FixedSeatResolver(ResolveResult.Resolved(scope, Array.Empty<MembershipSummary>())));
        services.AddSingleton(new AddPilotFarmProfileHandler(
            store,
            pilot,
            PilotExclusions.From(new CompanyMisExclusions(new HashSet<Guid> { TestAccount }), Array.Empty<string?>()),
            new FixedClock()));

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
        return new Answer(ctx.Response.StatusCode, await reader.ReadToEndAsync(), store, pilot);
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

    private sealed class RecordingStore : IPilotFarmProfileStore
    {
        public List<string> Calls { get; } = [];

        public List<PilotFarmProfile> Rows { get; } = [];

        public Task<PilotFarmProfile?> FindAsync(Guid profileId, CancellationToken ct)
        {
            Calls.Add(nameof(FindAsync));
            return Task.FromResult(Rows.SingleOrDefault(r => r.Id == profileId));
        }

        public Task<bool> IsReplacedAsync(Guid profileId, CancellationToken ct)
        {
            Calls.Add(nameof(IsReplacedAsync));
            return Task.FromResult(Rows.Any(r => r.ReplacesProfileId == profileId));
        }

        public Task<bool> FarmHasProfileAsync(Guid farmId, CancellationToken ct)
        {
            Calls.Add(nameof(FarmHasProfileAsync));
            return Task.FromResult(Rows.Any(r => r.FarmId == farmId));
        }

        public Task<bool> TryAddAsync(PilotFarmProfile profile, CancellationToken ct)
        {
            Calls.Add(nameof(TryAddAsync));
            Rows.Add(profile);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotFarmProfile>> ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct)
        {
            Calls.Add(nameof(ListForFarmsAsync));
            return Task.FromResult<IReadOnlyList<PilotFarmProfile>>(Rows.Where(r => farmIds.Contains(r.FarmId)).ToList());
        }
    }

    /// <summary>The farm page's one-farm read, recorded: <see cref="Farm"/> is a pilot farm (its owner redeemed a code), any other is not.</summary>
    private sealed class PilotFarmReads : IPilotRowsReader
    {
        private static readonly DateTime Joined = new(2026, 12, 2, 4, 0, 0, DateTimeKind.Utc);

        public List<Guid> Farms { get; } = [];

        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default) =>
            throw new NotSupportedException("The profile route reads one farm, never every farm.");

        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default)
        {
            Farms.Add(farmId);
            var owner = farmId == Farm ? Owner : Guid.Parse("73e40000-0000-0000-0000-0000000000c0");
            return Task.FromResult(new PilotRows(
                [new PilotCodeRow(PilotCodeState.Redeemed, "pilot-2026-12-01", Owner, Joined)],
                new PilotFarmKeys(
                    [new PilotFarmRow(farmId, owner, Guid.NewGuid(), Joined, [new PilotMemberRow(owner, AppRole.PrimaryOwner, MembershipStatus.Active)])],
                    0, false)));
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
