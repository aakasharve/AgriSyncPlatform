using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;

namespace ShramSafal.Application.UseCases.Finance.AddCostEntry;

/// <summary>
/// Adds a <see cref="Domain.Finance.CostEntry"/> with duplicate
/// detection, the review flag (every bill is checked), audit, save, and analytics.
///
/// <para>
/// T-IGH-03-PIPELINE-ROLLOUT (AddCostEntry): caller-shape validation
/// (incl. labour-payout routing rule) lives in
/// <see cref="AddCostEntryValidator"/>; farm-existence + farm-
/// membership authorization lives in <see cref="AddCostEntryAuthorizer"/>.
/// When this handler is resolved via the pipeline, both run before the
/// body. The body retains its own farm-lookup + membership re-check
/// as defense-in-depth for direct (non-pipeline) consumers — those
/// checks remain the only auth gate when callers bypass the pipeline.
/// The endpoint (POST /finance/cost-entry) gets the canonical
/// <c>InvalidCommand → UseSettleJobCardForLabourPayout →
/// FarmNotFound → Forbidden → (entitlement) → PlotNotFound /
/// CropCycleNotFound → body</c> ordering through the pipeline; the
/// sync entry path (PushSyncBatchHandler.HandleAddCostEntryAsync)
/// was intentionally NOT migrated in this pass per the rollout's
/// "only-with-tests" guardrail (sync still resolves the raw handler
/// and runs its own pre-flight membership check before invoking the
/// body).
/// </para>
/// </summary>
public sealed class AddCostEntryHandler(
    IShramSafalRepository repository,
    IIdGenerator idGenerator,
    IClock clock,
    IEntitlementPolicy entitlementPolicy,
    IAnalyticsWriter analytics,
    IAiJobRepository aiJobRepository,
    ILogger<AddCostEntryHandler>? logger = null,
    // spec: plr-d10 (register G31 / G67) - whether "text" may be WRITTEN (Provenance:WriteTypedTextSource). Absent or off: not.
    Microsoft.Extensions.Options.IOptions<ProvenanceWriteOptions>? provenanceWrites = null)
    : IHandler<AddCostEntryCommand, AddCostEntryResultDto>
{
    private const int DuplicateWindowMinutes = 120;

    public async Task<Result<AddCostEntryResultDto>> HandleAsync(AddCostEntryCommand command, CancellationToken ct = default)
    {
        var farmId = new FarmId(command.FarmId);

        // Caller-shape validation (empty IDs / blank Category /
        // non-positive Amount / labour_payout routing rule /
        // explicit-but-empty CostEntryId) lives in
        // AddCostEntryValidator; farm-existence + farm-membership
        // authorization lives in AddCostEntryAuthorizer. Both run as
        // pipeline behaviors before this body when the handler is
        // resolved through the pipeline. The body still re-checks
        // farm + membership below as defense-in-depth — that path is
        // the only auth gate for direct (non-pipeline) consumers.

        var farm = await repository.GetFarmByIdAsync(command.FarmId, ct);
        if (farm is null)
        {
            return Result.Failure<AddCostEntryResultDto>(ShramSafalErrors.FarmNotFound);
        }

        var canWriteFarm = await repository.IsUserMemberOfFarmAsync(command.FarmId, command.CreatedByUserId, ct);
        if (!canWriteFarm)
        {
            return Result.Failure<AddCostEntryResultDto>(ShramSafalErrors.Forbidden);
        }

        // spec: plr-d10 lane MU-4 fix pass 1 (H1) — a seat on chosen plots writes only on his plots (REST and sync alike).
        if (await Services.PlotScopeGate.RefuseAsync(
                repository, command.FarmId, command.PlotId, command.CreatedByUserId, clock.UtcNow, ct) is { } outsidePlots)
        {
            return Result.Failure<AddCostEntryResultDto>(outsidePlots);
        }

        // fix pass 2 (N2) — and the crop season it names: a season on a plot not his is refused like the plot itself.
        if (command.CropCycleId is { } namedCycle
            && await Services.PlotScopeGate.RefuseCycleAsync(
                repository, command.FarmId, namedCycle, command.CreatedByUserId, clock.UtcNow, ct) is { } outsideSeason)
        {
            return Result.Failure<AddCostEntryResultDto>(outsideSeason);
        }

        // spec: pre-launch-repair L2b (R-1; founder D-41 phase A) — ONE stored entry per money entry id.
        // The phone derives the id from the entry's own source (a bill line, a log entry), so a double tap,
        // a retry under a new device id, a reopen of खरेदी or a recovery send all carry the SAME id.
        //   - same id, same farm, same person → that entry again: answered with the STORED entry as success
        //     (nothing new written, nothing re-flagged, no audit row — nothing happened). Before the plan
        //     gate on purpose: the entry is already saved, and a lapsed plan must not hold back the answer.
        //   - same id, another farm or another person → never the same entry: the typed conflict, nothing
        //     stored. (Under FORCE RLS another farm's row is invisible here; its write then fails on the
        //     primary key, which PushSyncBatchHandler turns into this same conflict.)
        // Clients that send a random id (every APK shipped before this) never repeat one: unchanged for them.
        if (command.CostEntryId is { } askedId && askedId != Guid.Empty)
        {
            var stored = await repository.FindCostEntryForReplayAsync(askedId, ct);
            if (stored is not null)
            {
                return stored.FarmId == farmId && stored.CreatedByUserId == new UserId(command.CreatedByUserId)
                    ? Result.Success(new AddCostEntryResultDto(stored.ToDto(), IsPotentialDuplicate: false))
                    : Result.Failure<AddCostEntryResultDto>(ShramSafalErrors.CostEntryIdConflict);
            }
        }

        // spec: plr-d10 pilot lane PERM (founder 27 Nov "kinds of work he may record") — money is work of a kind too: the money of one of his own
        // record's lines is that line's kind (मजूर / औषध / खत / यंत्र / खर्च), any other entry (a bill, a purchase) is a खर्च. Refused by name when the
        // farm's registrant did not leave him that kind; placed after the plot gates and the id replay above, so an entry already saved is still
        // answered as saved. Every seat without a limit is answered at once.
        if (await Services.WorkKindGate.LimitedAccessAsync(repository, command.FarmId, command.CreatedByUserId, ct) is { } limited)
        {
            var moneyKind = await Services.WorkKindGate.KindOfMoneyAsync(
                repository, command.FarmId, command.CreatedByUserId, command.CostEntryId, command.EntryDate, ct);
            if ((await Services.WorkKindGate.DecideForAsync(
                    repository, command.FarmId, command.CreatedByUserId, limited, [moneyKind], clock.UtcNow, happenedAtUtc: null, ct)).Refusal is { } kindClosed)
            {
                return Result.Failure<AddCostEntryResultDto>(kindClosed);
            }
        }

        // spec: plr-d10 (register S9) — a priced line a task let in has no money, and the phone re-sends its refused entry unchanged. Under that line's id
        // money is taken only while it still says what the record says now. After the id replay and the kind check; asked of every sender; only refuses.
        if (await Services.AssignedTaskWork.RefuseOutOfDateLineMoneyAsync(
                repository, command.FarmId, command.CostEntryId, command.Amount, command.PlotId, command.EntryDate, ct) is { } outOfDate)
        {
            return Result.Failure<AddCostEntryResultDto>(outOfDate);
        }

        // Phase 5 entitlement gate (PaidFeature.EditFinance).
        var gate = await EntitlementGate.CheckAsync<AddCostEntryResultDto>(
            entitlementPolicy, new UserId(command.CreatedByUserId), farmId,
            PaidFeature.EditFinance, ct);
        if (gate is not null) return gate;

        if (command.PlotId is not null)
        {
            var plot = await repository.GetPlotByIdAsync(command.PlotId.Value, ct);
            if (plot is null || plot.FarmId != farmId)
            {
                return Result.Failure<AddCostEntryResultDto>(ShramSafalErrors.PlotNotFound);
            }
        }

        if (command.CropCycleId is not null)
        {
            var cropCycle = await repository.GetCropCycleByIdAsync(command.CropCycleId.Value, ct);
            if (cropCycle is null || cropCycle.FarmId != farmId)
            {
                return Result.Failure<AddCostEntryResultDto>(ShramSafalErrors.CropCycleNotFound);
            }
        }

        var candidateId = command.CostEntryId ?? idGenerator.New();

        // DATA_PRINCIPLE_SPINE sub-phase 01.4 — voice-from-Confirm vs. true-manual,
        // mirroring CreateDailyLogHandler. SourceAiJobId is the AiJob.Id from the
        // original parse (frontend passes it back at Confirm). When present we
        // lift the job's Voice provenance and re-stamp the client app version;
        // when null we stamp Provenance.Manual(ClientAppVersion).
        var stampedAppVersion = string.IsNullOrWhiteSpace(command.ClientAppVersion)
            ? "unknown"
            : command.ClientAppVersion.Trim();

        Provenance provenance;
        if (command.SourceAiJobId is { } sourceJobId && sourceJobId != Guid.Empty)
        {
            var sourceJob = await aiJobRepository.GetByIdAsync(sourceJobId, ct);
            if (sourceJob is null)
            {
                return Result.Failure<AddCostEntryResultDto>(ShramSafalErrors.AiParsingFailed);
            }

            // spec: plr-d10 (test app register G31 / G67; doctrine P8) - money read out of words he TYPED says so, by the same
            // rule as the record made from that parse: the job is this farm's, it came as text with no recording's length, and
            // no record made from it names a recording. Anything else stays voice, and so does everything while
            // Provenance:WriteTypedTextSource is off (a server one version back cannot read "text").
            var typedWordsOnly = provenanceWrites?.Value.WriteTypedTextSource == true
                && sourceJob.FarmId == command.FarmId
                && sourceJob.WasTypedWordsOnly()
                && (await repository.GetDailyLogsBySourceAiJobAsync(farmId, sourceJobId, ct)).All(log => log.VoiceClipId is null);

            provenance = new Provenance(
                source: typedWordsOnly ? Source.Text : Source.Voice,
                modelVersion: sourceJob.Provenance.ModelVersion,
                promptVersion: sourceJob.Provenance.PromptVersion,
                promptContentHash: sourceJob.Provenance.PromptContentHash,
                appVersion: stampedAppVersion);
        }
        else
        {
            provenance = Provenance.Manual(stampedAppVersion);
        }

        var entry = Domain.Finance.CostEntry.Create(
            candidateId,
            command.FarmId,
            command.PlotId,
            command.CropCycleId,
            command.CategoryId,
            command.Description,
            command.Amount,
            command.CurrencyCode,
            command.EntryDate,
            command.CreatedByUserId,
            command.Location,
            clock.UtcNow,
            provenance: provenance,
            sourceAiJobId: command.SourceAiJobId,
            direction: command.Direction,
            quantity: command.Quantity,
            unit: command.Unit,
            unitPrice: command.UnitPrice,
            paymentMode: command.PaymentMode,
            vendorName: command.VendorName,
            clientAttachmentIdsJson: command.ClientAttachmentIdsJson);

        var duplicateCandidates = await repository.GetCostEntriesForDuplicateCheck(
            farmId,
            command.PlotId,
            command.CategoryId,
            clock.UtcNow.AddMinutes(-DuplicateWindowMinutes),
            ct);

        // spec: plr-d10 lane PRV fix pass 1 (H2 sweep) — "possible duplicate" is said only about money he may see: a money
        // record kept from him is never compared, so the flag cannot tell him one exists.
        var duplicateVisibility = await Services.RecordVisibility.ForFarmAsync(repository, (Guid)farmId, command.CreatedByUserId, clock.UtcNow, ct);
        var comparable = duplicateCandidates.Where(e => duplicateVisibility.MaySeeCost(e.Id)).ToList();
        // register G37 - a marked repeat standing at nothing is never offered; asked only of the entries he may be compared with.
        var isPotentialDuplicate = Domain.Finance.DuplicateDetector.IsPotentialDuplicate(
            comparable,
            entry,
            DuplicateWindowMinutes,
            await Services.SamePurchase.StandingRepeatsAsync(
                repository, (Guid)farmId, comparable, logger ?? NullLogger<AddCostEntryHandler>.Instance, ct));

        // spec: plr-d10-founder-answers-2026-11-23 — every bill is checked, whatever its amount (one rule with money an edit makes
        // or corrects, lane OF-M fix pass 1: it lives on the entry).
        if (Domain.Finance.CostEntry.ReviewReasonFor(entry.Amount, entry.Direction) is { } reviewReason)
        {
            entry.Flag(reviewReason);
        }

        // spec: plr-d10 lane PRV (founder D-26) — money a narrowed record's own line made follows that record's audience,
        // even when it arrives after the record was narrowed (its phone was offline).
        var selected = await Services.RecordMoneyAudience.InheritAsync(repository, entry, clock.UtcNow, ct);

        // spec: plr-d10 pilot lane PERM (founder 27 Nov follow-ups 1 and 2) — while the farm's "पैशांच्या नोंदी फक्त मला दिसू दे" is on (decided NOW,
        // when the entry arrives), or when it is the line money of a work record made private, the entry is born OnlyMe: the registrant and its maker
        // see it. Stamped in this same save with its trail row (the holder's own choice), never later; a job card's payout is not covered.
        var bornPrivate = await Services.MoneyPrivacy.StampBornPrivateAsync(
            repository,
            farm,
            entry,
            recordMoneyPrivate: !farm.MoneyPrivateToHolder && Services.MoneyPrivacy.Covers(entry)
                && await Services.MoneyPrivacy.IsLineMoneyOfPrivateRecordAsync(repository, entry, ct),
            selected,
            new Services.BornPrivateStamp(
                command.CreatedByUserId, command.ActorRole, command.ClientCommandId, stampedAppVersion, command.AuditDeviceId, command.AuditIpHash),
            clock.UtcNow,
            ct);
        if (bornPrivate)
        {
            selected = [];
        }

        await repository.AddCostEntryAsync(entry, ct);
        if (selected is { Count: > 0 })
        {
            await repository.ReplaceRecordAudienceMembersAsync(
                (Guid)entry.FarmId, Domain.RecordPrivacy.RecordKinds.CostEntry, entry.Id, selected, clock.UtcNow, ct);
        }
        // DATA_PRINCIPLE_SPINE sub-phase 04.3b — migrate from AuditEvent.Create
        // (sentinel provenance) to AuditEventFactory.Create with the real
        // X-Device-Id / IP hash / X-App-Version sourced from the endpoint's
        // AuditContextAccessor. SourceAiJobId is lifted from the command (set
        // on the voice-Confirm path; null on true-manual).
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "CostEntry",
                entityId: entry.Id,
                action: "Created",
                actorUserId: command.CreatedByUserId,
                actorRole: command.ActorRole ?? "unknown",
                // DATA_PRINCIPLE_SPINE sub-phase 02.5 (R3 verdict): audit
                // JSON key stays `category` byte-equivalent (do not break
                // existing log readers); the stored value is now the
                // canonical code (e.g. `fertilizer`, `labour_misc`).
                payload: new
                {
                    entry.Id,
                    command.FarmId,
                    command.PlotId,
                    command.CropCycleId,
                    category = command.CategoryId,
                    command.Amount,
                    command.CurrencyCode,
                    command.EntryDate,
                    command.Location,
                    // Additive key. Null here is not a gap in the audit — it is
                    // the record that this caller stated no direction, which is
                    // itself the fact a later reader needs.
                    direction = command.Direction?.ToString(),
                    // pilot lane PERM (P8) — who may see it as it was born, and why when the farm's switch made it private.
                    audience = entry.Audience.ToString(),
                    audienceBy = bornPrivate ? Services.MoneyPrivacy.BornPrivateBy : null,
                },
                farmId: command.FarmId,
                clientCommandId: command.ClientCommandId,
                appVersion: stampedAppVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: command.SourceAiJobId),
            ct);
        await repository.SaveChangesAsync(ct);

        // Analytics (Phase 2 Batch D): emit after the final SaveChangesAsync.
        // OwnerAccountId is null now; Phase 4 backfill resolves it from Farm.
        await analytics.EmitAsync(new AnalyticsEvent(
            EventId: Guid.NewGuid(),
            EventType: AnalyticsEventType.CostEntryAdded,
            OccurredAtUtc: clock.UtcNow,
            ActorUserId: new UserId(command.CreatedByUserId),
            FarmId: farmId,
            OwnerAccountId: null,
            ActorRole: command.ActorRole ?? "operator",
            Trigger: "manual",
            DeviceOccurredAtUtc: null,
            SchemaVersion: "v1",
            PropsJson: System.Text.Json.JsonSerializer.Serialize(new
            {
                costEntryId = entry.Id,
                farmId = command.FarmId,
                plotId = command.PlotId,
                cropCycleId = command.CropCycleId,
                amount = entry.Amount,
                currencyCode = entry.CurrencyCode,
                category = entry.CategoryId,
                dateIncurred = entry.EntryDate,
                hasReceipt = false
            })), ct);

        return Result.Success(new AddCostEntryResultDto(entry.ToDto(), isPotentialDuplicate));
    }
}
