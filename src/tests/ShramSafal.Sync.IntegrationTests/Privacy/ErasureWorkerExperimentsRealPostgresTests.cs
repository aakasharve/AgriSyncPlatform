// spec: farmer-experiments-fis-2026-11-30 (Task S6, शेतीतील प्रयोग)
// ERASURE PROVEN THROUGH THE WHOLE WORKER. A new erasure step once passed its own tests and then made EVERY erasure end Failed in the real worker. The
// disposition of the seven experiment tables is KEEP (ErasureWorker.cs: the rows are a FARM's experiments; the person columns are opaque ids), carried by a
// comment that cannot fail - so this suite runs the REAL ErasureWorker through the real service provider over a database holding rows in ALL SEVEN tables
// plus ONE ExperimentObservation photo (and one DailyLog photo beside it), and proves each request reaches Completed and every row is untouched: the
// observation photo is handled exactly as a DailyLog photo is. Two subjects: the experiment's creator (the owner) and the worker who recorded an observation.
// And the EXPORT (/experiments.json): what each person created or recorded, never another person's rows.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using ShramSafal.Application.Privacy.Ports;
using ShramSafal.Domain.Attachments;
using ShramSafal.Domain.Privacy;
using ShramSafal.Infrastructure;
using ShramSafal.Infrastructure.Privacy;
using Xunit;
using static ShramSafal.Sync.IntegrationTests.Planning.ScheduleTaskDb;

namespace ShramSafal.Sync.IntegrationTests.Privacy;

[Trait("Category", "RequiresPostgres")]
public sealed class ErasureWorkerExperimentsRealPostgresTests : IAsyncLifetime
{
    private static readonly Guid Plot = Guid.Parse("f6e00000-0000-4000-8000-0000000000c1");
    private static readonly Guid Cycle = Guid.Parse("f6e00000-0000-4000-8000-0000000000c2");
    private static readonly Guid Log = Guid.Parse("f6e00000-0000-4000-8000-0000000000c3");
    private static readonly Guid Experiment = Guid.Parse("f6e00000-0000-4000-8000-0000000000e1");
    private static readonly Guid Version = Guid.Parse("f6e00000-0000-4000-8000-0000000000e2");
    private static readonly Guid Answer = Guid.Parse("f6e00000-0000-4000-8000-0000000000e3");
    private static readonly Guid Observation = Guid.Parse("f6e00000-0000-4000-8000-0000000000e4");
    private static readonly Guid Reading = Guid.Parse("f6e00000-0000-4000-8000-0000000000e5");
    private static readonly Guid Review = Guid.Parse("f6e00000-0000-4000-8000-0000000000e6");
    private static readonly Guid LogLink = Guid.Parse("f6e00000-0000-4000-8000-0000000000e7");
    private static readonly Guid ObservationPhoto = Guid.Parse("f6e00000-0000-4000-8000-0000000000a1");
    private static readonly Guid LogPhoto = Guid.Parse("f6e00000-0000-4000-8000-0000000000a2");

    private static readonly string[] Tables =
    [
        "experiments", "experiment_versions", "experiment_answers", "experiment_observations", "experiment_observation_readings",
        "experiment_observation_reviews", "experiment_log_links", "attachments",
    ];

    private readonly Planning.ScheduleTaskDb _db = new();
    private ServiceProvider _provider = default!;

