// spec: data-principle-spine-2026-05-05/08.3
//
// Sub-phase 08.3 — DPDP §11 / §11(1)(c) export worker (per OQ-9
// verdict — async + presigned URL, symmetric with ErasureWorker).
//
// Polls ssf.export_requests for Requested rows. For each row:
//   1. Assembles an in-memory ZIP per the OQ-3 manifest:
//        /voice/  (raw clips — TODO Phase 07+)
//        /transcripts/
//        /parsed/
//        /consent_audit.json
//        /audit_events.json
//        /cross_border_transfers.json
//        /dpa_registry.json
//        /README.md
//   2. Uploads via IRawBlobStore (content-addressed: the ZIP's SHA-256
//      is the object key) + records the path in ssf.export_artifacts.
//   3. Emits AuditEvent entityType=DataExport action=Generated.
//   4. Hands the data principal a download link — OR says it cannot.
//
// ── §P0.9: THE LINK THAT WAS NEVER A LINK ────────────────────────────
//
// Step 3 used to read: "Generates a 24h-TTL presigned URL (Phase 08:
// shape-only — the InMemoryRawBlobStore + the S3 adapter both expose a
// presigned URL; the real S3 presign lands when Bootstrapper wires the
// S3 adapter for the export bucket)."
//
// Every clause of that was false. Neither IRawBlobStore nor either of
// its implementations exposes a presigner — the interface has exactly
// three members (PutAsync / GetAsync / DereferenceAsync). Nothing was
// generated: the URL was a string concatenation carrying no signature
// and no credential. And it pointed at `agrisync-exports`, a bucket that
// does not exist; the bundle actually lands in the raw blob store's
// bucket under `raw/{sha256}`.
//
// So a 404 with no authority was persisted as the download link for a
// complete DPDP personal-data export — the most sensitive artefact this
// system produces — and the request was stamped Completed. The domain
// validated the string was non-empty, which guards the shape of a value
// whose whole job is to carry authority.
//
// Doctrine P5: truthful-missing beats fake-working. Until something can
// actually mint a signed URL, this worker now says so. What it does NOT
// do is change what the export contains — the ZIP is assembled exactly
// as before, uploaded exactly as before, and indexed in
// ssf.export_artifacts exactly as before, so an operator can still
// fulfil the request from a real artefact. Only the false claim that the
// farmer has a working download link is withdrawn. Removing a dead link
// is honesty; removing content would be a privacy-rights change and is
// not in this worker's gift.
//
// WIRING A REAL PRESIGNER is the way to make this Completed again: give
// the blob store a presign capability, hand the result to
// ExportRequest.MarkCompleted, and the domain guard will accept it
// because it will carry X-Amz-Signature. Nothing else here needs to move.

using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using AgriSync.BuildingBlocks.Auditing;
using AgriSync.BuildingBlocks.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Services;
using ShramSafal.Application.Storage;
using ShramSafal.Application.UseCases.Experiments;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Privacy;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;

namespace ShramSafal.Infrastructure.Privacy;

