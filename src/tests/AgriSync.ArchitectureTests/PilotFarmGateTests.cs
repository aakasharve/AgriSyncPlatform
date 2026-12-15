// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T16)
using System.Security.Claims;
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Api.Endpoints;
using ShramSafal.Application.Admin;
using ShramSafal.Application.Admin.Ports;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Organizations;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2, T16). <c>GET /admin/pilot/farms/{farmId}</c> has the Pilot Overview's
/// gates, in its order: an admin seat, read on tick <c>metrics.nsm</c>, then a Platform seat. The gates live in the route delegate,
/// so these tests run the production mapping on a hand-made route builder, a fixed seat, and the real handler over fakes that
/// record every read (the PilotResearchEventsGateTests harness). No web server, no database. Made-up GUIDs only.
/// </summary>
public sealed class PilotFarmGateTests
{
    private static readonly Guid Caller = Guid.Parse("99999999-0000-0000-0000-00000000f16a");
    private static readonly Guid Org = Guid.Parse("a0000000-0000-0000-0000-00000000f16a");
    private static readonly Guid Farm = Guid.Parse("f16a0000-0000-0000-0000-0000000000f1");
    private static readonly DateTime Now = new(2026, 12, 17, 6, 30, 0, DateTimeKind.Utc);
    private const string Pattern = "/shramsafal/admin/pilot/farms/{farmId:guid}";

    private static AdminScope Founder() =>
        new(Org, OrganizationType.Platform, OrganizationRole.Owner,
            EntitlementMatrix.For(OrganizationType.Platform, OrganizationRole.Owner), IsPlatformAdmin: true);

    private static AdminScope TeamSeat(params string[] ticks) =>
        new(Org, OrganizationType.Platform, OrganizationRole.Employee, ControlRoomTicks.ModulesFor(ticks), IsPlatformAdmin: false);

    [Fact]
    public async Task Without_read_on_metrics_nsm_403_and_nothing_is_read()
    {
        var everyOtherTick = ControlRoomTicks.All.Select(t => t.Key).Where(k => k != ControlRoomTicks.CompanyNumbers).ToArray();
        foreach (var (who, scope) in new[]
                 {
                     ("team seat with every tick but company numbers", TeamSeat(everyOtherTick)),
                     ("team seat with no tick", TeamSeat()),
                 })
        {
            var answer = await Ask(scope);

            answer.Status.Should().Be(StatusCodes.Status403Forbidden, who);
            Code(answer.Body).Should().Be("admin_module_forbidden", who);
            answer.Reads.Should().BeEmpty($"{who}: nothing is read, and no cross-farm audit row is made");
        }
    }

    [Fact]
    public async Task A_seat_outside_the_platform_403_and_nothing_is_read()
    {
        var fpoOwner = new AdminScope(Org, OrganizationType.FPO, OrganizationRole.Owner,
            EntitlementMatrix.For(OrganizationType.FPO, OrganizationRole.Owner), IsPlatformAdmin: false);
        fpoOwner.CanRead(ModuleKey.MetricsNsm).Should().BeTrue("an FPO owner reads company numbers, so the seat gate is what refuses");

        var answer = await Ask(fpoOwner);

        answer.Status.Should().Be(StatusCodes.Status403Forbidden);
        Code(answer.Body).Should().Be("admin_platform_only");
        answer.Reads.Should().BeEmpty("nothing is read, and no cross-farm audit row is made");
    }

    [Fact]
    public async Task Founder_and_company_numbers_tick_reach_the_one_farm_read()
    {
        foreach (var (who, scope) in new[] { ("founder", Founder()), ("team seat with company numbers", TeamSeat(ControlRoomTicks.CompanyNumbers)) })
        {
            var answer = await Ask(scope);

            answer.Status.Should().Be(StatusCodes.Status200OK, $"{who}: {answer.Body}");
            answer.Reads.Should().Equal(new[] { "research events", $"pilot farm {Caller:D} {Farm:D}" },
                $"{who}: the farm in the address and the caller are what the audited one-farm read names");
            using var doc = JsonDocument.Parse(answer.Body);
            doc.RootElement.GetProperty("farmId").GetGuid().Should().Be(Farm);
            doc.RootElement.GetProperty("status").GetString().Should().Be(PilotFarmPage.NotPilot, "no owner of it redeemed a code");
        }
    }

