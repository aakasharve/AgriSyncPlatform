using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Results;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection.Extensions;
using ShramSafal.Api;
using ShramSafal.Infrastructure.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ShramSafal.Api.Endpoints;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Services;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Experiments;
using ShramSafal.Domain.Farms;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.AI.Fis;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (Task A3) - the three प्रयोग साथी routes on a small in-process host (TestServer). No database: the farm
// scope, the farm standing, the plots, the experiment store and the entitlement check are stand-ins; the start rule and the read rule are the real
// ExperimentWriteGate and ExperimentReadRule. The farm stand-ins fail closed as TenantConnectionInterceptor does: a farm read before the request's
// farm scope is open throws. The model is a fake HttpMessageHandler (or down) answering as OpenAI, the only company that answers प्रयोग साथी since
// D-224, for a person whose notice names it here. The same routes under real row security: FisEndpointsRealPostgresTests.
public sealed class FisEndpointsTests
{
    private static readonly Guid Farm = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid Plot = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid OtherPlot = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid Caller = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly Guid OtherFarm = Guid.Parse("55555555-5555-5555-5555-555555555555");
    private static readonly Guid PlotOfOtherFarm = Guid.Parse("66666666-6666-6666-6666-666666666666");

    private static readonly FarmAccess Owner = new(AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, StoredPermissions: null);
    private static readonly FarmAccess MukadamNoSwitch = new(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);

    private static object QuestionsBody(Guid? plot = null, Guid? farm = null) => new
    {
        farmId = farm ?? Farm,
        plotId = plot ?? Plot,
        cropCycleId = (Guid?)null,
        ideaText = "सोयाबीन आंबवून दिलं तर मण्यांचं वजन वाढेल.",
        ideaMode = "typed",
        varietyHint = (string?)null,
        language = "mr",
    };

    [Fact]
    public async Task Unauthenticated_is_401()
    {
        await using var host = await FisHost.StartAsync(Owner, signedIn: false);
        foreach (var route in new[] { "questions", "draft", "observation" })
        {
            var response = await host.Client.PostAsJsonAsync($"/shramsafal/fis/{route}", QuestionsBody());
            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        }
    }

    [Fact]
    public async Task Other_farm_is_403()
    {
        // He has no standing on the farm he names, whether he holds no seat at all or owns a different farm: refused before any farm read.
        await using var stranger = await FisHost.StartAsync(access: null);
        Assert.Equal(HttpStatusCode.Forbidden, (await stranger.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody())).StatusCode);

        await using var owner = await FisHost.StartAsync(Owner, experiments: [RunningExperiment(Plot)]);
        foreach (var (route, body) in new (string, object)[]
                 {
                     ("questions", QuestionsBody(farm: OtherFarm)),
                     ("draft", DraftBody(Guid.NewGuid(), farm: OtherFarm)),
                     ("observation", ObservationBody(Guid.NewGuid(), OtherFarm)),
                 })
        {
            var response = await owner.Client.PostAsJsonAsync($"/shramsafal/fis/{route}", body);
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }

        Assert.Equal(0, stranger.Http.Calls + owner.Http.Calls);
    }

    [Fact]
    public async Task Plot_of_another_farm_is_404_before_Sathi()
    {
        // An owner's seat "covers" any plot id, so the plot itself must be one of the farm he names.
        await using var host = await FisHost.StartAsync(Owner);
        foreach (var (route, body) in new (string, object)[]
                 {
                     ("questions", QuestionsBody(PlotOfOtherFarm)),
                     ("draft", DraftBody(Guid.NewGuid(), PlotOfOtherFarm)),
                 })
        {
            var response = await host.Client.PostAsJsonAsync($"/shramsafal/fis/{route}", body);
            var text = await response.Content.ReadAsStringAsync();
            Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
            Assert.Contains("ShramSafal.PlotNotFound", text);
        }

        Assert.Equal(0, host.Http.Calls);
    }

    [Fact]
    public async Task Request_longer_than_the_contract_is_400_before_Sathi()
    {
        var experiment = RunningExperiment(Plot);
        await using var host = await FisHost.StartAsync(Owner, experiments: [experiment]);
        var longText = new string('अ', 601);

        var draft = await host.Client.PostAsJsonAsync("/shramsafal/fis/draft", new
        {
            farmId = Farm,
            plotId = Plot,
            cropCycleId = (Guid?)null,
            experimentId = Guid.NewGuid(),
            ideaText = "कल्पना",
            startKind = "now",
            experimentType = "nutrition",
            questions = Array.Empty<object>(),
            answers = new[] { new { key = "change", text = longText, mode = "voice" } },
            language = "mr",
        });
        var observation = await host.Client.PostAsJsonAsync("/shramsafal/fis/observation", new
        {
            farmId = Farm,
            experimentId = experiment.Id,
            observationId = Guid.NewGuid(),
            said = "वजन",
            saidMode = "voice",
            dueItem = (object?)null,
            criteria = Array.Empty<object>(),
            designKind = "comparative",
            followUpAnswer = new { question = "किती?", text = longText, mode = "voice" },
            language = "mr",
        });

        Assert.Equal(HttpStatusCode.BadRequest, draft.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, observation.StatusCode);
        Assert.Equal(0, host.Http.Calls);
    }

    [Fact]
    public async Task Mukadam_without_switch_questions_is_403_StartNotAllowed()
    {
        await using var host = await FisHost.StartAsync(MukadamNoSwitch);
        var response = await host.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody());
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("ShramSafal.ExperimentStartNotAllowed.Forbidden", doc.RootElement.GetProperty("error").GetString());

        // spec: r18-build-plan-2026-12-31 (F1) - only the owner tier starts: the old प्रयोग switch grants a मुकादम no start any more.
        await using var switchedOn = await FisHost.StartAsync(MukadamNoSwitch with { MayStartExperiments = true });
        Assert.Equal(HttpStatusCode.Forbidden, (await switchedOn.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody())).StatusCode);
        await using var owner = await FisHost.StartAsync(Owner);
        Assert.Equal(HttpStatusCode.OK, (await owner.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody())).StatusCode);
    }

    [Fact]
    public async Task AI_down_still_200_with_bank_questions()
    {
        await using var host = await FisHost.StartAsync(Owner, modelStatus: HttpStatusCode.ServiceUnavailable);
        var response = await host.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody());
        var text = await response.Content.ReadAsStringAsync();
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var doc = JsonDocument.Parse(text);
        Assert.Equal("bank", doc.RootElement.GetProperty("source").GetString());
        Assert.False(doc.RootElement.GetProperty("matchChecked").GetBoolean());
        Assert.InRange(doc.RootElement.GetProperty("questions").GetArrayLength(), 1, 7);
        Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("promptHash").ValueKind);
        Assert.Equal(1, host.Http.Calls);

        var draft = await host.Client.PostAsJsonAsync("/shramsafal/fis/draft", DraftBody(Guid.NewGuid()));
        using var draftDoc = JsonDocument.Parse(await draft.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.OK, draft.StatusCode);
        Assert.Equal("pending", draftDoc.RootElement.GetProperty("source").GetString());
        Assert.Equal(60, draftDoc.RootElement.GetProperty("retryAfterSeconds").GetInt32());
    }

    [Fact]
    public async Task Response_validates_against_contract()
    {
        var zod = File.ReadAllText(Path.Combine(RepoRoot(), "sync-contract", "schemas", "fis-api.zod.ts"));
        var stamp = new[] { "promptVersion", "promptHash", "model" };

        await using var host = await FisHost.StartAsync(Owner, modelText: QuestionsModelText(null));
        var questions = await ReadObject(await host.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody()));
        AssertKeys(zod, "FisQuestionsResponse", questions,
            ["experimentType", "typeLabel", "typeEn", "understood", "known", "match", "matchChecked", "questions", "source", .. stamp]);
        Assert.Equal("sathi", questions.GetProperty("source").GetString());
        Assert.Matches("^[0-9a-f]{64}$", questions.GetProperty("promptHash").GetString());
        var q = questions.GetProperty("questions")[0];
        Assert.Equal(
            ["key", "group", "text", "hint", "why", "purpose", "chips", "noComparison", "fills"],
            q.EnumerateObject().Select(p => p.Name).ToArray());

        var experiment = RunningExperiment(Plot);
        await using var obsHost = await FisHost.StartAsync(
            Owner, experiments: [experiment],
            modelText: """{"measurements":[{"label":"प्रयोगाचा भाग","value":"३१२ ग्रॅम","number":312,"unit":"ग्रॅम","part":"trial"}],"seen":null,"sathiLine":null,"followUp":null}""");
        var observation = await ReadObject(await obsHost.Client.PostAsJsonAsync("/shramsafal/fis/observation", ObservationBody(experiment.Id)));
        AssertKeys(zod, "FisObservationResponse", observation, ["reading", "source", .. stamp]);
        Assert.Equal(
            ["measurements", "seen", "sathiLine", "followUp"],
            observation.GetProperty("reading").EnumerateObject().Select(p => p.Name).ToArray());
        Assert.Equal(312m, observation.GetProperty("reading").GetProperty("measurements")[0].GetProperty("number").GetDecimal());

        await using var down = await FisHost.StartAsync(Owner, modelStatus: HttpStatusCode.InternalServerError);
        var draft = await ReadObject(await down.Client.PostAsJsonAsync("/shramsafal/fis/draft", DraftBody(Guid.NewGuid())));
        AssertKeys(zod, "FisDraftResponse", draft, ["draft", "source", "retryAfterSeconds", .. stamp]);
    }

    [Fact]
    public async Task Sathi_draft_and_follow_up_travel_in_the_contract_shape()
    {
        await using var host = await FisHost.StartAsync(Owner, modelText: DraftModelText);
        var draft = await ReadObject(await host.Client.PostAsJsonAsync("/shramsafal/fis/draft", DraftBody(Guid.NewGuid())));
        Assert.Equal("sathi", draft.GetProperty("source").GetString());
        Assert.Equal(JsonValueKind.Null, draft.GetProperty("retryAfterSeconds").ValueKind);
        var body = draft.GetProperty("draft");
        Assert.Equal(
            ["protocolSchema", "title", "typeLabel", "typeEn", "objectives", "criteria", "design", "plan", "unknowns", "refinements", "science", "watch", "protocol"],
            body.EnumerateObject().Select(p => p.Name).ToArray());
        Assert.Equal(["id", "day", "when", "what", "how", "unit", "evidence", "criteria", "fromLogs"], body.GetProperty("plan")[0].EnumerateObject().Select(p => p.Name).ToArray());
        Assert.Equal(JsonValueKind.Null, body.GetProperty("plan")[1].GetProperty("day").ValueKind);
        Assert.Equal(
            ["researchQuestion", "h1", "h0", "intervention", "comparatorAndUnit", "unitShort", "outcomes", "confounders", "safety", "limitations", "refinements", "literature"],
            body.GetProperty("protocol").EnumerateObject().Select(p => p.Name).ToArray());

        var experiment = RunningExperiment(Plot);
        await using var obsHost = await FisHost.StartAsync(Owner, experiments: [experiment], modelText: FollowUpModelText);
        var observation = await ReadObject(await obsHost.Client.PostAsJsonAsync("/shramsafal/fis/observation", new
        {
            farmId = Farm,
            experimentId = experiment.Id,
            observationId = Guid.NewGuid(),
            said = "प्रयोगाच्या ओळीत ३१२ ग्रॅम.",
            saidMode = "voice",
            dueItem = new { id = "p2", day = 7, when = (string?)null, what = "मण्यांचं वजन", how = "तोला", unit = "ग्रॅम", evidence = new[] { "meas" }, criteria = new[] { "C1" }, fromLogs = false },
            criteria = new[] { new { id = "C1", text = "मण्यांचं वजन" } },
            designKind = "comparative",
            followUpAnswer = (object?)null,
            language = "mr",
        }));
        Assert.Equal(
            ["question", "why", "hint", "chips", "criterionId"],
            observation.GetProperty("reading").GetProperty("followUp").EnumerateObject().Select(p => p.Name).ToArray());
    }

    [Fact]
    public async Task Questions_match_only_names_readable_running_experiment()
    {
        var onPlot = RunningExperiment(Plot);
        var elsewhere = RunningExperiment(OtherPlot);
        // r18 F1: a start (these questions) is the owner tier's alone, so the chosen-plots seat is a co-owner's.
        var chosenPlotSeat = new FarmAccess(
            AppRole.SecondaryOwner, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null,
            PlotScope: MembershipPlotScope.ChosenPlots, ScopePlotIds: [Plot]);

        await using var host = await FisHost.StartAsync(chosenPlotSeat, experiments: [onPlot, elsewhere], modelText: QuestionsModelText(elsewhere.Id));
        var result = await ReadObject(await host.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody()));

        // Since D-224 only OpenAI answers, and it is shown no experiment at all; a match to one he may not read is still nulled.
        Assert.DoesNotContain(onPlot.Id.ToString(), host.Http.Bodies.Single());
        Assert.DoesNotContain(elsewhere.Id.ToString(), host.Http.Bodies.Single());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("match").ValueKind);
        Assert.False(result.GetProperty("matchChecked").GetBoolean());

        await using var matched = await FisHost.StartAsync(chosenPlotSeat, experiments: [onPlot], modelText: QuestionsModelText(onPlot.Id));
        var kept = await ReadObject(await matched.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody()));
        Assert.Equal(onPlot.Id, kept.GetProperty("match").GetProperty("experimentId").GetGuid());

        // A plot his seat does not cover is refused before Sathi is asked.
        await using var outside = await FisHost.StartAsync(chosenPlotSeat, experiments: [elsewhere]);
        Assert.Equal(HttpStatusCode.Forbidden, (await outside.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody(OtherPlot))).StatusCode);
        Assert.Equal(0, outside.Http.Calls);
    }

    [Fact]
    public async Task Observation_needs_a_readable_experiment_and_draft_of_unknown_experiment_needs_start()
    {
        await using var none = await FisHost.StartAsync(Owner);
        Assert.Equal(HttpStatusCode.NotFound, (await none.Client.PostAsJsonAsync("/shramsafal/fis/observation", ObservationBody(Guid.NewGuid()))).StatusCode);

        var elsewhere = RunningExperiment(OtherPlot);
        var chosenPlotSeat = new FarmAccess(
            AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null,
            PlotScope: MembershipPlotScope.ChosenPlots, ScopePlotIds: [Plot]);
        await using var outside = await FisHost.StartAsync(chosenPlotSeat, experiments: [elsewhere]);
        Assert.Equal(HttpStatusCode.Forbidden, (await outside.Client.PostAsJsonAsync("/shramsafal/fis/observation", ObservationBody(elsewhere.Id))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await outside.Client.PostAsJsonAsync("/shramsafal/fis/draft", DraftBody(elsewhere.Id, OtherPlot))).StatusCode);

        await using var mukadam = await FisHost.StartAsync(MukadamNoSwitch);
        var draft = await mukadam.Client.PostAsJsonAsync("/shramsafal/fis/draft", DraftBody(Guid.NewGuid()));
        Assert.Equal(HttpStatusCode.Forbidden, draft.StatusCode);
        Assert.Equal(0, outside.Http.Calls + mukadam.Http.Calls);
    }

    // spec: r18-build-plan-2026-12-31 (D-242, Task S2.2) - a कामगार reads an experiment only with प्रयोग switched on for him: the single read (a
    // draft for an experiment that is already synced) is the existing ShramSafal.Forbidden without it, before Sathi is asked.
    [Fact]
    public async Task Switch_off_single_read_is_403_Forbidden()
    {
        var experiment = RunningExperiment(Plot);
        var workerSwitchOff = new FarmAccess(AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);

        await using var off = await FisHost.StartAsync(workerSwitchOff, experiments: [experiment], modelText: DraftModelText);
        var refused = await off.Client.PostAsJsonAsync("/shramsafal/fis/draft", DraftBody(experiment.Id));
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        using (var doc = JsonDocument.Parse(await refused.Content.ReadAsStringAsync()))
        {
            Assert.Equal("ShramSafal.Forbidden", doc.RootElement.GetProperty("error").GetString());
        }

        Assert.Equal(0, off.Http.Calls);

        // r18 F1: प्रयोग बघणे and निरीक्षण नोंदवणे given to him (the old switch decides nothing any more).
        await using var on = await FisHost.StartAsync(
            workerSwitchOff with { SeesExperimentsRight = true, RecordsObservationsRight = true },
            experiments: [experiment], modelText: DraftModelText);
        Assert.Equal(HttpStatusCode.OK, (await on.Client.PostAsJsonAsync("/shramsafal/fis/draft", DraftBody(experiment.Id))).StatusCode);

        await using var mukadam = await FisHost.StartAsync(MukadamNoSwitch, experiments: [experiment], modelText: DraftModelText);
        Assert.Equal(HttpStatusCode.OK, (await mukadam.Client.PostAsJsonAsync("/shramsafal/fis/draft", DraftBody(experiment.Id))).StatusCode);
    }

    [Fact]
    public async Task Entitlement_refusal_is_403_before_Sathi()
    {
        await using var host = await FisHost.StartAsync(Owner, entitlement: Error.Forbidden("ShramSafal.AiNotEntitled", "x"));
        var response = await host.Client.PostAsJsonAsync("/shramsafal/fis/questions", QuestionsBody());
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Equal(0, host.Http.Calls);
    }

    [Fact]
    public async Task Real_registrations_resolve_every_fis_service_and_map_the_three_routes()
    {
        // The app's own registrations (AddShramSafalApi -> AddFarmerExperiments: lane S-db's store + lane A's AI), with an in-memory database in
        // place of Postgres: every FIS service resolves in a request scope, and the three routes are mapped behind auth and the "ai" limiter.
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseTestServer();
        builder.Logging.ClearProviders();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            // A host that never resolves: nothing here may open a database connection.
            ["ConnectionStrings:ShramSafalDb"] = AgriSync.TestSupport.TestProcessConnectionGuard.Sentinel,
            ["ShramSafal:Storage:DataDirectory"] = Path.Combine(Path.GetTempPath(), "agrisync-fis-tests", Guid.NewGuid().ToString("N")),
        });
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestAuth>("Test", _ => { });
        builder.Services.AddSingleton(new TestAuthSettings(true));
        builder.Services.AddAuthorization();
        builder.Services.AddBuildingBlocks();
        builder.Services.AddAnalytics(o => o.UseInMemoryDatabase($"fis-analytics-{Guid.NewGuid()}"));
        builder.Services.AddShramSafalApi(builder.Configuration);
        builder.Services.RemoveAll<DbContextOptions<ShramSafalDbContext>>();
        builder.Services.RemoveAll<IDbContextOptionsConfiguration<ShramSafalDbContext>>();
        builder.Services.AddDbContext<ShramSafalDbContext>(o => o.UseInMemoryDatabase($"fis-{Guid.NewGuid()}"));

        await using var app = builder.Build();
        app.MapShramSafalApi();
        await using (var scope = app.Services.CreateAsyncScope())
        {
            Assert.IsType<FisAiService>(scope.ServiceProvider.GetRequiredService<IFisAiService>());
            Assert.IsType<FisNormaliser>(scope.ServiceProvider.GetRequiredService<IFisReadingGuard>());
            Assert.NotNull(scope.ServiceProvider.GetRequiredService<IExperimentStore>());
            Assert.NotNull(scope.ServiceProvider.GetRequiredService<FisContextBuilder>());
            Assert.NotNull(scope.ServiceProvider.GetRequiredService<ICallerFarmTenantScope>());
            Assert.NotNull(scope.ServiceProvider.GetRequiredService<IAiStreamEntitlementCheck>());
        }

        var routes = ((IEndpointRouteBuilder)app).DataSources.SelectMany(d => d.Endpoints).OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText?.Contains("/fis/", StringComparison.Ordinal) == true).ToArray();
        Assert.Equal(
            ["/shramsafal/fis/draft", "/shramsafal/fis/observation", "/shramsafal/fis/questions"],
            routes.Select(r => r.RoutePattern.RawText!.Replace("//", "/")).OrderBy(r => r).ToArray());
        Assert.All(routes, r =>
        {
            Assert.NotEmpty(r.Metadata.GetOrderedMetadata<Microsoft.AspNetCore.Authorization.IAuthorizeData>());
            Assert.Contains(r.Metadata, m => m is EnableRateLimitingAttribute { PolicyName: "ai" });
        });
    }

    // ---- bodies --------------------------------------------------------------------------------------------------------------------------------

    private static object DraftBody(Guid experimentId, Guid? plot = null, Guid? farm = null) => new
    {
        farmId = farm ?? Farm,
        plotId = plot ?? Plot,
        cropCycleId = (Guid?)null,
        experimentId,
        ideaText = "मी 4 ओळींत आंबवलेलं सोयाबीन देणार.",
        startKind = "now",
        experimentType = "nutrition",
        questions = Array.Empty<object>(),
        answers = Array.Empty<object>(),
        language = "mr",
    };

    private static object ObservationBody(Guid experimentId, Guid? farm = null) => new
    {
        farmId = farm ?? Farm,
        experimentId,
        observationId = Guid.NewGuid(),
        said = "प्रयोगाच्या ओळीत ३१२ ग्रॅम.",
        saidMode = "voice",
        dueItem = (object?)null,
        criteria = new[] { new { id = "C1", text = "मण्यांचं वजन" } },
        designKind = "comparative",
        followUpAnswer = (object?)null,
        language = "mr",
    };

    private const string DraftModelText =
        """
        {"title":"सोयाबीन आणि द्राक्ष","typeLabel":"पीक पोषण","typeEn":"Crop nutrition","objectives":[{"id":"O1","text":"मण्यांचं वजन बदलतं का ते पाहणं"}],
         "criteria":[{"id":"C1","text":"मण्यांचं वजन"}],"design":{"kind":"comparative","trialPart":"4 ओळी","normalPart":"बाकी ओळी"},
         "plan":[{"id":"p1","day":0,"when":null,"what":"सुरुवातीचं वजन","how":"दोन्ही भागांतून मणी तोला.","unit":"ग्रॅम","evidence":["meas","photo"],"criteria":["C1"],"fromLogs":false},
                 {"id":"p2","day":null,"when":"काढणीच्या वेळी","what":"वजन","how":"","unit":"ग्रॅम","evidence":["meas"],"criteria":["C1"],"fromLogs":true}],
         "unknowns":["सुरुवातीचं वजन माहीत नाही."],"refinements":[],"science":"","watch":"मण्यांचं वजन",
         "protocol":{"researchQuestion":"Does berry weight differ?","h1":"Berry weight differs between parts.","h0":"Berry weight does not differ.",
                     "intervention":"Fermented soybean","comparatorAndUnit":"Other rows","unitShort":"rows","outcomes":"Berry weight","confounders":"Water",
                     "safety":"","limitations":"One plot","refinements":[],"literature":"x"}}
        """;

    private const string FollowUpModelText =
        """
        {"measurements":[{"label":"प्रयोगाचा भाग","value":"३१२ ग्रॅम","number":312,"unit":"ग्रॅम","part":"trial"}],"seen":null,"sathiLine":null,
         "followUp":{"question":"नेहमीच्या भागाचं वजन किती?","why":"तुलनेसाठी","hint":"","chips":["तोललं नाही"],"criterionId":"C1"}}
        """;

    internal static string QuestionsModelText(Guid? match) =>
        $$"""
        {"experimentType":"nutrition","typeLabel":"पीक पोषण","typeEn":"Crop nutrition","understood":{"change":"आंबवलेलं सोयाबीन","expectation":"मण्यांचं वजन"},
         "match":{{(match is { } id ? $$"""{"experimentId":"{{id}}","reason":"तोच बदल, तीच अपेक्षा"}""" : "null")}},
         "questions":[{"key":"change","group":"understanding","text":"नेमकं काय देणार?","hint":"","why":"","purpose":"Intervention","chips":[],"noComparison":[],"fills":[]}]}
        """;

    private static Experiment RunningExperiment(Guid plotId)
    {
        var e = Experiment.Create(
            Guid.NewGuid(), new FarmId(Farm), plotId, null, "आंबवलेलं सोयाबीन ठिबकने देणं", IdeaMode.Typed, StartKind.Now, new UserId(Caller), DateTime.UtcNow).Value!;
        var protocol = ExperimentProtocol.Create("""{"title":"सोयाबीन आणि द्राक्ष","objectives":[{"id":"O1","text":"मण्यांचं वजन"}]}""").Value!;
        var confirmed = e.Confirm(Guid.NewGuid(), protocol, DateOnly.FromDateTime(DateTime.UtcNow), false, null, new UserId(Caller), DateTime.UtcNow);
        Assert.True(confirmed.IsSuccess, confirmed.IsSuccess ? null : confirmed.Error.Code);
        return e;
    }

    private static async Task<JsonElement> ReadObject(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    /// <summary>The response has exactly these keys, and each is a key of that schema in fis-api.zod.ts.</summary>
    private static void AssertKeys(string zod, string schema, JsonElement response, string[] keys)
    {
        var start = zod.IndexOf($"export const {schema} = z", StringComparison.Ordinal);
        Assert.True(start >= 0, schema);
        var end = zod.IndexOf("export const", start + 10, StringComparison.Ordinal);
        var block = zod[start..(end < 0 ? zod.Length : end)];
        foreach (var key in keys.Except(["promptVersion", "promptHash", "model"]))
        {
            Assert.True(Regex.IsMatch(block, $@"\b{key}:"), $"{schema} has no key {key}");
        }

        Assert.Contains("...stamp", block);
        Assert.Equal(keys.OrderBy(k => k), response.EnumerateObject().Select(p => p.Name).OrderBy(k => k));
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "sync-contract")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new InvalidOperationException("repo root not found");
    }

    // ---- the host ------------------------------------------------------------------------------------------------------------------------------

    private sealed class FisHost : IAsyncDisposable
    {
        private readonly WebApplication _app;

        private FisHost(WebApplication app, HttpClient client, FakeModel http)
        {
            _app = app;
            Client = client;
            Http = http;
        }

        public HttpClient Client { get; }

        public FakeModel Http { get; }

        public static async Task<FisHost> StartAsync(
            FarmAccess? access,
            bool signedIn = true,
            HttpStatusCode modelStatus = HttpStatusCode.OK,
            string modelText = "{}",
            IReadOnlyList<Experiment>? experiments = null,
            Error? entitlement = null)
        {
            var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
            builder.WebHost.UseTestServer();
            builder.Logging.ClearProviders();
            builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestAuth>("Test", _ => { });
            builder.Services.AddAuthorization();
            builder.Services.AddRateLimiter(o => o.AddFixedWindowLimiter("ai", w =>
            {
                w.PermitLimit = 1000;
                w.Window = TimeSpan.FromMinutes(1);
            }));
            builder.Services.AddSingleton(new TestAuthSettings(signedIn));

            var http = new FakeModel(modelStatus, modelText);
            var store = experiments ?? [];
            builder.Services.AddSingleton<IClock>(new FixedClock());
            builder.Services.AddScoped<RequestFarmScope>();
            builder.Services.AddScoped<ICallerFarmTenantScope>(sp => new FakeFarmScope(access, sp.GetRequiredService<RequestFarmScope>()));
            builder.Services.AddScoped<IShramSafalRepository>(sp => Scoped<IShramSafalRepository>(sp, s =>
            {
                s.Handlers["GetFarmAccessForUserAsync"] = args => Task.FromResult((Guid)args![0]! == Farm ? access : null);
                s.Handlers["GetPlotByIdAsync"] = args => Task.FromResult(PlotRow((Guid)args![0]!));
            }));
            builder.Services.AddScoped<IFarmSetupStore>(sp => Scoped<IFarmSetupStore>(sp));
            builder.Services.AddScoped<IExperimentStore>(sp => Scoped<IExperimentStore>(sp, s =>
            {
                s.Handlers["GetAsync"] = args => Task.FromResult(store.FirstOrDefault(e => e.Id == (Guid)args![0]!));
                s.Handlers["GetRunningOnPlotAsync"] = _ => Task.FromResult<IReadOnlyList<Experiment>>(store);
            }));
            builder.Services.AddSingleton<IAiStreamEntitlementCheck>(new FakeEntitlement(entitlement));
            builder.Services.AddSingleton<IAiJobRepository>(new NoJobs());
            builder.Services.AddSingleton<IHttpClientFactory>(new FakeFactory(http));
            builder.Services.AddScoped(sp => new OpenAiAiProvider(
                sp.GetRequiredService<IOptions<OpenAiOptions>>(),
                sp.GetRequiredService<IHttpClientFactory>(),
                new AiResponseNormalizer(),
                Microsoft.Extensions.Logging.Abstractions.NullLogger<OpenAiAiProvider>.Instance,
                new NoAdminDb()));
            UseOpenAiForSathi(builder.Services);
            builder.Services.AddSingleton<FisPromptSet>();
            builder.Services.AddSingleton<FisQuestionBank>();
            builder.Services.AddScoped<FisAnswerers>(); // OpenAI alone answers (D-224)
            builder.Services.AddScoped<FisAudit>();
            builder.Services.AddScoped<FisContextBuilder>();
            builder.Services.AddScoped<FisNormaliser>();
            builder.Services.AddScoped<IFisAiService, FisAiService>();

            var app = builder.Build();
            app.UseAuthentication();
            app.UseAuthorization();
            app.UseRateLimiter();
            app.MapGroup("/shramsafal").MapFisEndpoints();
            await app.StartAsync();
            return new FisHost(app, app.GetTestClient(), http);
        }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await _app.StopAsync();
            await _app.DisposeAsync();
        }
    }

    /// <summary>A stand-in farm port for one request: every call before that request's farm scope is open throws.</summary>
    private static T Scoped<T>(IServiceProvider services, Action<FisStub<T>>? setup = null)
        where T : class
    {
        var scope = services.GetRequiredService<RequestFarmScope>();
        return FisStub<T>.Create(s =>
        {
            s.MayCall = () => scope.IsOpen;
            setup?.Invoke(s);
        });
    }

    private static ShramSafal.Domain.Farms.Plot? PlotRow(Guid id)
    {
        Guid? farm = id == Plot || id == OtherPlot ? Farm : id == PlotOfOtherFarm ? OtherFarm : null;
        return farm is { } f ? ShramSafal.Domain.Farms.Plot.Create(id, new FarmId(f), "प्लॉट", 1m, DateTime.UtcNow) : null;
    }

    private sealed class RequestFarmScope
    {
        public bool IsOpen { get; set; }
    }

    /// <summary>As the real scope: opened only for a farm on which he is the registrant or holds an Active seat.</summary>
    private sealed class FakeFarmScope(FarmAccess? access, RequestFarmScope scope) : ICallerFarmTenantScope
    {
        public Task<Result> EstablishForCallerAsync(Guid farmId, Guid userId, CancellationToken ct = default)
        {
            if (farmId != Farm || !FarmAccessPolicy.MayRead(access))
            {
                return Task.FromResult(Result.Failure(ShramSafalErrors.Forbidden));
            }

            scope.IsOpen = true;
            return Task.FromResult(Result.Success());
        }
    }

    private sealed record TestAuthSettings(bool SignedIn);

    private sealed class TestAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder, TestAuthSettings settings)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!settings.SignedIn)
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            var identity = new ClaimsIdentity([new Claim("sub", Caller.ToString())], Scheme.Name);
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name)));
        }
    }

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => DateTime.UtcNow;
    }

    private sealed class FakeEntitlement(Error? refusal) : IAiStreamEntitlementCheck
    {
        public Task<Error?> CheckAsync(Guid farmId, Guid userId, CancellationToken ct = default) => Task.FromResult(refusal);

        public Task<Error?> CheckVoiceAsync(Guid farmId, Guid userId, string? appVersion, CancellationToken ct = default) => Task.FromResult(refusal);
    }

    private sealed class NoJobs : IAiJobRepository
    {
        private readonly List<AiJob> _jobs = [];

        public Task<AiJob?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default) =>
            Task.FromResult(_jobs.FirstOrDefault(j => j.IdempotencyKey == idempotencyKey));

        public Task<AiJob?> GetByIdAsync(Guid jobId, CancellationToken ct = default) => Task.FromResult(_jobs.FirstOrDefault(j => j.Id == jobId));

        public Task AddAsync(AiJob job, CancellationToken ct = default)
        {
            _jobs.Add(job);
            return Task.CompletedTask;
        }

        public Task UpdateAsync(AiJob job, CancellationToken ct = default) => Task.CompletedTask;

        public Task<AiProviderConfig> GetProviderConfigAsync(CancellationToken ct = default) => Task.FromResult(AiProviderConfig.CreateDefault());

        public Task SaveProviderConfigAsync(AiProviderConfig config, CancellationToken ct = default) => Task.CompletedTask;

        public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;

        public Task<List<AiJob>> GetRecentJobsAsync(int limit, AiOperationType? operationType, CancellationToken ct = default) => Task.FromResult(_jobs);

        public Task<Dictionary<AiProviderType, int>> GetSuccessCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());

        public Task<Dictionary<AiProviderType, int>> GetFailureCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
    }

    /// <summary>
    /// प्रयोग साथी on a test host: OpenAI with a test key on a fake address, and a notice that names it here for everyone, so OpenAI answers.
    /// D-224: nobody else may (a host left without this asks nobody). The real consent check is proven in ExperimentLogFeedRealPostgresTests.
    /// </summary>
    internal static void UseOpenAiForSathi(IServiceCollection services)
    {
        services.PostConfigure<OpenAiOptions>(o =>
        {
            o.ApiKey = "test-key";
            o.BaseUrl = "https://unit.test/v1";
        });
        services.Configure<FisSathiOptions>(o =>
        {
            o.Provider = "OpenAI";
            o.Fallback = "None";
        });
        services.AddScoped<IOpenAiNoticeGate, SathiNotice>();
    }

    internal sealed class SathiNotice : IOpenAiNoticeGate
    {
        public Task<bool> AllowsOpenAiAsync(Guid userId, CancellationToken ct) => Task.FromResult(true);

        public Task<bool> AllowsOpenAiForSathiAsync(Guid userId, CancellationToken ct) => Task.FromResult(true);

        public Task<bool> AllowsAnyAiAsync(Guid userId, CancellationToken ct) => Task.FromResult(true);

        public Task<bool> AllowsGeminiForPhotosAsync(Guid userId, CancellationToken ct) => Task.FromResult(true);
    }

    private sealed class NoAdminDb : AgriSync.BuildingBlocks.Persistence.IAdminDbContextFactory<ShramSafalDbContext>
    {
        public Task<ShramSafalDbContext> CreateAsync(string reason, Guid actorUserId, CancellationToken ct) =>
            throw new InvalidOperationException("No database here: the cross-border log is best effort and is skipped.");
    }

    /// <summary>A model that answers as OpenAI's responses API does.</summary>
    internal sealed class FakeModel(HttpStatusCode status, string text) : HttpMessageHandler
    {
        /// <summary>The text of the next answers.</summary>
        public string Text { get; set; } = text;

        public int Calls { get; private set; }

        public List<string> Bodies { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            Bodies.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            var body = JsonSerializer.Serialize(new
            {
                status = "completed",
                output = new object[] { new { type = "message", content = new[] { new { type = "output_text", text = Text } } } },
            });
            return new HttpResponseMessage(status) { Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json") };
        }
    }

    internal sealed class FakeFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }
}

