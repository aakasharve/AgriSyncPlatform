using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Application.PipelineBehaviors;
using ShramSafal.Application.UseCases.Attachments.CreateAttachment;
using ShramSafal.Application.UseCases.Attachments.GetAttachmentFile;
using ShramSafal.Application.UseCases.Attachments.GetAttachmentMetadata;
using ShramSafal.Application.UseCases.Attachments.ListAttachmentsForEntity;
using ShramSafal.Application.UseCases.Attachments.UploadAttachment;
using ShramSafal.Application.UseCases.CropCycles.CreateCropCycle;
using ShramSafal.Application.UseCases.AI.CoVeReverify;
using ShramSafal.Application.UseCases.AI.CreateDocumentSession;
using ShramSafal.Application.UseCases.Consent.GetConsent;
using ShramSafal.Application.UseCases.Consent.UpdateConsent;
using ShramSafal.Application.UseCases.Dfes.GetDayUnderstanding;
using ShramSafal.Application.UseCases.Dfes.GetPlotDayUnderstanding;
using ShramSafal.Application.UseCases.Dfes.GetFarmerEngagement;
using ShramSafal.Application.UseCases.Dfes.GetRecentQuestionEvents;
using ShramSafal.Application.UseCases.Dfes.RecordQuestionEvent;
using ShramSafal.Application.UseCases.VoiceDiary.GetVoiceDiaryByRange;
using ShramSafal.Application.UseCases.VoiceDiary.PersistVoiceClipRetained;
using ShramSafal.Application.UseCases.Privacy.IssueTenantDek;
using ShramSafal.Application.UseCases.Privacy.ResolveTenantDek;
using ShramSafal.Application.UseCases.AI.ExtractPattiImage;
using ShramSafal.Application.UseCases.AI.ExtractReceipt;
using ShramSafal.Application.UseCases.AI.GetAiDashboard;
using ShramSafal.Application.UseCases.AI.GetAiJobStatus;
using ShramSafal.Application.UseCases.AI.GetDocumentSession;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.AI.UpdateProviderConfig;
using ShramSafal.Application.UseCases.Export.ExportDailySummary;
using ShramSafal.Application.UseCases.Export.ExportMonthlyCost;
using ShramSafal.Application.UseCases.Export.ExportVerificationReport;
using ShramSafal.Application.UseCases.Farms.CreateFarm;
using ShramSafal.Application.UseCases.Farms.CreatePlot;
using ShramSafal.Application.UseCases.Farms.GetFarmDetails;
using ShramSafal.Application.UseCases.Farms.GetFarmWeather;
using ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary;
using ShramSafal.Application.UseCases.Finance.AddCostEntry;
using ShramSafal.Application.UseCases.Finance.AllocateGlobalExpense;
using ShramSafal.Application.UseCases.Finance.CorrectCostEntry;
using ShramSafal.Application.UseCases.Finance.GetFinanceSummary;
using ShramSafal.Application.UseCases.Finance.GetPlotFinanceSummary;
using ShramSafal.Application.UseCases.Finance.SetPriceConfigVersion;
using ShramSafal.Application.UseCases.Logs.AddLogTask;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.VerifyLog;
using ShramSafal.Application.UseCases.Memberships.ClaimJoin;
using ShramSafal.Application.UseCases.Memberships.JoinByCode;
using ShramSafal.Application.UseCases.Memberships.ExitMembership;
using ShramSafal.Application.UseCases.Memberships.GetMyFarms;
using ShramSafal.Application.UseCases.Memberships.IssueFarmInvite;
using ShramSafal.Application.UseCases.Memberships.RotateFarmInvite;
using ShramSafal.Application.UseCases.Admin.GetOpsHealth;
using ShramSafal.Application.UseCases.Planning.ComputePlannedVsExecutedDelta;
using ShramSafal.Application.UseCases.Planning.OverridePlannedActivity;
using ShramSafal.Application.UseCases.Reports.GetFarmWeekMis;
using ShramSafal.Application.UseCases.Planning.GeneratePlanFromTemplate;
using ShramSafal.Application.UseCases.Planning.GetStagePlan;
using ShramSafal.Application.UseCases.Planning.GetTodaysPlan;
using ShramSafal.Application.UseCases.ReferenceData.GetCropTypes;
using ShramSafal.Application.UseCases.ReferenceData.GetDeviationReasonCodes;
using ShramSafal.Application.UseCases.ReferenceData.GetScheduleTemplates;
using ShramSafal.Application.UseCases.Schedules.AbandonSchedule;
using ShramSafal.Application.UseCases.Schedules.AdoptSchedule;
using ShramSafal.Application.UseCases.Schedules.CompleteSchedule;
using ShramSafal.Application.UseCases.Schedules.MigrateSchedule;
using ShramSafal.Application.UseCases.Planning.GetAttentionBoard;
using ShramSafal.Application.UseCases.Planning.CloneScheduleTemplate;
using ShramSafal.Application.UseCases.Planning.EditScheduleTemplate;
using ShramSafal.Application.UseCases.Planning.PublishScheduleTemplate;
using ShramSafal.Application.UseCases.Planning.GetScheduleLineage;
using ShramSafal.Application.UseCases.Sync.PullSyncChanges;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
using ShramSafal.Application.UseCases.Tests.CreateTestProtocol;
using ShramSafal.Application.UseCases.Tests.GetMissingTestsForFarm;
using ShramSafal.Application.UseCases.Tests.GetTestQueueForCycle;
using ShramSafal.Application.UseCases.Tests.MarkOverdueInstances;
using ShramSafal.Application.UseCases.Tests.RecordTestCollected;
using ShramSafal.Application.UseCases.Tests.RecordTestResult;
using ShramSafal.Application.UseCases.Tests.RecordTestSampleSent;
using ShramSafal.Application.UseCases.Tests.ScheduleTestDueDates;
using ShramSafal.Application.UseCases.Tests.WaiveTestInstance;
using ShramSafal.Application.UseCases.Compliance.EvaluateCompliance;
using ShramSafal.Application.UseCases.Compliance.GetComplianceSignalsForFarm;
using ShramSafal.Application.UseCases.Compliance.AcknowledgeSignal;
using ShramSafal.Application.UseCases.Compliance.ResolveSignal;
using ShramSafal.Application.UseCases.Work.AssignJobCard;
using ShramSafal.Application.UseCases.Work.CancelJobCard;
using ShramSafal.Application.UseCases.Work.CompleteJobCard;
using ShramSafal.Application.UseCases.Work.CreateJobCard;
using ShramSafal.Application.UseCases.Work.GetJobCardsForFarm;
using ShramSafal.Application.UseCases.Work.GetJobCardsForWorker;
using ShramSafal.Application.UseCases.Work.GetWorkerProfile;
using ShramSafal.Application.UseCases.Work.GetWorkerReputation;
using ShramSafal.Application.UseCases.Work.Handlers;
using ShramSafal.Application.UseCases.Work.SettleJobCardPayout;
using ShramSafal.Application.UseCases.Work.StartJobCard;
using ShramSafal.Application.UseCases.Work.VerifyJobCardForPayout;
using ShramSafal.Application.Abstractions.Sync;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Infrastructure;

namespace ShramSafal.Api;

public static class DependencyInjection
{
    public static IServiceCollection AddShramSafalApi(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddShramSafalInfrastructure(configuration);
        services.AddAuthorization(options =>
        {
            // DATA_PRINCIPLE_SPINE Phase 10 sub-phase 10.4 — admin
            // review-queue surface. Reviewer allow-list lives in
            // PiiOptions (bound in AddShramSafalInfrastructure above).
            options.AddPolicy(
                ShramSafal.Api.Authorization.PiiReviewerRequirement.PolicyName,
                policy => policy.Requirements.Add(
                    new ShramSafal.Api.Authorization.PiiReviewerRequirement()));
        });
        services.AddSingleton<
            Microsoft.AspNetCore.Authorization.IAuthorizationHandler,
            ShramSafal.Api.Authorization.PiiReviewerAuthorizationHandler>();
        services.AddScoped<ExportDailySummaryHandler>();
        services.AddScoped<ExportMonthlyCostHandler>();
        services.AddScoped<ExportVerificationReportHandler>();

        services.AddScoped<CreateFarmHandler>();
        services.AddScoped<GetFarmDetailsHandler>();
        services.AddScoped<GetFarmWeatherHandler>();
        services.AddScoped<GetCoordinateWeatherHandler>();
        services.AddScoped<UpdateFarmBoundaryHandler>();
        services.AddScoped<CreatePlotHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupHandler>();
        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plot boundary measured in the field): reached by sync push only.
        services.AddScoped<ShramSafal.Application.UseCases.Farms.SetPlotBoundary.SetPlotBoundaryHandler>();
        services.AddScoped<CreateCropCycleHandler>();
        // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - land preparation: the crop's day 1 told later (sync cropcycle.day_one.set).
        services.AddScoped<ShramSafal.Application.UseCases.CropCycles.SetCropCycleDayOne.SetCropCycleDayOneHandler>();

