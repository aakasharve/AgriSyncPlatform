// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205)
// ERASURE PROVEN THROUGH THE WHOLE WORKER. A new erasure step once passed its own tests and then made EVERY erasure end Failed in the real worker. The
// disposition of ssf.daily_log_plot_entries is KEEP (see ErasureWorker.cs: no person, no words, no money; anonymise the person, never the work),
// carried by a comment that cannot fail - so this suite runs the REAL ErasureWorker through the real service provider over a database holding rows of
// records two different people made, and proves the request reaches Completed and every row is untouched.
// And the EXPORT: the person who made a record over several plots receives its rows (/daily_log_plot_entries.json); the fields read from the farm's
// schedule only on a farm he owns; nobody receives a record another person made.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using ShramSafal.Application.Privacy.Ports;
using ShramSafal.Domain.Privacy;
using ShramSafal.Infrastructure;
using ShramSafal.Infrastructure.Privacy;
using Xunit;
using static ShramSafal.Sync.IntegrationTests.Planning.ScheduleTaskDb;

namespace ShramSafal.Sync.IntegrationTests.Privacy;

[Trait("Category", "RequiresPostgres")]
public sealed class ErasureWorkerPlotEntriesRealPostgresTests : IAsyncLifetime
{
    private static readonly Guid Plot1 = Guid.Parse("d2050000-0000-4000-8000-0000000000c1");
    private static readonly Guid Plot2 = Guid.Parse("d2050000-0000-4000-8000-0000000000c2");
    private static readonly Guid Cycle1 = Guid.Parse("d2050000-0000-4000-8000-0000000000d1");
    private static readonly Guid WorkersLog = Guid.Parse("d2050000-0000-4000-8000-0000000000e1");
    private static readonly Guid OwnersLog = Guid.Parse("d2050000-0000-4000-8000-0000000000e2");
    private static readonly Guid Template = Guid.Parse("d2050000-0000-4000-8000-0000000000f1");

    private readonly Planning.ScheduleTaskDb _db = new();
    private ServiceProvider _provider = default!;

