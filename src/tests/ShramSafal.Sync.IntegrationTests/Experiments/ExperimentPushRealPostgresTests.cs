// spec: farmer-experiments-fis-2026-11-30 (Task S4) - the nine experiment.* pushes on real Postgres as agrisync_app, through the real push handler: a
// replayed confirm makes one version 1; a second, different change of every type on the same experiment (each with its OWN id, FIS_REQUEST_ID_KEY) is
// applied, never answered as a duplicate; a create on another farm is refused; a change before its create parks (ShramSafal.Experiment.NotFound, the
// phone retries); an unknown key is refused. Every refusal is asserted by its CODE.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Experiments;

[Trait("Category", "RequiresPostgres")]
public sealed class ExperimentPushRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    internal const string Draft = """
        {"protocolSchema":1,"title":"आंबवलेल्या सोयाबीनचा परिणाम","typeLabel":"खत","typeEn":"Nutrition","objectives":[{"id":"O1","text":"मण्यांचं वजन"}],
         "criteria":[{"id":"C1","text":"शंभर मण्यांचं वजन"}],"design":{"kind":"comparative","trialPart":"ओळ 1","normalPart":"ओळ 2"},
         "plan":[{"id":"p1","day":0,"when":null,"what":"वजन","how":"शंभर मणी","unit":"ग्रॅम","evidence":["meas"],"criteria":["C1"],"fromLogs":false},
                 {"id":"p2","day":3,"when":null,"what":"वजन","how":"शंभर मणी","unit":"ग्रॅम","evidence":["meas"],"criteria":["C1"],"fromLogs":false}],
         "unknowns":[],"refinements":[],"science":"","watch":"","protocol":{"researchQuestion":"","h1":"","h0":"","intervention":"","comparatorAndUnit":"",
         "unitShort":"","outcomes":"","confounders":"","safety":"","limitations":"","refinements":[],"literature":"Not checked. No references claimed."}}
        """;

    /// <summary>The payload key that holds each mutation's own id (sync-contract _fis.zod.ts FIS_REQUEST_ID_KEY).</summary>
    internal static readonly IReadOnlyDictionary<string, string> RequestIdKey = new Dictionary<string, string>
    {
        ["experiment.create"] = "experimentId",
        ["experiment.answer.save"] = "answerId",
        ["experiment.confirm"] = "versionId",
        ["experiment.plan.update"] = "versionId",
        ["experiment.objective.add"] = "versionId",
        ["experiment.observation.add"] = "observationId",
        ["experiment.observation.structure"] = "readingId",
        ["experiment.observation.review"] = "reviewId",
        ["experiment.close"] = "closeId",
    };

    public static TheoryData<string> EveryMutationAfterConfirm() =>
    [
        "experiment.plan.update", "experiment.objective.add", "experiment.answer.save", "experiment.observation.add", "experiment.observation.structure",
        "experiment.observation.review", "experiment.close",
    ];

    internal static Dictionary<string, object?> Create(Guid experimentId, Guid farm, Guid plot) => new()
    {
        ["experimentId"] = experimentId,
        ["farmId"] = farm,
        ["plotId"] = plot,
        ["cropCycleId"] = null,
        ["ideaText"] = "मला असं वाटतं की आंबवलेलं सोयाबीन दिलं तर मण्यांचं वजन वाढेल.",
        ["ideaMode"] = "voice",
        ["startKind"] = "now",
        ["createdAtUtc"] = DateTime.UtcNow.AddMinutes(-5),
    };

    internal static Dictionary<string, object?> Confirm(Guid experimentId, Guid versionId) => new()
    {
        ["versionId"] = versionId,
        ["experimentId"] = experimentId,
        ["draft"] = JsonDocument.Parse(Draft).RootElement.Clone(),
        ["startDate"] = "2026-12-01",
        ["remindersOn"] = true,
        ["promptVersion"] = "fis-draft.v1",
        ["promptHash"] = new string('a', 64),
        ["model"] = "gemini-3.5-flash-lite",
    };

    internal static Dictionary<string, object?> Observation(Guid experimentId, Guid observationId, string planItemId = "p2", int day = 3) => new()
    {
        ["observationId"] = observationId,
        ["experimentId"] = experimentId,
        ["planItemId"] = planItemId,
        ["dayNumber"] = day,
        ["recordedAtUtc"] = DateTime.UtcNow.AddMinutes(-1),
        ["said"] = "शंभर मण्यांचं वजन ३४८ ग्रॅम आलं",
        ["saidMode"] = "voice",
        ["outcome"] = "up",
        ["followUp"] = null,
        ["reading"] = null,
        ["reviewed"] = false,
        ["readingPromptVersion"] = null,
        ["readingPromptHash"] = null,
        ["readingModel"] = null,
    };

    private static Dictionary<string, object?> Payload(string type, Guid experimentId, int nth, Guid observationId) => type switch
    {
        "experiment.plan.update" => new()
        {
            ["versionId"] = Guid.NewGuid(),
            ["experimentId"] = experimentId,
            ["baseVersionNo"] = nth,
            ["changeNote"] = $"बदल {nth}",
            ["plan"] = JsonDocument.Parse($$"""[{"id":"p1","day":{{nth + 4}},"when":null,"what":"वजन","how":"","unit":"ग्रॅम","evidence":["meas"],"criteria":["C1"],"fromLogs":false}]""").RootElement.Clone(),
        },
        "experiment.objective.add" => new()
        {
            ["versionId"] = Guid.NewGuid(),
            ["experimentId"] = experimentId,
            ["baseVersionNo"] = nth,
            ["objective"] = new Dictionary<string, object?> { ["id"] = $"O{nth + 1}", ["text"] = $"उद्देश {nth + 1}" },
            ["criterion"] = null,
            ["placement"] = "same",
            ["saidText"] = "अजून एक",
        },
        "experiment.answer.save" => new()
        {
            ["answerId"] = Guid.NewGuid(),
            ["experimentId"] = experimentId,
            ["question"] = JsonDocument.Parse("""{"key":"dose","group":"understanding","text":"किती दिलं?","hint":"","why":"","purpose":"","chips":[],"noComparison":[],"fills":[]}""").RootElement.Clone(),
            ["answer"] = new Dictionary<string, object?> { ["key"] = "dose", ["text"] = nth == 1 ? "दोन किलो" : "तीन किलो", ["mode"] = "voice" },
            ["questionSource"] = "bank",
            ["promptVersion"] = null,
            ["promptHash"] = null,
            ["answeredAtUtc"] = DateTime.UtcNow.AddMinutes(-1),
        },
        "experiment.observation.add" => Observation(experimentId, Guid.NewGuid()),
        "experiment.observation.structure" => new()
        {
            ["readingId"] = Guid.NewGuid(),
            ["observationId"] = observationId,
            ["experimentId"] = experimentId,
            ["reading"] = new Dictionary<string, object?> { ["measurements"] = Array.Empty<object>(), ["seen"] = null, ["sathiLine"] = null, ["followUp"] = null },
            ["promptVersion"] = "fis-observation.v1",
            ["promptHash"] = new string('b', 64),
            ["model"] = "gemini-3.5-flash-lite",
        },
        "experiment.observation.review" => new()
        {
            ["reviewId"] = Guid.NewGuid(),
            ["experimentId"] = experimentId,
            ["observationId"] = observationId,
            ["decision"] = nth == 1 ? "keep" : "notThis",
            ["outcome"] = null,
            ["reviewedAtUtc"] = DateTime.UtcNow.AddMinutes(-1),
        },
        "experiment.close" => new()
        {
            ["closeId"] = Guid.NewGuid(),
            ["experimentId"] = experimentId,
            ["kind"] = "done",
            ["conclusion"] = "फरक दिसला नाही.",
            ["conclusionMode"] = "voice",
            ["outcome"] = "same",
            ["closedAtUtc"] = DateTime.UtcNow,
        },
        _ => throw new ArgumentOutOfRangeException(nameof(type)),
    };

    /// <summary>Push with the mutation's own id as its request id, exactly as the phone does.</summary>
    private Task<ShramSafal.Application.Contracts.Dtos.SyncMutationResultDto> SendAsync(Guid actor, string type, Dictionary<string, object?> payload) =>
        PushAsync(actor, type, payload[RequestIdKey[type]]!.ToString()!, payload);

    private async Task<Guid> RunningAsync(Guid by)
    {
        var id = Guid.NewGuid();
        (await SendAsync(by, "experiment.create", Create(id, FarmA, PlotA))).Status.Should().Be("applied");
        (await SendAsync(by, "experiment.confirm", Confirm(id, Guid.NewGuid()))).Status.Should().Be("applied");
        return id;
    }

    private async Task<long> CountAsync(string sql, Guid id)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("id", id);
        return (long)(await cmd.ExecuteScalarAsync())!;
    }

    [Fact]
    public async Task Confirm_replayed_twice_makes_one_version()
    {
        var id = Guid.NewGuid();
        (await SendAsync(Owner, "experiment.create", Create(id, FarmA, PlotA))).Status.Should().Be("applied");
        var confirm = Confirm(id, Guid.NewGuid());

        (await SendAsync(Owner, "experiment.confirm", confirm)).Status.Should().Be("applied");
        (await SendAsync(Owner, "experiment.confirm", confirm)).Status.Should().NotBe("failed", "the same request again is answered, never refused");
        // A restart while offline: the same versionId under a new request id (an old queue row) is answered with the version already made.
        (await PushAsync(Owner, "experiment.confirm", Guid.NewGuid().ToString(), confirm)).Status.Should().Be("applied");

        (await CountAsync("SELECT count(*) FROM ssf.experiment_versions WHERE experiment_id = @id", id)).Should().Be(1);
        (await CountAsync("SELECT count(*) FROM ssf.experiments WHERE \"Id\" = @id", id)).Should().Be(1);
    }

    [Theory]
    [MemberData(nameof(EveryMutationAfterConfirm))]
    public async Task Second_mutation_of_each_type_on_same_experiment_is_applied(string type)
    {
        var id = await RunningAsync(Owner);
        var obs1 = Guid.NewGuid();
        var obs2 = Guid.NewGuid();
        (await SendAsync(Owner, "experiment.observation.add", Observation(id, obs1))).Status.Should().Be("applied");
        (await SendAsync(Owner, "experiment.observation.add", Observation(id, obs2))).Status.Should().Be("applied");

        var first = await SendAsync(Owner, type, Payload(type, id, 1, obs1));
        var second = await SendAsync(Owner, type, Payload(type, id, 2, obs2));

        first.Status.Should().Be("applied", first.ErrorCode);
        second.Status.Should().NotBe("duplicate", "a second, different change carries its own id and is never swallowed");
        if (type == "experiment.close")
        {
            // A finished experiment cannot be closed again: the second close is refused by name, never dropped as a duplicate.
            second.ErrorCode.Should().Be("ShramSafal.ExperimentNotRunning.Conflict");
        }
        else
        {
            second.Status.Should().Be("applied", second.ErrorCode);
        }
    }

    [Fact]
    public async Task Create_on_other_farm_is_forbidden()
    {
        var refused = await SendAsync(OwnerB, "experiment.create", Create(Guid.NewGuid(), FarmA, PlotA));

        refused.Status.Should().NotBe("applied");
        refused.ErrorCode.Should().EndWith(".Forbidden");
    }

    [Fact]
    public async Task Observation_before_create_is_parked_not_dropped()
    {
        var parked = await SendAsync(Mukadam, "experiment.observation.add", Observation(Guid.NewGuid(), Guid.NewGuid()));

        parked.Status.Should().NotBe("applied");
        parked.ErrorCode.Should().Be("ShramSafal.Experiment.NotFound");
    }

    [Fact]
    public async Task Unknown_key_in_payload_is_refused()
    {
        var payload = Create(Guid.NewGuid(), FarmA, PlotA);
        payload["dose"] = "दोन किलो";

        (await SendAsync(Owner, "experiment.create", payload)).ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");

        var id = await RunningAsync(Owner);
        var observation = Observation(id, Guid.NewGuid());
        observation["reading"] = new Dictionary<string, object?>
        {
            ["measurements"] = new[] { new Dictionary<string, object?> { ["label"] = "वजन", ["value"] = "३४८", ["number"] = 348, ["unit"] = "ग्रॅम", ["part"] = null, ["extra"] = 1 } },
            ["seen"] = null,
            ["sathiLine"] = null,
            ["followUp"] = null,
        };
        observation["readingPromptVersion"] = "fis-observation.v1";
        observation["readingPromptHash"] = new string('b', 64);
        observation["readingModel"] = "gemini-3.5-flash-lite";
        (await SendAsync(Owner, "experiment.observation.add", observation)).ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
    }
}
