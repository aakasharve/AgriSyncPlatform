// spec: farmer-experiments-fis-2026-11-30 (Task A3) - the प्रयोग साथी routes on the real host (routes, TenantTransactionMiddleware, tenant scoping) against
// real Postgres as agrisync_app: the caller's farm scope is open before the first farm read (row security would otherwise fail every request), the
// AI-job audit row passes the farm's write check, and another farmer's farm is refused before Sathi is asked. Every HttpClient of the host is a fake:
// nothing reaches OpenAI, the only company that answers here since D-224.
using System;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Experiments;

[Trait("Category", "RequiresPostgres")]
public sealed class FisEndpointsRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private readonly FisEndpointsTests.FakeModel _model = new(HttpStatusCode.OK, FisEndpointsTests.QuestionsModelText(null));

    protected override void AddHostServices(IServiceCollection services)
    {
        services.AddSingleton<IHttpClientFactory>(new FisEndpointsTests.FakeFactory(_model));
        FisEndpointsTests.UseOpenAiForSathi(services);
    }

    private static object QuestionsBody(Guid farm, Guid plot) => new
    {
        farmId = farm,
        plotId = plot,
        cropCycleId = (Guid?)null,
        ideaText = "सोयाबीन आंबवून दिलं तर मण्यांचं वजन वाढेल.",
        ideaMode = "typed",
        varietyHint = (string?)null,
        language = "mr",
    };

    /// <summary>r18-build-plan-2026-12-31 (F1): प्रयोग बघणे and निरीक्षण नोंदवणे for this seat (starting stays the owner tier's alone).</summary>
    private async Task GiveSeeAndRecordAsync(Guid user)
    {
        await using var db = NewSuperuserContext();
        var seat = await db.FarmMemberships.SingleAsync(m => m.FarmId == new FarmId(FarmA) && m.UserId == new UserId(user));
        seat.SetSeatRights(null, true, true, DateTime.UtcNow).Should().BeTrue();
        await db.SaveChangesAsync();
    }

    private async Task<(HttpStatusCode Status, string Body)> PostAsync(string route, Guid user, object body)
    {
        using var response = await SendAsync(HttpMethod.Post, $"/shramsafal/fis/{route}", user, body);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    private async Task<long> FisJobsAsync(Guid farm)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT count(*) FROM ssf.ai_jobs WHERE farm_id = @farm AND operation_type = 'FisSathi'";
        cmd.Parameters.AddWithValue("farm", farm);
        return (long)(await cmd.ExecuteScalarAsync())!;
    }

    [Fact]
    public async Task Owner_gets_questions_under_row_security_and_the_audit_row_is_kept()
    {
        await AssertAppRoleIsNotVacuousAsync();

        var (status, body) = await PostAsync("questions", Owner, QuestionsBody(FarmA, PlotA));

        status.Should().Be(HttpStatusCode.OK, body);
        JsonDocument.Parse(body).RootElement.GetProperty("source").GetString().Should().Be("sathi");
        _model.Calls.Should().Be(1);
        (await FisJobsAsync(FarmA)).Should().Be(1);
    }

    [Fact]
    public async Task Other_farm_and_a_mukadam_are_refused_before_Sathi()
    {
        await AssertAppRoleIsNotVacuousAsync();

        var (otherFarm, otherBody) = await PostAsync("questions", OwnerB, QuestionsBody(FarmA, PlotA));
        otherFarm.Should().Be(HttpStatusCode.Forbidden, otherBody);

        var (foreignPlot, foreignBody) = await PostAsync("questions", Owner, QuestionsBody(FarmA, PlotB));
        foreignPlot.Should().Be(HttpStatusCode.NotFound, foreignBody);

        // r18 F1: a मुकादम never starts one (the questions are the start's first step), whatever he is given.
        var (mukadam, mukadamBody) = await PostAsync("questions", Mukadam, QuestionsBody(FarmA, PlotA));
        mukadam.Should().Be(HttpStatusCode.Forbidden, mukadamBody);
        mukadamBody.Should().Contain("ShramSafal.ExperimentStartNotAllowed.Forbidden");

        _model.Calls.Should().Be(0);
        (await FisJobsAsync(FarmA)).Should().Be(0);
    }

    [Fact]
    public async Task A_running_experiment_reaches_the_match_and_a_kamgar_gets_a_reading_of_it()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var id = Guid.NewGuid();
        await PushAppliedAsync(Owner, "experiment.create", id.ToString(), ExperimentPushRealPostgresTests.Create(id, FarmA, PlotA));
        var versionId = Guid.NewGuid();
        await PushAppliedAsync(Owner, "experiment.confirm", versionId.ToString(), ExperimentPushRealPostgresTests.Confirm(id, versionId));

        _model.Text = FisEndpointsTests.QuestionsModelText(id);
        var (questions, questionsBody) = await PostAsync("questions", Owner, QuestionsBody(FarmA, PlotA));
        questions.Should().Be(HttpStatusCode.OK, questionsBody);
        JsonDocument.Parse(questionsBody).RootElement.GetProperty("match").GetProperty("experimentId").GetGuid().Should().Be(id);

        _model.Text = """{"measurements":[{"label":"प्रयोगाचा भाग","value":"३१२ ग्रॅम","number":312,"unit":"ग्रॅम","part":"trial"}],"seen":null,"sathiLine":null,"followUp":null}""";
        await GiveSeeAndRecordAsync(Worker); // D-242 / F1: a कामगार records on experiments only with प्रयोग बघणे and निरीक्षण नोंदवणे
        var (observation, observationBody) = await PostAsync("observation", Worker, new
        {
            farmId = FarmA,
            experimentId = id,
            observationId = Guid.NewGuid(),
            said = "प्रयोगाच्या ओळीत ३१२ ग्रॅम.",
            saidMode = "voice",
            dueItem = (object?)null,
            criteria = new[] { new { id = "C1", text = "मण्यांचं वजन" } },
            designKind = "comparative",
            followUpAnswer = (object?)null,
            language = "mr",
        });
        observation.Should().Be(HttpStatusCode.OK, observationBody);
        JsonDocument.Parse(observationBody).RootElement.GetProperty("source").GetString().Should().Be("sathi");
        (await FisJobsAsync(FarmA)).Should().Be(2);

        // Another farmer asking about this experiment under his own farm learns nothing of it.
        var (foreign, foreignBody) = await PostAsync("observation", OwnerB, new
        {
            farmId = FarmB,
            experimentId = id,
            observationId = Guid.NewGuid(),
            said = "वजन",
            saidMode = "voice",
            dueItem = (object?)null,
            criteria = Array.Empty<object>(),
            designKind = "comparative",
            followUpAnswer = (object?)null,
            language = "mr",
        });
        foreign.Should().Be(HttpStatusCode.NotFound, foreignBody);
    }
}
