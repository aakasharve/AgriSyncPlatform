// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 3, review round 2 H4)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Persistence;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Api;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Logs;
using ShramSafal.Infrastructure.Persistence;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Logs;

/// <summary>
/// Lane L2 (BIND) on REAL Postgres, as the app role, under row security, through the real sync batch. A partial of
/// <see cref="DailyLogContentRealPostgresTests"/> so it runs on that class's own scratch database, roles and helpers
/// (<c>REQUIRES_POSTGRES_ROOT_CONN</c>; fail-loud when no Postgres is reachable).
///
/// <list type="number">
/// <item>(i) a revision whose re-derivation THROWS inside a sync batch, after it has already flushed rows: the version, its
/// task lines and its audit rows stay committed; the typed rows roll back; no derived mark; the failed mark is saved.</item>
/// <item>(ii) live-line reads through the repository as the app role under row security: one live line after a restatement.</item>
/// <item>(iii) the retire UPDATE on <c>ssf.farm_operations</c> as the app role.</item>
/// <item>(iv) the repair sweep's pass finds the failed version of (i) and derives it, once.</item>
/// </list>
/// </summary>
public sealed partial class DailyLogContentRealPostgresTests
{
    private static object Spray(string id, string product, string sourceText) => new
    {
        schema = 1,
        inputs = new object[] { new { id, productName = product, method = "Spray", sourceText } },
    };

    private const string CurrentOperations =
        "SELECT COUNT(*) FROM ssf.farm_operations WHERE source_daily_log_id = @id AND is_current_version";

    private const string AllOperations =
        "SELECT COUNT(*) FROM ssf.farm_operations WHERE source_daily_log_id = @id";

    private const string CurrentProduct = """
        SELECT string_agg(i.product_name, ',' ORDER BY i.product_name)
        FROM ssf.application_input_items i
        JOIN ssf.farm_operations o ON o."Id" = i.operation_id
        WHERE o.source_daily_log_id = @id AND o.is_current_version
        """;

    // ── (i) + (iv) ───────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task L2_A_re_derivation_that_throws_inside_a_sync_batch_rolls_back_alone_is_marked_and_the_sweep_repairs_it()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();

        var logId = Guid.NewGuid();
        await PushAppliedAsync(OwnerA, "create_daily_log", "req-l2-fail-create", CreatePayload(logId, Spray("in-1", "सल्फर", "आज फवारणी केली")));
        (await ScalarLongAsync(CurrentOperations, logId)).Should().Be(1);
        (await ScalarStringAsync(CurrentProduct, logId)).Should().Be("सल्फर");
        Versions(await ReadAuditPayloadsAsync(logId, TypedLedgerMark.DerivedAction)).Should().Equal(1);

        // The revision's re-derivation derives for real (the supersede UPDATE is flushed, the new rows are staged) and THEN throws.
        await using (var failing = BuildProviderWith(services =>
                     {
                         services.RemoveAll<ILedgerDerivationService>();
                         services.AddScoped<ILedgerDerivationService>(sp =>
                             new ThrowsAfterRederiving(new LedgerDerivationService(sp.GetRequiredService<IShramSafalRepository>())));
                     }))
        {
            var push = await PushWithAsync(
                failing, OwnerA, "revise_log_content", "req-l2-fail-revise",
                RevisePayload(logId, 1, Spray("in-1", "मॅन्कोझेब", "आज फवारणी केली")));
            push.IsSuccess.Should().BeTrue("the push must succeed: {0}", push.Error?.ToString() ?? "-");
            Assert.Single(push.Value!.Results).Status.Should().Be("applied", "a derivation failure never fails his correction");
        }

        // His correction is committed: the version, the restated line, the audit rows.
        (await ReadContentRowsAsync(logId)).Should().HaveCount(2);
        (await ReadTaskTypesAsync(logId)).Should().Equal("Spray मॅन्कोझेब", "Spray सल्फर");
        (await ReadAuditPayloadsAsync(logId, "ContentRevised")).Should().ContainSingle();
        (await ReadAuditPayloadsAsync(logId, "TaskSuperseded")).Should().ContainSingle();

        // The typed rows rolled back ALONE, flushed UPDATE included: still one operation, current, saying सल्फर.
        (await ScalarLongAsync(AllOperations, logId)).Should().Be(1);
        (await ScalarLongAsync(CurrentOperations, logId)).Should().Be(1);
        (await ScalarStringAsync(CurrentProduct, logId)).Should().Be("सल्फर");

        // The derived mark of version 2 went with them; the failed mark is saved.
        Versions(await ReadAuditPayloadsAsync(logId, TypedLedgerMark.DerivedAction)).Should().Equal(1);
        Versions(await ReadAuditPayloadsAsync(logId, TypedLedgerMark.FailedAction)).Should().Equal(2);

