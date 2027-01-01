// spec: farmer-experiments-fis-2026-11-30 (Task S5) - GET /sync/pull with experiments=1 on real Postgres as agrisync_app: no key without the flag; another
// farm's experiments never travel; an own-records-only seat sees the plan and only his own observations; each observation carries its author, day and
// plan item; a work-log observation comes unreviewed with its log id; his start rule per farm rides with it (D-208). R18 (D-242): a कामगार reads them only
// with प्रयोग switched on for him, and switching it off empties his next pull. r18-build-plan-2026-12-31 (F1): only the owner tier starts one (the
// registrant, the primary owner, a सहमालक / कुटुंबातील सदस्य); "switched on" is now the seat rights प्रयोग बघणे and निरीक्षण नोंदवणे.
using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.Experiments;
using ShramSafal.Domain.Farms;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using ShramSafal.Infrastructure.Privacy;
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

    /// <summary>An experiment that is only an idea: created, not yet confirmed.</summary>
    private async Task<Guid> IdeaAsync(Guid by, Guid farm, Guid plot, string? ideaText = null)
    {
        var id = Guid.NewGuid();
        var create = ExperimentPushRealPostgresTests.Create(id, farm, plot);
        if (ideaText is not null)
        {
            create["ideaText"] = ideaText;
        }

        (await PushAsync(by, "experiment.create", id.ToString(), create)).Status.Should().Be("applied");
        return id;
    }

    private async Task ConfirmAsync(Guid by, Guid experimentId)
    {
        var versionId = Guid.NewGuid();
        (await PushAsync(by, "experiment.confirm", versionId.ToString(), ExperimentPushRealPostgresTests.Confirm(experimentId, versionId))).Status.Should().Be("applied");
    }

    private async Task<Guid> RunningAsync(Guid by, Guid farm, Guid plot, string? ideaText = null)
    {
        var id = await IdeaAsync(by, farm, plot, ideaText);
        await ConfirmAsync(by, id);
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
        // D-242 / F1: a कामगार reads experiments only with प्रयोग बघणे given to him; this test is about what such a seat then reads.
        await GiveSeeAndRecordAsync(Worker);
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

    // spec: r18-build-plan-2026-12-31 (F1) - the roster's mayStartExperiments is the start rule itself: nothing on the primary owner's row, true
    // on the सहमालक's, false on a मुकादम's. The old switch's PUT is still answered (an installed phone sends it), but it grants no start, so
    // the row keeps saying false; what a seat sees and records travels in seatRights.
    [Fact]
    public async Task The_team_roster_says_who_may_start_and_the_old_switch_grants_no_start()
    {
        async Task<JsonElement> RowAsync(Guid user)
        {
            using var response = await SendAsync(HttpMethod.Get, $"/shramsafal/farms/{FarmA}/labour-permissions", Owner);
            var body = await response.Content.ReadAsStringAsync();
            response.StatusCode.Should().Be(HttpStatusCode.OK, body);
            return JsonDocument.Parse(body).RootElement.EnumerateArray().Single(r => r.GetProperty("userId").GetGuid() == user).Clone();
        }

        (await RowAsync(Owner)).GetProperty("mayStartExperiments").ValueKind.Should().Be(JsonValueKind.Null, "the primary owner may always start");
        (await RowAsync(CoOwner)).GetProperty("mayStartExperiments").GetBoolean().Should().BeTrue("the owner tier starts one");
        (await RowAsync(Mukadam)).GetProperty("mayStartExperiments").GetBoolean().Should().BeFalse();

        using (var changed = await SendAsync(HttpMethod.Put, $"/shramsafal/farms/{FarmA}/memberships/{Mukadam}/may-start-experiments", Owner, new { mayStartExperiments = true }))
        {
            var body = await changed.Content.ReadAsStringAsync();
            changed.StatusCode.Should().Be(HttpStatusCode.OK, body);
            JsonDocument.Parse(body).RootElement.GetProperty("mayStartExperiments").GetBoolean().Should().BeFalse("the old switch grants no start");
        }

        var mukadam = await RowAsync(Mukadam);
        mukadam.GetProperty("mayStartExperiments").GetBoolean().Should().BeFalse();
        mukadam.GetProperty("seatRights").GetProperty("seeExperiments").GetBoolean().Should().BeTrue("a मुकादम sees experiments by his role's default");
        mukadam.GetProperty("seatRights").GetProperty("recordObservations").GetBoolean().Should().BeTrue();
        await StartIsRefusedAsync(Mukadam);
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

    private async Task<Guid> PhotoOnAsync(Guid by, Guid observationId)
    {
        var photo = Guid.NewGuid();
        var saved = await PushAsync(by, "create_attachment", photo.ToString(), new()
        {
            ["attachmentId"] = photo,
            ["farmId"] = FarmA,
            ["linkedEntityId"] = observationId,
            ["linkedEntityType"] = "ExperimentObservation",
            ["fileName"] = "obs.jpg",
            ["mimeType"] = "image/jpeg",
        });
        saved.Status.Should().Be("applied", saved.ErrorCode);
        return photo;
    }

    private static Guid[] PhotosIn(JsonElement root) =>
        root.GetProperty("attachments").EnumerateArray().Select(a => a.GetProperty("id").GetGuid()).ToArray();

    private async Task<(HttpStatusCode Status, byte[] Body)> DoorAsync(Guid user, string url)
    {
        using var response = await SendAsync(HttpMethod.Get, url, user);
        return (response.StatusCode, await response.Content.ReadAsByteArrayAsync());
    }

    private async Task<Guid[]> ListedAsync(Guid user, Guid observationId)
    {
        var (status, body) = await DoorAsync(user, $"/shramsafal/attachments?entityId={observationId}&entityType=ExperimentObservation");
        status.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(body).RootElement.EnumerateArray().Select(a => a.GetProperty("id").GetGuid()).ToArray();
    }

    private async Task StoreFileAsync(Guid attachmentId, byte[] bytes)
    {
        var path = $"fis-test/{attachmentId:N}.jpg";
        await HostServices.GetRequiredService<IAttachmentStorageService>().SaveAsync(path, new MemoryStream(bytes), "image/jpeg");
        await using var db = NewSuperuserContext();
        var row = await db.Attachments.SingleAsync(a => a.Id == attachmentId);
        row.MarkUploaded(path, bytes.Length, DateTime.UtcNow);
        row.FinalizeUpload(DateTime.UtcNow);
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task Pull_sends_observation_photo_to_owner()
    {
        // D-242 / F1: a कामगार reads experiments only with प्रयोग बघणे given to him; this test is about what such a seat then reads.
        await GiveSeeAndRecordAsync(Worker);
        var id = await RunningAsync(Owner, FarmA, PlotA);
        var photo = await PhotoOnAsync(Owner, await ObserveAsync(Owner, id));

        PhotosIn(await PullAsync(Owner)).Should().Contain(photo, "he may see his own observation");
        PhotosIn(await PullAsync(Mukadam)).Should().Contain(photo, "a seat on every plot reads every observation");
        PhotosIn(await PullAsync(Worker)).Should().NotContain(photo, "an own-records-only seat never sees the owner's observation photo");
    }

    [Fact]
    public async Task Pull_never_sends_observation_photo_of_others_to_own_records_only_seat()
    {
        // D-242 / F1: a कामगार reads experiments only with प्रयोग बघणे given to him; this test is about what such a seat then reads.
        await GiveSeeAndRecordAsync(Worker);
        var id = await RunningAsync(Owner, FarmA, PlotA);
        var ownersObservation = await ObserveAsync(Owner, id);
        var hisObservation = await ObserveAsync(Worker, id);
        var owners = await PhotoOnAsync(Owner, ownersObservation);
        var his = await PhotoOnAsync(Worker, hisObservation);

        PhotosIn(await PullAsync(Worker)).Should().Contain(his).And.NotContain(owners);

        // The same rule at the attachment doors, on the real host under row security. The owner's file is put where an upload puts it (the
        // storage service, then the row finalised), so a refusal is about the reader and never about a missing file.
        byte[] jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9];
        await StoreFileAsync(owners, jpeg);

        (await DoorAsync(Owner, $"/shramsafal/attachments/{owners}")).Status.Should().Be(HttpStatusCode.OK);
        var served = await DoorAsync(Owner, $"/shramsafal/attachments/{owners}/download");
        served.Status.Should().Be(HttpStatusCode.OK);
        served.Body.Should().Equal(jpeg);
        (await ListedAsync(Owner, ownersObservation)).Should().Equal([owners]);

        (await DoorAsync(Worker, $"/shramsafal/attachments/{owners}")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await DoorAsync(Worker, $"/shramsafal/attachments/{owners}/download")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await ListedAsync(Worker, ownersObservation)).Should().BeEmpty();
        (await DoorAsync(Worker, $"/shramsafal/attachments/{his}")).Status.Should().Be(HttpStatusCode.OK);
        (await ListedAsync(Worker, hisObservation)).Should().Equal([his]);
    }

    // ASCII marks inside the words, so a search of the raw body finds them however the server escapes Devanagari.
    private const string WordsMark = "-WORDS-5c1e";
    private const string IdeaWords = "IDEA" + WordsMark + " माझी कल्पना";
    private const string WhyWords = "WHY" + WordsMark + " पावसामुळे दिवस बदलला";
    private const string SaidWords = "SAID" + WordsMark + " रंग पण बघायचा आहे";

    /// <summary>His own experiment with a plan change (version 2) and one more objective (version 3), each with his words.</summary>
    private async Task<Guid> ChangedTwiceAsync(Guid by)
    {
        var id = await RunningAsync(by, FarmA, PlotA, IdeaWords);
        await ChangeTwiceAsync(by, id);
        return id;
    }

    private async Task ChangeTwiceAsync(Guid by, Guid id)
    {
        var planVersion = Guid.NewGuid();
        var plan = await PushAsync(by, "experiment.plan.update", planVersion.ToString(), new()
        {
            ["versionId"] = planVersion,
            ["experimentId"] = id,
            ["baseVersionNo"] = 1,
            ["changeNote"] = WhyWords,
            ["plan"] = JsonDocument.Parse("""[{"id":"p1","day":5,"when":null,"what":"वजन","how":"","unit":"ग्रॅम","evidence":["meas"],"criteria":["C1"],"fromLogs":false}]""").RootElement.Clone(),
        });
        plan.Status.Should().Be("applied", plan.ErrorCode);
        var objectiveVersion = Guid.NewGuid();
        var objective = await PushAsync(by, "experiment.objective.add", objectiveVersion.ToString(), new()
        {
            ["versionId"] = objectiveVersion,
            ["experimentId"] = id,
            ["baseVersionNo"] = 2,
            ["objective"] = new System.Collections.Generic.Dictionary<string, object?> { ["id"] = "O2", ["text"] = "रंग" },
            ["criterion"] = null,
            ["placement"] = "same",
            ["saidText"] = SaidWords,
        });
        objective.Status.Should().Be("applied", objective.ErrorCode);
    }

    private static string? TextOf(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) ? value.GetString() : null;

    private async Task ShouldReadTheWordsAsync(Guid reader, Guid experimentId)
    {
        var experiment = ExperimentOf(await PullAsync(reader), experimentId);
        experiment.GetProperty("ideaText").GetString().Should().Be(IdeaWords);
        TextOf(experiment.GetProperty("versions")[1], "changeNote").Should().Be(WhyWords);
        TextOf(experiment.GetProperty("versions")[2], "saidText").Should().Be(SaidWords);
    }

    private async Task ShouldReadThePlanButNoWordsAsync(Guid reader, Guid experimentId, Guid author)
    {
        var root = await PullAsync(reader);
        var experiment = ExperimentOf(root, experimentId);
        var versions = experiment.GetProperty("versions").EnumerateArray().ToList();

        versions.Select(v => v.GetProperty("versionNo").GetInt32()).Should().Equal(1, 2, 3);
        versions.Select(v => v.GetProperty("byUserId").GetGuid()).Should().Equal(author, author, author);
        versions.Select(v => v.GetProperty("atUtc").GetDateTime()).Should().OnlyContain(at => at > DateTime.UnixEpoch);
        versions[1].GetProperty("protocol").GetProperty("plan")[0].GetProperty("day").GetInt32().Should().Be(5, "the plan change itself travels");

        experiment.GetProperty("ideaText").GetString().Should().BeEmpty();
        versions.Select(v => TextOf(v, "changeNote")).Should().OnlyContain(text => text == null);
        versions.Select(v => TextOf(v, "saidText")).Should().OnlyContain(text => text == null);
        root.GetRawText().Should().NotContain(WordsMark, "nowhere else in his pull either");
    }

    [Fact]
    public async Task Pull_sends_a_persons_own_words_only_to_those_who_may_read_his_records()
    {
        // D-242 / F1: both कामगार seats read experiments only with प्रयोग बघणे given to them.
        await GiveSeeAndRecordAsync(Worker);
        await GiveSeeAndRecordAsync(Worker2);
        var owners = await ChangedTwiceAsync(Owner);

        await ShouldReadThePlanButNoWordsAsync(Worker, owners, author: Owner);
        await ShouldReadTheWordsAsync(Owner, owners);
        await ShouldReadTheWordsAsync(Mukadam, owners);

        // F1: only the owner tier authors an experiment now, so the other author is the सहमालक (an owner-tier seat that is not the registrant).
        // An own-records-only seat sees the versions, not his words; the registrant and the author read them.
        var his = await ChangedTwiceAsync(CoOwner);

        await ShouldReadTheWordsAsync(CoOwner, his);
        await ShouldReadTheWordsAsync(Owner, his);
        await ShouldReadTheWordsAsync(Mukadam, his);
        await ShouldReadThePlanButNoWordsAsync(Worker2, his, author: CoOwner);
    }

    private async Task OnSeatAsync(Guid user, Action<FarmMembership> change)
    {
        await using var db = NewSuperuserContext();
        var seat = await db.FarmMemberships.SingleAsync(m => m.FarmId == new FarmId(FarmA) && m.UserId == new UserId(user));
        change(seat);
        await db.SaveChangesAsync();
    }

    // r18-build-plan-2026-12-31 (F1): प्रयोग बघणे and निरीक्षण नोंदवणे on this seat (starting stays the owner tier's alone, whatever is given).
    private Task GiveSeeAndRecordAsync(Guid user) => OnSeatAsync(user, seat => seat.SetSeatRights(null, true, true, DateTime.UtcNow).Should().BeTrue());

    private Task TakeSeeAndRecordAsync(Guid user) => OnSeatAsync(user, seat => seat.SetSeatRights(null, false, false, DateTime.UtcNow).Should().BeTrue());

    /// <summary>F1 on the real push: a start by a seat below the owner tier is refused by name, and no experiment row is written.</summary>
    private async Task StartIsRefusedAsync(Guid by)
    {
        var id = Guid.NewGuid();
        var refused = await PushAsync(by, "experiment.create", id.ToString(), ExperimentPushRealPostgresTests.Create(id, FarmA, PlotA));
        refused.Status.Should().NotBe("applied");
        refused.ErrorCode.Should().Be("ShramSafal.ExperimentStartNotAllowed.Forbidden");
        await using var db = NewSuperuserContext();
        (await db.Experiments.AsNoTracking().AnyAsync(e => e.Id == id)).Should().BeFalse();
    }

    private Task NarrowToOwnRecordsAsync(Guid user) =>
        OnSeatAsync(user, seat => seat.SetPlotScope(MembershipPlotScope.OwnWork, null, DateTime.UtcNow).Should().BeTrue());

    private static Guid[] ExperimentIdsIn(JsonElement root) =>
        root.GetProperty("experiments").EnumerateArray().Select(e => e.GetProperty("id").GetGuid()).ToArray();

    private async Task ShouldHaveTheIdeaAsync(Guid reader, Guid experimentId) =>
        ExperimentOf(await PullAsync(reader), experimentId).GetProperty("ideaText").GetString().Should().Be(IdeaWords);

    [Fact]
    public async Task Pull_never_sends_another_persons_unconfirmed_idea_to_a_seat_that_may_not_read_him()
    {
        // D-242 / F1: both कामगार seats read experiments only with प्रयोग बघणे given to them; this test is about what such a seat then reads.
        await GiveSeeAndRecordAsync(Worker);
        await GiveSeeAndRecordAsync(Worker2);
        var idea = await IdeaAsync(Owner, FarmA, PlotA, IdeaWords);

        var before = await PullAsync(Worker);
        ExperimentIdsIn(before).Should().NotContain(idea, "nothing of a plan exists yet");
        before.GetRawText().Should().NotContain(WordsMark);
        await ShouldHaveTheIdeaAsync(Owner, idea);
        await ShouldHaveTheIdeaAsync(Mukadam, idea);

        // A seat that held it: the मुकादम narrowed to his own records. The list is FULL, so it is simply not in his next pull.
        await NarrowToOwnRecordsAsync(Mukadam);
        ExperimentIdsIn(await PullAsync(Mukadam)).Should().NotContain(idea);

        await ConfirmAsync(Owner, idea);
        var after = await PullAsync(Worker);
        var seen = ExperimentOf(after, idea);
        seen.GetProperty("status").GetString().Should().Be("running");
        seen.GetProperty("versions")[0].GetProperty("protocol").GetProperty("title").GetString().Should().NotBeNullOrWhiteSpace();
        seen.GetProperty("ideaText").GetString().Should().BeEmpty();
        after.GetRawText().Should().NotContain(WordsMark);
        await ShouldHaveTheIdeaAsync(Owner, idea);

        // F1: a कामगार may not start one at all. Another owner-tier creator (the सहमालक) has his own idea from the start, and so has the
        // registrant; an own-records-only seat has not.
        await StartIsRefusedAsync(Worker);
        var his = await IdeaAsync(CoOwner, FarmA, PlotA, IdeaWords);
        await ShouldHaveTheIdeaAsync(CoOwner, his);
        await ShouldHaveTheIdeaAsync(Owner, his);
        ExperimentIdsIn(await PullAsync(Worker2)).Should().NotContain(his);
    }

    private const string EndWords = "END" + WordsMark + " फरक दिसला नाही";

    private async Task CloseAsync(Guid by, Guid experimentId)
    {
        var closeId = Guid.NewGuid();
        var closed = await PushAsync(by, "experiment.close", closeId.ToString(), new()
        {
            ["closeId"] = closeId,
            ["experimentId"] = experimentId,
            ["kind"] = "done",
            ["conclusion"] = EndWords,
            ["conclusionMode"] = "voice",
            ["outcome"] = "same",
            ["closedAtUtc"] = DateTime.UtcNow,
        });
        closed.Status.Should().Be("applied", closed.ErrorCode);
    }

    private async Task<JsonElement> ExportOfAsync(Guid user)
    {
        using var buffer = new MemoryStream();
        await using (var db = NewSuperuserContext())
        {
            using var zip = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true);
            await ExportWorker.WriteExperimentsAsync(zip, db, user, CancellationToken.None);
        }

        buffer.Position = 0;
        using var read = new ZipArchive(buffer, ZipArchiveMode.Read);
        using var reader = new StreamReader(read.GetEntry("experiments.json")!.Open());
        return JsonDocument.Parse(await reader.ReadToEndAsync()).RootElement.Clone();
    }

    private static void ShouldHoldTheOtherPersonsWords(JsonElement export)
    {
        export.GetProperty("experiments").EnumerateArray().Single().GetProperty("conclusion").GetString().Should().Be(EndWords);
        TextOf(export.GetProperty("versions")[1], "change_note").Should().Be(WhyWords);
        TextOf(export.GetProperty("versions")[2], "said_text").Should().Be(SaidWords);
    }

    private static void ShouldHoldHisRowsButNoneOfTheOtherPersonsWords(JsonElement export, Guid experimentId)
    {
        var experiment = export.GetProperty("experiments").EnumerateArray().Single();
        experiment.GetProperty("id").GetGuid().Should().Be(experimentId);
        experiment.GetProperty("idea_text").GetString().Should().Be(IdeaWords, "his own words stay");
        experiment.GetProperty("conclusion").ValueKind.Should().Be(JsonValueKind.Null);
        export.GetProperty("versions").GetArrayLength().Should().Be(3, "the versions and their plan stay");
        export.GetRawText().Should().NotContain("WHY" + WordsMark).And.NotContain("SAID" + WordsMark).And.NotContain("END" + WordsMark);
    }

    [Fact]
    public async Task Export_gives_a_creator_another_persons_words_only_where_he_may_read_that_persons_records()
    {
        // F1: only the owner tier starts one, so neither the कामगार nor the मुकादम creates here (even with प्रयोग बघणे and निरीक्षण नोंदवणे),
        // and their exports hold no experiment. The creator is the सहमालक; the registrant changes it twice and closes it.
        await GiveSeeAndRecordAsync(Worker);
        await StartIsRefusedAsync(Worker);
        await StartIsRefusedAsync(Mukadam);
        var coOwners = await RunningAsync(CoOwner, FarmA, PlotA, IdeaWords);
        await ChangeTwiceAsync(Owner, coOwners);
        await CloseAsync(Owner, coOwners);

        ShouldHoldTheOtherPersonsWords(await ExportOfAsync(CoOwner));
        (await ExportOfAsync(Worker)).GetProperty("experiments").GetArrayLength().Should().Be(0);
        (await ExportOfAsync(Mukadam)).GetProperty("experiments").GetArrayLength().Should().Be(0);

        // Asked as of today: the same creator, narrowed to his own records, no longer gets them.
        await NarrowToOwnRecordsAsync(CoOwner);
        ShouldHoldHisRowsButNoneOfTheOtherPersonsWords(await ExportOfAsync(CoOwner), coOwners);

        // The person who said them keeps them in his own export, on an experiment that is not his.
        var author = await ExportOfAsync(Owner);
        author.GetProperty("experiments").GetArrayLength().Should().Be(0);
        author.GetProperty("versions").EnumerateArray().Select(v => TextOf(v, "change_note")).Where(text => text is not null).Should().Equal(WhyWords);
    }

    // spec: r18-build-plan-2026-12-31 (D-242, Task S2.2) - NOT RUN by the S2 builder (founder 31 Dec: tests at the final stage).
    [Fact]
    public async Task Switch_off_next_pull_sends_empty_list_for_that_farm()
    {
        var onFarmA = await RunningAsync(Owner, FarmA, PlotA);

        var before = await PullAsync(Worker);
        before.GetProperty("experiments").ValueKind.Should().Be(JsonValueKind.Array, "the key is sent, the list is empty");
        ExperimentIdsIn(before).Should().NotContain(onFarmA, "a कामगार without प्रयोग बघणे reads no experiment, not even the plan");

        await GiveSeeAndRecordAsync(Worker);
        var given = await PullAsync(Worker);
        ExperimentIdsIn(given).Should().Contain(onFarmA, "given प्रयोग बघणे, he reads the plan of his farm's experiments");
        var rule = given.GetProperty("experimentStart").EnumerateArray().Single(f => f.GetProperty("farmId").GetGuid() == FarmA);
        rule.GetProperty("mayStart").GetBoolean().Should().BeFalse("F1: seeing and recording never grant a start");
        rule.GetProperty("maySee").GetBoolean().Should().BeTrue();
        rule.GetProperty("mayRecord").GetBoolean().Should().BeTrue();

        // The owner takes it away again: the list is FULL on every pull, so his next pull simply holds none of that farm's experiments
        // and the phone clears its store (experimentsReconciler).
        await TakeSeeAndRecordAsync(Worker);
        var after = await PullAsync(Worker);
        after.GetProperty("experiments").ValueKind.Should().Be(JsonValueKind.Array, "the key is present");
        after.GetProperty("experiments").EnumerateArray()
            .Where(e => e.GetProperty("farmId").GetGuid() == FarmA).Should().BeEmpty("none of that farm's experiments travel");
        var ruleAfter = after.GetProperty("experimentStart").EnumerateArray().Single(f => f.GetProperty("farmId").GetGuid() == FarmA);
        ruleAfter.GetProperty("mayStart").GetBoolean().Should().BeFalse();
        ruleAfter.GetProperty("maySee").GetBoolean().Should().BeFalse();
        ruleAfter.GetProperty("mayRecord").GetBoolean().Should().BeFalse();

        // Every other seat reads as before: a मुकादम holds प्रयोग बघणे by his role's default.
        ExperimentIdsIn(await PullAsync(Mukadam)).Should().Contain(onFarmA, "a मुकादम reads the plan by his role's default");
        ExperimentIdsIn(await PullAsync(CoOwner)).Should().Contain(onFarmA);
        ExperimentIdsIn(await PullAsync(Owner)).Should().Contain(onFarmA);
    }
}
