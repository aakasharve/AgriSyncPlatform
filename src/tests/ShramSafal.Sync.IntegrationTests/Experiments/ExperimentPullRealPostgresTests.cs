// spec: farmer-experiments-fis-2026-11-30 (Task S5) - GET /sync/pull with experiments=1 on real Postgres as agrisync_app: no key without the flag; another
// farm's experiments never travel; an own-records-only seat sees the plan and only his own observations; each observation carries its author, day and
// plan item; a work-log observation comes unreviewed with its log id; his start rule per farm rides with it (D-208).
using System;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Domain.Experiments;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Experiments;

[Trait("Category", "RequiresPostgres")]
public sealed class ExperimentPullRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private async Task<JsonElement> PullAsync(Guid user, string ask = "&experiments=1")
    {
        using var response = await SendAsync(HttpMethod.Get, "/sync/pull?since=1970-01-01T00%3A00%3A00Z" + ask, user);
        var body = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(HttpStatusCode.OK, body);
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    private async Task<Guid> RunningAsync(Guid by, Guid farm, Guid plot)
    {
        var id = Guid.NewGuid();
        var create = ExperimentPushRealPostgresTests.Create(id, farm, plot);
        (await PushAsync(by, "experiment.create", id.ToString(), create)).Status.Should().Be("applied");
        var versionId = Guid.NewGuid();
        (await PushAsync(by, "experiment.confirm", versionId.ToString(), ExperimentPushRealPostgresTests.Confirm(id, versionId))).Status.Should().Be("applied");
        return id;
    }

    private async Task<Guid> ObserveAsync(Guid by, Guid experimentId)
    {
        var observationId = Guid.NewGuid();
        var result = await PushAsync(by, "experiment.observation.add", observationId.ToString(), ExperimentPushRealPostgresTests.Observation(experimentId, observationId));
        result.Status.Should().Be("applied", result.ErrorCode);
        return observationId;
    }

    private static JsonElement ExperimentOf(JsonElement root, Guid id) =>
        root.GetProperty("experiments").EnumerateArray().Single(e => e.GetProperty("id").GetGuid() == id);

    [Fact]
    public async Task Pull_without_flag_has_no_experiments_key()
    {
        await RunningAsync(Owner, FarmA, PlotA);

        var root = await PullAsync(Owner, ask: string.Empty);

        root.TryGetProperty("experiments", out _).Should().BeFalse();
        root.TryGetProperty("experimentStart", out _).Should().BeFalse();
    }

    [Fact]
    public async Task Pull_never_sends_other_farm_or_other_plot_experiments()
    {
        var a = await RunningAsync(Owner, FarmA, PlotA);
        var b = await RunningAsync(OwnerB, FarmB, PlotB);

        var ownerA = await PullAsync(Owner);
        ownerA.GetProperty("experiments").EnumerateArray().Select(e => e.GetProperty("id").GetGuid()).Should().Contain(a).And.NotContain(b);
        var ownerB = await PullAsync(OwnerB);
        ownerB.GetProperty("experiments").EnumerateArray().Select(e => e.GetProperty("id").GetGuid()).Should().Equal([b]);

        var paused = await PullAsync(Paused);
        paused.GetProperty("experiments").EnumerateArray().Should().BeEmpty("a paused seat reads nothing of the farm");
    }

    [Fact]
    public async Task Own_records_only_mukadam_sees_plan_and_only_his_observations()
    {
        var id = await RunningAsync(Owner, FarmA, PlotA);
        var answerId = Guid.NewGuid();
        (await PushAsync(Owner, "experiment.answer.save", answerId.ToString(), new()
        {
            ["answerId"] = answerId,
            ["experimentId"] = id,
            ["question"] = JsonDocument.Parse("""{"key":"dose","group":"understanding","text":"किती दिलं?","hint":"","why":"","purpose":"","chips":[],"noComparison":[],"fills":[]}""").RootElement.Clone(),
            ["answer"] = new System.Collections.Generic.Dictionary<string, object?> { ["key"] = "dose", ["text"] = "दोन किलो", ["mode"] = "voice" },
            ["questionSource"] = "bank",
            ["promptVersion"] = null,
            ["promptHash"] = null,
            ["answeredAtUtc"] = DateTime.UtcNow.AddMinutes(-1),
        })).Status.Should().Be("applied");
        var owners = await ObserveAsync(Owner, id);
        var his = await ObserveAsync(Worker, id);

        var mine = ExperimentOf(await PullAsync(Worker), id);

        mine.GetProperty("versions").GetArrayLength().Should().Be(1);
        mine.GetProperty("versions")[0].GetProperty("protocol").GetProperty("title").GetString().Should().Be("आंबवलेल्या सोयाबीनचा परिणाम");
        mine.GetProperty("observations").EnumerateArray().Select(o => o.GetProperty("id").GetGuid()).Should().Equal([his]);
        mine.TryGetProperty("answers", out var answers).Should().BeTrue();
        answers.ValueKind.Should().Be(JsonValueKind.Null, "the owner's answers are his records");

        var owner = ExperimentOf(await PullAsync(Owner), id);
        owner.GetProperty("observations").EnumerateArray().Select(o => o.GetProperty("id").GetGuid()).Should().BeEquivalentTo([owners, his]);
        owner.GetProperty("answers").GetArrayLength().Should().Be(1);
    }

    [Fact]
    public async Task Mukadam_observation_carries_his_user_id()
    {
        var id = await RunningAsync(Owner, FarmA, PlotA);
        var observationId = await ObserveAsync(Mukadam, id);

        var root = await PullAsync(Owner);
        var observation = ExperimentOf(root, id).GetProperty("observations").EnumerateArray().Single(o => o.GetProperty("id").GetGuid() == observationId);

        observation.GetProperty("byUserId").GetGuid().Should().Be(Mukadam);
        observation.GetProperty("dayNumber").GetInt32().Should().Be(3);
        observation.GetProperty("planItemId").GetString().Should().Be("p2");
        observation.GetProperty("source").GetString().Should().Be("farmer");
        observation.GetProperty("said").GetString().Should().Be("शंभर मण्यांचं वजन ३४८ ग्रॅम आलं");

        // D-208: the owner may start on his farm; the मुकादम without प्रयोग may not.
        root.GetProperty("experimentStart").EnumerateArray().Single(f => f.GetProperty("farmId").GetGuid() == FarmA).GetProperty("mayStart").GetBoolean().Should().BeTrue();
        (await PullAsync(Mukadam)).GetProperty("experimentStart").EnumerateArray().Single(f => f.GetProperty("farmId").GetGuid() == FarmA)
            .GetProperty("mayStart").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task Work_log_observation_comes_unreviewed_with_its_log_id()
    {
        var id = await RunningAsync(Owner, FarmA, PlotA);
        var fedId = Guid.NewGuid();
        await using (var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(SuperuserConn).Options))
        {
            // What the work-log feed (lane F) writes: an unreviewed observation from one synced log, and the link that marks the log as fed.
            var store = new ExperimentStore(db);
            var experiment = (await store.GetAsync(id))!;
            var now = DateTime.UtcNow;
            var fed = ExperimentObservation.Record(
                fedId, experiment, null, 4, "फवारणी केली", SaidMode.Typed, null, null, new UserId(Owner), now, now, ExperimentObservationSource.WorkLog, OwnerLog,
                reviewedAtRecord: false).Value!;
            await store.AddObservationAsync(fed, null);
            await store.AddLogLinkAsync(
                ExperimentLogLink.Create(Guid.NewGuid(), experiment, OwnerLog, FeedOutcome.Observation, fedId, new AiStamp("fis-logfeed.v1", new string('c', 64), "gemini-3.5-flash-lite"), now).Value!);
            await db.SaveChangesAsync();
        }

        var experimentDto = ExperimentOf(await PullAsync(Owner), id);
        var observation = experimentDto.GetProperty("observations").EnumerateArray().Single(o => o.GetProperty("id").GetGuid() == fedId);

        observation.GetProperty("source").GetString().Should().Be("work_log");
        observation.GetProperty("dailyLogId").GetGuid().Should().Be(OwnerLog);
        observation.GetProperty("reviewedAtRecord").GetBoolean().Should().BeFalse();
        observation.GetProperty("dayNumber").GetInt32().Should().Be(4);
        experimentDto.GetProperty("logLinks").EnumerateArray().Single().GetProperty("observationId").GetGuid().Should().Be(fedId);
    }
}
