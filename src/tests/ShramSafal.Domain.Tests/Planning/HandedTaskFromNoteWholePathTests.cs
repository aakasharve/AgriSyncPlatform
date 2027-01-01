// spec: r18-build-plan-2026-12-31 (F9) - the whole server path of "the work given to him, marked done from his note": the REAL
// CreateDailyLogHandler, the REAL ShramSafalRepository and the REAL EF model, on EF Core's in-memory provider (no database of any
// kind is opened). The worker saves a note of pruning on his plot; the task the owner gave him for that plot and day is marked done
// by him, linked to the note, with its history row, and the save's answer says so. With two such tasks, nothing is marked.
// spec: r18-build-plan-2026-12-31 (item 0, old phones) - only a save whose phone says it can show the card and its undo
// (`handedTaskCard: true`) gets the mark; a note from an installed older phone marks nothing and its answer is as before.
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Abstractions.Sync;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Planning.PlannedWork;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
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

    [Fact]
    public async Task A_note_from_a_phone_that_cannot_show_the_card_marks_nothing_and_says_nothing()
    {
        await using var db = await SeededAsync();
        var task = await GiveAsync(db, "छाटणी करा");

        var (logId, answer) = await SaveNoteAsync(db, Pruned, handedTaskCard: false);

        answer.Should().BeNull("an installed older phone reads the save's answer exactly as before");
        var stored = await db.PlannedWork.AsNoTracking().SingleAsync(w => w.Id == task);
        stored.Status.Should().Be(PlannedWorkStatus.Assigned);
        stored.LinkedDailyLogIds.Should().BeEmpty();
        (await db.AuditEvents.AsNoTracking().AnyAsync(a => a.Action == "PlannedWorkCompletedFromNote")).Should().BeFalse();
        (await db.DailyLogs.AsNoTracking().AnyAsync(l => l.Id == logId)).Should().BeTrue("the note is saved either way");
    }

    [Fact]
    public async Task Through_the_sync_push_a_phone_that_shows_the_card_gets_the_mark()
    {
        await using var db = await SeededAsync();
        var task = await GiveAsync(db, "छाटणी करा");

        var result = await PushNoteAsync(db, handedTaskCard: true);

        result.Status.Should().Be("applied", result.ErrorMessage);
        (await db.PlannedWork.AsNoTracking().SingleAsync(w => w.Id == task)).Status.Should().Be(PlannedWorkStatus.Done);
    }

    [Fact]
    public async Task Through_the_sync_push_an_older_phone_that_sends_no_mark_gets_no_mark()
    {
        await using var db = await SeededAsync();
        var task = await GiveAsync(db, "छाटणी करा");

        var result = await PushNoteAsync(db, handedTaskCard: null);

        result.Status.Should().Be("applied", result.ErrorMessage);
        (await db.PlannedWork.AsNoTracking().SingleAsync(w => w.Id == task)).Status.Should().Be(PlannedWorkStatus.Assigned);
        (await db.AuditEvents.AsNoTracking().AnyAsync(a => a.Action == "PlannedWorkCompletedFromNote")).Should().BeFalse();
    }

    [Fact]
    public async Task Through_the_sync_push_a_mark_that_is_not_a_boolean_is_refused_before_anything_is_written()
    {
        await using var db = await SeededAsync();
        var task = await GiveAsync(db, "छाटणी करा");

        var result = await PushNoteAsync(db, handedTaskCard: "true");

        result.Status.Should().Be("failed");
        result.ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
        result.ErrorMessage.Should().Be("create_daily_log handedTaskCard must be a boolean.");
        (await db.DailyLogs.AsNoTracking().AnyAsync()).Should().BeFalse();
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

    private static CreateDailyLogHandler HandlerOver(ShramSafalDbContext db, ShramSafalRepository repo, IClock clock) =>
        new(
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

    private static async Task<(Guid LogId, HandedTaskAnswerDto? Answer)> SaveNoteAsync(ShramSafalDbContext db, string content, bool handedTaskCard = true)
    {
        var logId = Guid.NewGuid();
        var repo = new ShramSafalRepository(db);
        var handler = HandlerOver(db, repo, new FixedClock(SavedAt));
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
            ContentJson: content,
            HandedTaskCard: handedTaskCard));
        created.IsSuccess.Should().BeTrue(created.IsSuccess ? "" : $"{created.Error.Code}: {created.Error.Description}");
        db.ChangeTracker.Clear();
        return (logId, created.Value!.HandedTask);
    }

    /// <summary>
    /// The worker's phone sends the same note through /sync/push: the REAL PushSyncBatchHandler over the REAL create handler. Only the
    /// collaborators this mutation touches are given; every other is left null, so a path that reaches another one fails loudly here.
    /// </summary>
    private static async Task<SyncMutationResultDto> PushNoteAsync(ShramSafalDbContext db, object? handedTaskCard)
    {
        var repo = new ShramSafalRepository(db);
        var clock = new FixedClock(SavedAt);
        var faults = new Faults();
        object[] known = [clock, new Answers(), repo, db, HandlerOver(db, repo, clock), new ScheduleMechanismSwitch(repo), new NoOpFailPushesProbe(), faults];
        var constructor = typeof(PushSyncBatchHandler).GetConstructors().Single();
        var push = (PushSyncBatchHandler)constructor.Invoke(
            constructor.GetParameters().Select(p => known.FirstOrDefault(p.ParameterType.IsInstanceOfType)).ToArray());
        var payload = new Dictionary<string, object?>
        {
            ["dailyLogId"] = Guid.NewGuid(),
            ["farmId"] = FarmGuid,
            ["plotId"] = PlotGuid,
            ["cropCycleId"] = CycleGuid,
            ["logDate"] = Day.ToString("yyyy-MM-dd"),
            ["content"] = JsonDocument.Parse(Pruned).RootElement,
        };
        if (handedTaskCard is not null) payload["handedTaskCard"] = handedTaskCard;
        var pushed = await push.HandleAsync(new PushSyncBatchCommand("device-f9", Worker, "worker",
        [
            new PushSyncMutationCommand($"req-{Guid.NewGuid():N}", "create_daily_log", JsonSerializer.SerializeToElement(payload)),
        ]));
        pushed.IsSuccess.Should().BeTrue();
        db.ChangeTracker.Clear();
        faults.Seen.Should().BeEmpty("the push must not fault on its way");
        return pushed.Value!.Results.Should().ContainSingle().Subject;
    }

    /// <summary>The push handler's log: any exception it caught and swallowed is kept, so a fault is named by the test, not hidden.</summary>
    private sealed class Faults : Microsoft.Extensions.Logging.ILogger<PushSyncBatchHandler>
    {
        public List<string> Seen { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel logLevel) => true;

        public void Log<TState>(Microsoft.Extensions.Logging.LogLevel logLevel, Microsoft.Extensions.Logging.EventId eventId, TState state,
            Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (exception is not null) Seen.Add($"{formatter(state, exception)}: {exception}");
        }
    }

    private sealed class Answers : ISyncMutationStore
    {
        private readonly Dictionary<(string, string), StoredSyncMutation> stored = [];

        public Task<StoredSyncMutation?> GetAsync(string deviceId, string clientRequestId, CancellationToken ct = default) =>
            Task.FromResult(stored.GetValueOrDefault((deviceId, clientRequestId)));

        public Task<bool> TryStoreSuccessAsync(
            string deviceId, string clientRequestId, string mutationType, string responsePayloadJson, DateTime processedAtUtc,
            CancellationToken ct = default) =>
            Task.FromResult(stored.TryAdd(
                (deviceId, clientRequestId),
                new StoredSyncMutation(deviceId, clientRequestId, mutationType, responsePayloadJson, processedAtUtc)));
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