    public async Task InitializeAsync()
    {
        await _db.InitializeAsync();

        await using (var raw = new NpgsqlConnection(_db.SuperuserConn))
        {
            await raw.OpenAsync();
            await ExecAsync(raw, """
                INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc) VALUES (@plot, @farm1, 'प्रयोग प्लॉट', 1.0, NOW(), NOW());
                INSERT INTO ssf.crop_cycles ("Id", farm_id, plot_id, crop_name, stage, start_date, created_at_utc, modified_at_utc)
                VALUES (@cycle, @farm1, @plot, 'Grapes', 'Vegetative', DATE '2026-10-01', NOW(), NOW());
                INSERT INTO ssf.daily_logs ("Id", farm_id, plot_id, crop_cycle_id, plot_ids, scope, operator_user_id, log_date, created_at_utc, source, model_version, prompt_version)
                VALUES (@log, @farm1, @plot, @cycle, ARRAY[@plot], 'Plot', @worker1, DATE '2026-11-29', NOW(), 'pre_spine', 'unknown', 'unknown');
                INSERT INTO ssf.experiments (id, farm_id, plot_id, crop_cycle_id, idea_text, idea_mode, start_kind, status, current_version_no, reminders_on,
                                             created_by_user_id, created_at_utc, modified_at_utc)
                VALUES (@exp, @farm1, @plot, @cycle, 'निम तेल फवारणी कल्पना', 0, 0, 0, 1, FALSE, @owner1, NOW(), NOW());
                INSERT INTO ssf.experiment_versions (id, experiment_id, farm_id, version_no, kind, protocol_schema, protocol_json, created_by_user_id, created_at_utc)
                VALUES (@version, @exp, @farm1, 1, 0, 1, '{"schema":1,"plan":[{"id":"p1","what":"पाने पाहा","how":"दर आठवड्याला"}]}'::jsonb, @owner1, NOW());
                INSERT INTO ssf.experiment_answers (id, experiment_id, farm_id, question_key, question_json, question_source, answer_text, answer_mode,
                                                    by_user_id, answered_at_utc, created_at_utc)
                VALUES (@answer, @exp, @farm1, 'q1', '{"text":"किती ओळी?"}', 0, 'दोन ओळी मालकाचे उत्तर', 0, @owner1, NOW(), NOW());
                INSERT INTO ssf.experiment_observations (id, experiment_id, farm_id, plot_id, day_number, said, said_mode, by_user_id, recorded_at_utc, created_at_utc,
                                                         source, reviewed_at_record)
                VALUES (@obs, @exp, @farm1, @plot, 0, 'कामगाराने पाहिले पाने हिरवी', 0, @worker1, NOW(), NOW(), 0, TRUE);
                INSERT INTO ssf.experiment_observation_readings (id, observation_id, experiment_id, farm_id, measurements_json, measurement_count, seen,
                                                                 prompt_version, prompt_hash, model, created_at_utc)
                VALUES (@reading, @obs, @exp, @farm1, '[]', 0, 'पाने हिरवी', 'fis-observe.v1', repeat('b', 64), 'gemini-3.5-flash-lite', NOW());
                INSERT INTO ssf.experiment_observation_reviews (id, observation_id, experiment_id, farm_id, decision, by_user_id, at_utc)
                VALUES (@review, @obs, @exp, @farm1, 0, @owner1, NOW());
                INSERT INTO ssf.experiment_log_links (id, experiment_id, farm_id, daily_log_id, feed_outcome, prompt_version, prompt_hash, model, created_at_utc)
                VALUES (@link, @exp, @farm1, @log, 1, 'fis-logfeed.v1', repeat('a', 64), 'gemini-3.5-flash-lite', NOW());
                """,
                ("plot", Plot), ("cycle", Cycle), ("log", Log), ("farm1", Farm1), ("owner1", Owner1), ("worker1", Worker1), ("exp", Experiment),
                ("version", Version), ("answer", Answer), ("obs", Observation), ("reading", Reading), ("review", Review), ("link", LogLink));
        }

        await using (var db = _db.SuperContext())
        {
            var at = new DateTime(2026, 11, 30, 6, 0, 0, DateTimeKind.Utc);
            db.Attachments.Add(Attachment.Create(ObservationPhoto, new FarmId(Farm1), Observation, "ExperimentObservation", "obs.jpg", "image/jpeg", new UserId(Worker1), at));
            db.Attachments.Add(Attachment.Create(LogPhoto, new FarmId(Farm1), Log, "DailyLog", "log.jpg", "image/jpeg", new UserId(Worker1), at));
            await db.SaveChangesAsync();
        }

        var services = new ServiceCollection();
        services.AddLogging();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ShramSafalDb"] = _db.SuperuserConn,
                ["ConnectionStrings:ShramSafalDb_Migration"] = _db.SuperuserConn,
                ["ConnectionStrings:UserDb"] = _db.SuperuserConn,
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddShramSafalInfrastructure(config);
        services.AddSingleton<IRetainedBlobStore, InMemoryRetainedBlobStore>();
        _provider = services.BuildServiceProvider();
    }

    public async Task DisposeAsync()
    {
        if (_provider is not null)
        {
            await _provider.DisposeAsync();
        }

        await _db.DisposeAsync();
    }

    [Theory]
    [InlineData("creator")]
    [InlineData("observer")]
    public async Task Whole_worker_erasure_completes_with_experiment_rows_and_an_observation_photo(string who)
    {
        await using var raw = new NpgsqlConnection(_db.SuperuserConn);
        await raw.OpenAsync();
        var before = await SnapshotAsync(raw);
        before.Should().HaveCount(8);
        before.Values.Should().OnlyContain(rows => rows.Length > 0, "rows must really be in ALL SEVEN tables and the photo table, or the proof would pass for the wrong reason");
        before["attachments"].Should().Contain("ExperimentObservation").And.Contain("DailyLog");

        await RunOneErasurePassAsync(raw, who == "creator" ? Owner1 : Worker1);

        (await SnapshotAsync(raw)).Should().BeEquivalentTo(before,
            "KEEP: the experiment rows are the farm's; the observation photo is handled exactly as the DailyLog photo (both untouched)");
    }

