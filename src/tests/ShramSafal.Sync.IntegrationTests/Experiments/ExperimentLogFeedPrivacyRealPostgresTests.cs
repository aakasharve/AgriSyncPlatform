// spec: farmer-experiments-fis-2026-11-30 (D-209b; F1 follow-up) - an observation fed from a work log follows that log's visibility AT READ TIME. The
// REAL feed worker on the real host (the real प्रयोग साथी service over a fake model); the owner narrows the log through the production write path
// (set_record_audience); then every read door is asked as agrisync_app: the pull (observation, link, photo), the attachment doors, a new photo, the
// export. The log's maker and the record holder keep it; widening the log gives it back, because nothing was rewritten.
using System;
using System.Globalization;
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
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports.External;
using ShramSafal.Infrastructure.Experiments;
using ShramSafal.Infrastructure.Privacy;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Experiments;

[Trait("Category", "RequiresPostgres")]
public sealed class ExperimentLogFeedPrivacyRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    // An ASCII mark inside his words, so a search of a raw body finds them however the server escapes Devanagari.
    private const string FedMark = "FEDMARK";
    private const string Words = FedMark + " पानांवर डाग कमी दिसले";

    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9];

    private readonly FisEndpointsTests.FakeModel _model =
        new(HttpStatusCode.OK, $$"""{"relevant":true,"clauses":[{"text":"{{Words}}","role":"seen","measurement":null}]}""");

    protected override void AddHostServices(IServiceCollection services)
    {
        services.AddSingleton<IHttpClientFactory>(new FisEndpointsTests.FakeFactory(_model));
        FisEndpointsTests.UseOpenAiForSathi(services);
    }

    [Fact]
    public async Task A_fed_observation_goes_only_where_its_log_goes()
    {
        await AssertAppRoleIsNotVacuousAsync();

        // The owner runs the experiment (r18-build-plan-2026-12-31 F1: only the owner tier starts one); the मुकादम reads it and records on it
        // (प्रयोग बघणे and निरीक्षण नोंदवणे), a कामगार's work log is fed into it.
        await GiveSeeAndRecordAsync(Mukadam);
        var experiment = await RunningAsync(Owner);
        var log = await WorkLogAsync(Worker);
        (await FeedAsync()).Should().Be(1);
        var observation = await FedObservationAsync(log);
        var photo = await PhotoOnAsync(Owner, observation);
        await StoreFileAsync(photo);

        await ShouldReadItAsync(Mukadam, experiment, observation, log, photo);

        await SetAudienceAsync(log, "OnlyMe");

        var root = await PullExperimentsAsync(Mukadam);
        var seen = ExperimentOf(root, experiment);
        seen.GetProperty("observations").EnumerateArray().Should().BeEmpty("the log it was fed from is kept from him now");
        seen.GetProperty("logLinks").EnumerateArray().Should().BeEmpty();
        PhotosIn(root).Should().NotContain(photo);
        root.GetRawText().Should().NotContain(FedMark).And.NotContain(observation.ToString());
        (await DoorAsync(Mukadam, $"/shramsafal/attachments/{photo}")).Should().Be(HttpStatusCode.Forbidden);
        (await DoorAsync(Mukadam, $"/shramsafal/attachments/{photo}/download")).Should().Be(HttpStatusCode.Forbidden);
        (await ListedAsync(Mukadam, observation)).Should().BeEmpty();
        (await PushAsync(Mukadam, "create_attachment", $"fis-late-{Guid.NewGuid():N}", PhotoPayload(Guid.NewGuid(), observation)))
            .Status.Should().NotBe("applied", "and he puts no photo on it");
        var export = await ExportOfAsync(Mukadam);
        // F1: the owner started it, so it is not his data (the export holds the experiments HE created); above all, no fed observation and no fed words.
        export.Should().NotContain(experiment.ToString(), "an experiment the owner started is not his data")
            .And.NotContain(observation.ToString()).And.NotContain(FedMark);

        // The person who made the log, and the record holder, keep it. R18 D-242 / F1: the कामगार reads experiments only with प्रयोग बघणे given
        // to him; without it his pull holds none (his export still holds his own record, below).
        (await PullExperimentsAsync(Worker)).GetProperty("experiments").EnumerateArray()
            .Should().NotContain(e => e.GetProperty("id").GetGuid() == experiment, "प्रयोग बघणे is not given to him");
        await GiveSeeAndRecordAsync(Worker);
        await ShouldReadItAsync(Worker, experiment, observation, log, photo);
        await ShouldReadItAsync(Owner, experiment, observation, log, photo);
        (await ExportOfAsync(Worker)).Should().Contain(observation.ToString()).And.Contain(FedMark);

        // Decided at read time: widened again, it is back.
        await SetAudienceAsync(log, "Team");
        await ShouldReadItAsync(Mukadam, experiment, observation, log, photo);
    }

    private async Task ShouldReadItAsync(Guid reader, Guid experiment, Guid observation, Guid log, Guid photo)
    {
        var root = await PullExperimentsAsync(reader);
        var seen = ExperimentOf(root, experiment);
        var fed = seen.GetProperty("observations").EnumerateArray().Single();
        fed.GetProperty("id").GetGuid().Should().Be(observation);
        fed.GetProperty("dailyLogId").GetGuid().Should().Be(log);
        fed.GetProperty("said").GetString().Should().Be(Words);
        seen.GetProperty("logLinks").EnumerateArray().Single().GetProperty("dailyLogId").GetGuid().Should().Be(log);
        PhotosIn(root).Should().Contain(photo);
        (await DoorAsync(reader, $"/shramsafal/attachments/{photo}")).Should().Be(HttpStatusCode.OK);
        (await DoorAsync(reader, $"/shramsafal/attachments/{photo}/download")).Should().Be(HttpStatusCode.OK);
        (await ListedAsync(reader, observation)).Should().Equal([photo]);
    }

    private async Task<Guid> RunningAsync(Guid by)
    {
        var id = Guid.NewGuid();
        await PushAppliedAsync(by, "experiment.create", id.ToString(), ExperimentPushRealPostgresTests.Create(id, FarmA, PlotA));
        var versionId = Guid.NewGuid();
        var confirm = ExperimentPushRealPostgresTests.Confirm(id, versionId);
        confirm["startDate"] = Day(-1);
        await PushAppliedAsync(by, "experiment.confirm", versionId.ToString(), confirm);
        return id;
    }

    private async Task<Guid> WorkLogAsync(Guid by)
    {
        var log = Guid.NewGuid();
        await PushAppliedAsync(by, "create_daily_log", $"fis-log-{log:N}", new()
        {
            ["dailyLogId"] = log,
            ["farmId"] = FarmA,
            ["plotId"] = PlotA,
            ["cropCycleId"] = CycleA,
            ["operatorUserId"] = by,
            ["logDate"] = Day(0),
        });
        var line = Guid.NewGuid();
        await PushAppliedAsync(by, "add_log_task", $"fis-line-{line:N}", new()
        {
            ["logTaskId"] = line,
            ["dailyLogId"] = log,
            ["activityType"] = "Spray",
            ["notes"] = Words,
            ["occurredAtUtc"] = DateTime.UtcNow,
        });
        await ExecOnSuperuserAsync("UPDATE ssf.daily_logs SET modified_at_utc = NOW() - INTERVAL '10 minutes' WHERE \"Id\" = @log", ("log", log));
        return log;
    }

    private static string Day(int fromToday) => DateTime.UtcNow.AddDays(fromToday).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private Task<int> FeedAsync() =>
        new ExperimentLogFeedWorker(
                HostServices.GetRequiredService<IServiceScopeFactory>(), Options.Create(new ExperimentLogFeedOptions()),
                NullLogger<ExperimentLogFeedWorker>.Instance)
            .RunPassAsync(new ExperimentLogFeedOptions(), CancellationToken.None);

    private async Task<Guid> FedObservationAsync(Guid log)
    {
        await using var db = NewSuperuserContext();
        return (await db.ExperimentObservations.AsNoTracking().SingleAsync(o => o.DailyLogId == log)).Id;
    }

    /// <summary>r18-build-plan-2026-12-31 (F1): प्रयोग बघणे and निरीक्षण नोंदवणे for this seat (starting stays the owner's alone).</summary>
    private async Task GiveSeeAndRecordAsync(Guid user)
    {
        await using var db = NewSuperuserContext();
        var seat = await db.FarmMemberships.SingleAsync(m => m.FarmId == new FarmId(FarmA) && m.UserId == new UserId(user));
        seat.SetSeatRights(null, true, true, DateTime.UtcNow).Should().BeTrue();
        await db.SaveChangesAsync();
    }

    private Task SetAudienceAsync(Guid log, string audience) =>
        PushAppliedAsync(Owner, "set_record_audience", $"fis-audience-{Guid.NewGuid():N}", new()
        {
            ["recordKind"] = "DailyLog",
            ["recordId"] = log,
            ["audience"] = audience,
            ["selectedUserIds"] = Array.Empty<Guid>(),
            ["changedAtUtc"] = DateTime.UtcNow,
        });

    private static System.Collections.Generic.Dictionary<string, object?> PhotoPayload(Guid photo, Guid observation) => new()
    {
        ["attachmentId"] = photo,
        ["farmId"] = FarmA,
        ["linkedEntityId"] = observation,
        ["linkedEntityType"] = "ExperimentObservation",
        ["fileName"] = "obs.jpg",
        ["mimeType"] = "image/jpeg",
    };

    private async Task<Guid> PhotoOnAsync(Guid by, Guid observation)
    {
        var photo = Guid.NewGuid();
        await PushAppliedAsync(by, "create_attachment", photo.ToString(), PhotoPayload(photo, observation));
        return photo;
    }

    private async Task StoreFileAsync(Guid photo)
    {
        var path = $"fis-test/{photo:N}.jpg";
        await HostServices.GetRequiredService<IAttachmentStorageService>().SaveAsync(path, new MemoryStream(Jpeg), "image/jpeg");
        await using var db = NewSuperuserContext();
        var row = await db.Attachments.SingleAsync(a => a.Id == photo);
        row.MarkUploaded(path, Jpeg.Length, DateTime.UtcNow);
        row.FinalizeUpload(DateTime.UtcNow);
        await db.SaveChangesAsync();
    }

    private async Task<JsonElement> PullExperimentsAsync(Guid user)
    {
        using var response = await SendAsync(HttpMethod.Get, "/sync/pull?since=1970-01-01T00%3A00%3A00Z&experiments=1", user);
        var body = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(HttpStatusCode.OK, body);
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    private static JsonElement ExperimentOf(JsonElement root, Guid id) =>
        root.GetProperty("experiments").EnumerateArray().Single(e => e.GetProperty("id").GetGuid() == id);

    private static Guid[] PhotosIn(JsonElement root) =>
        root.GetProperty("attachments").EnumerateArray().Select(a => a.GetProperty("id").GetGuid()).ToArray();

    private async Task<HttpStatusCode> DoorAsync(Guid user, string url)
    {
        using var response = await SendAsync(HttpMethod.Get, url, user);
        return response.StatusCode;
    }

    private async Task<Guid[]> ListedAsync(Guid user, Guid observation)
    {
        using var response = await SendAsync(HttpMethod.Get, $"/shramsafal/attachments?entityId={observation}&entityType=ExperimentObservation", user);
        var body = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(HttpStatusCode.OK, body);
        return JsonDocument.Parse(body).RootElement.EnumerateArray().Select(a => a.GetProperty("id").GetGuid()).ToArray();
    }

    private async Task<string> ExportOfAsync(Guid user)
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
        return await reader.ReadToEndAsync();
    }
}
