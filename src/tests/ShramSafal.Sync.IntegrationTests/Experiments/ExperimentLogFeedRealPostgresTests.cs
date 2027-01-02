// spec: farmer-experiments-fis-2026-11-30 (Task F1, D-209b: work logs feed experiments as separate, unreviewed observations)
// The REAL ExperimentLogFeedWorker over a real scratch database (migration chain applied), through the real service provider, connected as the
// application role (row security applies, doctrine E3); प्रयोग साथी is a fake except where a test says otherwise. Proves: one unreviewed work-log
// observation by the log's operator (P1), a "nothing" link for an unrelated log, a second pass that does nothing, a settling log left alone, no money /
// people / applied quantity kept (P4, P7), every cost, labour, task and log row unchanged (P7), other plot and before-start logs ignored, a narrowed
// record never copied, a recording shared by two plots never read, Sathi down = nothing written and a later retry, and - with the real FisAiService over
// a fake model - the AI-job audit row under the log's operator, kept through the failure and reused by the retry.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Consent;
using ShramSafal.Domain.Experiments;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.RecordPrivacy;
using ShramSafal.Infrastructure;
using ShramSafal.Infrastructure.AI.Fis;
using ShramSafal.Infrastructure.Experiments;
using ShramSafal.Infrastructure.Integrations.Gemini;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using Xunit;
using static ShramSafal.Sync.IntegrationTests.Planning.ScheduleTaskDb;

namespace ShramSafal.Sync.IntegrationTests.Experiments;

[Trait("Category", "RequiresPostgres")]
public sealed class ExperimentLogFeedRealPostgresTests : IAsyncLifetime
{
    private static readonly Guid Plot = Guid.Parse("f1fe0000-0000-4000-8000-0000000000c1");
    private static readonly Guid OtherPlot = Guid.Parse("f1fe0000-0000-4000-8000-0000000000c2");
    private static readonly Guid Cycle = Guid.Parse("f1fe0000-0000-4000-8000-0000000000c3");
    private static readonly Guid OtherCycle = Guid.Parse("f1fe0000-0000-4000-8000-0000000000c4");
    private static readonly Guid ExperimentId = Guid.Parse("f1fe0000-0000-4000-8000-0000000000e1");
    private static readonly AiStamp Stamp = new("fis-logfeed.v1", new string('a', 64), "gemini-3.5-flash-lite");

    private static readonly DateTime Now = DateTime.UtcNow;
    private static readonly DateTime ConfirmedAt = Now.AddDays(-10);
    private static readonly DateOnly StartDate = DateOnly.FromDateTime(Now.AddDays(-10));

    private readonly Planning.ScheduleTaskDb _db = new();
    private readonly FakeSathi _sathi = new();
    private ServiceProvider _provider = default!;

    public async Task InitializeAsync()
    {
        await _db.InitializeAsync();
        await using (var raw = new NpgsqlConnection(_db.SuperuserConn))
        {
            await raw.OpenAsync();
            await ExecAsync(raw, """
                INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
                VALUES (@plot, @farm1, 'प्रयोग प्लॉट', 1.0, NOW(), NOW()), (@other, @farm1, 'दुसरा प्लॉट', 1.0, NOW(), NOW());
                INSERT INTO ssf.crop_cycles ("Id", farm_id, plot_id, crop_name, stage, start_date, created_at_utc, modified_at_utc)
                VALUES (@cycle, @farm1, @plot, 'Grapes', 'Vegetative', DATE '2026-10-01', NOW(), NOW()),
                       (@ocycle, @farm1, @other, 'Grapes', 'Vegetative', DATE '2026-10-01', NOW(), NOW());
                """,
                ("plot", Plot), ("other", OtherPlot), ("cycle", Cycle), ("ocycle", OtherCycle), ("farm1", Farm1));
        }

        await using (var db = _db.SuperContext())
        {
            var created = Experiment.Create(
                ExperimentId, new FarmId(Farm1), Plot, Cycle, "निम तेल फवारल्याने डाग कमी होतील का", IdeaMode.Voice, StartKind.Now, new UserId(Owner1),
                ConfirmedAt.AddMinutes(-5));
            Assert.True(created.IsSuccess);
            var experiment = created.Value;
            var drafted = ExperimentProtocol.Create("""
                {"title":"निम तेल आणि डाग","criteria":[{"id":"C1","text":"पानांवरचे डाग"}],
                 "plan":[{"id":"p1","day":7,"what":"डाग मोजा","how":"दहा पाने","unit":"पाने","evidence":["meas"],"criteria":["C1"],"fromLogs":true}]}
                """);
            Assert.True(drafted.IsSuccess);
            var protocol = drafted.Value;
            experiment.Confirm(Guid.NewGuid(), protocol, StartDate, false, Stamp, new UserId(Owner1), ConfirmedAt).IsSuccess.Should().BeTrue();
            db.Experiments.Add(experiment);
            await db.SaveChangesAsync();
        }

        _provider = BuildProvider(services => services.AddScoped<IFisAiService>(_ => _sathi));
    }

