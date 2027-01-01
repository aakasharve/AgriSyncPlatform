// spec: r18-build-plan-2026-12-31 (F9) - the whole server path of "the work given to him, marked done from his note": the REAL
// CreateDailyLogHandler, the REAL ShramSafalRepository and the REAL EF model, on EF Core's in-memory provider (no database of any
// kind is opened). The worker saves a note of pruning on his plot; the task the owner gave him for that plot and day is marked done
// by him, linked to the note, with its history row, and the save's answer says so. With two such tasks, nothing is marked.
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Planning.PlannedWork;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Planning;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using Xunit;

namespace ShramSafal.Domain.Tests.Planning;

public sealed class HandedTaskFromNoteWholePathTests
{
    private static readonly Guid Owner = Guid.Parse("8ca00000-0000-4000-8000-000000000001");
    private static readonly Guid Worker = Guid.Parse("8ca00000-0000-4000-8000-000000000002");
    private static readonly Guid FarmGuid = Guid.Parse("8ca00000-0000-4000-8000-0000000000f1");
    private static readonly Guid PlotGuid = Guid.Parse("8ca00000-0000-4000-8000-0000000000a1");
    private static readonly Guid CycleGuid = Guid.Parse("8ca00000-0000-4000-8000-0000000000c1");
    private static readonly DateTime Seeded = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime SavedAt = new(2026, 11, 10, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Day = new(2026, 11, 10);

    private const string Pruned =
        "{\"schema\":1,\"fullTranscript\":\"आज छाटणी केली\",\"cropActivities\":[{\"id\":\"a1\",\"title\":\"छाटणी\"}]}";

    [Fact]
    public async Task A_note_of_the_work_given_to_him_marks_it_done_and_the_answer_says_so()
    {
        await using var db = await SeededAsync();
        var task = await GiveAsync(db, "छाटणी करा");

        var (logId, answer) = await SaveNoteAsync(db, Pruned);

        answer.Should().NotBeNull();
        answer!.Outcome.Should().Be(HandedTaskAnswerDto.Closed);
        answer.Tasks.Should().ContainSingle().Which.PlannedWorkId.Should().Be(task);

        var stored = await db.PlannedWork.AsNoTracking().Include(w => w.Plots).SingleAsync(w => w.Id == task);
        stored.Status.Should().Be(PlannedWorkStatus.Done);
        stored.DoneByUserId.Should().Be(Worker);
        stored.LinkedDailyLogIds.Should().Equal(logId);
        stored.Plots.Should().ContainSingle().Which.Status.Should().Be(PlannedWorkPlotStatus.Done);
        (await db.AuditEvents.AsNoTracking().Where(a => a.EntityId == task).Select(a => a.Action).ToListAsync())
            .Should().Contain("PlannedWorkCompletedFromNote");
        (await db.DailyLogs.AsNoTracking().AnyAsync(l => l.Id == logId)).Should().BeTrue("the note is saved whatever the task does");
    }

    [Fact]
    public async Task Two_such_tasks_mark_nothing_and_the_answer_only_asks()
    {
        await using var db = await SeededAsync();
        var first = await GiveAsync(db, "छाटणी करा");
        var second = await GiveAsync(db, "छाटणी करा", Day.AddDays(-1));

        var (_, answer) = await SaveNoteAsync(db, Pruned);

        answer!.Outcome.Should().Be(HandedTaskAnswerDto.Ask);
        answer.Tasks.Select(t => t.PlannedWorkId).Should().Equal(first, second);
        (await db.PlannedWork.AsNoTracking().Where(w => w.Id == first || w.Id == second).Select(w => w.Status).ToListAsync())
            .Should().OnlyContain(s => s == PlannedWorkStatus.Assigned);
        (await db.AuditEvents.AsNoTracking().AnyAsync(a => a.Action == "PlannedWorkCompletedFromNote")).Should().BeFalse();
    }

    [Fact]
    public async Task A_note_of_other_work_says_nothing_about_tasks()
    {
        await using var db = await SeededAsync();
        var task = await GiveAsync(db, "पाणी द्या");

        var (_, answer) = await SaveNoteAsync(db, Pruned);

        answer.Should().BeNull();
        (await db.PlannedWork.AsNoTracking().SingleAsync(w => w.Id == task)).Status.Should().Be(PlannedWorkStatus.Assigned);
    }

    private static async Task<Guid> GiveAsync(ShramSafalDbContext db, string title, DateOnly? due = null)
    {
        var task = PlannedWork.Create(
            Guid.NewGuid(),
            new FarmId(FarmGuid),
            new PlannedWorkDetails(title, PlannedWorkScope.Plot, [PlotGuid], due ?? Day, null, null, Worker, null, null, null, null, null),
            PlannedWorkSource.Planning,
            PlannedWorkSourceKind.PlanForm,
            Day.AddDays(-2),
            Owner,
            SavedAt.AddDays(-2));
        db.Add(task);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return task.Id;
    }

    private static async Task<(Guid LogId, HandedTaskAnswerDto? Answer)> SaveNoteAsync(ShramSafalDbContext db, string content)
    {
        var logId = Guid.NewGuid();
        var repo = new ShramSafalRepository(db);
        var clock = new FixedClock(SavedAt);
        var handler = new CreateDailyLogHandler(
            repo,
            new Ids(),
            clock,
            new AllowAll(),
            new NoAnalytics(),
            new NoJobs(),
            NullLogger<CreateDailyLogHandler>.Instance,
            new LedgerDerivationService(repo),
            new DailyRichnessDerivationService(repo, new NoJobs(), new Ids(), clock),
            dbContext: db,
            handedTasks: new HandedTaskFromNote(repo));
        var created = await handler.HandleAsync(new CreateDailyLogCommand(
            FarmId: FarmGuid,
            PlotId: PlotGuid,
            CropCycleId: CycleGuid,
            RequestedByUserId: Worker,
            OperatorUserId: Worker,
            LogDate: Day,
            Location: null,
            DeviceId: "device-f9",
            ClientRequestId: $"req-{Guid.NewGuid():N}",
            DailyLogId: logId,
            ActorRole: "Worker",
            SourceAiJobId: null,
            ClientAppVersion: "1.0.18",
            ContentJson: content));
        created.IsSuccess.Should().BeTrue(created.IsSuccess ? "" : $"{created.Error.Code}: {created.Error.Description}");
        db.ChangeTracker.Clear();
        return (logId, created.Value!.HandedTask);
    }

    private static async Task<ShramSafalDbContext> SeededAsync()
    {
        var options = new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseInMemoryDatabase($"handed-task-{Guid.NewGuid()}", new InMemoryDatabaseRoot());
        var db = new ShramSafalDbContext(options.Options);
        db.Add(Farm.Create(FarmGuid, "Patil Farm", Owner, Seeded));
        db.Add(FarmMembership.Create(Guid.NewGuid(), new FarmId(FarmGuid), new UserId(Owner), AppRole.PrimaryOwner, Seeded));
        db.Add(FarmMembership.Create(Guid.NewGuid(), new FarmId(FarmGuid), new UserId(Worker), AppRole.Worker, Seeded, JoinedVia.OwnerManualAdd));
        db.Add(Plot.Create(PlotGuid, FarmGuid, "द्राक्ष 1", 1.0m, Seeded));
        db.Add(CropCycle.Create(CycleGuid, new FarmId(FarmGuid), PlotGuid, "Grapes", "Vegetative", new DateOnly(2026, 1, 1), null, Seeded));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private sealed class FixedClock(DateTime utcNow) : IClock
    {
        public DateTime UtcNow => utcNow;
    }

    private sealed class Ids : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoAnalytics : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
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