    public async Task InitializeAsync()
    {
        await _db.InitializeAsync();

        // Farm 1: one record over two plots made by its worker, one made by its owner, each with a row per plot (one followed, one blank).
        await using (var raw = new NpgsqlConnection(_db.SuperuserConn))
        {
            await raw.OpenAsync();
            await ExecAsync(raw, """
                INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
                VALUES (@plot1, @farm1, 'd205 प्लॉट १', 1.0, NOW(), NOW()), (@plot2, @farm1, 'd205 प्लॉट २', 1.0, NOW(), NOW());
                INSERT INTO ssf.crop_cycles ("Id", farm_id, plot_id, crop_name, stage, start_date, created_at_utc, modified_at_utc)
                VALUES (@cycle1, @farm1, @plot1, 'Grapes', 'Vegetative', DATE '2026-10-01', NOW(), NOW());
                INSERT INTO ssf.daily_logs ("Id", farm_id, plot_id, crop_cycle_id, plot_ids, scope, operator_user_id, log_date, created_at_utc, source, model_version, prompt_version)
                VALUES (@workers, @farm1, NULL, NULL, ARRAY[@plot1, @plot2], 'MultiPlot', @worker1, DATE '2026-11-29', NOW(), 'pre_spine', 'unknown', 'unknown'),
                       (@owners, @farm1, NULL, NULL, ARRAY[@plot1, @plot2], 'MultiPlot', @owner1, DATE '2026-11-30', NOW(), 'pre_spine', 'unknown', 'unknown');
                INSERT INTO ssf.daily_log_plot_entries ("Id", farm_id, daily_log_id, plot_id, record_date, crop_cycle_id, crop_name, day_zero_date,
                                                        day_zero_source, schedule_template_id, day_of_season, stage_name, schedule_checks, derived_at_utc)
                VALUES (gen_random_uuid(), @farm1, @workers, @plot1, DATE '2026-11-29', @cycle1, 'Grapes', DATE '2026-11-20', 'schedule', @template, 9,
                        'Post Pruning', '[{"taskId":"d2050000-0000-4000-8000-000000000a01","outcome":"OnTime","scheduleSubscriptionId":null,"prescribedTaskId":null,"deltaDays":0}]'::jsonb, NOW()),
                       (gen_random_uuid(), @farm1, @workers, @plot2, DATE '2026-11-29', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NOW()),
                       (gen_random_uuid(), @farm1, @owners, @plot1, DATE '2026-11-30', @cycle1, 'Grapes', DATE '2026-11-20', 'schedule', @template, 10,
                        'Post Pruning', '[]'::jsonb, NOW()),
                       (gen_random_uuid(), @farm1, @owners, @plot2, DATE '2026-11-30', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NOW());
                """,
                ("plot1", Plot1), ("plot2", Plot2), ("cycle1", Cycle1), ("farm1", Farm1), ("owner1", Owner1), ("worker1", Worker1),
                ("workers", WorkersLog), ("owners", OwnersLog), ("template", Template));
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
    [InlineData("owner")]
    [InlineData("maker")]
    public async Task Erasing_the_farms_owner_or_the_person_who_made_the_record_completes_and_leaves_every_row_as_it_was(string who)
    {
        await using var raw = new NpgsqlConnection(_db.SuperuserConn);
        await raw.OpenAsync();
        var before = await SnapshotAsync(raw);
        before.Should().Contain("Post Pruning", "rows must really be in the table, or the proof below would pass for the wrong reason");

        await RunOneErasurePassAsync(raw, who == "owner" ? Owner1 : Worker1);

        (await SnapshotAsync(raw)).Should().Be(before, "KEEP: the rows describe the farm's work on its plots; every row, id and word is exactly what it was");
    }

    [Fact]
    public async Task The_export_gives_the_maker_his_own_records_rows_and_the_schedule_fields_only_on_a_farm_he_owns()
    {
        var worker = await ExportOfAsync(Worker1);
        worker.GetArrayLength().Should().Be(2, "the rows of the record HE made, and not the owner's");
        foreach (var row in worker.EnumerateArray())
        {
            row.GetProperty("dailyLogId").GetGuid().Should().Be(WorkersLog);
            row.GetProperty("scheduleFieldsIncluded").GetBoolean().Should().BeFalse("he owns no farm");
            foreach (var withheld in new[] { "dayZeroDate", "dayZeroSource", "scheduleTemplateId", "dayOfSeason", "stageName", "scheduleChecks" })
            {
                row.GetProperty(withheld).ValueKind.Should().Be(JsonValueKind.Null, withheld);
            }
        }

        worker.EnumerateArray().Single(r => r.GetProperty("plotId").GetGuid() == Plot1).GetProperty("cropName").GetString().Should().Be("Grapes");

        var owner = await ExportOfAsync(Owner1);
        owner.GetArrayLength().Should().Be(2);
        var followed = owner.EnumerateArray().Single(r => r.GetProperty("plotId").GetGuid() == Plot1);
        followed.GetProperty("dailyLogId").GetGuid().Should().Be(OwnersLog);
        followed.GetProperty("scheduleFieldsIncluded").GetBoolean().Should().BeTrue();
        followed.GetProperty("dayOfSeason").GetInt32().Should().Be(10);
        followed.GetProperty("stageName").GetString().Should().Be("Post Pruning");

        (await ExportOfAsync(Stranger)).GetArrayLength().Should().Be(0, "a record another person made is not his data");
    }

    private async Task<JsonElement> ExportOfAsync(Guid user)
    {
        using var buffer = new MemoryStream();
        await using (var db = _db.SuperContext())
        {
            using var zip = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true);
            await ExportWorker.WritePlotEntriesAsync(zip, db, user, CancellationToken.None);
        }

        buffer.Position = 0;
        using var read = new ZipArchive(buffer, ZipArchiveMode.Read);
        read.Entries.Select(e => e.FullName).Should().Equal("daily_log_plot_entries.json");
        using var reader = new StreamReader(read.GetEntry("daily_log_plot_entries.json")!.Open());
        using var document = JsonDocument.Parse(await reader.ReadToEndAsync());
        return document.RootElement.Clone();
    }

    private static async Task<string> SnapshotAsync(NpgsqlConnection db) =>
        (string)(await ScalarAsync(db,
            "SELECT coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY row_to_json(t)::text), '') FROM ssf.daily_log_plot_entries t"))!;

    /// <summary>Runs the real worker until the request reaches a terminal status; asserts Completed.</summary>
    private async Task RunOneErasurePassAsync(NpgsqlConnection raw, Guid userId)
    {
        var requestId = Guid.NewGuid();
        await ExecAsync(raw, """
            INSERT INTO ssf.erasure_requests (id, requested_by_user_id, on_behalf_of_user_id, status, requested_at_utc)
            VALUES (@id, @uid, NULL, 0, NOW() - INTERVAL '31 days');
            """, ("id", requestId), ("uid", userId));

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

        status.Should().Be((int)ErasureStatus.Completed, "the real ErasureWorker must complete the request with rows in ssf.daily_log_plot_entries");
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
