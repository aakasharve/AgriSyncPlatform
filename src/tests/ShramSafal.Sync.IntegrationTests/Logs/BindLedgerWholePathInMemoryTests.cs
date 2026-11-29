// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 5; real-Postgres findings of 29 Nov)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Logs;

/// <summary>
/// Lane L2 through the REAL handlers, the REAL <see cref="ShramSafalRepository"/> and the REAL EF model, on EF Core's in-memory
/// provider (no database of any kind is opened). The unit tests of this lane run on a hand-written repository double, which
/// has no change tracker; the two defects the real-Postgres run of 29 Nov found both lived in what the double cannot see:
///
/// <list type="bullet">
/// <item><b>The day row that was never written.</b> A record saved with its content and NO parse job was derived with the
/// record's OWN provenance instance. Provenance is an owned type of the record and of each farm operation, and EF tracks an
/// owned instance under one owner only: the save was refused, the whole side-car rolled back, and the day's score row and the
/// typed rows were silently never written (<c>ProductPurposeAnswersRealPostgresTests</c>).</item>
/// <item><b>Two more commands per plot.</b> The live-line lookup ran inside every per-plot read of bare lines
/// (<c>FarmCompareFix1RealPostgresTests</c>). It is now one farm-wide lookup per unit of work.</item>
/// </list>
/// </summary>
public sealed class BindLedgerWholePathInMemoryTests
{
    private static readonly Guid Owner = Guid.Parse("b5000000-0000-4000-8000-000000000001");
    private static readonly Guid FarmGuid = Guid.Parse("b5000000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotGuid = Guid.Parse("b5000000-0000-4000-8000-0000000000a2");
    private static readonly Guid CycleGuid = Guid.Parse("b5000000-0000-4000-8000-0000000000a3");
    private static readonly DateOnly WorkDay = new(2026, 11, 29);
    private static readonly DateTime Seeded = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    // The record of ProductPurposeAnswersRealPostgresTests: two products, no parse job, no typed draft.
    private const string TwoProducts = """
        {"schema":1,"inputs":[
          {"id":"e1","method":"Spray","mix":[{"id":"m0","productName":"calcium nitrate"}]},
          {"id":"e2","method":"Spray","reason":"Disease","mix":[{"id":"m0","productName":"Progibb"}]}]}
        """;

    // ── the day row ──────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_record_saved_with_content_and_no_parse_job_gets_its_day_row_and_its_typed_rows()
    {
        await using var db = await SeededAsync();
        var logId = Guid.NewGuid();

        var created = await CreateHandler(db).HandleAsync(Create(logId, TwoProducts));

        created.IsSuccess.Should().BeTrue();
        db.ChangeTracker.Clear();

        // The side-car was NOT rolled back: the day's score row is stored ...
        var day = await db.DailyRichnessAggregates.AsNoTracking().ToListAsync();
        day.Should().ContainSingle("the farm has a stored day row for the record's day");
        ((Guid)day[0].FarmId).Should().Be(FarmGuid);
        day[0].LocalDate.Should().Be(WorkDay);

        // ... and so are the typed rows, each operation with a provenance of its own.
        var operations = await db.FarmOperations.AsNoTracking().Where(o => o.SourceDailyLogId == logId).ToListAsync();
        operations.Should().HaveCount(2);
        operations.Should().OnlyContain(o => o.IsCurrentVersion && o.Provenance.Source == ShramSafal.Domain.Common.Source.Manual);
        (await db.ApplicationInputItems.AsNoTracking().OrderBy(i => i.ProductName).Select(i => i.ProductName).ToListAsync())
            .Should().Equal("calcium nitrate", "Progibb");

        // The version is marked derived, and nothing is marked failed.
        var marks = await db.AuditEvents.AsNoTracking().Where(a => a.EntityId == logId).Select(a => a.Action).ToListAsync();
        marks.Count(a => a == TypedLedgerMark.DerivedAction).Should().Be(1);
        marks.Should().NotContain(TypedLedgerMark.FailedAction);
    }

    [Fact]
    public async Task A_revision_through_the_real_repository_supersedes_the_operation_and_leaves_one_live_line()
    {
        await using var db = await SeededAsync();
        var logId = Guid.NewGuid();
        const string first = """{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर","method":"Spray","sourceText":"आज फवारणी केली"}]}""";
        const string revised = """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब","method":"Spray","sourceText":"आज फवारणी केली"}]}""";
        (await CreateHandler(db).HandleAsync(Create(logId, first))).IsSuccess.Should().BeTrue();
        db.ChangeTracker.Clear();

        var result = await ReviseHandler(db).HandleAsync(
            new ReviseLogContentCommand(logId, BaseVersion: 1, ContentJson: revised, Reason: null, ActorUserId: Owner));

        result.IsSuccess.Should().BeTrue();
        result.Value!.Log.Tasks.Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");
        db.ChangeTracker.Clear();

        var operations = await db.FarmOperations.AsNoTracking().Where(o => o.SourceDailyLogId == logId).ToListAsync();
        operations.Should().HaveCount(2, "the सल्फर operation is kept, not current");
        var current = operations.Should().ContainSingle(o => o.IsCurrentVersion).Subject;
        operations.Single(o => !o.IsCurrentVersion).SupersededByOperationId.Should().Be(current.Id);
        (await db.ApplicationInputItems.AsNoTracking().Where(i => i.OperationId == current.Id).Select(i => i.ProductName).ToListAsync())
            .Should().Equal("मॅन्कोझेब");

        var read = (await new ShramSafalRepository(db).GetDailyLogByIdAsync(logId))!;
        read.Tasks.Should().HaveCount(2);
        read.LiveTasks.Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");

        var marks = await db.AuditEvents.AsNoTracking().Where(a => a.EntityId == logId).ToListAsync();
        marks.Where(a => a.Action == TypedLedgerMark.DerivedAction)
            .Select(a => TypedLedgerMark.ContentVersionOf(a.Payload)).Should().BeEquivalentTo(new int?[] { 1, 2 });
        marks.Should().NotContain(a => a.Action == TypedLedgerMark.FailedAction);
        (await db.DailyRichnessAggregates.AsNoTracking().CountAsync()).Should().Be(1);
    }

    // ── one live-line lookup per farm, never one per plot ────────────────────────────────────────────

    [Fact]
    public async Task The_live_line_lookup_runs_once_for_the_farm_however_many_plots_are_read()
    {
        await using var db = await SeededAsync();
        // Six more plots with a season each, and on every one a record that was REVISED (so each has a superseded line).
        var cycles = new List<Guid> { CycleGuid };
        for (var i = 0; i < 6; i++)
        {
            var plot = Guid.NewGuid();
            var cycle = Guid.NewGuid();
            db.Add(Plot.Create(plot, FarmGuid, $"Plot {i}", 1.0m, Seeded));
            db.Add(CropCycle.Create(cycle, new FarmId(FarmGuid), plot, "Grapes", "Vegetative", new DateOnly(2026, 1, 1), null, Seeded));
            cycles.Add(cycle);
        }

        await db.SaveChangesAsync();
        var plots = await db.CropCycles.AsNoTracking().ToDictionaryAsync(c => c.Id, c => c.PlotId);
        foreach (var cycle in cycles)
        {
            var logId = Guid.NewGuid();
            (await CreateHandler(db).HandleAsync(Create(
                logId, """{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर"}]}""", plots[cycle], cycle))).IsSuccess.Should().BeTrue();
            (await ReviseHandler(db).HandleAsync(new ReviseLogContentCommand(
                logId, 1, """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब"}]}""", null, Owner))).IsSuccess.Should().BeTrue();
        }

        db.ChangeTracker.Clear();

        // ONE unit of work reads every plot's lines, as compare, the attention board and compliance do.
        var repo = new ShramSafalRepository(db);
        foreach (var cycle in cycles)
        {
            var lines = await repo.GetExecutedTasksByCropCycleIdAsync(cycle);
            lines.Select(t => t.ActivityType).Should().Equal(["Spray मॅन्कोझेब"], "one live line per plot; its superseded line is not returned");
        }

        (await repo.GetLogTasksForFarmSinceAsync(new FarmId(FarmGuid), WorkDay.AddDays(-7))).Should().HaveCount(7);
        repo.FarmWideLiveLineLookups.Should().Be(1, "seven plots and a farm-wide read: the lookup is made once for the farm, never once per plot");

        // A save in the same unit of work makes the next read look again (it may have revised a record).
        await repo.SaveChangesAsync();
        await repo.GetExecutedTasksByCropCycleIdAsync(cycles[0]);
        repo.FarmWideLiveLineLookups.Should().Be(2);
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────────────

    private static async Task<ShramSafalDbContext> SeededAsync()
    {
        var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseInMemoryDatabase($"bind-ledger-whole-path-{Guid.NewGuid()}")
            .Options);
        db.Add(Farm.Create(FarmGuid, "Patil Farm", Owner, Seeded));
        db.Add(FarmMembership.Create(Guid.NewGuid(), new FarmId(FarmGuid), new UserId(Owner), AppRole.PrimaryOwner, Seeded));
        db.Add(Plot.Create(PlotGuid, FarmGuid, "द्राक्ष 1", 1.0m, Seeded));
        db.Add(CropCycle.Create(CycleGuid, new FarmId(FarmGuid), PlotGuid, "Grapes", "Vegetative", new DateOnly(2026, 1, 1), null, Seeded));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private static CreateDailyLogCommand Create(Guid logId, string contentJson, Guid? plot = null, Guid? cycle = null) => new(
        FarmId: FarmGuid,
        PlotId: plot ?? PlotGuid,
        CropCycleId: cycle ?? CycleGuid,
        RequestedByUserId: Owner,
        OperatorUserId: Owner,
        LogDate: WorkDay,
        Location: null,
        DeviceId: "device-l2",
        ClientRequestId: $"req-{Guid.NewGuid():N}",
        DailyLogId: logId,
        ActorRole: "PrimaryOwner",
        SourceAiJobId: null,
        ClientAppVersion: "1.0.18",
        ContentJson: contentJson);

    private static CreateDailyLogHandler CreateHandler(ShramSafalDbContext db)
    {
        var repo = new ShramSafalRepository(db);
        return new CreateDailyLogHandler(
            repo,
            new GuidIdGenerator(),
            new SystemClock(),
            new AllowAll(),
            new NoAnalytics(),
            new NoJobs(),
            NullLogger<CreateDailyLogHandler>.Instance,
            new LedgerDerivationService(repo),
            new DailyRichnessDerivationService(repo, new NoJobs(), new GuidIdGenerator(), new SystemClock()),
            dbContext: db);
    }

    private static ReviseLogContentHandler ReviseHandler(ShramSafalDbContext db)
    {
        var repo = new ShramSafalRepository(db);
        return new ReviseLogContentHandler(
            repo,
            new GuidIdGenerator(),
            new SystemClock(),
            new AllowAll(),
            new Unscheduled(),
            NullLogger<ReviseLogContentHandler>.Instance,
            new DailyRichnessDerivationService(repo, new NoJobs(), new GuidIdGenerator(), new SystemClock()),
            logVerificationChanged: null,
            ledgerDerivation: new LedgerDerivationService(repo));
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoAnalytics : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class Unscheduled : IScheduleComplianceService
    {
        public Task<ComplianceResult> EvaluateAsync(ScheduleComplianceQuery query, CancellationToken ct = default)
            => Task.FromResult(ComplianceResult.Unscheduled());
    }

    private sealed class NoJobs : IAiJobRepository
    {
        public Task<AiJob?> GetByIdAsync(Guid jobId, CancellationToken ct = default) => Task.FromResult<AiJob?>(null);
        public Task<AiJob?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default) => Task.FromResult<AiJob?>(null);
        public Task AddAsync(AiJob job, CancellationToken ct = default) => Task.CompletedTask;
        public Task UpdateAsync(AiJob job, CancellationToken ct = default) => Task.CompletedTask;
        public Task<AiProviderConfig> GetProviderConfigAsync(CancellationToken ct = default) => Task.FromResult(AiProviderConfig.CreateDefault());
        public Task SaveProviderConfigAsync(AiProviderConfig config, CancellationToken ct = default) => Task.CompletedTask;
        public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;
        public Task<List<AiJob>> GetRecentJobsAsync(int limit, AiOperationType? operationType, CancellationToken ct = default) => Task.FromResult(new List<AiJob>());
        public Task<Dictionary<AiProviderType, int>> GetSuccessCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
        public Task<Dictionary<AiProviderType, int>> GetFailureCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
    }
}