/// <summary>A stand-in for a wide port: each method answers its default (a completed task of null) unless a handler is set by name.</summary>
public class FisStub<T> : DispatchProxy
    where T : class
{
    public Dictionary<string, Func<object?[]?, object?>> Handlers { get; } = new(StringComparer.Ordinal);

    /// <summary>When set and false, a call throws: the farm read that row security would fail closed.</summary>
    public Func<bool>? MayCall { get; set; }

    public static T Create(Action<FisStub<T>>? setup = null)
    {
        var proxy = Create<T, FisStub<T>>();
        setup?.Invoke((FisStub<T>)(object)proxy);
        return proxy;
    }

    protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
    {
        if (MayCall?.Invoke() == false)
        {
            throw new InvalidOperationException($"{targetMethod!.Name} read the farm before the request's farm scope was open.");
        }

        if (Handlers.TryGetValue(targetMethod!.Name, out var handler))
        {
            return handler(args);
        }

        var type = targetMethod.ReturnType;
        if (type == typeof(Task))
        {
            return Task.CompletedTask;
        }

        if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(Task<>))
        {
            var inner = type.GetGenericArguments()[0];
            return typeof(Task).GetMethod(nameof(Task.FromResult))!.MakeGenericMethod(inner)
                .Invoke(null, [inner.IsValueType ? Activator.CreateInstance(inner) : null]);
        }

        return type.IsValueType && type != typeof(void) ? Activator.CreateInstance(type) : null;
    }
}
