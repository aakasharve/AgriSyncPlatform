using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Audit;
using AgriSync.BuildingBlocks.Auditing;
using AgriSync.BuildingBlocks.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;

namespace ShramSafal.Infrastructure.Persistence;

/// <summary>Settings of <see cref="TypedLedgerRepairWorker"/> (<c>ShramSafal:TypedLedgerRepair</c>).</summary>
public sealed class TypedLedgerRepairOptions
{
    public const string SectionName = "ShramSafal:TypedLedgerRepair";

    /// <summary>The kill-switch. On by default: the sweep reads one indexed slice of the audit ledger and does nothing when nothing failed.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>How long after start-up the first pass waits (also keeps the sweep out of short-lived test hosts).</summary>
    public int StartDelaySeconds { get; set; } = 120;

    /// <summary>The pause between passes.</summary>
    public int IntervalSeconds { get; set; } = 600;

    /// <summary>The most records one pass repairs.</summary>
    public int BatchSize { get; set; } = 25;

    /// <summary>How far back a failed mark is still looked at.</summary>
    public int LookBackDays { get; set; } = 7;
}

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 3, review H3; doctrine P1) — THE TYPED-LEDGER REPAIR SWEEP.
///
/// <para><b>Why it exists.</b> The typed rows of a record (farm operations, input items, water, machinery, notes) are derived
/// from its stored content in an isolated, best-effort step. When that step fails the record is already saved and the phone is
/// told "saved", so the phone never sends it again; and a true resend is deduplicated before any handler runs. Without this sweep
/// a failed derivation would stay failed until the farmer happened to change that record.</para>
///
/// <para><b>What it does.</b> Every <see cref="TypedLedgerRepairOptions.IntervalSeconds"/> it finds the records with a
/// <see cref="TypedLedgerMark.FailedAction"/> mark for a content version that has no <see cref="TypedLedgerMark.DerivedAction"/>
/// mark (within <see cref="TypedLedgerRepairOptions.LookBackDays"/>), and for at most
/// <see cref="TypedLedgerRepairOptions.BatchSize"/> of them runs <see cref="TypedLedgerRederivation.RepairIfOwedAsync"/>.</para>
///
/// <para><b>Bounded and idempotent.</b> The repair re-checks the marks under the record's row hold before it does anything, so a
/// record repaired meanwhile (by a revision, or by another instance of this sweep) is left alone; a version that has failed
/// <see cref="TypedLedgerRederivation.MaxAttempts"/> times is no longer retried and is logged as an error for a person.</para>
///
/// <para><b>Tenant context</b>, exactly as <c>ComplianceEvaluatorSweeper</c> sets it: the cross-farm list of failed marks is read
/// on the admin context (<see cref="IAdminDbContextFactory{TContext}"/>, which writes its own audit row); each record is then
/// repaired on the scoped context under its own farm's identity (<see cref="RlsIdentityScope.RunAsFarmAsync{T}"/>), so row
/// security applies to every read and write of the repair.</para>
/// </summary>
public sealed class TypedLedgerRepairWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<TypedLedgerRepairOptions> options,
    ILogger<TypedLedgerRepairWorker> logger) : BackgroundService
{
    private readonly record struct Owed(Guid FarmId, Guid OwnerAccountId, Guid DailyLogId);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var settings = options.Value;
        if (!settings.Enabled)
        {
            logger.LogInformation("TypedLedgerRepairWorker is switched off ({Section}:Enabled = false).", TypedLedgerRepairOptions.SectionName);
            return;
        }

        try
        {
            await Task.Delay(TimeSpan.FromSeconds(Math.Max(0, settings.StartDelaySeconds)), stoppingToken);
        }
        catch (OperationCanceledException)
        {
            return;
        }

        logger.LogInformation("TypedLedgerRepairWorker started.");
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await RunPassAsync(settings, stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "TypedLedgerRepairWorker: the pass failed; the next one runs as scheduled.");
            }

            try
            {
                await Task.Delay(TimeSpan.FromSeconds(Math.Max(30, settings.IntervalSeconds)), stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    /// <summary>One pass. Internal so a real-database test can run it without waiting for the timer.</summary>
    internal async Task<int> RunPassAsync(TypedLedgerRepairOptions settings, CancellationToken ct)
    {
        var owed = await FindOwedAsync(settings, ct);
        if (owed.Count == 0)
        {
            return 0;
        }

        var repaired = 0;
        foreach (var record in owed)
        {
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var services = scope.ServiceProvider;
                await using (await services.GetRequiredService<IAdminDbContextFactory<ShramSafalDbContext>>().CreateAsync(
                                 reason: $"{nameof(TypedLedgerRepairWorker)}.repair.{record.FarmId:N}",
                                 actorUserId: SystemActor.Worker,
                                 ct: ct))
                {
                    // The cross-tenant opening is on the audit ledger; the repair itself runs on the scoped context below.
                }

                services.GetRequiredService<TenantContext>().ElevateToAdminCrossTenant();
                var scopedDb = services.GetRequiredService<ShramSafalDbContext>();
                var rederivation = new TypedLedgerRederivation(
                    services.GetRequiredService<IShramSafalRepository>(),
                    services.GetRequiredService<ILedgerDerivationService>(),
                    services.GetRequiredService<IIdGenerator>(),
                    services.GetRequiredService<IClock>(),
                    logger);
                var (deviceId, ipHash) = AuditContextAccessor.WorkerClaims();
                var stamp = new TypedLedgerStamp(
                    SystemActor.Worker, "system", $"typed-ledger-repair:{record.DailyLogId:N}", AppVersionProvider.Current, deviceId, ipHash);

                var outcome = await RlsIdentityScope.RunAsFarmAsync(
                    scopedDb,
                    record.FarmId,
                    record.OwnerAccountId,
                    actorUserId: null,
                    token => rederivation.RepairIfOwedAsync(record.DailyLogId, stamp, token),
                    ct);

                logger.LogInformation(
                    "TypedLedgerRepairWorker: record {LogId} of farm {FarmId}: {Outcome}.", record.DailyLogId, record.FarmId, outcome);
                if (outcome == TypedLedgerRepair.Repaired)
                {
                    repaired++;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "TypedLedgerRepairWorker failed for record {LogId} of farm {FarmId}.", record.DailyLogId, record.FarmId);
            }
        }

        logger.LogInformation("TypedLedgerRepairWorker pass done: {Repaired} of {Owed} repaired.", repaired, owed.Count);
        return repaired;
    }

    /// <summary>The records whose newest failed version has no derived mark, newest failure first, at most one batch.</summary>
    private async Task<List<Owed>> FindOwedAsync(TypedLedgerRepairOptions settings, CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        await using var adminDb = await scope.ServiceProvider
            .GetRequiredService<IAdminDbContextFactory<ShramSafalDbContext>>()
            .CreateAsync(reason: $"{nameof(TypedLedgerRepairWorker)}.enumerate", actorUserId: SystemActor.Worker, ct: ct);

        var since = DateTime.UtcNow.AddDays(-Math.Max(1, settings.LookBackDays));
        var failed = await adminDb.AuditEvents
            .AsNoTracking()
            .Where(a => a.EntityType == "DailyLog" && a.Action == TypedLedgerMark.FailedAction && a.OccurredAtUtc >= since && a.FarmId != null)
            .OrderByDescending(a => a.OccurredAtUtc)
            .Take(500)
            .Select(a => new { a.EntityId, a.FarmId, a.Payload })
            .ToListAsync(ct);
        if (failed.Count == 0)
        {
            return [];
        }

        var logIds = failed.Select(f => f.EntityId).Distinct().ToList();
        var derived = (await adminDb.AuditEvents
                .AsNoTracking()
                .Where(a => a.EntityType == "DailyLog" && a.Action == TypedLedgerMark.DerivedAction && logIds.Contains(a.EntityId))
                .Select(a => new { a.EntityId, a.Payload })
                .ToListAsync(ct))
            .Select(d => (d.EntityId, Version: TypedLedgerMark.ContentVersionOf(d.Payload)))
            .ToHashSet();

        var owedLogs = failed
            .Where(f => !derived.Contains((f.EntityId, TypedLedgerMark.ContentVersionOf(f.Payload))))
            .Select(f => (LogId: f.EntityId, FarmId: f.FarmId!.Value))
            .Distinct()
            .Take(Math.Max(1, settings.BatchSize))
            .ToList();
        if (owedLogs.Count == 0)
        {
            return [];
        }

        var farmIds = owedLogs.Select(o => o.FarmId).Distinct().ToList();
        var accounts = await adminDb.Farms
            .AsNoTracking()
            .Where(f => farmIds.Contains((Guid)f.Id))
            .Select(f => new { FarmId = (Guid)f.Id, OwnerAccountId = (Guid)f.OwnerAccountId })
            .ToDictionaryAsync(f => f.FarmId, f => f.OwnerAccountId, ct);

        return owedLogs
            .Where(o => accounts.ContainsKey(o.FarmId))
            .Select(o => new Owed(o.FarmId, accounts[o.FarmId], o.LogId))
            .ToList();
    }
}
