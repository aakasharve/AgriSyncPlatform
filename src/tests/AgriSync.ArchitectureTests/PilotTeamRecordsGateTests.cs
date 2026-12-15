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
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Organizations;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2, T14). The Team records page's eight read routes
/// (<c>GET /admin/pilot/team-records/{research-events|actions|costs|profiles|voice-checks|changes|people|farms}</c>) have the Pilot
/// Overview's gates, in its order: an admin seat, read on tick <c>metrics.nsm</c>, then a Platform seat. The gates live in the route
/// delegate, so these tests run the production mapping on a hand-made route builder, a fixed seat, and the real handlers over readers
/// that record every read (the PilotFarmGateTests harness). The farms route (decision A of 15 Dec) reads the overview's own pilot-farm
/// list and nothing else. No web server, no database. Made-up GUIDs only.
/// </summary>
public sealed class PilotTeamRecordsGateTests
{
    private static readonly Guid Caller = Guid.Parse("99999999-0000-0000-0000-00000000714a");
    private static readonly Guid Org = Guid.Parse("a0000000-0000-0000-0000-00000000714a");

    /// <summary>
    /// Each route and the reads it makes (a list also reads the team's names, to say who entered each row; the people list first
    /// reads who holds the Platform Owner seat, so the founder can own a Today item; nobody holds it here, so no name is read).
    /// </summary>
    public static TheoryData<string, string> Routes => new()
    {
        { "/shramsafal/admin/pilot/team-records/research-events", "research events 200, names" },
        { "/shramsafal/admin/pilot/team-records/actions", "actions 200, names" },
        { "/shramsafal/admin/pilot/team-records/costs", "costs 200, names" },
        { "/shramsafal/admin/pilot/team-records/profiles", "profiles 200, names" },
        { "/shramsafal/admin/pilot/team-records/voice-checks", "voice checks 200, names" },
        { "/shramsafal/admin/pilot/team-records/changes", "changes 200, names" },
        { "/shramsafal/admin/pilot/team-records/people", "founder seat, people" },
        { "/shramsafal/admin/pilot/team-records/farms", "pilot farms" },
    };

    private static readonly Guid TestAccount = Guid.Parse("7e57a000-0000-0000-0000-00000000714a");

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
"one read route per kind plus the people and the pilot farms, and no write route here (adding rows keeps its own routes)");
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
            string.Join(", ", answer.Reads).Should().Be(read, $"{route}, {who}: the one list the route names, asked for the newest 200");
            using var doc = JsonDocument.Parse(answer.Body);
            if (route.EndsWith("/people", StringComparison.Ordinal))
            {
                doc.RootElement.GetProperty("people").GetArrayLength().Should().Be(0);
            }
            else if (route.EndsWith("/farms", StringComparison.Ordinal))
            {
                doc.RootElement.GetProperty("farms").GetArrayLength().Should().Be(0, "no pilot farm in the recording reader");
                doc.RootElement.GetProperty("notMeasuredReason").ValueKind.Should().Be(JsonValueKind.Null);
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
        var pilotFarms = new RecordingPilotRowsReader(reader.Reads);
        var listed = PilotExclusions.From(new CompanyMisExclusions(new HashSet<Guid> { TestAccount }), Array.Empty<string?>());

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IEntitlementResolver>(new FixedSeatResolver(ResolveResult.Resolved(scope, Array.Empty<MembershipSummary>())));
        services.AddSingleton(new GetPilotTeamRecordsHandler(reader, reader, reader));
        services.AddSingleton(new GetPilotTeamFarmsHandler(new GetPilotCohortHandler(pilotFarms, listed)));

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
    private sealed class RecordingReader : IPilotTeamRecordsReader, IControlRoomStore, IControlRoomPhoneDirectory
    {
        public List<string> Reads { get; } = [];

        public Task<IReadOnlyList<Guid>> PlatformOwnerUserIdsAsync(CancellationToken ct)
        {
            Reads.Add("founder seat");
            return Task.FromResult<IReadOnlyList<Guid>>([]);
        }

        public Task<ControlRoomAccount?> FindByUserAsync(Guid userId, CancellationToken ct)
        {
            Reads.Add("founder name");
            return Task.FromResult<ControlRoomAccount?>(null);
        }

        public Task<ControlRoomAccount?> FindByPhoneAsync(string tenDigits, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> GetAsync(Guid personId, CancellationToken ct) => throw new NotSupportedException();
        public Task<IReadOnlyList<ControlRoomPerson>> ListActiveAsync(CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByUserAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByPhoneAsync(string phoneE164, CancellationToken ct) => throw new NotSupportedException();
        public Task<Guid> PlatformOrganizationIdAsync(CancellationToken ct) => throw new NotSupportedException();
        public Task<OrganizationMembership?> ActivePlatformSeatOfAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public void Add(ControlRoomPerson person) => throw new NotSupportedException();
        public void AddSeat(OrganizationMembership seat) => throw new NotSupportedException();
        public void Record(ControlRoomHistoryEntry entry) => throw new NotSupportedException();
        public Task SaveChangesAsync(CancellationToken ct) => throw new NotSupportedException();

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

        public Task<IReadOnlyDictionary<Guid, string>> NamesByUserAsync(CancellationToken ct)
        {
            Reads.Add("names");
            return Task.FromResult<IReadOnlyDictionary<Guid, string>>(new Dictionary<Guid, string>());
        }

        private Task<PilotTeamRows<T>> Empty<T>(string what, int cap)
        {
            Reads.Add($"{what} {cap}");
            return Task.FromResult(new PilotTeamRows<T>([], 0, new Dictionary<Guid, Guid>()));
        }
    }

    /// <summary>The overview's pilot-farm read, recording into the same list; no code is redeemed, so no farm is a pilot farm.</summary>
    private sealed class RecordingPilotRowsReader(List<string> reads) : IPilotRowsReader
    {
        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default)
        {
            reads.Add("pilot farms");
            return Task.FromResult(new PilotRows([], new PilotFarmKeys([], FarmsNotReadable: 0, LiveCountSkipped: false)));
        }

        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default)
        {
            reads.Add("one farm");
            return Task.FromResult(new PilotRows([], new PilotFarmKeys([], FarmsNotReadable: 0, LiveCountSkipped: false)));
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