        // AI Intelligence Plan WP-2c — confirm-time Track-B ledger derivation
        // (parses AiJob.NormalizedResultJson into typed ssf rows inside
        // CreateDailyLogHandler's unit of work). spec: ai-intelligence-plan-2026-06-25
        services.AddScoped<ILedgerDerivationService, LedgerDerivationService>();
        services.AddScoped<IDailyRichnessDerivationService, DailyRichnessDerivationService>();
        services.AddScoped<CreateDailyLogHandler>();
        services.AddScoped<AddLogTaskHandler>();
        // spec: plr-d10 (lane F1) — an edit to what Sathi understood (revise_log_content).
        services.AddScoped<ShramSafal.Application.UseCases.Logs.ReviseLogContent.ReviseLogContentHandler>();
        // spec: plr-d10 (lane OF-S) — move a saved record to another place / day (move_daily_log).
        services.AddScoped<ShramSafal.Application.UseCases.Logs.MoveDailyLog.MoveDailyLogHandler>();
        // spec: plr-d10 lane PRV (founder D-26) — who sees one record (set_record_audience, queued only).
        services.AddScoped<ShramSafal.Application.UseCases.RecordPrivacy.SetRecordAudience.SetRecordAudienceHandler>();
        // spec: plr-d10 lane RATE-1 part A (founder D-72) — each farm's own price and rate list (set_farm_rate + REST).
        services.AddScoped<ShramSafal.Application.UseCases.Finance.SetFarmRate.SetFarmRateHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Finance.GetFarmRates.GetFarmRatesHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Finance.GetFarmRates.GetRateSuggestionsHandler>();
        // spec: plr-d10 lane MU-1 - the owner's kept-work list (GET farms/{farmId}/kept-work; the primary account holder only).
        services.AddScoped<ShramSafal.Application.UseCases.Memberships.KeptWork.GetKeptWorkHandler>();
        services.AddScoped<VerifyLogHandler>();

        // spec: dfes-companion-2026-07-11 (wave-1.5) — BackfillOwnerAttestationsHandler is
        // deliberately NOT registered here. It scans every farm, so it must be composed
        // over the admin cross-tenant context that OwnerAttestationBackfillRunner builds
        // (Infrastructure DI). Resolved from this scope it would receive the tenant-scoped
        // repository, and RLS would hand it zero rows while it reported success.