        // (iv) The repair sweep finds it (admin enumeration), repairs it under the farm's own identity, once.
        var sweep = new TypedLedgerRepairWorker(
            _rootProvider!.GetRequiredService<IServiceScopeFactory>(),
            Options.Create(new TypedLedgerRepairOptions()),
            NullLogger<TypedLedgerRepairWorker>.Instance);
        (await sweep.RunPassAsync(new TypedLedgerRepairOptions(), CancellationToken.None)).Should().Be(1);
        (await ScalarLongAsync(CurrentOperations, logId)).Should().Be(1);
        (await ScalarStringAsync(CurrentProduct, logId)).Should().Be("मॅन्कोझेब");
        (await ScalarLongAsync(AllOperations, logId)).Should().Be(2, "the सल्फर operation is kept, not current");
        Versions(await ReadAuditPayloadsAsync(logId, TypedLedgerMark.DerivedAction)).Should().Equal(1, 2);

        (await sweep.RunPassAsync(new TypedLedgerRepairOptions(), CancellationToken.None)).Should().Be(0, "a derived version is left alone");
        (await ScalarLongAsync(AllOperations, logId)).Should().Be(2);
        output.WriteLine("[EVIDENCE] L2 (i)+(iv): correction committed, typed rows rolled back alone, failed mark saved, sweep repaired once.");
    }

    // ── (ii) ─────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task L2_After_a_restatement_every_reader_gets_one_live_line_through_the_repository_under_row_security()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();

        var logId = Guid.NewGuid();
        await PushAppliedAsync(OwnerA, "create_daily_log", "req-l2-live-create", CreatePayload(logId, Spray("in-1", "सल्फर", "आज फवारणी केली")));
        await PushAppliedAsync(OwnerA, "revise_log_content", "req-l2-live-revise",
            RevisePayload(logId, 1, Spray("in-1", "मॅन्कोझेब", "आज फवारणी केली")));

        // Two lines are stored; one is live.
        (await ReadTaskTypesAsync(logId)).Should().Equal("Spray मॅन्कोझेब", "Spray सल्फर");

        // The pull, user-scoped (row security decides what he may read): the record comes down with ONE line.
        var pulled = await PullDailyLogAsync(OwnerA, logId);
        pulled.Tasks.Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");
        pulled.ContentVersion.Should().Be(2);

        // The repository's reads the other readers use, as the app role scoped to the owner.
        await using var scope = _rootProvider!.CreateAsyncScope();
        scope.ServiceProvider.GetRequiredService<TenantContext>().SetUserScoped(OwnerA);
        var repo = scope.ServiceProvider.GetRequiredService<IShramSafalRepository>();

        var byId = (await repo.GetDailyLogByIdAsync(logId))!;
        byId.Tasks.Should().HaveCount(2);
        byId.LiveTasks.Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");

        var ofTheDay = await repo.GetDailyLogsForFarmDateAsync(FarmA, new DateOnly(2026, 10, 30));
        ofTheDay.Single(l => l.Id == logId).LiveTasks.Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");

        var executed = await repo.GetExecutedTasksByCropCycleIdAsync(CycleA);
        executed.Where(t => t.DailyLogId == logId).Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");

        var sinceLastWeek = await repo.GetLogTasksForFarmSinceAsync(new AgriSync.SharedKernel.Contracts.Ids.FarmId(FarmA), new DateOnly(2026, 10, 23));
        sinceLastWeek.Where(t => t.DailyLogId == logId).Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");

        // And the typed rows followed: superseded BY its successor (the same words keep the same identity).
        (await ScalarLongAsync(CurrentOperations, logId)).Should().Be(1);
        (await ScalarStringAsync(CurrentProduct, logId)).Should().Be("मॅन्कोझेब");
        (await ScalarLongAsync(
            "SELECT COUNT(*) FROM ssf.farm_operations WHERE source_daily_log_id = @id AND NOT is_current_version AND superseded_by_operation_id IS NOT NULL",
            logId)).Should().Be(1);
        output.WriteLine("[EVIDENCE] L2 (ii): 2 lines stored, 1 live, through pull + 4 repository reads as the app role.");
    }

    // ── (iii) ────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task L2_An_item_a_revision_removes_is_retired_by_an_UPDATE_the_app_role_may_make_and_nothing_is_deleted()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();

        var logId = Guid.NewGuid();
        var two = new
        {
            schema = 1,
            inputs = new object[]
            {
                new { id = "in-1", productName = "Sulphur", method = "Spray", sourceText = "सल्फर फवारलं" },
                new { id = "in-2", productName = "Urea", type = "fertilizer", method = "Soil", sourceText = "युरिया टाकला" },
            },
        };
        await PushAppliedAsync(OwnerA, "create_daily_log", "req-l2-retire-create", CreatePayload(logId, two));
        (await ScalarLongAsync(CurrentOperations, logId)).Should().Be(2);

        // He removes the urea. Its operation has no successor: it is RETIRED (not current, superseded_by NULL), never deleted.
        await PushAppliedAsync(OwnerA, "revise_log_content", "req-l2-retire-revise",
            RevisePayload(logId, 1, Spray("in-1", "Sulphur", "सल्फर फवारलं")));

        (await ScalarLongAsync(CurrentOperations, logId)).Should().Be(1);
        (await ScalarStringAsync(CurrentProduct, logId)).Should().Be("Sulphur");
        (await ScalarLongAsync(AllOperations, logId)).Should().Be(3, "two first derived, one restated; none deleted");
        (await ScalarLongAsync(
            "SELECT COUNT(*) FROM ssf.farm_operations WHERE source_daily_log_id = @id AND NOT is_current_version AND superseded_by_operation_id IS NULL",
            logId)).Should().Be(1, "the removed urea is retired with no successor made up");
        (await ScalarLongAsync(
            "SELECT COUNT(*) FROM ssf.application_input_items i JOIN ssf.farm_operations o ON o.\"Id\" = i.operation_id WHERE o.source_daily_log_id = @id AND i.product_name = 'Urea'",
            logId)).Should().Be(1, "its item is still there to read");
        (await ScalarLongAsync(
            "SELECT CASE WHEN has_table_privilege('agrisync_app', 'ssf.farm_operations', 'UPDATE') THEN 1 ELSE 0 END WHERE @id IS NOT NULL",
            logId)).Should().Be(1, "the retire is an UPDATE: the app role must hold it on ssf.farm_operations");
        (await ReadTaskTypesAsync(logId)).Should().Equal("Fertilizer Urea", "Spray Sulphur");
        (await PullDailyLogAsync(OwnerA, logId)).Tasks.Select(t => t.ActivityType).Should().Equal("Spray Sulphur");
        Versions(await ReadAuditPayloadsAsync(logId, TypedLedgerMark.DerivedAction)).Should().Equal(1, 2);
        output.WriteLine("[EVIDENCE] L2 (iii): retire UPDATE applied as the app role; 3 operations stored, 1 current, 1 retired with no successor.");
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────────────

    private static List<int> Versions(IEnumerable<JsonElement> markPayloads) =>
        markPayloads.Select(p => p.GetProperty("contentVersion").GetInt32()).ToList();

    /// <summary>The same service set <see cref="InitializeAsync"/> builds, on the same scratch database and roles, with overrides.</summary>
    private ServiceProvider BuildProviderWith(Action<IServiceCollection> overrides)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ShramSafalDb"] = _appConn,
                ["ConnectionStrings:UserDb"] = _appConn,
                ["ConnectionStrings:ShramSafalDb_Migration"] = _superuserConn,
            }!)
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddShramSafalApi(config);
        services.AddScoped<IIdGenerator, GuidIdGenerator>();
        services.AddScoped<IClock, SystemClock>();
        services.AddSingleton<IEntitlementPolicy, AllowAllEntitlementPolicy>();
        services.AddSingleton<IAnalyticsWriter, NoopAnalyticsWriter>();
        overrides(services);
        return services.BuildServiceProvider();
    }

    private static async Task<AgriSync.BuildingBlocks.Results.Result<ShramSafal.Application.Contracts.Dtos.SyncPushResponseDto>> PushWithAsync(
        ServiceProvider provider, Guid actor, string mutationType, string clientRequestId, Dictionary<string, object?> payload)
    {
        await using var scope = provider.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        sp.GetRequiredService<TenantContext>().ElevateToAdminCrossTenant();
        return await sp.GetRequiredService<PushSyncBatchHandler>().HandleAsync(new PushSyncBatchCommand(
            DeviceId: $"device-l2-{actor:N}",
            AuthenticatedUserId: actor,
            ActorRole: "PrimaryOwner",
            Mutations: [new PushSyncMutationCommand(clientRequestId, mutationType, JsonSerializer.SerializeToElement(payload))],
            AppVersion: "1.0.18"));
    }

    /// <summary>Derives for real, so rows are flushed and staged, and then fails: the hardest case for the rollback.</summary>
    private sealed class ThrowsAfterRederiving(ILedgerDerivationService inner) : ILedgerDerivationService
    {
        public Task<DerivationOutcome> DeriveAsync(
            DailyLog log, AiJob sourceJob, IIdGenerator ids, IClock clock, bool deriveLabour = true, bool labourOnly = false,
            CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
            => inner.DeriveAsync(log, sourceJob, ids, clock, deriveLabour, labourOnly, ct, closedKinds);

        public Task<DerivationOutcome> DeriveFromManualDraftAsync(
            DailyLog log, string manualWireJson, string? appVersion, IIdGenerator ids, IClock clock, bool deriveLabour,
            bool labourOnly = false, CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
            => inner.DeriveFromManualDraftAsync(log, manualWireJson, appVersion, ids, clock, deriveLabour, labourOnly, ct, closedKinds);

        public async Task<DerivationOutcome> DeriveFromContentAsync(
            DailyLog log, string contentJson, AiJob? sourceJob, IIdGenerator ids, IClock clock, bool deriveLabour,
            bool labourOnly = false, bool revision = false, CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
        {
            var outcome = await inner.DeriveFromContentAsync(log, contentJson, sourceJob, ids, clock, deriveLabour, labourOnly, revision, ct, closedKinds);
            if (revision)
            {
                throw new InvalidOperationException("L2 real-Postgres proof: forced failure AFTER the re-derivation flushed and staged its rows.");
            }

            return outcome;
        }
    }
}