public sealed class ExportWorker(
    IServiceScopeFactory scopeFactory,
    ILogger<ExportWorker> logger) : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(60);

    /// <summary>
    /// The reason recorded on the request, in the audit ledger, and in the log
    /// when the bundle is built but no signed download link can be issued.
    /// Plain enough that a support conversation can repeat it verbatim.
    /// </summary>
    public const string NoSignerReason =
        "Your data export was assembled and stored, but we could not issue a download link for it: "
        + "no signed-link service is configured on this deployment. We have not given you a link that "
        + "would not work. Your data is unchanged and nothing has been deleted — contact support with "
        + "this request id and the export will be handed over.";

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation("ExportWorker started.");

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await RunPassAsync(stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "ExportWorker pass failed.");
            }

            try { await Task.Delay(PollInterval, stoppingToken).ConfigureAwait(false); }
            catch (OperationCanceledException) { break; }
        }

        logger.LogInformation("ExportWorker stopping.");
    }

    private async Task RunPassAsync(CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var sp = scope.ServiceProvider;

        List<Guid> pendingIds;
        var adminFactory = sp.GetRequiredService<IAdminDbContextFactory<ShramSafalDbContext>>();
        await using (var admin = await adminFactory.CreateAsync(
            reason: $"{nameof(ExportWorker)}.enumerate",
            actorUserId: SystemActor.Worker,
            ct: ct).ConfigureAwait(false))
        {
            pendingIds = await admin.ExportRequests
                .Where(r => r.Status == ExportRequestStatus.Requested)
                .OrderBy(r => r.RequestedAtUtc)
                .Select(r => r.Id)
                .Take(5)
                .ToListAsync(ct)
                .ConfigureAwait(false);
        }

        foreach (var id in pendingIds)
        {
            try
            {
                await ProcessOneAsync(sp, id, ct).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "ExportWorker failed processing request {RequestId}.", id);
                await MarkFailedSafelyAsync(sp, id, ex.Message, ct).ConfigureAwait(false);
            }
        }
    }

    private async Task ProcessOneAsync(IServiceProvider sp, Guid requestId, CancellationToken ct)
    {
        var adminFactory = sp.GetRequiredService<IAdminDbContextFactory<ShramSafalDbContext>>();
        await using var admin = await adminFactory.CreateAsync(
            reason: $"{nameof(ExportWorker)}.process.{requestId:N}",
            actorUserId: SystemActor.Worker,
            ct: ct).ConfigureAwait(false);

        var request = await admin.ExportRequests
            .FirstOrDefaultAsync(r => r.Id == requestId, ct)
            .ConfigureAwait(false);

        if (request is null) return;
        if (request.Status != ExportRequestStatus.Requested) return;

        request.MarkInProgress();
        await admin.SaveChangesAsync(ct).ConfigureAwait(false);

        var nowUtc = DateTime.UtcNow;
        var userId = request.TargetUserId;

        // ── Assemble the ZIP ─────────────────────────────────────────
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            await WriteJsonEntryAsync(zip, "consent_audit.json",
                await admin.ConsentAuditEntries
                    .Where(c => c.UserId == userId)
                    .OrderBy(c => c.OccurredAtUtc)
                    .ToListAsync(ct).ConfigureAwait(false),
                ct).ConfigureAwait(false);

            await WriteJsonEntryAsync(zip, "audit_events.json",
                await admin.AuditEvents
                    .Where(a => a.ActorUserId == new AgriSync.SharedKernel.Contracts.Ids.UserId(userId))
                    .OrderBy(a => a.OccurredAtUtc)
                    .Select(a => new { a.Id, a.EntityType, a.EntityId, a.Action, a.OccurredAtUtc, a.Payload, a.FarmId })
                    .ToListAsync(ct).ConfigureAwait(false),
                ct).ConfigureAwait(false);

            // log_practice_reasons (CMP-D3, F254 a): the reason ("why") kept beside a saved record of work. A person's export
            // carries every reason they wrote AND every reason kept on a log they own (they are the data subject of that log).
            // Admin context, so row-level security does not hide the farm rows; the filter is the person.
            var userKey = new AgriSync.SharedKernel.Contracts.Ids.UserId(userId);
            var ownLogIds = admin.DailyLogs.Where(l => l.OperatorUserId == userKey).Select(l => l.Id);
            await WriteJsonEntryAsync(zip, "log_practice_reasons.json",
                await admin.LogPracticeReasons
                    .Where(r => r.AuthorUserId == userKey || ownLogIds.Contains(r.DailyLogId))
                    .OrderBy(r => r.CreatedAtUtc)
                    .Select(r => new { r.Id, r.FarmId, r.DailyLogId, r.WorkKey, r.Kind, r.Words, r.SaidByVoice, r.AuthorUserId, r.CreatedAtUtc, r.SupersedesId })
                    .ToListAsync(ct).ConfigureAwait(false),
                ct).ConfigureAwait(false);

            // daily_log_plot_entries (register S4 slice 2, founder D-205): for the records HE made that cover several plots, what is held for each plot.
            // Admin context, so row security does not hide another farm's row; the filter is the person. Read-only.
            await WritePlotEntriesAsync(zip, admin, userId, ct).ConfigureAwait(false);

            // own_schedule_items (schedule mechanism slice 3): the works of HIS own schedule (the plot-seasons of farms he owns: owner_user_id) and every work he
            // wrote on another owner's farm, each with its full history (every revision). The work is the canonical task JSON, exactly as stored. Admin
            // context, so row security does not hide the farm rows; the filter is the person. (Versions frozen by "make main" are schedule_templates rows: not
            // exported, as no schedule version is today.)
            var ownWorks = await admin.OwnScheduleItems
                .Where(i => i.OwnerUserId == userKey || i.CreatedByUserId == userKey || i.UpdatedByUserId == userKey)
                .OrderBy(i => i.CreatedAtUtc)
                .ToListAsync(ct).ConfigureAwait(false);
            var ownWorkIds = ownWorks.Select(i => i.Id).ToList();
            var ownRevisions = await admin.OwnScheduleItemRevisions
                .Where(r => ownWorkIds.Contains(r.ItemId) || r.ByUserId == userKey)
                .OrderBy(r => r.AtUtc)
                .ToListAsync(ct).ConfigureAwait(false);
            await WriteJsonEntryAsync(zip, "own_schedule_items.json",
                new
                {
                    works = ownWorks.Select(i => new
                    {
                        i.Id,
                        FarmId = (Guid)i.FarmId,
                        i.PlotId,
                        i.CropCycleId,
                        i.TaskKey,
                        State = i.State.ToString(),
                        i.Revision,
                        i.Origin,
                        Task = i.Content.ToCanonicalJson(),
                        i.ContentHash,
                        i.MainVersionId,
                        i.CreatedAtUtc,
                        i.UpdatedAtUtc,
                    }),
                    revisions = ownRevisions.Select(r => new
                    {
                        r.Id,
                        r.ItemId,
                        r.TaskKey,
                        r.RevisionNumber,
                        Action = r.Action.ToString(),
                        State = r.State.ToString(),
                        Task = r.Content.ToCanonicalJson(),
                        r.ContentHash,
                        ByUserId = r.ByUserId.Value,
                        r.AtUtc,
                    }),
                },
                ct).ConfigureAwait(false);

            // schedule_task_events (schedule mechanism slice 5): every answer HE gave about the sign of an own work (seen / not yet / unsure) and the day he looked.
            // Admin context; the filter is the person. No free words are held.
            var signAnswers = await admin.ScheduleTaskEvents
                .Where(e => e.RecordedByUserId == userId)
                .OrderBy(e => e.RecordedAtUtc)
                .ToListAsync(ct).ConfigureAwait(false);
            await WriteJsonEntryAsync(zip, "schedule_task_events.json",
                signAnswers.Select(e => new
                {
                    e.Id,
                    FarmId = (Guid)e.FarmId,
                    e.PlotId,
                    e.CropCycleId,
                    e.OwnItemId,
                    e.TaskKey,
                    Answer = ShramSafal.Domain.Planning.ScheduleSignAnswers.ToWire(e.Answer),
                    e.ObservedOn,
                    e.RecordedAtUtc,
                }),
                ct).ConfigureAwait(false);

            // pictures (SCH-ID-S, founder D-146): HIS picture (his own face or chosen image) and the schedule pictures HE set - the files and a
            // line of metadata each (kind, date, size, type, hash). Never another person's picture, never an institution logo (not his data).
            // Admin context: the table's read policy is open, the filter is the person. Idempotent and read-only.
            await WritePicturesAsync(zip, admin, sp.GetService<ShramSafal.Application.Ports.External.IAttachmentStorageService>(), userId, ct)
                .ConfigureAwait(false);

            // farm_setup (repair D-9): the setup of the farms HE OWNS - water sources with their motors, the power timetable, machines and each plot's
            // water arrangement. The rows describe the farm, so they are exported for the farm's owner; a seat-holder who typed a change owns no farm
            // and receives none of it. Admin context, so row security does not hide the farm rows; the filter is the farm's owner.
            await WriteFarmSetupAsync(zip, admin, userId, ct).ConfigureAwait(false);

            // experiments (spec farmer-experiments-fis-2026-11-30, शेतीतील प्रयोग): every experiment HE created with its versions, every answer he gave,
            // every observation he recorded with its reading, and every review he made - the rows as stored. Admin context, so row security does not
            // hide another farm's row he wrote; the filter is the person. Read-only.
            await WriteExperimentsAsync(zip, admin, userId, ct).ConfigureAwait(false);

            // identity_profile (pilot lane IDENT): his own identity card, the whole row as stored (or null when he never saved one).
            await WriteIdentityProfileAsync(zip, admin, userId, ct).ConfigureAwait(false);

            // cross_border_transfers — Phase 08 has no direct subject-user
            // pointer on the row (the table is keyed on AI job, not
            // user). For the export bundle we emit the full set scoped
            // to the user's farms via aiJobId joins; until that index
            // is added we ship an empty array with a stub note so the
            // manifest stays present (DPDP §11 visibility — the user can
            // see the file exists even when empty).
            await WriteJsonEntryAsync(zip, "cross_border_transfers.json",
                new { note = "Phase 08 placeholder — schema-only export.", transfers = Array.Empty<object>() },
                ct).ConfigureAwait(false);

            await WriteJsonEntryAsync(zip, "dpa_registry.json",
                await admin.DpaRecords
                    .OrderBy(d => d.VendorName)
                    .Select(d => new { d.VendorName, d.IsActive, d.SignedDate, d.Region, d.Scope })
                    .ToListAsync(ct).ConfigureAwait(false),
                ct).ConfigureAwait(false);

            // Transcripts + parsed AI outputs: ship as empty placeholder
            // structures keyed by aiJobId (a future task can hydrate
            // these once the per-user filter on AiJob lands — there is
            // no direct user_id column on ssf.transcripts as of
            // 2026-05-17). Manifest presence is the §11 contract; the
            // README explains the empty state.
            await WriteJsonEntryAsync(zip, "transcripts/index.json",
                new { note = "Phase 08 placeholder — full per-user transcript export deferred to Phase 09.", entries = Array.Empty<object>() },
                ct).ConfigureAwait(false);

            await WriteJsonEntryAsync(zip, "parsed/index.json",
                new { note = "Phase 08 placeholder — full per-user parsed-output export deferred to Phase 09.", entries = Array.Empty<object>() },
                ct).ConfigureAwait(false);

            // DFES (dfes-companion-2026-07-11): ssf.daily_richness_aggregates and
            // ssf.question_events are farm-scoped derived/telemetry rows with NO user_id
            // column — they are not part of the user-scoped DPDP §11 export manifest
            // (a farm-level export path, if ever built, is a separate workflow).

            // Voice clips deferred to Phase 07 (voice_clips_retained).
            await WriteTextEntryAsync(zip, "voice/README.txt",
                "Raw voice clips are not yet included in this archive.",
                ct).ConfigureAwait(false);

            await WriteTextEntryAsync(zip, "README.md", BuildReadmeMarkdown(userId, requestId, nowUtc), ct).ConfigureAwait(false);
        }
        ms.Position = 0;

        // ── Upload to S3 via the raw blob store ──────────────────────
        // Content-addressed by ZIP SHA-256 (IRawBlobStore's contract).
        // Unchanged: the bundle is still assembled and still stored.
        var rawBlobStore = sp.GetRequiredService<IRawBlobStore>();
        var blobRef = await rawBlobStore.PutAsync(ms, "application/zip", ct).ConfigureAwait(false);

        // ── §P0.9 — index + subject linkage for the export ZIP ───────
        //
        // This is the second (and only other) IRawBlobStore.PutAsync site, and
        // the object it writes is the most sensitive artefact this system
        // produces: the farmer's ENTIRE exported dataset.
        //
        // It looks already-attributable, because ssf.export_artifacts carries a
        // user_id and ErasureWorker never deletes that table. But the row does
        // not outlive the object. RetentionSweepWorker:93-130 deletes
        // export_artifacts unconditionally at 7 days, while the paired S3
        // delete (S3RawBlobStore.DereferenceAsync — a hard DeleteObjectAsync) is
        // best-effort in a try/catch AND impossible in production, which holds
        // no s3:DeleteObject permission on either media bucket. So after day 7
        // the ZIP remains in the bucket with no export_artifacts row — the exact
        // §P0.9 failure mode, on a worse object, reached by a timer rather than
        // by an erasure request.
        //
        // The linkage row needs an index row for its FK, so this upserts both,
        // the same way the orchestrator does. Constructed directly on `admin`
        // rather than resolved from `sp` so the writes go through THIS worker's
        // admin-elevated context rather than a second one. Note there is no
        // ambient transaction on this path — ShramSafalAdminDbContextFactory
        // builds its options chain with no interceptor and this worker never
        // begins one, so each statement autocommits.
        //
        // Best-effort: a linkage failure must not fail a DPDP export the farmer
        // asked for.
        //
        // ⚠️ THIS FAILURE CURRENTLY HAS NO ALERTING DESTINATION. Do not read the
        // LogError below as "someone gets paged". Verified: production Serilog
        // (appsettings.Production.json:64-95) writes to Console and a rolling
        // file at /var/log/agrisync/api-.log with retainedFileCountLimit 7.
        // There is no CloudWatch Logs sink, no metric filter anywhere under
        // aws/ or .github/, and no log shipper — the single `awslogs` reference
        // belongs to an undeployed OTel collector that ships traces and metrics,
        // not logs. So this line lands in a file on the EC2 box and is deleted
        // after seven days.
        //
        // The missing piece is already named in the programme plan §12 as an
        // open item: the `raw_blob_write_failures` metric and alarm on the
        // existing CloudWatch → SNS path. Until that ships, a silent linkage
        // failure here is invisible — on the most sensitive artefact the system
        // produces. Error level is the right level; it is just not yet a
        // destination. (AiOrchestrator.cs:1505-1510 swallows the same way; that
        // is symmetry with an existing unalerted swallow, not evidence of a
        // landing place.)
        try
        {
            await new Persistence.Repositories.ShramSafalRepository(admin)
                .UpsertRawBlobIndexAsync(blobRef, userId, ct)
                .ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "[export] §P0.9 subject linkage failed for export ZIP sha={Sha256} user={UserId} — the export still ships, but this blob is unattributable once its export_artifacts row is swept at 7 days.",
                blobRef.Sha256,
                userId);
        }

        // blobRef.Sha256 IS the object key in the content-addressed store
        // (`raw/{sha256}`). The synthetic prefix below is retained verbatim
        // because RetentionSweepWorker.ExtractSha256 parses this exact shape
        // to age the object out — changing it would strand every artefact.
        var s3Key = $"exports/{userId:N}/{requestId:N}.zip#sha256={blobRef.Sha256}";

        // Nothing in this process can mint a signed URL: IRawBlobStore has no
        // presign member, and neither implementation has one either. Recording
        // an expiry for a link that was never issued would be a second false
        // claim on top of the first, so the column stays NULL.
        const string insertArtifactSql = @"