    // The feed's own context connects as the application role; only the admin (cross-farm list) connection is privileged, as in production.
    private ServiceProvider BuildProvider(Action<IServiceCollection> overrides)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ShramSafalDb"] = _db.AppConn,
                ["ConnectionStrings:ShramSafalDb_Migration"] = _db.SuperuserConn,
                ["ConnectionStrings:UserDb"] = _db.AppConn,
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddShramSafalInfrastructure(config);
        overrides(services);
        return services.BuildServiceProvider();
    }

    public async Task DisposeAsync()
    {
        if (_provider is not null)
        {
            await _provider.DisposeAsync();
        }

        await _db.DisposeAsync();
    }

    [Fact]
    public async Task Relevant_log_becomes_one_unreviewed_work_log_observation_by_the_log_operator()
    {
        var log = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "निम तेल फवारले. पानांवर डाग कमी दिसले.");
        _sathi.Next = _ => new FisLogFeedResult(
            true,
            [new FisLogClause("निम तेल फवारले", FisClauseRole.Done), new FisLogClause("पानांवर डाग कमी दिसले", FisClauseRole.Seen)],
            new FisReading([], "पानांवर डाग कमी", null, null),
            Stamp);

        (await PassAsync()).Should().Be(1);

        _sathi.Calls.Should().ContainSingle();
        var input = _sathi.Calls[0];
        input.DailyLogId.Should().Be(log);
        input.OperatorUserId.Should().Be(Worker1, "the AI-job audit row is recorded under the person who made the log");
        input.ExperimentId.Should().Be(ExperimentId);
        input.ExperimentTitle.Should().Be("निम तेल आणि डाग");
        input.Criteria.Select(c => c.Id).Should().Equal("C1");
        input.ActivityTypes.Should().Equal("Spray");
        input.Notes.Should().Equal("निम तेल फवारले. पानांवर डाग कमी दिसले.");

        await using var db = _db.SuperContext();
        var observation = await db.ExperimentObservations.AsNoTracking().SingleAsync();
        observation.Source.Should().Be(ExperimentObservationSource.WorkLog);
        observation.DailyLogId.Should().Be(log);
        observation.ReviewedAtRecord.Should().BeFalse("P1: a work-log observation counts only after the farmer reviews it");
        observation.ByUserId.Should().Be(new UserId(Worker1), "the log's operator, not the owner and not the system");
        observation.Outcome.Should().BeNull("the farmer always chooses the outcome");
        observation.Said.Should().Be("निम तेल फवारले\nपानांवर डाग कमी दिसले");
        observation.DayNumber.Should().Be(8);
        (await db.ExperimentObservationReadings.AsNoTracking().SingleAsync()).Seen.Should().Be("पानांवर डाग कमी");
        var link = await db.ExperimentLogLinks.AsNoTracking().SingleAsync();
        link.FeedOutcome.Should().Be(FeedOutcome.Observation);
        link.ObservationId.Should().Be(observation.Id);
        link.DailyLogId.Should().Be(log);
    }

    [Fact]
    public async Task Unrelated_log_gets_a_nothing_link_and_no_observation()
    {
        var log = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Weeding", "बांधावरचे गवत काढले.");
        _sathi.Next = _ => new FisLogFeedResult(false, [], null, Stamp);

        (await PassAsync()).Should().Be(1);

        await using var db = _db.SuperContext();
        (await db.ExperimentObservations.CountAsync()).Should().Be(0);
        var link = await db.ExperimentLogLinks.AsNoTracking().SingleAsync();
        link.FeedOutcome.Should().Be(FeedOutcome.Nothing);
        link.ObservationId.Should().BeNull();
        link.DailyLogId.Should().Be(log);
    }

    [Fact]
    public async Task Second_pass_is_a_noop()
    {
        await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "पानांवर डाग कमी दिसले.");
        _sathi.Next = _ => new FisLogFeedResult(true, [new FisLogClause("पानांवर डाग कमी दिसले", FisClauseRole.Seen)], null, Stamp);

        (await PassAsync()).Should().Be(1);
        (await PassAsync()).Should().Be(0);

        _sathi.Calls.Should().ContainSingle("a fed log is never offered to Sathi again");
        await using var db = _db.SuperContext();
        (await db.ExperimentObservations.CountAsync()).Should().Be(1);
        (await db.ExperimentLogLinks.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task Log_still_settling_is_not_fed()
    {
        var log = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now), "Spray", "पानांवर डाग कमी दिसले.");
        await using (var raw = new NpgsqlConnection(_db.SuperuserConn))
        {
            await raw.OpenAsync();
            await ExecAsync(raw, "UPDATE ssf.daily_logs SET modified_at_utc = NOW() - INTERVAL '10 seconds' WHERE \"Id\" = @log", ("log", log));
        }

        _sathi.Next = _ => new FisLogFeedResult(true, [new FisLogClause("पानांवर डाग कमी दिसले", FisClauseRole.Seen)], null, Stamp);

        (await PassAsync()).Should().Be(0);

        _sathi.Calls.Should().BeEmpty("a log still being edited is fed only after it settles");
        await using var db = _db.SuperContext();
        (await db.ExperimentLogLinks.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Feed_keeps_no_money_people_or_applied_quantity()
    {
        await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray",
            "निम तेल 20 लिटर फवारले. 3 मजूर लावले, ₹500 दिले. पानांवर डाग 4 दिसले.");
        _sathi.Next = _ => new FisLogFeedResult(
            true,
            [
                new FisLogClause("निम तेल 20 लिटर फवारले", FisClauseRole.Applied),
                new FisLogClause("3 मजूर लावले, ₹500 दिले", FisClauseRole.Done),
                new FisLogClause("पानांवर डाग 4 दिसले", FisClauseRole.Measured),
            ],
            new FisReading(
                [
                    new FisMeasurement("मजुरी", "₹500", 500m, "₹", null),
                    new FisMeasurement("मजूर", "3 मजूर", 3m, "मजूर", null),
                    new FisMeasurement("फवारणी", "20 लिटर", 20m, "लिटर", null),
                    new FisMeasurement("डाग", "4", 4m, "पाने", null),
                ],
                null, null, null),
            Stamp);

        (await PassAsync()).Should().Be(1);

        await using var db = _db.SuperContext();
        var observation = await db.ExperimentObservations.AsNoTracking().SingleAsync();
        observation.Said.Should().Be("पानांवर डाग 4 दिसले", "a clause holding money, a people count or an applied quantity is not copied (P7)");
        var reading = await db.ExperimentObservationReadings.AsNoTracking().SingleAsync();
        reading.MeasurementCount.Should().Be(1);
        reading.MeasurementsJson.Should().Contain("डाग").And.NotContain("500").And.NotContain("मजूर").And.NotContain("लिटर").And.NotContain("₹");
    }

    [Fact]
    public async Task Log_costs_labour_and_inputs_are_unchanged()
    {
        var log = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "निम तेल फवारले. पानांवर डाग कमी दिसले.");
        await using (var db = _db.SuperContext())
        {
            db.CostEntries.Add(CostEntry.Create(
                Guid.NewGuid(), new FarmId(Farm1), Plot, Cycle, "labour_misc", "फवारणी मजुरी", 500m, "INR", DateOnly.FromDateTime(Now.AddDays(-2)),
                new UserId(Worker1), null, Now.AddDays(-2)));
            await db.SaveChangesAsync();
        }

        _sathi.Next = _ => new FisLogFeedResult(true, [new FisLogClause("पानांवर डाग कमी दिसले", FisClauseRole.Seen)], null, Stamp);
        await using var raw = new NpgsqlConnection(_db.SuperuserConn);
        await raw.OpenAsync();
        var before = await SnapshotAsync(raw);
        before["cost_entries"].Should().Contain("500", "the proof needs a real cost row");
        before["log_tasks"].Should().Contain(log.ToString());

        (await PassAsync()).Should().Be(1);

        (await SnapshotAsync(raw)).Should().BeEquivalentTo(before, "P7: the feed never writes, edits or removes a cost, labour, task or log row");
    }

    [Fact]
    public async Task Log_on_other_plot_or_before_start_is_ignored()
    {
        await SeedLogAsync(OtherPlot, OtherCycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "पानांवर डाग कमी दिसले.");
        await SeedLogAsync(Plot, Cycle, Worker1, StartDate.AddDays(-1), "Spray", "पानांवर डाग कमी दिसले.");
        _sathi.Next = _ => new FisLogFeedResult(true, [new FisLogClause("पानांवर डाग कमी दिसले", FisClauseRole.Seen)], null, Stamp);

        (await PassAsync()).Should().Be(0);

        _sathi.Calls.Should().BeEmpty();
        await using var db = _db.SuperContext();
        (await db.ExperimentLogLinks.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Ai_down_writes_nothing_and_retries()
    {
        await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "पानांवर डाग कमी दिसले.");
        _sathi.Next = _ => throw new FisUnavailable("प्रयोग साथी पोहोचला नाही");
        var worker = Worker(_provider);

        (await PassAsync(worker)).Should().Be(0, "Sathi down never fails the worker");
        await using (var db = _db.SuperContext())
        {
            (await db.ExperimentLogLinks.CountAsync()).Should().Be(0);
            (await db.ExperimentObservations.CountAsync()).Should().Be(0);
        }

        (await PassAsync(worker)).Should().Be(0);
        _sathi.Calls.Should().HaveCount(2, "the first retry is at the next pass");
        (await PassAsync(worker)).Should().Be(0);
        _sathi.Calls.Should().HaveCount(2, "after two failures the log waits before it is tried again");

        // A restarted worker holds no waiting list: the log was never lost.
        _sathi.Next = _ => new FisLogFeedResult(true, [new FisLogClause("पानांवर डाग कमी दिसले", FisClauseRole.Seen)], null, Stamp);
        (await PassAsync()).Should().Be(1);
        await using (var db = _db.SuperContext())
        {
            (await db.ExperimentObservations.CountAsync()).Should().Be(1);
        }
    }

    [Fact]
    public async Task Sathi_that_stays_down_ends_a_pass_early_and_a_failing_log_does_not_block_the_others()
    {
        for (var i = 0; i < 5; i++)
        {
            await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "पानांवर डाग कमी दिसले.");
        }

        _sathi.Next = _ => throw new FisUnavailable("प्रयोग साथी पोहोचला नाही");
        var worker = Worker(_provider);

        (await PassAsync(worker)).Should().Be(0);
        _sathi.Calls.Should().HaveCount(ExperimentLogFeedWorker.MaxFailuresInARow);

        var failing = _sathi.Calls[0].DailyLogId;
        _sathi.Next = input => input.DailyLogId == failing
            ? throw new FisUnavailable("उत्तर वापरता आले नाही")
            : new FisLogFeedResult(false, [], null, Stamp);

        (await PassAsync(worker)).Should().Be(4, "one log that keeps failing never holds back the rest");
        await using var db = _db.SuperContext();
        (await db.ExperimentLogLinks.AnyAsync(l => l.DailyLogId == failing)).Should().BeFalse("it is still owed");
    }

    [Fact]
    public async Task Only_a_pass_that_opens_a_log_writes_an_admin_audit_row()
    {
        Task<long> RowsAsync() => _db.SuperCountAsync("SELECT count(*) FROM ssf.audit_events");
        Task<long> OpeningsAsync() => _db.SuperCountAsync(
            "SELECT count(*) FROM ssf.audit_events WHERE entity_type = 'admin_cross_tenant' AND payload::text LIKE '%ExperimentLogFeedWorker%'");
        var worker = Worker(_provider);
        var empty = await RowsAsync();

        (await PassAsync(worker)).Should().Be(0);
        (await PassAsync(worker)).Should().Be(0);
        (await RowsAsync()).Should().Be(empty, "an idle pass writes nothing on the ledger");

        await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "पानांवर डाग कमी दिसले.");
        _sathi.Next = _ => throw new FisUnavailable("प्रयोग साथी पोहोचला नाही");
        await PassAsync(worker);
        (await OpeningsAsync()).Should().Be(1, "a log was opened and Sathi failed");
        await PassAsync(worker);
        (await OpeningsAsync()).Should().Be(2);
        var waiting = await RowsAsync();
        await PassAsync(worker);
        (await RowsAsync()).Should().Be(waiting, "a log waiting for its retry is not opened, so that pass is idle too");

        _sathi.Next = _ => new FisLogFeedResult(false, [], null, Stamp);
        (await PassAsync()).Should().Be(1);
        (await OpeningsAsync()).Should().Be(3);
        var done = await RowsAsync();
        (await PassAsync()).Should().Be(0);
        (await RowsAsync()).Should().Be(done);
    }

    [Fact]
    public async Task A_log_with_no_words_yet_is_not_marked_and_is_fed_when_its_line_arrives()
    {
        var log = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), activity: null, notes: null);
        _sathi.Next = _ => new FisLogFeedResult(false, [], null, Stamp);
        var worker = Worker(_provider);

        (await PassAsync(worker)).Should().Be(0);
        (await PassAsync(worker)).Should().Be(0);
        _sathi.Calls.Should().BeEmpty("there is nothing to ask about yet");

        await using (var db = _db.SuperContext())
        {
            (await db.ExperimentLogLinks.CountAsync()).Should().Be(0);
            var saved = await db.DailyLogs.Include(l => l.Tasks).SingleAsync(l => l.Id == log);
            var line = saved.AddTask(Guid.NewGuid(), "Spray", "पानांवर डाग कमी दिसले.", Now.AddDays(-1));
            db.Entry(line).State = EntityState.Added;
            saved.NoteContentChanged();
            await db.SaveChangesAsync();
        }

        (await PassAsync(worker)).Should().Be(1, "the changed log is looked at again");
        _sathi.Calls.Should().ContainSingle().Which.Notes.Should().Equal("पानांवर डाग कमी दिसले.");
    }

    [Fact]
    public async Task A_record_the_owner_narrowed_is_never_copied()
    {
        var log = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "पानांवर डाग कमी दिसले.");
        await using (var db = _db.SuperContext())
        {
            var narrowed = await db.DailyLogs.SingleAsync(l => l.Id == log);
            narrowed.SetAudience(RecordAudience.OnlyMe, Now.AddHours(-2));
            await db.SaveChangesAsync();
        }

        _sathi.Next = _ => new FisLogFeedResult(true, [new FisLogClause("पानांवर डाग कमी दिसले", FisClauseRole.Seen)], null, Stamp);

        (await PassAsync()).Should().Be(0);
        _sathi.Calls.Should().BeEmpty();
    }

    [Fact]
    public async Task A_recording_is_read_only_when_this_log_alone_came_from_it()
    {
        var own = await SeedAiJobAsync("पानांवर डाग कमी दिसले");
        var shared = await SeedAiJobAsync("दुसऱ्या प्लॉटवर पानं पिवळी");
        var alone = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "फवारणी", own);
        var split = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "फवारणी", shared);
        await SeedLogAsync(OtherPlot, OtherCycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "फवारणी", shared);
        _sathi.Next = _ => new FisLogFeedResult(false, [], null, Stamp);

        (await PassAsync()).Should().Be(2);

        _sathi.Calls.Single(c => c.DailyLogId == alone).Transcript.Should().Be("पानांवर डाग कमी दिसले");
        _sathi.Calls.Single(c => c.DailyLogId == split).Transcript.Should().BeNull("that talk also made the other plot's log");
    }

    [Fact]
    public async Task Real_sathi_service_keeps_the_audit_row_under_the_operator_and_the_retry_loses_nothing()
    {
        var log = await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "पानांवर डाग कमी दिसले.");
        var model = new SwitchModel { Status = HttpStatusCode.ServiceUnavailable };
        await using var provider = BuildProvider(services =>
        {
            services.AddSingleton<IClock, SystemClock>();
            services.AddSingleton<IHttpClientFactory>(new FisEndpointsTests.FakeFactory(model));
            FisEndpointsTests.UseOpenAiForSathi(services);
        });
        var worker = Worker(provider);

        (await PassAsync(worker)).Should().Be(0);

        await using (var db = _db.SuperContext())
        {
            var failed = await db.AiJobs.AsNoTracking().Include(j => j.Attempts).SingleAsync(j => j.OperationType == AiOperationType.FisSathi);
            failed.Status.Should().Be(AiJobStatus.Failed, "the failed attempt stays on the audit ledger");
            failed.UserId.Should().Be(Worker1);
            failed.FarmId.Should().Be(Farm1);
            failed.Attempts.Should().ContainSingle();
            (await db.ExperimentLogLinks.CountAsync()).Should().Be(0);
        }

        // An answer that is not a JSON object is a failed attempt too, never kept as the answer.
        model.Status = HttpStatusCode.OK;
        model.Text = "माफ करा";
        (await PassAsync(worker)).Should().Be(0);

        // A fresh worker holds no waiting list (as after a restart): the log was never lost.
        model.Text = """{"relevant":true,"clauses":[{"text":"पानांवर डाग कमी दिसले","role":"seen","measurement":null}]}""";
        (await PassAsync(Worker(provider))).Should().Be(1);

        await using (var db = _db.SuperContext())
        {
            var job = await db.AiJobs.AsNoTracking().Include(j => j.Attempts).SingleAsync(j => j.OperationType == AiOperationType.FisSathi);
            job.Status.Should().Be(AiJobStatus.Succeeded);
            job.UserId.Should().Be(Worker1);
            job.Attempts.Should().HaveCount(3, "each try is one more attempt on the same row");
            var observation = await db.ExperimentObservations.AsNoTracking().SingleAsync();
            observation.DailyLogId.Should().Be(log);
            observation.Said.Should().Be("पानांवर डाग कमी दिसले");
            observation.ReviewedAtRecord.Should().BeFalse();
        }
    }

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: OpenAI for प्रयोग साथी). The worker runs as the farm, and a consent
    // record can be read only as the person it belongs to: only the real database shows that the operator's own choice is the one that counts.
    [Theory]
    [InlineData("notice-2026-12-07.5", true)]
    [InlineData("notice-2026-12-07.3", false)] // named OpenAI for sorting and photos, not for प्रयोग साथी
    [InlineData(null, false)]
    public async Task The_log_words_go_to_OpenAi_only_when_the_operator_accepted_a_notice_naming_it_for_this(string? notice, bool toOpenAi)
    {
        if (notice is not null)
        {
            await using var seed = _db.SuperContext();
            seed.TermsAcceptanceEvents.Add(TermsAcceptanceEvent.LinkToUser(Guid.NewGuid(), new ConsentLedgerFacts(
                UserId: Worker1,
                PreRegistrationSessionId: "feed-session",
                NoticeVersion: notice,
                PrivacyPolicyVersion: "privacy-2026-12-07.3",
                TermsVersion: "terms-2026-12-07.1",
                DisplayedLanguage: "mr",
                AcceptedPurposeCodes: "ACCOUNT_AUTHENTICATION",
                DataCategoryCodes: "IDENTITY_AND_CONTACT",
                Source: ConsentRecordSource.App,
                AppVersion: "1.0.18",
                NoticeHash: "sha256:abc"), Now));
            await seed.SaveChangesAsync();
        }

        await SeedLogAsync(Plot, Cycle, Worker1, DateOnly.FromDateTime(Now.AddDays(-2)), "Spray", "पानांवर डाग कमी दिसले.");
        const string answer = """{"relevant":true,"clauses":[{"text":"पानांवर डाग कमी दिसले","role":"seen","measurement":null}]}""";
        var gemini = new SwitchModel { Text = answer };
        var openAi = new OpenAiModel { Text = answer };
        await using var provider = BuildProvider(services =>
        {
            services.AddSingleton<IClock, SystemClock>();
            services.AddSingleton<IHttpClientFactory>(new ByNameFactory(name => name == "OpenAiAiProvider" ? openAi : gemini));
            services.PostConfigure<GeminiOptions>(o => o.ApiKey = "test-key");
            services.PostConfigure<OpenAiOptions>(o =>
            {
                o.ApiKey = "test-key";
                o.BaseUrl = "https://unit.test/v1";
            });
            services.Configure<FisSathiOptions>(o =>
            {
                o.Provider = "OpenAI";
                o.Fallback = "Gemini";
            });
        });

        // spec: r18-build-plan-2026-12-31 (Task S3.2, D-224) - NOT RUN by the S3 builder. Gemini, still named as the backup above, is never asked:
        // without the notice nobody is, nothing is written, and the log stays a candidate for a later pass.
        (await PassAsync(Worker(provider))).Should().Be(toOpenAi ? 1 : 0);

        openAi.Calls.Should().Be(toOpenAi ? 1 : 0);
        gemini.Calls.Should().Be(0, "D-224: Gemini is nobody's backup for प्रयोग साथी");
        await using var db = _db.SuperContext();
        var jobs = await db.AiJobs.AsNoTracking().Include(j => j.Attempts).Where(j => j.OperationType == AiOperationType.FisSathi).ToListAsync();
        if (toOpenAi)
        {
            jobs.Should().ContainSingle().Which.Attempts.Should().ContainSingle().Which.Provider.Should().Be(AiProviderType.OpenAI);
        }
        else
        {
            jobs.Should().BeEmpty("nothing was sent to anyone, so there is nothing to record");
            (await db.ExperimentLogLinks.CountAsync()).Should().Be(0);
        }
    }

    private sealed class ByNameFactory(Func<string, HttpMessageHandler> pick) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(pick(name), disposeHandler: false);
    }

    private sealed class OpenAiModel : HttpMessageHandler
    {
        public string Text { get; set; } = "{}";

        public int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            var body = JsonSerializer.Serialize(new
            {
                status = "completed",
                output = new object[] { new { type = "message", content = new[] { new { type = "output_text", text = Text } } } },
            });
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json") });
        }
    }

    private static ExperimentLogFeedWorker Worker(ServiceProvider provider) => new(
        provider.GetRequiredService<IServiceScopeFactory>(), Options.Create(new ExperimentLogFeedOptions()), NullLogger<ExperimentLogFeedWorker>.Instance);

    private static Task<int> PassAsync(ExperimentLogFeedWorker worker) => worker.RunPassAsync(new ExperimentLogFeedOptions(), CancellationToken.None);

    private Task<int> PassAsync() => PassAsync(Worker(_provider));

    private async Task<Guid> SeedAiJobAsync(string transcript)
    {
        var job = AiJob.Create(Guid.NewGuid(), $"seed:{Guid.NewGuid():N}", AiOperationType.VoiceToStructuredLog, Worker1, Farm1, null, null);
        job.SetTranscriptResults(transcript, null, null, null, null, null, "sarvam", "saaras:v4", null);
        await using var db = _db.SuperContext();
        db.AiJobs.Add(job);
        await db.SaveChangesAsync();
        return job.Id;
    }

    private async Task<Guid> SeedLogAsync(
        Guid plot, Guid cycle, Guid operatorId, DateOnly logDate, string? activity, string? notes, Guid? sourceAiJobId = null)
    {
        var id = Guid.NewGuid();
        await using (var db = _db.SuperContext())
        {
            var log = DailyLog.Create(
                id, new FarmId(Farm1), plot, cycle, new UserId(operatorId), logDate, null, null, Now.AddDays(-1), sourceAiJobId: sourceAiJobId);
            if (activity is not null)
            {
                log.AddTask(Guid.NewGuid(), activity, notes, Now.AddDays(-1));
            }

            db.DailyLogs.Add(log);
            await db.SaveChangesAsync();
        }

        await using var raw = new NpgsqlConnection(_db.SuperuserConn);
        await raw.OpenAsync();
        await ExecAsync(raw, "UPDATE ssf.daily_logs SET modified_at_utc = NOW() - INTERVAL '1 day' WHERE \"Id\" = @log", ("log", id));
        return id;
    }

    private static async Task<Dictionary<string, string>> SnapshotAsync(NpgsqlConnection db)
    {
        var snapshot = new Dictionary<string, string>();
        foreach (var table in new[] { "cost_entries", "labour_assignments", "log_tasks", "daily_logs" })
        {
            await using var cmd = new NpgsqlCommand(
                $"SELECT count(*)::text || '#' || coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY row_to_json(t)::text), '') FROM ssf.{table} t", db);
            snapshot[table] = (string)(await cmd.ExecuteScalarAsync())!;
        }

        return snapshot;
    }

    private sealed class SwitchModel : HttpMessageHandler
    {
        public HttpStatusCode Status { get; set; } = HttpStatusCode.OK;

        public string Text { get; set; } = "{}";

        public int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            var body = JsonSerializer.Serialize(new
            {
                status = "completed",
                output = new object[] { new { type = "message", content = new[] { new { type = "output_text", text = Text } } } },
            });
            return Task.FromResult(new HttpResponseMessage(Status) { Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json") });
        }
    }

    private sealed class FakeSathi : IFisAiService
    {
        public Func<FisLogFeedInput, FisLogFeedResult> Next { get; set; } = _ => throw new InvalidOperationException("no answer set");

        public List<FisLogFeedInput> Calls { get; } = [];

        public Task<FisLogFeedResult> LogFeedAsync(FisLogFeedInput input, CancellationToken ct = default)
        {
            Calls.Add(input);
            return Task.FromResult(Next(input));
        }

        public Task<FisQuestionsResult> QuestionsAsync(FisQuestionsInput input, CancellationToken ct = default) => throw new NotSupportedException();

        public Task<FisDraftResult> DraftAsync(FisDraftInput input, CancellationToken ct = default) => throw new NotSupportedException();

        public Task<FisObservationResult> ObservationAsync(FisObservationInput input, CancellationToken ct = default) => throw new NotSupportedException();
    }
}