        services.AddScoped<SetPriceConfigVersionHandler>();
        services.AddScoped<AddCostEntryHandler>();
        services.AddScoped<AllocateGlobalExpenseHandler>();
        services.AddScoped<CorrectCostEntryHandler>();
        // spec: plr-d10 lane BILL-1 (founder D-12) — a bill's मंजूर stamp; one handler for the push and the REST door.
        services.AddScoped<ShramSafal.Application.UseCases.Finance.ApproveCostEntry.ApproveCostEntryHandler>();
        // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT2; founders D-92 / D-95) — his answer about a product (push only).
        services.AddScoped<ShramSafal.Application.UseCases.Inputs.AssertInputIdentity.AssertInputIdentityHandler>();
        // spec: plr-d10 lane CMP-D3 (founder D-68 round 2) - a reason kept on an existing record of work ("का केलं"; push only).
        services.AddScoped<ShramSafal.Application.UseCases.Compare.SetLogPracticeReason.SetLogPracticeReasonHandler>();
        // spec: plr-d10 lane L8c-1 (founder D-24c) - planned work and reminders: the five doors (push; the REST reads are in
        // PlannedWorkEndpoints).
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.CreatePlannedWorkHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.EditPlannedWorkHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.AnswerPlannedWorkHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.CancelPlannedWorkHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.CompletePlannedWorkHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.ReopenPlannedWorkHandler>();
        // spec: r18-build-plan-2026-12-31 (F9) - a saved note read against the open work given to its speaker (CreateDailyLogHandler).
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.HandedTaskFromNote>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.PlannedWorkReads>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.ReminderSettingsHandler>();
        services.AddScoped<GetFinanceSummaryHandler>();
        // lane MU-3 fix 1 (F94) — /finance/plot-summary asked for this and it was never registered (500).
        services.AddScoped<GetPlotFinanceSummaryHandler>();
        services.AddScoped<GetFarmerEngagementHandler>();
        services.AddScoped<GetDayUnderstandingHandler>();
        services.AddScoped<GetPlotDayUnderstandingHandler>(); // lane IT3, Task 2
        services.AddScoped<RecordQuestionEventHandler>();
        services.AddScoped<GetRecentQuestionEventsHandler>();
        // Part 03 B4 — one record's products and what each was for (the product-purpose question's read).
        services.AddScoped<ShramSafal.Application.UseCases.Dfes.GetProductPurposes.GetProductPurposesHandler>();
        // spec: dfes-companion-2026-07-11 (wave-4.2) — first-open Terms + DPDP gate.
        services.AddScoped<ShramSafal.Application.UseCases.Consent.RecordConsentGateAcceptance
            .RecordConsentGateAcceptanceHandler>();
        // spec: 2026-08-25-prod-cutover-waves (B1) — attaches a pre-login acceptance to the
        // account it produced. Ordinary scoped registration: it takes the tenant-scoped
        // repository on purpose, because POST /shramsafal/consent-gate/link runs
        // USER-SCOPED (not admin-elevated) so RLS can vouch for the user id on the row.
        services.AddScoped<ShramSafal.Application.UseCases.Consent.LinkConsentGateToUser
            .LinkConsentGateToUserHandler>();
        services.AddScoped<CreateAttachmentHandler>();
        services.AddScoped<UploadAttachmentHandler>();
        // spec: plr-d10-redesign-real-integration-2026-10-25 — attachment upload under RLS (4 Dec 2026). The upload
        // route resolves the pipeline, so its own gate runs: UploadAttachmentAuthorizer (member of the photo's farm AND the
        // person who created its row). The gate was written (PRV fix pass 1/3) but never registered, so the route asked about
        // farm membership alone.
        services.AddScoped<IValidator<UploadAttachmentCommand>, UploadAttachmentValidator>();
        services.AddScoped<IAuthorizationCheck<UploadAttachmentCommand>, UploadAttachmentAuthorizer>();
        services.AddScoped<IHandler<UploadAttachmentCommand, ShramSafal.Application.Contracts.Dtos.AttachmentDto>>(sp =>
            HandlerPipeline.Build(
                sp.GetRequiredService<UploadAttachmentHandler>(),
                new LoggingBehavior<UploadAttachmentCommand, ShramSafal.Application.Contracts.Dtos.AttachmentDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        LoggingBehavior<UploadAttachmentCommand, ShramSafal.Application.Contracts.Dtos.AttachmentDto>>>()),
                new ValidationBehavior<UploadAttachmentCommand, ShramSafal.Application.Contracts.Dtos.AttachmentDto>(
                    sp.GetServices<IValidator<UploadAttachmentCommand>>()),
                new AuthorizationBehavior<UploadAttachmentCommand, ShramSafal.Application.Contracts.Dtos.AttachmentDto>(
                    sp.GetServices<IAuthorizationCheck<UploadAttachmentCommand>>())));
        services.AddScoped<GetAttachmentMetadataHandler>();
        services.AddScoped<GetAttachmentFileHandler>();
        services.AddScoped<ListAttachmentsForEntityHandler>();

        // spec: plr-d10 lane SCH-ID-S (founder D-146) - the picture of who made a schedule.
        services.AddScoped<ShramSafal.Application.UseCases.Pictures.SetPictureHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Pictures.RemovePictureHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Pictures.GetPictureFileHandler>();

        services.AddScoped<GeneratePlanFromTemplateHandler>();
        services.AddScoped<ComputePlannedVsExecutedDeltaHandler>();
        services.AddScoped<GetTodaysPlanHandler>();
        services.AddScoped<GetStagePlanHandler>();
        services.AddScoped<OverridePlannedActivityHandler>();
        services.AddScoped<AddLocalPlannedActivityHandler>();
        services.AddScoped<RemovePlannedActivityHandler>();

        // T-IGH-03-PIPELINE-ROLLOUT (AddLocalPlannedActivity): caller-shape
        // validation + Mukadam-or-higher farm-membership authorization. The
        // endpoint (POST /planned-activities) resolves the pipeline-wrapped
        // IHandler<AddLocalPlannedActivityCommand> for the canonical
        // InvalidCommand → Forbidden → (body) ordering. There is no
        // PlannedActivityNotFound stage — the use case CREATES a new
        // planned activity rather than loading one. The raw
        // AddLocalPlannedActivityHandler stays registered above so the
        // pipeline factory (and any legacy/direct consumer) can resolve it.
        // The sync-push surface (PushSyncBatchHandler) is a different entry
        // point and is intentionally left untouched in this pass.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<AddLocalPlannedActivityCommand>,
            AddLocalPlannedActivityValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<AddLocalPlannedActivityCommand>,
            AddLocalPlannedActivityAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<AddLocalPlannedActivityCommand>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<AddLocalPlannedActivityHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<AddLocalPlannedActivityCommand>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<AddLocalPlannedActivityCommand>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<AddLocalPlannedActivityCommand>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<AddLocalPlannedActivityCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<AddLocalPlannedActivityCommand>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<AddLocalPlannedActivityCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (RemovePlannedActivity): caller-shape
        // validation + planned-activity-existence + Mukadam-or-higher
        // farm-membership authorization. The endpoint
        // (POST /planned-activities/{id}/remove) resolves the
        // pipeline-wrapped IHandler<RemovePlannedActivityCommand> for the
        // canonical InvalidCommand → PlannedActivityNotFound → Forbidden →
        // (body) ordering. Unlike OverridePlannedActivity the authorizer
        // does NOT short-circuit on an already-soft-removed row — the
        // handler body re-applies SoftRemove regardless, so an IsRemoved
        // gate would change the error shape. The raw
        // RemovePlannedActivityHandler stays registered above so the
        // pipeline factory (and any legacy/direct consumer) can resolve it.
        // The sync-push surface (PushSyncBatchHandler) is a different entry
        // point and is intentionally left untouched in this pass.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<RemovePlannedActivityCommand>,
            RemovePlannedActivityValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<RemovePlannedActivityCommand>,
            RemovePlannedActivityAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<RemovePlannedActivityCommand>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<RemovePlannedActivityHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<RemovePlannedActivityCommand>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<RemovePlannedActivityCommand>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<RemovePlannedActivityCommand>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<RemovePlannedActivityCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<RemovePlannedActivityCommand>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<RemovePlannedActivityCommand>>())));

        services.AddScoped<GetScheduleTemplatesHandler>();
        // spec: plr-d10 lane SCH-GATE-a - the planning gate and the stage plan (read by the pull and the stage-plan route only, D-83 = 1).
        services.AddScoped<ShramSafal.Application.Services.ScheduleRequirement>();
        // slice 12: the stage questions' sources come from the task the plot follows or owns (the embedded schedule is the fallback only).
        services.AddScoped<ShramSafal.Application.Ports.External.ITaskQuestionSources, ShramSafal.Application.Services.TaskQuestionSourceResolver>();
        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 1) - the farm-scoped schedule_mechanism switch: the pull tells the phone
        // which farms it is on for, the push refuses the reserved new mutation names for a farm it is off for.
        services.AddScoped<ShramSafal.Application.Services.ScheduleMechanismSwitch>();
        services.AddScoped<ShramSafal.Application.Services.ScheduleStagePlan>();
        // spec: facts-card-input-truth-2026-11-19 (lane FACTS) - what the server works out about each used product, and its rebuild.
        services.AddScoped<ShramSafal.Application.Services.IInputUseDerivation, ShramSafal.Application.Services.InputUseDerivation>();
        services.AddScoped<ShramSafal.Application.Services.IPlotSeasonReader, ShramSafal.Application.Services.PlotSeasonReader>();
        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; D-205) - each plot's own context of a record over several plots.
        services.AddScoped<ShramSafal.Application.Services.IPlotSeasonsByDate, ShramSafal.Application.Services.PlotSeasonReader>();
        services.AddScoped<ShramSafal.Application.Services.IPlotEntryDerivation, ShramSafal.Application.Services.PlotEntryDerivation>();
        // spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec, R007) - one per request; the tenant transaction middleware reads it.
        services.AddScoped<AgriSync.BuildingBlocks.Persistence.CommitDespiteAbort>();
        services.AddScoped<ShramSafal.Application.UseCases.Inputs.InputUseLedger.GetInputUseLedgerHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Inputs.InputUseLedger.RebuildInputUseHandler>();
        services.AddScoped<ShramSafal.Application.Services.FarmCompareService>();
        // spec: plr-d10 lane SCH-ADV - what each followed schedule asks for one work in the stage (a read of schedules only).
        services.AddScoped<ShramSafal.Application.Services.ScheduleAdvice>();
        services.AddScoped<CloneScheduleTemplateHandler>();
        // spec: plr-d10 lane SCH-OWN - "start blank": the farm's own schedule, made empty (REST door and sync push alike).
        services.AddScoped<ShramSafal.Application.UseCases.Planning.CreateOwnSchedule.CreateOwnScheduleHandler>();
        services.AddScoped<EditScheduleTemplateHandler>();
        services.AddScoped<PublishScheduleTemplateHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.CheckSchedule.ImportScheduleTemplateHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.CheckSchedule.RecordScheduleCheckHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.CheckSchedule.GetSchedulesWaitingForCheckHandler>();
        // spec: plr-d10 schedule slice 7 - reference schedules in format 2: import, the checker's view, and the task format for a phone that declares it.
        services.AddScoped<ShramSafal.Application.UseCases.Planning.CheckSchedule.ImportReferenceScheduleHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.CheckSchedule.GetScheduleCheckViewHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.ReferenceData.GetScheduleTemplates.GetScheduleTaskFormatHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.ReferenceData.GetScheduleTemplates.GetScheduleDayCardsHandler>();
        // spec: plr-d10 schedule slice 13 - who follows a schedule: counts only, hidden under five farmers.
        services.AddScoped<ShramSafal.Application.UseCases.Schedules.GetScheduleTotals.GetScheduleTotalsHandler>();
        services.AddScoped<GetScheduleLineageHandler>();
        services.AddScoped<GetAttentionBoardHandler>();
        // spec: plr-d10 lane ATT-W (R29) - the steps a followed schedule asks, for the board; and "पुढे ठरवा" on one of them.
        services.AddScoped<ShramSafal.Application.Services.ScheduleBoardSteps>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.MoveScheduleStep.MoveScheduleStepHandler>();
        // spec: plr-d10 schedule slice 3 - a farmer's own schedule built one work at a time, and "हेच मुख्य करा".
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnSchedule.OwnScheduleMainSwitch>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnSchedule.SaveOwnScheduleItemHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnSchedule.RemoveOwnScheduleItemHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnSchedule.MakeOwnScheduleMainHandler>();
        // spec: plr-d10 schedule slice 5 - own schedule feeds नियोजन: plan one own work (ownschedule.item.plan), an answer about a sign (schedule.task_event).
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.ScheduleFeed>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.PlanFromOwnScheduleHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.PlannedWork.RecordScheduleTaskEventHandler>();
        // spec: plr-d10 schedule slice 9 - one tap takes a work of a followed schedule into the own schedule, origin kept (schedule.take_task).
        services.AddScoped<ShramSafal.Application.UseCases.Planning.TakeScheduleTask.TakeScheduleTaskHandler>();
        // spec: plr-d10 schedule slice 11 - season end: the own schedule becomes next season's, asked once (ownschedule.carry_forward).
        services.AddScoped<ShramSafal.Application.UseCases.Planning.CarryForward.CarryForwardHandler>();
        // spec: plr-d10 schedule slice 12b - the schedule owner's voice: staff send and list messages (REST), a follower hears, decides and answers (push), and fetches a clip.
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnerVoice.SendOwnerMessageHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnerVoice.ListOwnerMessagesHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnerVoice.GetOwnerClipHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnerVoice.OwnerMessageHeardHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnerVoice.OwnerMessageDecideHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Planning.OwnerVoice.OwnerMessageAnswerHandler>();
        // spec: plr-d10 repair D-9 (founder 27 Nov) - a farm's setup on the server, per farm: the six farmsetup.* doors.
        services.AddScoped<ShramSafal.Application.UseCases.Farms.FarmSetup.SaveWaterSourceHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Farms.FarmSetup.RemoveWaterSourceHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Farms.FarmSetup.SetPowerTimesHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Farms.FarmSetup.SaveMachineHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Farms.FarmSetup.RemoveMachineHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Farms.FarmSetup.SetPlotWaterHandler>();
        // spec: plr-d10 repair D-177 (founder 27 Nov, B1.4) - the farm's own-bill switch (farm.own_bill_approval.set).
        services.AddScoped<ShramSafal.Application.UseCases.Farms.SetOwnBillApproval.SetOwnBillApprovalHandler>();
        // spec: plr-d10 pilot lane PERM (founder 27 Nov follow-up 2) - the farm's money-private switch (farm.money_private.set), the registrant's alone.
        services.AddScoped<ShramSafal.Application.UseCases.Farms.SetMoneyPrivate.SetMoneyPrivateHandler>();
        // spec: plr-d10 (test app register G15) - the farm's "ask for the product packet photo every time" switch.
        services.AddScoped<ShramSafal.Application.UseCases.Farms.SetAskPacketPhoto.SetAskPacketPhotoHandler>();
        // spec: plr-d10 pilot lane A3 - the owner's stated farm area (REST: PUT and GET /farms/{farmId}/stated-area).
        services.AddScoped<ShramSafal.Application.UseCases.Farms.StatedArea.SetFarmStatedAreaHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Farms.StatedArea.GetFarmStatedAreaHandler>();
        // spec: farmer-experiments-fis-2026-11-30 (Task S3) - शेतीतील प्रयोग: the nine experiment.* doors (the store and the reading guard come from
        // Infrastructure/Experiments/FisRegistrations; until the guard is registered a reading keeps no measurement: fail closed).
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.CreateExperimentHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.SaveExperimentAnswerHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.ConfirmExperimentHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.UpdateExperimentPlanHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.AddExperimentObjectiveHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.AddExperimentObservationHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.StructureExperimentObservationHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.ReviewExperimentObservationHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Experiments.CloseExperimentHandler>();
        services.AddScoped<GetCropTypesHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.ReferenceData.GetInputLibrary.GetInputLibraryHandler>();
        services.AddScoped<GetDeviationReasonCodesHandler>();

        services.AddScoped<ParseVoiceInputHandler>();
        services.AddScoped<CoVeReverifyHandler>();
        // DATA_PRINCIPLE_SPINE Phase 10 sub-phase 10.4 — PII review handler.
        services.AddScoped<ShramSafal.Application.UseCases.Privacy.PiiReview.ReviewPiiQueueEntryHandler>();
        // DATA_PRINCIPLE_SPINE 05.2 — KMS-backed tenant DEK use cases.
        // Handlers depend on AgriSync.BuildingBlocks.Security.ITenantDekService
        // (registered in AgriSync.Bootstrapper/Program.cs alongside the AWS
        // KMS client + TenantDekOptions binding).
        services.AddScoped<IssueTenantDekHandler>();
        services.AddScoped<ResolveTenantDekHandler>();

        // DATA_PRINCIPLE_SPINE 06.2 — consent state read + update handlers.
        // The UpdateConsent handler depends on TimeProvider (registered by
        // AddBuildingBlocks in Program.cs); both depend on the
        // IShramSafalRepository methods added in 06.1.
        services.AddScoped<GetConsentHandler>();
        services.AddScoped<UpdateConsentHandler>();

        // plr-d10 I25 (founder D-36) — the optional improvement permission: its own read /
        // set handlers. The store and the fail-closed gate are registered by
        // AddShramSafalInfrastructure.
        services.AddScoped<ShramSafal.Application.UseCases.Consent.ImprovementPermission.GetImprovementPermissionHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Consent.ImprovementPermission.SetImprovementPermissionHandler>();

        // Voice Diary ship (voice-diary-e2e-2026-05-17 §B.9, §B.10) —
        // retained-tier persist + range query. PersistHandler depends on
        // IConsentEnforcer (registered in Bootstrapper alongside the S3
        // adapter rebind); range query depends only on IRetainedBlobStore.
        services.AddScoped<PersistVoiceClipRetainedHandler>();
        services.AddScoped<GetVoiceDiaryByRangeHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.VoiceDiary.GetVoiceDiaryById.GetVoiceDiaryByIdHandler>();
        // spec: plr-d10 (I27; founder D-31) — the original voice of ONE record, for a person
        // allowed to review it. Reads the archive through the same IRetainedBlobStore.
        services.AddScoped<ShramSafal.Application.UseCases.Logs.GetLogOriginalVoice.GetLogOriginalVoiceHandler>();

        // DATA_PRINCIPLE_SPINE 08.2 / 08.3 / 08.5 — DPDP rights surface
        // handlers. All three depend on TimeProvider + IShramSafalRepository.
        services.AddScoped<ShramSafal.Application.UseCases.Privacy.RequestErasure.RequestErasureHandler>();
        // spec: plr-d10 lane F99 fix pass 1, item 11 (founder D-71) — the cancel and the person's own list.
        services.AddScoped<ShramSafal.Application.UseCases.Privacy.CancelErasure.CancelErasureHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Privacy.GetErasureRequests.GetMyErasureRequestsHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Privacy.RequestExport.RequestExportHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Privacy.ReportBreach.ReportBreachHandler>();
        services.AddScoped<ExtractReceiptHandler>();
        services.AddScoped<ExtractPattiImageHandler>();
        services.AddScoped<CreateDocumentSessionHandler>();
        services.AddScoped<GetDocumentSessionHandler>();
        services.AddScoped<GetAiJobStatusHandler>();
        services.AddScoped<UpdateProviderConfigHandler>();
        services.AddScoped<GetAiDashboardHandler>();

        services.AddScoped<PushSyncBatchHandler>();
        services.AddScoped<PullSyncChangesHandler>();

        // Sub-plan 05 Task 2a (T-IGH-05-FAIL-PUSHES-WIRING): production default —
        // never forces push failures. The Bootstrapper re-registers an adapter over
        // E2eFailPushesToggle when ALLOW_E2E_SEED=true (that registration must land
        // AFTER this one in DI ordering so it wins via Replace).
        services.AddSingleton<IE2eFailPushesProbe>(NoOpFailPushesProbe.Instance);

        // Phase 4 — QR invitation + join
        services.AddScoped<IssueFarmInviteHandler>();
        services.AddScoped<RotateFarmInviteHandler>();
        services.AddScoped<ClaimJoinHandler>();
        services.AddScoped<GetMyFarmsHandler>();

        // Sub-plan 03 Task 8 — IssueFarmInvite is the POC handler wired
        // through the explicit HandlerPipeline. Validator + Authorizer +
        // LoggingBehavior run as decorators around the raw handler. The
        // endpoint resolves IHandler<IssueFarmInviteCommand, IssueFarmInviteResult>
        // and gets all three layers without HTTP-level glue.
        //
        // T-IGH-03-PIPELINE-ROLLOUT extends this pattern to additional
        // membership/auth-shaped handlers (RotateFarmInvite below).
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<IssueFarmInviteCommand>,
            IssueFarmInviteValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<IssueFarmInviteCommand>,
            IssueFarmInviteAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<IssueFarmInviteCommand, IssueFarmInviteResult>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<IssueFarmInviteHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<IssueFarmInviteCommand, IssueFarmInviteResult>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<IssueFarmInviteCommand, IssueFarmInviteResult>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<IssueFarmInviteCommand, IssueFarmInviteResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<IssueFarmInviteCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<IssueFarmInviteCommand, IssueFarmInviteResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<IssueFarmInviteCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (RotateFarmInvite): same shape as
        // IssueFarmInvite — owner-only ownership check + non-empty IDs
        // validation. The endpoint resolves the pipeline-wrapped handler;
        // the raw RotateFarmInviteHandler stays registered above so any
        // legacy/direct consumer keeps working.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<RotateFarmInviteCommand>,
            RotateFarmInviteValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<RotateFarmInviteCommand>,
            RotateFarmInviteAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<RotateFarmInviteCommand, RotateFarmInviteResult>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<RotateFarmInviteHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<RotateFarmInviteCommand, RotateFarmInviteResult>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<RotateFarmInviteCommand, RotateFarmInviteResult>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<RotateFarmInviteCommand, RotateFarmInviteResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<RotateFarmInviteCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<RotateFarmInviteCommand, RotateFarmInviteResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<RotateFarmInviteCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (ClaimJoin): validation-only pipeline
        // — the token IS the authorization artifact for the worker-side
        // claim, so no IAuthorizationCheck<ClaimJoinCommand> is wired.
        // The AuthorizationBehavior still runs as a no-op decorator
        // (zero registered checks ⇒ pass-through) for consistency with
        // the other rolled-out handlers; if a future task adds a
        // ClaimJoinAuthorizer, only the registration line needs to land.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<ClaimJoinCommand>,
            ClaimJoinValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<ClaimJoinCommand, ClaimJoinResult>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<ClaimJoinHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<ClaimJoinCommand, ClaimJoinResult>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<ClaimJoinCommand, ClaimJoinResult>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<ClaimJoinCommand, ClaimJoinResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<ClaimJoinCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<ClaimJoinCommand, ClaimJoinResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<ClaimJoinCommand>>())));

        // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — typed farm-code join REQUEST. Same
        // validation-only shape as ClaimJoin: the caller is not a member yet, so there is no
        // ownership to authorize; the code finds the farm and the result is only ever a
        // PendingApproval seat the owner must approve.
        services.AddScoped<JoinByCodeHandler>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<JoinByCodeCommand>,
            JoinByCodeValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<JoinByCodeCommand, JoinByCodeResult>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<JoinByCodeHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<JoinByCodeCommand, JoinByCodeResult>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<JoinByCodeCommand, JoinByCodeResult>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<JoinByCodeCommand, JoinByCodeResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<JoinByCodeCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<JoinByCodeCommand, JoinByCodeResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<JoinByCodeCommand>>())));

        // ── LABOUR_PHASE2 Phase 5 (founder decision O-4) — labour-capability
        // grant / revoke + the roster read that lets the switch render truth.
        //
        // Same pipeline shape as IssueFarmInvite / RotateFarmInvite above, and
        // for the same two reasons: the AuthorizationBehavior's EnsureIsOwner is
        // both the owner-only gate AND what publishes the (farmId,
        // ownerAccountId) tenant claim these routes are scoped by. There is no
        // IValidator<> for either — shape validation lives in the handlers
        // (empty ids -> InvalidCommand) exactly as it does for the labour
        // handlers, and the ValidationBehavior is a pass-through with zero
        // registered validators.
        //
        // NO IEntitlementPolicy. Deciding who on your own farm may correct a
        // headcount is access control, not a paid feature; wiring the billing
        // gate here would make labour management subscription-dependent, which
        // the founder has ruled out twice. These handlers must NOT be added to
        // EntitlementGateTests.GatedHandlerTypeNames.
        services.AddScoped<ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionHandler>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionCommand>,
            ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionCommand,
            ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<
                    ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionCommand,
                    ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionCommand,
                            ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionCommand,
                    ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Memberships.SetLabourPermission.SetLabourPermissionCommand>>())));

        services.AddScoped<ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsHandler>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsQuery>,
            ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsQuery,
            IReadOnlyList<ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<
                    ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsQuery,
                    IReadOnlyList<ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsQuery,
                            IReadOnlyList<ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsQuery,
                    IReadOnlyList<ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Memberships.GetLabourPermissions.GetLabourPermissionsQuery>>())));

        // spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — the owner's membership decisions
        // (approve / decline / suspend / restore / remove / set access). Same pipeline shape as the
        // labour grant above, for the same reasons (EnsureIsOwner = gate + tenant claim), and the
        // same NO-IEntitlementPolicy ruling: who is on your own farm is not a paid feature.
        services.AddScoped<ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipHandler>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipCommand>,
            ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipCommand,
            ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<
                    ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipCommand,
                    ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipCommand,
                            ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipCommand,
                    ShramSafal.Application.Contracts.Dtos.LabourPermissionDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Memberships.ManageMembership.ManageMembershipCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (AddCostEntry): caller-shape
        // validation (incl. labour-payout routing rule) +
        // farm-existence + farm-membership authorization. The endpoint
        // (POST /finance/cost-entry) gets the canonical
        // InvalidCommand → UseSettleJobCardForLabourPayout →
        // FarmNotFound → Forbidden ordering through the pipeline.
        // PushSyncBatchHandler intentionally still resolves the RAW
        // AddCostEntryHandler in this rollout pass — sync has its own
        // pre-flight membership check; migrating without adding sync
        // integration tests for empty IDs / missing farm / non-member
        // is held per the "only-with-tests" guardrail.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand>,
            ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand>,
            ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand,
            ShramSafal.Application.Contracts.Dtos.AddCostEntryResultDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<AddCostEntryHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand,
                    ShramSafal.Application.Contracts.Dtos.AddCostEntryResultDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand,
                            ShramSafal.Application.Contracts.Dtos.AddCostEntryResultDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand,
                    ShramSafal.Application.Contracts.Dtos.AddCostEntryResultDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand,
                    ShramSafal.Application.Contracts.Dtos.AddCostEntryResultDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Finance.AddCostEntry.AddCostEntryCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (CreateDailyLog): caller-shape
        // validation + farm-existence + farm-membership authorization.
        // The endpoint (POST /logs) gets the canonical
        // InvalidCommand → FarmNotFound → Forbidden ordering through
        // the pipeline. PushSyncBatchHandler intentionally still
        // resolves the RAW CreateDailyLogHandler in this rollout pass
        // — its HandleCreateDailyLogAsync runs a pre-flight membership
        // check before invoking the body, and migrating sync without
        // adding sync integration tests for empty IDs / missing farm /
        // non-member would only document a sync-pipeline interaction
        // that lacks coverage. Tracked as a follow-up under
        // PIPELINE-ROLLOUT.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand>,
            ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand>,
            ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand,
            ShramSafal.Application.Contracts.Dtos.DailyLogDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<CreateDailyLogHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand,
                            ShramSafal.Application.Contracts.Dtos.DailyLogDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Logs.CreateDailyLog.CreateDailyLogCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (AddLogTask): caller-shape validation
        // + log-lookup-plus-membership authorization. The endpoint
        // (/logs/{id}/tasks) gets the canonical InvalidCommand →
        // DailyLogNotFound → Forbidden ordering through the pipeline.
        // PushSyncBatchHandler also resolves the pipeline-wrapped handler,
        // but its HandleAddLogTaskAsync pre-flight check still runs
        // GetDailyLogByIdAsync + IsUserMemberOfFarmAsync BEFORE the
        // pipeline (pre-rollout behaviour, intentionally preserved here),
        // so on the sync path an empty DailyLogId surfaces as
        // DailyLogNotFound rather than the pipeline's InvalidCommand.
        // The pipeline's incremental contribution on sync is caller-
        // shape validation (blank ActivityType / explicit-empty LogTaskId)
        // for commands where the log exists and the caller is a member.
        // The authorizer takes IShramSafalRepository directly (no
        // IAuthorizationEnforcer method exactly matches "any member of
        // the log's farm"; adding one would cascade to ~5 test stubs
        // and is deferred).
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand>,
            ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand>,
            ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand,
            ShramSafal.Application.Contracts.Dtos.DailyLogDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<AddLogTaskHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand,
                            ShramSafal.Application.Contracts.Dtos.DailyLogDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Logs.AddLogTask.AddLogTaskCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (VerifyLog): caller-shape validation
        // + role-tier authorization. The endpoint AND the sync-batch
        // caller (PushSyncBatchHandler) both resolve the pipeline-wrapped
        // handler so the strict EnsureCanVerify owner-tier check runs on
        // every entry path. The raw VerifyLogHandler stays registered
        // above for legacy/test direct construction; those callers fall
        // back to the body's defense-in-depth membership check.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand>,
            ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand>,
            ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand,
            ShramSafal.Application.Contracts.Dtos.DailyLogDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<VerifyLogHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand,
                            ShramSafal.Application.Contracts.Dtos.DailyLogDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand,
                    ShramSafal.Application.Contracts.Dtos.DailyLogDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Logs.VerifyLog.VerifyLogCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (CreatePlot): caller-shape validation
        // + farm-existence + owner-tier authorization. Endpoint
        // (POST /farms/{id}/plots) gets canonical
        // InvalidCommand → FarmNotFound → Forbidden ordering.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand>,
            ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand>,
            ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand,
            ShramSafal.Application.Contracts.Dtos.PlotDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<CreatePlotHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand,
                    ShramSafal.Application.Contracts.Dtos.PlotDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand,
                            ShramSafal.Application.Contracts.Dtos.PlotDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand,
                    ShramSafal.Application.Contracts.Dtos.PlotDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand,
                    ShramSafal.Application.Contracts.Dtos.PlotDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Farms.CreatePlot.CreatePlotCommand>>())));

        // spec: plr-d10 lane GRP-1a (SetPlotGroup): caller-shape validation
        // + farm-existence + edit-farm-setup authority, exactly CreatePlot's
        // gate. Endpoint (PATCH /farms/{farmId}/plots/{plotId}) gets the
        // canonical InvalidCommand → FarmNotFound → Forbidden ordering.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand>,
            ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand>,
            ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand,
            ShramSafal.Application.Contracts.Dtos.PlotDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand,
                    ShramSafal.Application.Contracts.Dtos.PlotDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand,
                            ShramSafal.Application.Contracts.Dtos.PlotDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand,
                    ShramSafal.Application.Contracts.Dtos.PlotDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand,
                    ShramSafal.Application.Contracts.Dtos.PlotDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Farms.SetPlotGroup.SetPlotGroupCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (CreateCropCycle): caller-shape +
        // farm-existence + plot-existence-on-farm + farm-membership.
        // Endpoint (POST /cropcycles) gets canonical
        // InvalidCommand → FarmNotFound → PlotNotFound → Forbidden.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand>,
            ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand>,
            ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand,
            ShramSafal.Application.Contracts.Dtos.CropCycleDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<CreateCropCycleHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand,
                    ShramSafal.Application.Contracts.Dtos.CropCycleDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand,
                            ShramSafal.Application.Contracts.Dtos.CropCycleDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand,
                    ShramSafal.Application.Contracts.Dtos.CropCycleDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand,
                    ShramSafal.Application.Contracts.Dtos.CropCycleDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.CropCycles.CreateCropCycle.CreateCropCycleCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (UpdateFarmBoundary): caller-shape +
        // payload-shape (GeoJSON) validation + farm-existence + owner.
        // Endpoint (PUT /farms/{id}/boundary) gets canonical
        // InvalidCommand → FarmNotFound → Forbidden ordering.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand>,
            ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand>,
            ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand,
            ShramSafal.Application.Contracts.Dtos.FarmDto>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<UpdateFarmBoundaryHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand,
                    ShramSafal.Application.Contracts.Dtos.FarmDto>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand,
                            ShramSafal.Application.Contracts.Dtos.FarmDto>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand,
                    ShramSafal.Application.Contracts.Dtos.FarmDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand,
                    ShramSafal.Application.Contracts.Dtos.FarmDto>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Farms.UpdateFarmBoundary.UpdateFarmBoundaryCommand>>())));

        // Phase 6 — self-exit
        services.AddScoped<ExitMembershipHandler>();

        // Phase 6 MIS — owner farm-week report
        services.AddScoped<GetFarmWeekMisHandler>();

        // Admin ops — real-time operational health dashboard + Phase 2 paginated endpoints
        services.AddScoped<GetOpsHealthHandler>();
        // spec: company-mis-real-numbers-2026-11-15 (plan CR-2e, Task 5, C29) — alert check R10 on its own route.
        // Needs ICompanyMisReader and CompanyMisExclusions (Infrastructure) and TimeProvider.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetOpsHealth.GetVoiceCheckHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetOpsErrors.GetOpsErrorsHandler>();
        // spec: control-room-app-versions-2026-11-12 (ADR 0028) — who uses which app version. Takes TimeProvider,
        // which AddBuildingBlocks and the Bootstrapper both register.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetAppVersions.GetAppVersionsHandler>();
        // spec: control-room-go-live-must-haves-2026-11-10 (plan CR-1a Task R1) — reads back what the failure
        // recording captured. Takes TimeProvider, like the handler above.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetOpsRecorded.GetOpsRecordedHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetOpsVoice.GetOpsVoiceHandler>();

        // SARVAM_PRIMARY_VOICE_PIPELINE Task 3.1 + 3.2 — admin AI
        // observability handlers reading the two Phase 3 Slice E
        // views (provider health 24h + monthly spend rollup).
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetAiProviderHealth24h.GetAiProviderHealth24hHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetAiSpendMonthly.GetAiSpendMonthlyHandler>();

        // Admin MIS — Phase 3+ (WVFD, Farms, Users)
        // spec: company-mis-real-numbers-2026-11-15 (plan CR-2e, Task 6, C32) — confirmed farm-days counted live.
        // Needs IConfirmedFarmDaysReader and CompanyMisExclusions (Infrastructure) and TimeProvider.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetWvfdHistory.GetWvfdHistoryHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetFarmsList.GetFarmsListHandler>();
        // spec: company-mis-real-numbers-2026-11-15 (plan CR-2e, Task 1) — farm names and owner phones by id.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetFarmContacts.GetFarmContactsHandler>();
        // spec: trusted-control-room-2026-11-20 (plan CR-3, Task A5) — People and access (founder only). The directory
        // (IControlRoomPhoneDirectory) is registered by the host, which alone sees the User module.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.ControlRoomPeople.ListPeopleHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.ControlRoomPeople.AddPersonHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.ControlRoomPeople.ChangePersonHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.ControlRoomPeople.RemovePersonHandler>();
        // CR-3 fix wave S-A4: the host registers the real console-session adapter (it alone sees the User module); this
        // fallback only makes a host that forgot it fail a removal loudly instead of leaving sessions open.
        Microsoft.Extensions.DependencyInjection.Extensions.ServiceCollectionDescriptorExtensions.TryAddScoped<
            ShramSafal.Application.Ports.IControlRoomDoorSessions,
            ShramSafal.Application.Ports.ControlRoomDoorSessionsNotWired>(services);
        services.AddScoped<ShramSafal.Application.UseCases.Admin.ControlRoomPeople.KeepPersonHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.ControlRoomPeople.GetHistoryHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.ControlRoomPeople.GetTrustReportHandler>();
        // spec: trusted-control-room-2026-11-20 (plan CR-3, Task A6) — the console door's decision and its History rows.
        // Its two routes, the code queue and the background sender are the host's: they call the User handlers.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.ControlRoomDoor.ControlRoomDoor>();
        // spec: company-mis-real-numbers-2026-11-15 (plan CR-2e, Task 4) — silent farms counted live. Needs
        // ICompanyMisReader, CompanyMisExclusions, ISubscriptionReader and the scoped DbContext (Infrastructure),
        // IAdminMisRepository (below) and TimeProvider.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetSilentChurn.GetSilentChurnHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetSuffering.GetSufferingHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetUsersList.GetUsersListHandler>();
        // spec: company-mis-real-numbers-2026-11-15 (plan CR-2a) — company MIS, platform owners only.
        // Needs ICompanyMisReader and CompanyMisExclusions, registered with the reader (plan Task 3),
        // and TimeProvider.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetCompanyMis.GetCompanyMisHandler>();
        // spec: trusted-control-room-2026-11-20 (pilot measurement plan 2026-12-10, T1) — the pilot farms, for the Pilot
        // Overview (T9) to call after its own gates. Needs IPilotRowsReader and PilotExclusions (Infrastructure).
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetPilotOverview.GetPilotCohortHandler>();
        // spec: trusted-control-room-2026-11-20 (pilot plan v2, T10) - the Pilot Overview, composed from T1-T9, T15 and T21.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetPilotOverview.GetPilotOverviewHandler>();
        // spec: trusted-control-room-2026-11-20 (pilot plan v2, T16, T11) - the pilot block of the farm research page.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetPilotOverview.GetPilotFarmHandler>();
        // spec: trusted-control-room-2026-11-20 (pilot plan v2, T3) - the team's research events (append-only).
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotResearchEventHandler>();
        // The privacy exception (final audit 3): the founder's audited redaction of an event's words.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.RedactPilotResearchEventHandler>();
        // spec: trusted-control-room-2026-11-20 (pilot plan v2, T15) - take, close or drop a Today item (append-only).
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotActionHandler>();
        // spec: trusted-control-room-2026-11-20 (pilot plan v2, T13) - one monthly pilot cost (append-only; a correction is a new row).
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotMonthlyCostHandler>();
        // spec: trusted-control-room-2026-11-20 (pilot plan v2, T17) - one farm starting profile (append-only; a correction is a new row).
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotFarmProfileHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotVoiceCheckHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotChangeHandler>();
        // spec: trusted-control-room-2026-11-20 (pilot plan v2, T14) - the Team records page's read lists and the team people (reads only).
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.GetPilotTeamRecordsHandler>();
        // Decision A of 15 Dec: the pilot farms for the Team records farm pickers, ids only, through GetPilotCohortHandler.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.PilotTeamRecords.GetPilotTeamFarmsHandler>();
        services.AddScoped<ShramSafal.Application.Ports.IAdminMisRepository,
            ShramSafal.Infrastructure.Persistence.Repositories.AdminMisRepository>();

        // DWC v2 §3.6 — Daily Work Closure farmer-health (Mode A drilldown +
        // Mode B cohort). Endpoints in AgriSync.Bootstrapper.AdminFarmerHealthEndpoints
        // resolve these directly; ports + emitter wired via AddShramSafalInfrastructure.
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetFarmerHealth.GetFarmerHealthHandler>();
        services.AddScoped<ShramSafal.Application.UseCases.Admin.GetCohortPatterns.GetCohortPatternsHandler>();

        // Phase 3 MIS — schedule compliance evaluator
        services.AddScoped<IScheduleComplianceService, ScheduleComplianceService>();
        services.AddScoped<AdoptScheduleHandler>();
        services.AddScoped<MigrateScheduleHandler>();
        services.AddScoped<AbandonScheduleHandler>();
        services.AddScoped<CompleteScheduleHandler>();

        // CEI Phase 2 §4.5 — test-stack handlers (HTTP + sync surfaces)
        services.AddScoped<CreateTestProtocolHandler>();
        services.AddScoped<ScheduleTestDueDatesHandler>();
        services.AddScoped<RecordTestCollectedHandler>();
        // spec: plr-d10 (test app register G21; founder D-20) - "sample sent".
        services.AddScoped<RecordTestSampleSentHandler>();
        services.AddScoped<RecordTestResultHandler>();
        services.AddScoped<WaiveTestInstanceHandler>();
        services.AddScoped<GetTestQueueForCycleHandler>();
        services.AddScoped<GetMissingTestsForFarmHandler>();
        services.AddScoped<MarkOverdueInstancesHandler>();
        services.AddScoped<IHandler<WaiveTestInstanceCommand>>(sp =>
            HandlerPipeline.Build(
                sp.GetRequiredService<WaiveTestInstanceHandler>(),
                new LoggingBehavior<WaiveTestInstanceCommand>(
                    sp.GetRequiredService<ILogger<LoggingBehavior<WaiveTestInstanceCommand>>>())));
        services.AddScoped<IHandler<MarkOverdueInstancesCommand, int>>(sp =>
            HandlerPipeline.Build(
                sp.GetRequiredService<MarkOverdueInstancesHandler>(),
                new LoggingBehavior<MarkOverdueInstancesCommand, int>(
                    sp.GetRequiredService<ILogger<LoggingBehavior<MarkOverdueInstancesCommand, int>>>())));

        // CEI Phase 3 §4.6 — compliance signal handlers
        services.AddScoped<EvaluateComplianceHandler>();
        services.AddScoped<GetComplianceSignalsForFarmHandler>();
        services.AddScoped<AcknowledgeSignalHandler>();
        services.AddScoped<ResolveSignalHandler>();
        services.AddScoped<IHandler<EvaluateComplianceCommand, EvaluateComplianceResult>>(sp =>
            HandlerPipeline.Build(
                sp.GetRequiredService<EvaluateComplianceHandler>(),
                new LoggingBehavior<EvaluateComplianceCommand, EvaluateComplianceResult>(
                    sp.GetRequiredService<ILogger<LoggingBehavior<EvaluateComplianceCommand, EvaluateComplianceResult>>>())));
        services.AddScoped<IHandler<AcknowledgeSignalCommand>>(sp =>
            HandlerPipeline.Build(
                sp.GetRequiredService<AcknowledgeSignalHandler>(),
                new LoggingBehavior<AcknowledgeSignalCommand>(
                    sp.GetRequiredService<ILogger<LoggingBehavior<AcknowledgeSignalCommand>>>())));
        services.AddScoped<IHandler<ResolveSignalCommand>>(sp =>
            HandlerPipeline.Build(
                sp.GetRequiredService<ResolveSignalHandler>(),
                new LoggingBehavior<ResolveSignalCommand>(
                    sp.GetRequiredService<ILogger<LoggingBehavior<ResolveSignalCommand>>>())));

        // CEI Phase 4 §4.8 — Work Trust Ledger handlers
        services.AddScoped<CreateJobCardHandler>();
        services.AddScoped<AssignJobCardHandler>();
        services.AddScoped<StartJobCardHandler>();
        services.AddScoped<CompleteJobCardHandler>();
        services.AddScoped<VerifyJobCardForPayoutHandler>();
        services.AddScoped<SettleJobCardPayoutHandler>();
        services.AddScoped<CancelJobCardHandler>();
        services.AddScoped<GetJobCardsForFarmHandler>();
        services.AddScoped<GetJobCardsForWorkerHandler>();
        services.AddScoped<GetWorkerProfileHandler>();
        // spec: dfes-companion-2026-07-11 (wave-4.4) — tiers 2 + 3, the only worker read
        // designed to leave the farm that recorded the work.
        services.AddScoped<GetWorkerReputationHandler>();
        services.AddScoped<OnLogVerifiedAutoVerifyJobCard>();

        // Task 1.3 (spec: 2026-07-13-labour-attendance-approval-design) —
        // GetLabourDataHandler is a plain self-authorizing read (the caller-
        // farm-scope gate lives in the endpoint via ICallerFarmTenantScope,
        // and the handler itself re-checks membership as defense-in-depth).
        // No IAuthorizationCheck<>/IValidator<> exist for GetLabourDataQuery
        // (none needed), so it's registered directly against IHandler<,>
        // rather than wrapped in HandlerPipeline.Build.
        services.AddScoped<
            AgriSync.BuildingBlocks.Application.IHandler<
                ShramSafal.Application.UseCases.Labour.GetLabourData.GetLabourDataQuery,
                ShramSafal.Application.Contracts.Dtos.LabourDataDto>,
            ShramSafal.Application.UseCases.Labour.GetLabourData.GetLabourDataHandler>();

        // Task 11 (spec: 2026-07-13-labour-attendance-approval-design) — Field
        // Operator identity commands. Same registration shape as
        // GetLabourDataHandler directly above: no IAuthorizationCheck<>/
        // IValidator<> exist for these commands (none needed — the farm-scope
        // gate lives in the endpoint via ICallerFarmTenantScope, mirrored by a
        // defense-in-depth membership check inside Create/Rename, and by the
        // explicit both-sides authorization inside Attach), so each is
        // registered directly against IHandler<,> rather than wrapped in
        // HandlerPipeline.Build.
        services.AddScoped<
            AgriSync.BuildingBlocks.Application.IHandler<
                ShramSafal.Application.UseCases.Labour.CreateFieldOperator.CreateFieldOperatorCommand,
                ShramSafal.Application.Contracts.Dtos.FieldOperatorDto>,
            ShramSafal.Application.UseCases.Labour.CreateFieldOperator.CreateFieldOperatorHandler>();
        // spec: plr-d10 lane WID — the narrow worker-identity use cases (one service; see its remarks).
        services.AddScoped<ShramSafal.Application.UseCases.Labour.WorkerIdentity.WorkerIdentityService>();
        // spec: plr-d10 lane MU-2 — the personal invitation (one service; see its remarks).
        services.AddScoped<ShramSafal.Application.UseCases.Memberships.PersonalInvitations.PersonalInvitationService>();
        services.AddScoped<
            AgriSync.BuildingBlocks.Application.IHandler<
                ShramSafal.Application.UseCases.Labour.AttachFieldOperator.AttachFieldOperatorCommand,
                ShramSafal.Application.UseCases.Labour.AttachFieldOperator.AttachFieldOperatorResult>,
            ShramSafal.Application.UseCases.Labour.AttachFieldOperator.AttachFieldOperatorHandler>();
        services.AddScoped<
            AgriSync.BuildingBlocks.Application.IHandler<
                ShramSafal.Application.UseCases.Labour.RenameFieldOperator.RenameFieldOperatorCommand,
                ShramSafal.Application.Contracts.Dtos.FieldOperatorDto>,
            ShramSafal.Application.UseCases.Labour.RenameFieldOperator.RenameFieldOperatorHandler>();
        services.AddScoped<
            AgriSync.BuildingBlocks.Application.IHandler<
                ShramSafal.Application.UseCases.Labour.DeactivateFieldOperator.DeactivateFieldOperatorCommand,
                ShramSafal.Application.Contracts.Dtos.FieldOperatorDto>,
            ShramSafal.Application.UseCases.Labour.DeactivateFieldOperator.DeactivateFieldOperatorHandler>();

        // Task 12 (spec: 2026-07-13-labour-attendance-approval-design) — the
        // field-operator LIST read. Same registration shape as the three
        // handlers directly above: no IAuthorizationCheck<>/IValidator<>
        // exist for this query (the farm-scope gate lives in the endpoint
        // via ICallerFarmTenantScope, mirrored by a defense-in-depth
        // membership check inside the handler), so it is registered
        // directly against IHandler<,> rather than wrapped in
        // HandlerPipeline.Build.
        services.AddScoped<
            AgriSync.BuildingBlocks.Application.IHandler<
                ShramSafal.Application.UseCases.Labour.GetFieldOperators.GetFieldOperatorsQuery,
                IReadOnlyList<ShramSafal.Application.Contracts.Dtos.FieldOperatorSummaryDto>>,
            ShramSafal.Application.UseCases.Labour.GetFieldOperators.GetFieldOperatorsHandler>();

        // Task 12b (spec: 2026-07-13-labour-attendance-approval-design) — GATE B
        // labour review & correction. Same registration shape as the four
        // handlers above (no IAuthorizationCheck<>/IValidator<> exist for it):
        // the farm-scope gate lives in the endpoint via ICallerFarmTenantScope,
        // and the owner/Mukadam ROLE gate lives inside the handler so it holds
        // on any future non-HTTP entry point. It resolves ISyncMutationStore —
        // registered scoped in ShramSafal.Infrastructure's DependencyInjection
        // against the SAME scoped ShramSafalDbContext this handler's repository
        // uses, which is what lets the dedupe row and the correction land in one
        // unit of work (Task 12b.6).
        services.AddScoped<
            AgriSync.BuildingBlocks.Application.IHandler<
                ShramSafal.Application.UseCases.Labour.CorrectLabour.CorrectLabourCommand,
                ShramSafal.Application.UseCases.Labour.CorrectLabour.CorrectLabourResult>,
            ShramSafal.Application.UseCases.Labour.CorrectLabour.CorrectLabourHandler>();

        // Labour V2 R1 Task 3.5b — the attendance write path's ONE production
        // construction site. Raw registration (no pipeline wrapper): it is
        // invoked only from PushSyncBatchHandler, which owns idempotency and
        // the transaction.
        services.AddScoped<ShramSafal.Application.UseCases.Labour.RecordAttendanceMark.RecordAttendanceMarkHandler>();

        // T-IGH-03-PIPELINE-ROLLOUT (CompleteJobCard): caller-shape
        // validation + job-card-existence + farm-membership authorization.
        // The endpoint (POST /job-cards/{id}/complete) AND the sync entry
        // path (PushSyncBatchHandler.HandleJobCardCompleteAsync) both
        // resolve the pipeline-wrapped handler — sync's own pre-flight
        // gate is just empty-id checks, so the pipeline's
        // InvalidCommand → JobCardNotFound → Forbidden ordering is the
        // canonical entry path on both surfaces.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand>,
            ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand>,
            ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand,
            ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardResult>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<CompleteJobCardHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand,
                    ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardResult>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand,
                            ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardResult>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand,
                    ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand,
                    ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (SettleJobCardPayout): caller-shape
        // + payout-amount + currency-code validation + job-card-existence
        // + Owner-tier (PrimaryOwner/SecondaryOwner) authorization. The
        // status-machine gate (must be VerifiedForPayout) stays in the
        // body because it's an aggregate-state invariant. Endpoint
        // (POST /job-cards/{id}/settle) AND sync
        // (PushSyncBatchHandler.HandleJobCardSettleAsync) both resolve
        // the pipeline-wrapped handler — sync's pre-flight (empty-id,
        // amount > 0, non-empty currency) overlaps the validator
        // exactly, so the pipeline ordering is canonical on both
        // surfaces.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand>,
            ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand>,
            ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand,
            ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutResult>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<SettleJobCardPayoutHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand,
                    ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutResult>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand,
                            ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutResult>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand,
                    ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand,
                    ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Work.SettleJobCardPayout.SettleJobCardPayoutCommand>>())));

        // T-IGH-03-PIPELINE-ROLLOUT (CancelJobCard): caller-shape +
        // non-empty-Reason validation + job-card-existence + farm-
        // membership authorization. The role-tier check (who may cancel
        // from which state) stays inside JobCard.Cancel because it
        // depends on the aggregate's current status. Endpoint
        // (POST /job-cards/{id}/cancel) AND sync
        // (PushSyncBatchHandler.HandleJobCardCancelAsync) both resolve
        // the pipeline-wrapped handler — sync's pre-flight is just
        // empty-id + non-empty-Reason; same guards as the validator,
        // so the pipeline ordering is canonical on both surfaces.
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
            ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand>,
            ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardValidator>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
            ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand>,
            ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardAuthorizer>();
        services.AddScoped<AgriSync.BuildingBlocks.Application.IHandler<
            ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand,
            ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardResult>>(sp =>
            AgriSync.BuildingBlocks.Application.HandlerPipeline.Build(
                sp.GetRequiredService<CancelJobCardHandler>(),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                    ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand,
                    ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardResult>(
                    sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<
                        AgriSync.BuildingBlocks.Application.PipelineBehaviors.LoggingBehavior<
                            ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand,
                            ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardResult>>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.ValidationBehavior<
                    ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand,
                    ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IValidator<
                        ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand>>()),
                new AgriSync.BuildingBlocks.Application.PipelineBehaviors.AuthorizationBehavior<
                    ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand,
                    ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardResult>(
                    sp.GetServices<AgriSync.BuildingBlocks.Application.PipelineBehaviors.IAuthorizationCheck<
                        ShramSafal.Application.UseCases.Work.CancelJobCard.CancelJobCardCommand>>())));

        return services;
    }
}