    // ------------------------------------------------------------------
    // Harness (as PilotResearchEventsGateTests)
    // ------------------------------------------------------------------

    private sealed record Answer(int Status, string Body, IReadOnlyList<string> Reads);

    private static RouteEndpoint Endpoint()
    {
        var routes = new TestRouteBuilder(
            new RouteBuildingServices(new ServiceCollection().AddLogging().BuildServiceProvider()));
        routes.MapGroup("/shramsafal").MapPilotEndpoints();

        var matches = routes.DataSources
            .SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>()
            .Where(e => e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Contains("GET")
                && e.RoutePattern.RawText == Pattern)
            .ToList();
        matches.Should().ContainSingle($"exactly one GET {Pattern}");
        return matches[0];
    }

    private static async Task<Answer> Ask(AdminScope scope)
    {
        var endpoint = Endpoint();
        var fakes = new RecordingReads();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IEntitlementResolver>(new FixedSeatResolver(ResolveResult.Resolved(scope, Array.Empty<MembershipSummary>())));
        services.AddSingleton(new GetPilotFarmHandler(
            fakes,
            PilotExclusions.From(new CompanyMisExclusions(new HashSet<Guid> { Guid.Parse("7e570000-0000-0000-0000-000000000001") }), []),
            NeverRead.Instance,
            fakes,
            NeverRead.Instance,
            NeverRead.Instance,
            NeverRead.Instance,
            fakes,
            NeverRead.Instance,
            NeverRead.Instance,
            NeverRead.Instance,
            NeverRead.Instance,
            fakes,
            NullLogger<GetPilotFarmHandler>.Instance));

        var ctx = new DefaultHttpContext
        {
            RequestServices = services.BuildServiceProvider(),
            Response = { Body = new MemoryStream() },
            Request = { Method = "GET", Path = $"/shramsafal/admin/pilot/farms/{Farm:D}" },
            User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("sub", Caller.ToString("D")) }, authenticationType: "Test")),
        };
        ctx.Request.RouteValues["farmId"] = Farm.ToString("D");

        ctx.SetEndpoint(endpoint);
        await endpoint.RequestDelegate!(ctx);
        await ctx.Response.Body.FlushAsync();

        ctx.Response.Body.Position = 0;
        using var reader = new StreamReader(ctx.Response.Body);
        return new Answer(ctx.Response.StatusCode, await reader.ReadToEndAsync(), fakes.Reads);
    }

    private static string Code(string body)
    {
        using var doc = JsonDocument.Parse(body);
        return doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("code", out var code)
            ? code.GetString() ?? "(null)"
            : "(no code in the body)";
    }

    /// <summary>Every port the handler reads, recording each read; no code is redeemed, so the farm is not a pilot farm.</summary>
    private sealed class RecordingReads : IPilotRowsReader, IPilotWorkRowsReader, IPilotResearchEventStore, IClock
    {
        public List<string> Reads { get; } = [];

        public DateTime UtcNow => Now;

        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default)
        {
            Reads.Add("every farm");
            return Task.FromResult(new PilotRows([], new PilotFarmKeys([], 0, false)));
        }

        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default)
        {
            Reads.Add($"pilot farm {adminUserId:D} {farmId:D}");
            return Task.FromResult(new PilotRows([], new PilotFarmKeys([], 0, false)));
        }

        public Task<PilotWorkRows> ReadAsync(
            IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default)
        {
            Reads.Add("work rows");
            return Task.FromResult(new PilotWorkRows([], [], [], 0));
        }

        public Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(
            IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct)
        {
            Reads.Add("research events");
            return Task.FromResult<IReadOnlyList<PilotResearchEvent>>([]);
        }

        public Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct) => throw new NotSupportedException();
        public Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct) => throw new NotSupportedException();
        public Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct) => throw new NotSupportedException();
    }

    /// <summary>The ports a pilot farm's page reads after the farm is found: never reached for a farm that is not a pilot farm.</summary>
    private sealed class NeverRead :
        IPilotEventStoreReader, IPilotAlertRowsReader, IPilotRefusedUploadsReader, IPilotActionStore, IControlRoomStore,
        IControlRoomPhoneDirectory, IPilotInvitationsReader, IPilotFarmProfileStore
    {
        public static readonly NeverRead Instance = new();

        private static NotSupportedException Read() => new("Only a pilot farm's page reads this.");

        public Task<IReadOnlyList<PilotEventPart>> ReadPartsAsync(CancellationToken ct = default) => throw Read();
        public Task<PilotAlertRows> ReadAsync(
            IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default) => throw Read();
        public Task<PilotRefusedRows> ReadAsync(DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default) => throw Read();
        public Task<PilotInvitationRows> ReadAsync(IReadOnlyList<PilotFarm> farms, DateTime countedAtUtc, CancellationToken ct = default) =>
            throw Read();
        public Task<IReadOnlyList<PilotAction>> ListAsync(CancellationToken ct) => throw Read();
        public Task<bool> FarmExistsAsync(Guid farmId, Guid adminUserId, CancellationToken ct) => throw Read();
        public Task<PilotAction?> LatestForItemAsync(string itemKey, CancellationToken ct) => throw Read();
        public Task<bool> TryAddAsync(PilotAction action, CancellationToken ct) => throw Read();
        public Task<IReadOnlyList<ControlRoomPerson>> ListActiveAsync(CancellationToken ct) => throw Read();
        public Task<ControlRoomPerson?> GetAsync(Guid personId, CancellationToken ct) => throw Read();
        public Task<ControlRoomPerson?> FindActiveByUserAsync(Guid userId, CancellationToken ct) => throw Read();
        public Task<ControlRoomPerson?> FindActiveByPhoneAsync(string phoneE164, CancellationToken ct) => throw Read();
        public Task<Guid> PlatformOrganizationIdAsync(CancellationToken ct) => throw Read();
        public Task<IReadOnlyList<Guid>> PlatformOwnerUserIdsAsync(CancellationToken ct) => throw Read();
        public Task<ControlRoomAccount?> FindByUserAsync(Guid userId, CancellationToken ct) => throw Read();
        public Task<ControlRoomAccount?> FindByPhoneAsync(string tenDigits, CancellationToken ct) => throw Read();
        public Task<OrganizationMembership?> ActivePlatformSeatOfAsync(Guid userId, CancellationToken ct) => throw Read();
        public void Add(ControlRoomPerson person) => throw Read();
        public void AddSeat(OrganizationMembership seat) => throw Read();
        public void Record(ControlRoomHistoryEntry entry) => throw Read();
        public Task SaveChangesAsync(CancellationToken ct) => throw Read();
        Task<PilotFarmProfile?> IPilotFarmProfileStore.FindAsync(Guid profileId, CancellationToken ct) => throw Read();
        Task<bool> IPilotFarmProfileStore.IsReplacedAsync(Guid profileId, CancellationToken ct) => throw Read();
        Task<bool> IPilotFarmProfileStore.FarmHasProfileAsync(Guid farmId, CancellationToken ct) => throw Read();
        Task<bool> IPilotFarmProfileStore.TryAddAsync(PilotFarmProfile profile, CancellationToken ct) => throw Read();
        Task<IReadOnlyList<PilotFarmProfile>> IPilotFarmProfileStore.ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct) =>
            throw Read();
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