    [Fact]
    public async Task Export_contains_experiments_json_for_creator()
    {
        var write = typeof(ExportWorker).GetMethod("WriteExperimentsAsync", BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public);
        write.Should().NotBeNull("ExportWorker writes the person's experiments (WriteExperimentsAsync)");

        async Task<string> ExportOfAsync(Guid user)
        {
            using var buffer = new MemoryStream();
            await using (var db = _db.SuperContext())
            {
                using var zip = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true);
                await (Task)write!.Invoke(null, [zip, db, user, CancellationToken.None])!;
            }

            buffer.Position = 0;
            using var read = new ZipArchive(buffer, ZipArchiveMode.Read);
            read.Entries.Select(e => e.FullName).Should().Equal("experiments.json");
            using var document = JsonDocument.Parse(new StreamReader(read.GetEntry("experiments.json")!.Open()).ReadToEnd());
            return System.Text.RegularExpressions.Regex.Unescape(document.RootElement.GetRawText());
        }

        var creator = await ExportOfAsync(Owner1);
        creator.Should().Contain(Experiment.ToString()).And.Contain("निम तेल फवारणी कल्पना").And.Contain(Version.ToString()).And.Contain("पाने पाहा");
        creator.Should().Contain(Answer.ToString()).And.Contain("दोन ओळी मालकाचे उत्तर").And.Contain(Review.ToString());
        // His review names the observation by id (it is his row); the observation itself, the worker's words and its reading, are not his.
        creator.Should().NotContain("कामगाराने पाहिले", "the worker recorded the observation, not the creator").And.NotContain(Reading.ToString());

        var observer = await ExportOfAsync(Worker1);
        observer.Should().Contain(Observation.ToString()).And.Contain("कामगाराने पाहिले पाने हिरवी").And.Contain(Reading.ToString());
        observer.Should().NotContain("निम तेल फवारणी कल्पना", "he did not create the experiment").And.NotContain(Answer.ToString()).And.NotContain(Review.ToString());

        var stranger = await ExportOfAsync(Owner2);
        stranger.Should().NotContain(Experiment.ToString()).And.NotContain(Observation.ToString());
    }

    private static async Task<Dictionary<string, string>> SnapshotAsync(NpgsqlConnection db)
    {
        var snapshot = new Dictionary<string, string>();
        foreach (var table in Tables)
        {
            snapshot[table] = (string)(await ScalarAsync(db, $"SELECT coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY row_to_json(t)::text), '') FROM ssf.{table} t"))!;
        }

        return snapshot;
    }

    /// <summary>Runs the real worker until the request reaches a terminal status; asserts Completed (never Failed).</summary>
    private async Task RunOneErasurePassAsync(NpgsqlConnection raw, Guid userId)
    {
        var requestId = Guid.NewGuid();
        await using (var seed = new NpgsqlConnection(_db.SuperuserConn))
        {
            await seed.OpenAsync();
            await ExecAsync(seed, """
                INSERT INTO ssf.erasure_requests (id, requested_by_user_id, on_behalf_of_user_id, status, requested_at_utc)
                VALUES (@id, @uid, NULL, 0, NOW() - INTERVAL '31 days');
                """, ("id", requestId), ("uid", userId));
        }

        var worker = new ErasureWorker(_provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<ErasureWorker>.Instance);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(120));
        var workerTask = worker.StartAsync(cts.Token);

        var status = (int)ErasureStatus.Requested;
        var deadline = DateTime.UtcNow.AddSeconds(90);
        while (DateTime.UtcNow < deadline)
        {
            status = (int)(await ScalarAsync(raw, "SELECT status FROM ssf.erasure_requests WHERE id = @id", ("id", requestId)))!;
            if (status == (int)ErasureStatus.Completed || status == (int)ErasureStatus.Failed)
            {
                break;
            }

            await Task.Delay(TimeSpan.FromMilliseconds(200), CancellationToken.None);
        }

        cts.Cancel();
        try
        {
            await workerTask;
        }
        catch (OperationCanceledException)
        {
        }

        status.Should().Be((int)ErasureStatus.Completed, "the real ErasureWorker must complete the request with rows in the experiment tables and an observation photo");
    }

    private static async Task<object?> ScalarAsync(NpgsqlConnection db, string sql, params (string Name, object Value)[] args)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        return await cmd.ExecuteScalarAsync();
    }
}