INSERT INTO ssf.export_artifacts(id, user_id, s3_key, created_at_utc, presigned_url_expires_at_utc)
VALUES ({0}, {1}, {2}, {3}, {4});";
        await admin.Database.ExecuteSqlRawAsync(
            insertArtifactSql,
            new object[] { Guid.NewGuid(), userId, s3Key, nowUtc, DBNull.Value },
            ct).ConfigureAwait(false);

        admin.AuditEvents.Add(AuditEventFactory.Create(
            entityType: "DataExport",
            entityId: request.Id,
            action: "Generated",
            actorUserId: userId,
            actorRole: "data_principal",
            payload: new
            {
                requestId = request.Id,
                userId,
                s3Key,
                zipSize = ms.Length,
                // State the delivery outcome in the ledger rather than letting
                // "Generated" imply the farmer received anything.
                bundleStored = true,
                downloadLinkIssued = false,
                deliveryBlockedReason = NoSignerReason,
            },
            farmId: null,
            clientCommandId: null,
            appVersion: AppVersionProvider.Current,
            deviceId: "system",
            ipHash: "sha256:system",
            sourceAiJobId: null));

        // The bundle exists; the farmer cannot reach it. From the data
        // principal's side the export did not complete, and that is what the
        // row now says. `MarkFailed` is reached from InProgress, so the FSM is
        // unchanged.
        request.MarkFailed(NoSignerReason, nowUtc);

        await admin.SaveChangesAsync(ct).ConfigureAwait(false);

        logger.LogWarning(
            "ExportWorker assembled request {RequestId} for user {UserId} ({Bytes} bytes, key {S3Key}) "
            + "but issued NO download link: no signer is wired. Request marked Failed rather than "
            + "recording an unsigned URL as a working link.",
            request.Id, userId, ms.Length, s3Key);
    }

    private async Task MarkFailedSafelyAsync(
        IServiceProvider sp, Guid requestId, string reason, CancellationToken ct)
    {
        try
        {
            var adminFactory = sp.GetRequiredService<IAdminDbContextFactory<ShramSafalDbContext>>();
            await using var admin = await adminFactory.CreateAsync(
                reason: $"{nameof(ExportWorker)}.markFailed.{requestId:N}",
                actorUserId: SystemActor.Worker,
                ct: ct).ConfigureAwait(false);
            var req = await admin.ExportRequests
                .FirstOrDefaultAsync(r => r.Id == requestId, ct)
                .ConfigureAwait(false);
            if (req is not null && req.Status != ExportRequestStatus.Failed && req.Status != ExportRequestStatus.Completed)
            {
                req.MarkFailed(reason.Length > 1000 ? reason[..1000] : reason, DateTime.UtcNow);
                await admin.SaveChangesAsync(ct).ConfigureAwait(false);
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "ExportWorker: secondary failure marking request {RequestId} as Failed.", requestId);
        }
    }

    /// <summary>
    /// spec: plr-d10 repair D-9 (farm setup on the server; DPDP export). Writes <c>farm_setup.json</c>: for every farm this person OWNS
    /// (<c>ssf.farms.owner_user_id</c>), its water sources with their motors, its power timetable, its machines and each plot's water arrangement, removed
    /// rows too (each says its state). A person who owns no farm gets an empty list: the setup is the farm's, not a seat-holder's.
    /// </summary>
    internal static async Task WriteFarmSetupAsync(ZipArchive zip, ShramSafalDbContext db, Guid userId, CancellationToken ct)
    {
        var owner = new AgriSync.SharedKernel.Contracts.Ids.UserId(userId);
        var farmIds = (await db.Farms.AsNoTracking().Where(f => f.OwnerUserId == owner).OrderBy(f => f.CreatedAtUtc).Select(f => f.Id).ToListAsync(ct).ConfigureAwait(false))
            .Select(id => id.Value)
            .ToList();
        var rows = await new ShramSafal.Infrastructure.Persistence.Repositories.FarmSetupStore(db).GetOfFarmsAsync(farmIds, ct).ConfigureAwait(false);

        static string StateOf(ShramSafal.Domain.Farms.FarmSetupState state) => state == ShramSafal.Domain.Farms.FarmSetupState.Active ? "active" : "removed";

        await WriteJsonEntryAsync(zip, "farm_setup.json",
            new
            {
                farms = farmIds.Select(farmId => new
                {
                    farmId,
                    waterSources = rows.WaterSources.Where(s => s.FarmId.Value == farmId).Select(s => new
                    {
                        id = s.Id,
                        name = s.Name,
                        sourceType = s.SourceType,
                        isAvailable = s.IsAvailable,
                        notes = s.Notes,
                        state = StateOf(s.State),
                        revision = s.Revision,
                        createdAtUtc = s.CreatedAtUtc,
                        updatedAtUtc = s.UpdatedAtUtc,
                        motors = s.Motors.Select(m => new
                        {
                            id = m.Id,
                            name = m.Name,
                            hp = m.Hp,
                            phase = m.Phase,
                            powerSource = m.PowerSource,
                            powerSourceName = m.PowerSourceName,
                            hasDrip = m.HasDrip,
                            dripPipeSize = m.DripPipeSize,
                            dripHasFilter = m.DripHasFilter,
                            dripFlowLitresPerHour = m.DripFlowLph,
                            state = StateOf(m.State),
                        }),
                    }),
                    powerTimes = rows.PowerTimes.Where(p => p.Id == farmId).Select(p => new
                    {
                        revision = p.Revision,
                        updatedAtUtc = p.UpdatedAtUtc,
                        timetable = JsonSerializer.Deserialize<JsonElement>(p.Content),
                    }).FirstOrDefault(),
                    machines = rows.Machines.Where(m => m.FarmId.Value == farmId).Select(m => new
                    {
                        id = m.Id,
                        name = m.Name,
                        machineType = m.MachineType,
                        ownership = m.Ownership,
                        company = m.Company,
                        model = m.Model,
                        hp = m.Hp,
                        nozzleCount = m.NozzleCount,
                        tankLitres = m.TankLitres,
                        detailLine = m.DetailLine,
                        state = StateOf(m.State),
                        revision = m.Revision,
                        createdAtUtc = m.CreatedAtUtc,
                        updatedAtUtc = m.UpdatedAtUtc,
                    }),
                    plotWater = rows.PlotWater.Where(p => p.FarmId.Value == farmId).Select(p => new
                    {
                        plotId = p.Id,
                        method = p.Method,
                        revision = p.Revision,
                        updatedAtUtc = p.UpdatedAtUtc,
                        links = p.Links.Select(l => new { waterSourceId = l.WaterSourceId, motorId = l.MotorId, state = StateOf(l.State) }),
                    }),
                }),
            },
            ct).ConfigureAwait(false);
    }

    /// <summary>
    /// spec: farmer-experiments-fis-2026-11-30 (Task S6; DPDP export). Writes <c>experiments.json</c>: the experiments this person CREATED and the versions
    /// of those (and any version he made himself), every answer he gave, every observation he recorded and the readings of those, and every review he
    /// made, each row as stored. Another person's experiment, observation, answer or review is not his data and is not written. Another person's own
    /// words inside his rows go only where he may read that person's records (<see cref="WithholdOthersWordsAsync"/>).
    /// </summary>
    internal static async Task WriteExperimentsAsync(ZipArchive zip, ShramSafalDbContext db, Guid userId, CancellationToken ct)
    {
        async Task<List<JsonObject>> RowsAsync(string sql) =>
            (await db.Database.SqlQueryRaw<string>(sql, userId).ToListAsync(ct).ConfigureAwait(false))
                .Select(row => JsonNode.Parse(row)!.AsObject())
                .ToList();

        var experiments = await RowsAsync(
            "SELECT row_to_json(e)::text AS \"Value\" FROM ssf.experiments e WHERE e.created_by_user_id = {0} ORDER BY e.created_at_utc, e.id");
        var versions = await RowsAsync(
            "SELECT row_to_json(v)::text AS \"Value\" FROM ssf.experiment_versions v WHERE v.created_by_user_id = {0} "
            + "OR v.experiment_id IN (SELECT e.id FROM ssf.experiments e WHERE e.created_by_user_id = {0}) ORDER BY v.experiment_id, v.version_no");
        await WithholdOthersWordsAsync(db, userId, experiments, versions, ct).ConfigureAwait(false);

        await WriteJsonEntryAsync(zip, "experiments.json",
            new
            {
                experiments,
                versions,
                answers = await RowsAsync(
                    "SELECT row_to_json(a)::text AS \"Value\" FROM ssf.experiment_answers a WHERE a.by_user_id = {0} ORDER BY a.answered_at_utc, a.id"),
                observations = await RowsAsync(
                    "SELECT row_to_json(o)::text AS \"Value\" FROM ssf.experiment_observations o WHERE o.by_user_id = {0} ORDER BY o.recorded_at_utc, o.id"),
                readings = await RowsAsync(
                    "SELECT row_to_json(r)::text AS \"Value\" FROM ssf.experiment_observation_readings r "
                    + "WHERE r.observation_id IN (SELECT o.id FROM ssf.experiment_observations o WHERE o.by_user_id = {0}) ORDER BY r.created_at_utc, r.id"),
                reviews = await RowsAsync(
                    "SELECT row_to_json(w)::text AS \"Value\" FROM ssf.experiment_observation_reviews w WHERE w.by_user_id = {0} ORDER BY w.at_utc, w.id"),
            },
            ct).ConfigureAwait(false);
    }

    /// <summary>
    /// spec: farmer-experiments-fis-2026-11-30 (the pull's read rule, in the export too). Inside HIS experiments another person's own words are the closing
    /// words of whoever else closed one, and the change note and said words of a version someone else made. Each is asked exactly as the pull asks it: his
    /// seat on that farm today and <see cref="ExperimentReadRule.MayReadRecord"/> on the experiment's plot; no seat, nobody else's words. The rows and the
    /// protocol stay; his own words always stay. A version he made on another person's experiment carries only his own words.
    /// </summary>
    private static async Task WithholdOthersWordsAsync(
        ShramSafalDbContext db, Guid userId, IReadOnlyList<JsonObject> experiments, IReadOnlyList<JsonObject> versions, CancellationToken ct)
    {
        static Guid? IdIn(JsonObject row, string column) => row[column] is { } value ? Guid.Parse(value.GetValue<string>()) : null;

        var farmIds = experiments.Select(e => IdIn(e, "farm_id")!.Value).Distinct().ToList();
        if (farmIds.Count == 0)
        {
            return;
        }

        var accesses = await new ShramSafalRepository(db).GetFarmAccessesForUserAsync(userId, farmIds, ct).ConfigureAwait(false);
        var nowUtc = DateTime.UtcNow;
        var versionsOf = versions.ToLookup(v => IdIn(v, "experiment_id")!.Value);

        foreach (var experiment in experiments)
        {
            var farmId = IdIn(experiment, "farm_id")!.Value;
            var plotId = IdIn(experiment, "plot_id")!.Value;
            var scope = FarmReadScope.Of(farmId, accesses.GetValueOrDefault(farmId), nowUtc);
            bool MayReadWordsOf(Guid? author) =>
                author == userId || (author is { } other && scope is not null && ExperimentReadRule.MayReadRecord(scope, plotId, userId, other));

            if (!MayReadWordsOf(IdIn(experiment, "closed_by_user_id")))
            {
                experiment["conclusion"] = null;
                experiment["conclusion_mode"] = null;
            }

            foreach (var version in versionsOf[IdIn(experiment, "id")!.Value].Where(v => !MayReadWordsOf(IdIn(v, "created_by_user_id"))))
            {
                version["change_note"] = null;
                version["said_text"] = null;
            }
        }
    }

    /// <summary>
    /// spec: plr-d10 pilot lane IDENT (S1; DPDP export). Writes <c>identity_profile.json</c>: <c>{ "card": ... }</c>, his own identity card
    /// (<c>public.user_identity_profiles</c>, the User context's table) exactly as stored, every column, or <c>null</c> when he never saved one.
    /// Only his row: the filter is the person.
    /// </summary>
    internal static async Task WriteIdentityProfileAsync(ZipArchive zip, ShramSafalDbContext db, Guid userId, CancellationToken ct)
    {
        var row = await db.Database
            .SqlQueryRaw<string>("SELECT row_to_json(p)::text AS \"Value\" FROM public.user_identity_profiles p WHERE p.user_id = {0}", userId)
            .FirstOrDefaultAsync(ct)
            .ConfigureAwait(false);
        await WriteJsonEntryAsync(zip, "identity_profile.json",
            new { card = row is null ? (JsonElement?)null : JsonSerializer.Deserialize<JsonElement>(row) },
            ct).ConfigureAwait(false);
    }

    /// <summary>
    /// spec: plr-d10 register S4 slice 2 (founder D-205; DPDP export). Writes <c>daily_log_plot_entries.json</c>: for every record this person MADE that
    /// covers several plots, the row held for each plot (<c>ssf.daily_log_plot_entries</c>; only a row of its record's own farm). The record's day, the
    /// plot, its crop season and crop are written for every one. The day zero, the schedule, the day of the season, the stage and the verdicts come from
    /// that farm's schedule, so they are written only for a farm he OWNS; elsewhere they are left out and the line says so
    /// (<c>scheduleFieldsIncluded: false</c>), never written as if nothing were held. No quantity, labour or money is held on these rows.
    /// </summary>
    internal static async Task WritePlotEntriesAsync(ZipArchive zip, ShramSafalDbContext db, Guid userId, CancellationToken ct)
    {
        var userKey = new AgriSync.SharedKernel.Contracts.Ids.UserId(userId);
        var ownedFarmIds = (await db.Farms.AsNoTracking().Where(f => f.OwnerUserId == userKey).Select(f => f.Id).ToListAsync(ct).ConfigureAwait(false))
            .Select(id => id.Value)
            .ToHashSet();
        var rows = await (
                from entry in db.DailyLogPlotEntries.AsNoTracking()
                join log in db.DailyLogs.AsNoTracking() on entry.DailyLogId equals log.Id
                where log.OperatorUserId == userKey && entry.FarmId == log.FarmId
                orderby entry.RecordDate, entry.DailyLogId, entry.PlotId
                select entry)
            .ToListAsync(ct).ConfigureAwait(false);

        await WriteJsonEntryAsync(zip, "daily_log_plot_entries.json",
            rows.Select(e =>
            {
                var own = ownedFarmIds.Contains((Guid)e.FarmId);
                return new
                {
                    e.DailyLogId,
                    FarmId = (Guid)e.FarmId,
                    e.PlotId,
                    e.RecordDate,
                    e.CropCycleId,
                    e.CropName,
                    ScheduleFieldsIncluded = own,
                    DayZeroDate = own ? e.DayZeroDate : null,
                    DayZeroSource = own ? e.DayZeroSource : null,
                    ScheduleTemplateId = own ? e.ScheduleTemplateId : null,
                    DayOfSeason = own ? e.DayOfSeason : null,
                    StageName = own ? e.StageName : null,
                    ScheduleChecks = own
                        ? e.ScheduleChecks?.Select(c => new
                        {
                            c.TaskId,
                            Outcome = c.Outcome.ToString(),
                            c.ScheduleSubscriptionId,
                            c.PrescribedTaskId,
                            c.DeltaDays,
                        }).ToList()
                        : null,
                    e.DerivedAtUtc,
                };
            }).ToList(),
            ct).ConfigureAwait(false);
    }

    /// <summary>
    /// spec: plr-d10 lane SCH-ID-S (founder D-146; DPDP export). Writes <c>pictures/metadata.json</c> (one line per picture he owns: kind, date, size,
    /// type, hash, and whether the file was found) and each file under <c>pictures/</c>. Only his: kind PERSON with his id as subject, and kind
    /// SCHEDULE rows he set. A file the storage cannot return is listed in the metadata with <c>fileIncluded: false</c>, never skipped silently.
    /// </summary>
    internal static async Task WritePicturesAsync(
        ZipArchive zip,
        ShramSafalDbContext db,
        ShramSafal.Application.Ports.External.IAttachmentStorageService? storage,
        Guid userId,
        CancellationToken ct)
    {
        var rows = await db.Pictures
            .AsNoTracking()
            .Where(ShramSafal.Domain.Pictures.PicturePolicy.OwnedBy(userId))
            .OrderBy(p => p.SetAtUtc)
            .ToListAsync(ct)
            .ConfigureAwait(false);

        var lines = new List<object>(rows.Count);
        var number = 0;
        foreach (var row in rows)
        {
            number++;
            var kind = ShramSafal.Domain.Pictures.PictureKinds.ToWire(row.Kind);
            var entryName = $"pictures/{kind.ToLowerInvariant()}-{number}{ExtensionOf(row.ContentType)}";
            var included = false;
            if (storage is not null)
            {
                await using var stream = await storage.OpenReadAsync(row.StorageKey, ct).ConfigureAwait(false);
                if (stream is not null)
                {
                    var entry = zip.CreateEntry(entryName, CompressionLevel.NoCompression);
                    await using var target = entry.Open();
                    await stream.CopyToAsync(target, ct).ConfigureAwait(false);
                    included = true;
                }
            }

            lines.Add(new
            {
                kind,
                setAtUtc = row.SetAtUtc,
                bytes = row.Bytes,
                contentType = row.ContentType,
                sha256 = row.Sha256,
                file = included ? entryName : null,
                fileIncluded = included,
            });
        }

        await WriteJsonEntryAsync(zip, "pictures/metadata.json", lines, ct).ConfigureAwait(false);
    }

    private static string ExtensionOf(string contentType) => contentType switch
    {
        "image/jpeg" => ".jpg",
        "image/png" => ".png",
        "image/webp" => ".webp",
        _ => ".bin",
    };

    // ── ZIP helpers ──────────────────────────────────────────────────

    private static async Task WriteJsonEntryAsync(
        ZipArchive zip, string entryName, object payload, CancellationToken ct)
    {
        var entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
        await using var s = entry.Open();
        var json = JsonSerializer.SerializeToUtf8Bytes(payload, JsonOpts);
        await s.WriteAsync(json.AsMemory(), ct).ConfigureAwait(false);
    }

    private static async Task WriteTextEntryAsync(
        ZipArchive zip, string entryName, string text, CancellationToken ct)
    {
        var entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
        await using var s = entry.Open();
        var bytes = Encoding.UTF8.GetBytes(text);
        await s.WriteAsync(bytes.AsMemory(), ct).ConfigureAwait(false);
    }

    // (Comments moved above the signature from between `=>` and the expression:
    // `dotnet format` cannot lay that shape out and reports WHITESPACE errors it
    // will not auto-fix, which blocks the pre-commit hook for anyone who stages
    // this file. Pre-existing since before this task; whitespace only, no
    // semantic or output change to the exported README.)
    private static string BuildReadmeMarkdown(Guid userId, Guid requestId, DateTime generatedAtUtc) =>
        $"""
        # AgriSync — Your Data Export

        This archive contains part of the personal data AgriSync holds about you: your consent and audit records. Transcripts, parsed records and raw voice clips are not included yet (see Contents).

        - **User ID**: {userId}
        - **Request ID**: {requestId}
        - **Generated**: {generatedAtUtc:O}

        ## Contents

        - `/consent_audit.json` — every consent change you have made
        - `/audit_events.json` — every recorded action attributed to you
        - `/cross_border_transfers.json` — outbound calls to non-India processors made on your data
        - `/dpa_registry.json` — the data-processing agreements covering AgriSync's vendors
        - `/pictures/` — the picture you set for yourself and any picture you chose for one of your schedules, with a metadata file
        - `/own_schedule_items.json` — the works of your own schedule (and any you wrote on another farm), each with every change made to it
        - `/schedule_task_events.json` — every answer you gave about a sign in a schedule (seen, not yet, not sure) and the day you looked
        - `/farm_setup.json` — the setup of the farms you own: water sources and their motors, power times, machines, and how each plot gets its water
        - `/experiments.json` — your farm experiments: the ones you started with their plan versions, your answers, the observations you recorded with their readings, and your reviews
        - `/daily_log_plot_entries.json` — for the records you made that cover several plots, what is held for each plot: the day, the plot and its crop; the schedule's day, stage and verdicts only for farms you own
        - `/transcripts/` — speech-to-text outputs (Phase 08 placeholder)
        - `/parsed/` — structured parses derived from your voice (Phase 08 placeholder)
        - `/voice/` — raw voice clips (deferred until Phase 07)

        ## Schema

        See `DATA_EXPORT_SCHEMA_v1.md` published by AgriSync for the contract this archive conforms to.
        """;
}
