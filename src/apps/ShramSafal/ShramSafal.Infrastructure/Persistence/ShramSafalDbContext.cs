using AgriSync.BuildingBlocks.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Attachments;
using ShramSafal.Domain.Corrections;
using ShramSafal.Domain.Compliance;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Inputs;
using ShramSafal.Domain.Labour;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Organizations;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Privacy;
using ShramSafal.Domain.Work;
using ShramSafal.Domain.Schedules;
using ShramSafal.Domain.Storage;
using ShramSafal.Domain.Subscriptions;
using ShramSafal.Domain.Tests;
using ShramSafal.Domain.Wtl;

namespace ShramSafal.Infrastructure.Persistence;

public sealed class ShramSafalDbContext(DbContextOptions<ShramSafalDbContext> options) : DbContext(options)
{
    public DbSet<Farm> Farms => Set<Farm>();
    public DbSet<FarmBoundary> FarmBoundaries => Set<FarmBoundary>();
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - each plot's measured edge (ssf.plot_boundaries).
    public DbSet<PlotBoundary> PlotBoundaries => Set<PlotBoundary>();
    public DbSet<FarmMembership> FarmMemberships => Set<FarmMembership>();
    public DbSet<FarmInvitation> FarmInvitations => Set<FarmInvitation>();
    public DbSet<FarmJoinToken> FarmJoinTokens => Set<FarmJoinToken>();
    // spec: plr-d10 lane MU-2 — the personal invitations (label, plots, authorities chosen before he joins).
    public DbSet<PersonalInvitation> PersonalInvitations => Set<PersonalInvitation>();
    public DbSet<SubscriptionProjection> SubscriptionProjections => Set<SubscriptionProjection>();

    /// <summary>spec R-11 (b) — view over accounts.access_extensions (read-only).</summary>
    public DbSet<AccessExtensionProjection> AccessExtensionProjections => Set<AccessExtensionProjection>();
    public DbSet<Plot> Plots => Set<Plot>();
    public DbSet<CropCycle> CropCycles => Set<CropCycle>();
    public DbSet<DailyLog> DailyLogs => Set<DailyLog>();
    public DbSet<LogTask> LogTasks => Set<LogTask>();
    public DbSet<VerificationEvent> VerificationEvents => Set<VerificationEvent>();
    public DbSet<CostEntry> CostEntries => Set<CostEntry>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE sub-phase 02.5 — canonical 13-code cost-category
    /// lookup. Every <see cref="CostEntry.CategoryId"/> is an FK into this set.
    /// Mapped to <c>ssf.cost_categories</c>.
    /// </summary>
    public DbSet<CostCategory> CostCategories => Set<CostCategory>();

    // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT1c) - the input library: ShramSafal-wide reference data in
    // `ssf.input_library_*` (no farm column; the cost_categories policy shape). Read by every farm, written only by the
    // admin intake command (never through agrisync_app).
    public DbSet<InputLibrarySource> InputLibrarySources => Set<InputLibrarySource>();
    public DbSet<InputLibraryProduct> InputLibraryProducts => Set<InputLibraryProduct>();
    public DbSet<InputLibrarySourceRef> InputLibrarySourceRefs => Set<InputLibrarySourceRef>();
    public DbSet<InputLibraryConflict> InputLibraryConflicts => Set<InputLibraryConflict>();
    public DbSet<InputLibraryMeta> InputLibraryMeta => Set<InputLibraryMeta>();
    public DbSet<FinanceCorrection> FinanceCorrections => Set<FinanceCorrection>();
    public DbSet<DayLedger> DayLedgers => Set<DayLedger>();
    public DbSet<Attachment> Attachments => Set<Attachment>();
    public DbSet<PriceConfig> PriceConfigs => Set<PriceConfig>();
    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();
    public DbSet<AiJob> AiJobs => Set<AiJob>();
    public DbSet<AiJobAttempt> AiJobAttempts => Set<AiJobAttempt>();
    public DbSet<AiProviderConfig> AiProviderConfigs => Set<AiProviderConfig>();

    /// <summary>
    /// SARVAM_PRIMARY_VOICE_PIPELINE Task 2.7 (Safeguard S9) — daily
    /// rollup of estimated AI provider spend, one row per
    /// (tenant_id, provider, operation, day_utc). Written by
    /// <see cref="Infrastructure.AI.AiCostBudgetGuard"/> on each tick.
    /// Mapped to <c>ssf.ai_provider_spend_daily</c>. RLS-exempt: global
    /// admin-managed surface; no per-farm policy applies.
    /// </summary>
    public DbSet<AiProviderSpendDaily> AiProviderSpendDaily => Set<AiProviderSpendDaily>();

    /// <summary>
    /// SARVAM_PRIMARY_VOICE_PIPELINE Task 1.2 — runtime authority for the
    /// provider × operation × mode capability matrix. Seeded from
    /// <c>_COFOUNDER/Projects/AgriSync/Architecture/CAPABILITY_MATRIX.md</c>;
    /// read by <c>AiOrchestrator</c> / <see cref="AiProviderConfig"/> to
    /// resolve which provider handles which operation. Mapped to
    /// <c>ssf.ai_provider_capabilities</c>.
    /// </summary>
    public DbSet<AiProviderCapability> AiProviderCapabilities => Set<AiProviderCapability>();

    /// <summary>
    /// SARVAM_PRIMARY_VOICE_PIPELINE Task 1.3 — re-transcription audit
    /// ledger (Safeguard S4). One row per
    /// <c>(audio_content_hash, provider, model_version, mode)</c>
    /// transcript produced. Mapped to <c>ssf.transcript_history</c>.
    /// RLS-exempt: global operational lookup with no farm dimension —
    /// audit replay queries run via admin-elevated contexts.
    /// </summary>
    public DbSet<TranscriptHistory> TranscriptHistories => Set<TranscriptHistory>();

    /// <summary>
    /// SARVAM_PRIMARY_VOICE_PIPELINE Task 1.4 — admin-managed feature
    /// flag table (Safeguard S7) that backs cohort rollout for the
    /// Sarvam pipeline and other gated capabilities. Mapped to
    /// <c>ssf.feature_flags</c>. RLS-exempt: global operational table
    /// administered via the <c>/shramsafal/admin/feature-flags</c>
    /// surface.
    /// </summary>
    public DbSet<FeatureFlag> FeatureFlags => Set<FeatureFlag>();

    /// <summary>
    /// SARVAM_PRIMARY_VOICE_PIPELINE Task 3.3 (data-eng Theme B-2,
    /// Safeguard B2) — golden-set feedback-loop candidate ledger.
    /// One row per farmer-correction event captured by
    /// <see cref="Infrastructure.AI.GoldenSetFeedbackWorker"/>. Mapped
    /// to <c>ssf.golden_set_candidate</c>. RLS-exempt: training-corpus
    /// surface; <c>user_id</c> + <c>farm_id</c> present but write
    /// semantics are admin-elevated via the worker (same posture as
    /// <see cref="VoiceClipsRetained"/>).
    /// </summary>
    public DbSet<GoldenSetCandidate> GoldenSetCandidates => Set<GoldenSetCandidate>();

    /// <summary>
    /// SARVAM_PRIMARY_VOICE_PIPELINE Task 1.5 — data-driven trigger →
    /// Sarvam-mode-list policy per ADR-DS-016. Mapped to
    /// <c>ssf.mode_policy</c>. RLS-exempt: global operational lookup
    /// read by the voice worker on every clip evaluation.
    /// </summary>
    public DbSet<ModePolicy> ModePolicies => Set<ModePolicy>();

    /// <summary>
    /// SARVAM_PRIMARY_VOICE_PIPELINE Task 1.5a — diarization-as-capability
    /// policy (founder blocker #4: diarization is NOT a Sarvam STT
    /// mode). Mapped to <c>ssf.diarization_policy</c>. RLS-exempt: same
    /// posture as <see cref="ModePolicies"/>.
    /// </summary>
    public DbSet<DiarizationPolicy> DiarizationPolicies => Set<DiarizationPolicy>();
    public DbSet<ScheduleTemplate> ScheduleTemplates => Set<ScheduleTemplate>();

    // spec: plr-d10 lane SCH-A (Task 1; founder D-74) - ShramSafal's check of a library schedule, one unchangeable row per
    // decision (APPEND-ONLY by privilege, migration AddScheduleCheckAndStoredDays), and a row's stored stages.
    public DbSet<ScheduleCheck> ScheduleChecks => Set<ScheduleCheck>();
    public DbSet<ScheduleTemplateStage> ScheduleTemplateStages => Set<ScheduleTemplateStage>();

    // spec: plr-d10 schedule slice 2 - the task format of a version (append-only by privilege, row security on the row's own tenant columns).
    public DbSet<ScheduleTask> ScheduleTasks => Set<ScheduleTask>();
    public DbSet<ScheduleChallenge> ScheduleChallenges => Set<ScheduleChallenge>();
    public DbSet<TemplateActivity> TemplateActivities => Set<TemplateActivity>();
    public DbSet<PlannedActivity> PlannedActivities => Set<PlannedActivity>();
    public DbSet<CropScheduleTemplate> CropScheduleTemplates => Set<CropScheduleTemplate>();
    public DbSet<ScheduleSubscription> ScheduleSubscriptions => Set<ScheduleSubscription>();
    public DbSet<ScheduleMigrationEvent> ScheduleMigrationEvents => Set<ScheduleMigrationEvent>();
    public DbSet<DocumentExtractionSession> DocumentExtractionSessions => Set<DocumentExtractionSession>();
    public DbSet<TestProtocol> TestProtocols => Set<TestProtocol>();
    public DbSet<TestInstance> TestInstances => Set<TestInstance>();
    public DbSet<TestRecommendation> TestRecommendations => Set<TestRecommendation>();
    public DbSet<ComplianceSignal> ComplianceSignals => Set<ComplianceSignal>();
    public DbSet<FarmOperation> FarmOperations => Set<FarmOperation>();
    public DbSet<ApplicationInputItem> ApplicationInputItems => Set<ApplicationInputItem>();
    public DbSet<IrrigationEntry> IrrigationEntries => Set<IrrigationEntry>();
    public DbSet<LabourAssignment> LabourAssignments => Set<LabourAssignment>();

    // spec: 2026-07-13-labour-attendance-approval-design (Labour V1, Task 9) —
    // durable human work subject. Deliberately NOT linked to UserId in V1.
    public DbSet<FieldOperator> FieldOperators => Set<FieldOperator>();

    // spec: 2026-07-13-labour-attendance-approval-design (Labour V1, Task 10) —
    // attribution overlay: WHO worked a given LabourAssignment. Never the work
    // itself, and never a source of headcount (Constraint 3).
    public DbSet<FieldOperatorWorkRow> FieldOperatorWorkRows => Set<FieldOperatorWorkRow>();

    // spec: plr-d10 lane WID - the ShramSafal-wide person tables (FORCE-RLS on agrisync.identity_scope; reached only
    // through IShramIdentityStore) and the farm-scoped, append-only identity events.
    public DbSet<ShramSafal.Domain.Identity.ShramPerson> ShramPersons => Set<ShramSafal.Domain.Identity.ShramPerson>();
    public DbSet<ShramSafal.Domain.Identity.ShramPersonPhone> ShramPersonPhones => Set<ShramSafal.Domain.Identity.ShramPersonPhone>();
    public DbSet<ShramSafal.Domain.Identity.ShramCard> ShramCards => Set<ShramSafal.Domain.Identity.ShramCard>();
    public DbSet<ShramSafal.Domain.Identity.ShramPhoneChallenge> ShramPhoneChallenges => Set<ShramSafal.Domain.Identity.ShramPhoneChallenge>();
    public DbSet<ShramSafal.Domain.Identity.ShramIdentityEvent> ShramIdentityEvents => Set<ShramSafal.Domain.Identity.ShramIdentityEvent>();

    /// <summary>D-H3 — what somebody RULED about a person on a farm-day.</summary>
    public DbSet<AttendanceMark> AttendanceMarks => Set<AttendanceMark>();

    /// <summary>Append-only: what a mark used to say, who changed it, when.</summary>
    public DbSet<AttendanceMarkCorrection> AttendanceMarkCorrections
        => Set<AttendanceMarkCorrection>();

    // spec: 2026-07-13-labour-attendance-approval-design (Labour V1, Task 12b) —
    // APPEND-ONLY correction history. LabourAssignment answers "what is true
    // now"; this answers "what did it say before, who changed it, when".
    public DbSet<LabourCorrection> LabourCorrections => Set<LabourCorrection>();

    // spec: plr-d10 (lane F1) — what Sathi understood, one unchangeable row per record version.
    // APPEND-ONLY by privilege (migration AddDailyLogContents revokes UPDATE/DELETE/TRUNCATE from
    // the app role); the only rewrite is account erasure's, through the admin context.
    public DbSet<DailyLogContent> DailyLogContents => Set<DailyLogContent>();

    // spec: plr-d10 lane PRV (founder D-26) — the people the primary account holder chose for a "Selected" record.
    // Current state only (the change itself is the record's audit row); FORCE-RLS on its own farm_id (F8).
    public DbSet<ShramSafal.Domain.RecordPrivacy.RecordAudienceMember> RecordAudienceMembers =>
        Set<ShramSafal.Domain.RecordPrivacy.RecordAudienceMember>();

    // spec: plr-d10 lane RATE-1 part A (founder D-72) — each farm's own price and rate list, one unchangeable row per
    // version of a rate. APPEND-ONLY by privilege (migration AddFarmRates); FORCE-RLS on its own farm_id (F8).
    public DbSet<FarmRate> FarmRates => Set<FarmRate>();

    // spec: plr-d10 lane ATT-W (R29) - "पुढे ठरवा" on a step a followed schedule asks: one unchangeable row per move. APPEND-ONLY by
    // privilege (migration AddScheduleStepMoves); FORCE-RLS on its own farm_id (F8).
    public DbSet<ShramSafal.Domain.Planning.ScheduleStepMove> ScheduleStepMoves => Set<ShramSafal.Domain.Planning.ScheduleStepMove>();

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 3) - the works of a farmer's own schedule while it is built (current truth, one row per
    // crop season and task key) and their append-only history. FORCE-RLS on their own farm_id (F8); migration AddOwnScheduleItems.
    public DbSet<ShramSafal.Domain.Planning.OwnScheduleItem> OwnScheduleItems => Set<ShramSafal.Domain.Planning.OwnScheduleItem>();

    public DbSet<ShramSafal.Domain.Planning.OwnScheduleItemRevision> OwnScheduleItemRevisions => Set<ShramSafal.Domain.Planning.OwnScheduleItemRevision>();

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 9) - where an own work was TAKEN from (one row per taken work, never changed). APPEND-ONLY by privilege;
    // FORCE-RLS on its own farm_id (F8); migration AddOwnScheduleItemOrigins.
    public DbSet<ShramSafal.Domain.Planning.OwnScheduleItemOrigin> OwnScheduleItemOrigins => Set<ShramSafal.Domain.Planning.OwnScheduleItemOrigin>();
    // spec: plr-d10 schedule slice 11 - the season-end review's answers; FORCE-RLS on its own farm_id; migration AddOwnScheduleSeasonCarries.
    public DbSet<ShramSafal.Domain.Planning.OwnScheduleSeasonCarry> OwnScheduleSeasonCarries => Set<ShramSafal.Domain.Planning.OwnScheduleSeasonCarry>();

    // spec: plr-d10 repair D-9 (founder 27 Nov) - a farm's setup on the server, per farm: water sources with their motors, the power timetable, machines and
    // each plot's water arrangement. FORCE-RLS on each table's own farm_id (F8); no DELETE for the app role (a removal is a state); migration AddFarmSetup.
    public DbSet<FarmWaterSource> FarmWaterSources => Set<FarmWaterSource>();

    public DbSet<FarmMotor> FarmMotors => Set<FarmMotor>();

    public DbSet<FarmPowerTimes> FarmPowerTimes => Set<FarmPowerTimes>();

    public DbSet<FarmMachine> FarmMachines => Set<FarmMachine>();

    public DbSet<PlotWaterSetup> PlotWaterSetups => Set<PlotWaterSetup>();

    public DbSet<PlotWaterLink> PlotWaterLinks => Set<PlotWaterLink>();

    // spec: farmer-experiments-fis-2026-11-30 - शेतीतील प्रयोग: the experiments (current state) and their append-only versions, answers, observations,
    // readings, reviews and work-log links (FORCE-RLS on farm_id); migration AddFarmerExperiments.
    public DbSet<ShramSafal.Domain.Experiments.Experiment> Experiments => Set<ShramSafal.Domain.Experiments.Experiment>();
    public DbSet<ShramSafal.Domain.Experiments.ExperimentVersion> ExperimentVersions => Set<ShramSafal.Domain.Experiments.ExperimentVersion>();
    public DbSet<ShramSafal.Domain.Experiments.ExperimentAnswer> ExperimentAnswers => Set<ShramSafal.Domain.Experiments.ExperimentAnswer>();
    public DbSet<ShramSafal.Domain.Experiments.ExperimentObservation> ExperimentObservations => Set<ShramSafal.Domain.Experiments.ExperimentObservation>();
    public DbSet<ShramSafal.Domain.Experiments.ExperimentObservationReading> ExperimentObservationReadings => Set<ShramSafal.Domain.Experiments.ExperimentObservationReading>();
    public DbSet<ShramSafal.Domain.Experiments.ExperimentObservationReview> ExperimentObservationReviews => Set<ShramSafal.Domain.Experiments.ExperimentObservationReview>();
    public DbSet<ShramSafal.Domain.Experiments.ExperimentLogLink> ExperimentLogLinks => Set<ShramSafal.Domain.Experiments.ExperimentLogLink>();

    // spec: plr-d10 schedule slice 12b - the schedule owner's voice: clips' metadata, messages (FORCE-RLS by schedule chain) and what each farm's plots did with them (FORCE-RLS on farm_id);
    // migration AddScheduleOwnerVoice.
    public DbSet<ShramSafal.Domain.Planning.ScheduleOwnerClip> ScheduleOwnerClips => Set<ShramSafal.Domain.Planning.ScheduleOwnerClip>();
    public DbSet<ShramSafal.Domain.Planning.ScheduleOwnerMessage> ScheduleOwnerMessages => Set<ShramSafal.Domain.Planning.ScheduleOwnerMessage>();
    public DbSet<ShramSafal.Domain.Planning.ScheduleOwnerMessageState> ScheduleOwnerMessageStates => Set<ShramSafal.Domain.Planning.ScheduleOwnerMessageState>();

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 5) - the answers about the sign of an own work (seen / not yet / unsure). APPEND-ONLY by privilege;
    // FORCE-RLS on its own farm_id (F8); migration AddScheduleFeed.
    public DbSet<ShramSafal.Domain.Planning.ScheduleTaskEvent> ScheduleTaskEvents => Set<ShramSafal.Domain.Planning.ScheduleTaskEvent>();

    // spec: plr-d10 lane SCH-ID-S (founder D-146) - the picture of who made a schedule: one current row per person or schedule. FORCE-RLS: writes only
    // under the setter's own user scope, reads open to every user scope and gated by the application (PictureViewer); migration AddPictures.
    public DbSet<ShramSafal.Domain.Pictures.Picture> Pictures => Set<ShramSafal.Domain.Pictures.Picture>();

    // spec: plr-d10 lane CMP-D3 (founder D-68 round 2) - the reason kept on one item of one saved record ("का केलं"): one unchangeable row per
    // reason, a later one supersedes. APPEND-ONLY by privilege (migration AddLogPracticeReasons); FORCE-RLS on its own farm_id (F8).
    public DbSet<ShramSafal.Domain.Logs.LogPracticeReason> LogPracticeReasons => Set<ShramSafal.Domain.Logs.LogPracticeReason>();

    // spec: plr-d10 lane BILL-1 (founder D-12) — a bill's मंजूर stamps (who, when, which version), one unchangeable row
    // each. APPEND-ONLY by privilege (migration AddCostEntryApprovals); FORCE-RLS on its own farm_id (F8).
    public DbSet<CostEntryApproval> CostEntryApprovals => Set<CostEntryApproval>();

    // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT2; founders D-92 / D-95) - his हो / नाही / फोटो answers about the
    // products of saved records, one unchangeable row each. APPEND-ONLY by privilege (migration AddInputIdentityAssertions);
    // FORCE-RLS on its own farm_id (F8). An overlay: the record is never touched.
    public DbSet<InputIdentityAssertion> InputIdentityAssertions => Set<InputIdentityAssertion>();

    // spec: facts-card-input-truth-2026-11-19 (lane FACTS, slice B) - what the server worked out about each used product (library
    // product, ingredients, crop, day of the season, stage). DERIVED and rebuildable (P10): FORCE-RLS on its own farm_id, the app role
    // may SELECT / INSERT / DELETE and never UPDATE (migration AddInputUseFacts). What he said stays in application_input_items.
    public DbSet<InputUseFact> InputUseFacts => Set<InputUseFact>();
    public DbSet<InputUseIngredient> InputUseIngredients => Set<InputUseIngredient>();

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205) - each plot's own context of ONE record over
    // several plots. DERIVED and rebuildable (P10), replaced whole: FORCE-RLS on its own farm_id, the app role may SELECT / INSERT /
    // DELETE and never UPDATE (migration AddDailyLogPlotEntries). No quantity or money column (P7).
    public DbSet<DailyLogPlotEntry> DailyLogPlotEntries => Set<DailyLogPlotEntry>();

    // spec: plr-d10 lane L8c-1 (founder D-24c) — planned work and reminders (migration AddPlannedWork): two tables, FORCE-RLS on
    // their own farm_id, SELECT / INSERT / UPDATE for the app role and never DELETE. Row version = xmin.
    public DbSet<PlannedWork> PlannedWork => Set<PlannedWork>();
    public DbSet<PlannedWorkPlot> PlannedWorkPlots => Set<PlannedWorkPlot>();

    // spec: plr-d10 lane REM-1 (founder D-78, D-84 = 1) - the owner's reminder settings and the always-show list (migration AddReminderSettings).
    public DbSet<ReminderSettings> ReminderSettings => Set<ReminderSettings>();
    public DbSet<ReminderAlwaysShow> ReminderAlwaysShow => Set<ReminderAlwaysShow>();

    public DbSet<MachineryUsage> MachineryUsages => Set<MachineryUsage>();
    public DbSet<ObservationEvent> ObservationEvents => Set<ObservationEvent>();
    public DbSet<DisturbanceEvent> DisturbanceEvents => Set<DisturbanceEvent>();
    public DbSet<WeatherEvent> WeatherEvents => Set<WeatherEvent>();
    public DbSet<RoutinePattern> RoutinePatterns => Set<RoutinePattern>();
    public DbSet<WeatherStamp> WeatherStamps => Set<WeatherStamp>();
    public DbSet<EventLink> EventLinks => Set<EventLink>();

    /// <summary>DFES (dfes-companion-2026-07-11) — per-farm per-day richness aggregate.
    /// Mapped to <c>ssf.daily_richness_aggregates</c>. Direct-farm_id RLS.</summary>
    public DbSet<ShramSafal.Domain.Dfes.DailyRichnessAggregate> DailyRichnessAggregates =>
        Set<ShramSafal.Domain.Dfes.DailyRichnessAggregate>();

    /// <summary>DFES (dfes-companion-2026-07-11) — append-only D8 question telemetry.
    /// Mapped to <c>ssf.question_events</c>; migration REVOKEs UPDATE/DELETE.</summary>
    public DbSet<ShramSafal.Domain.Dfes.QuestionEvent> QuestionEvents =>
        Set<ShramSafal.Domain.Dfes.QuestionEvent>();
    /// <summary>Lane DFES-Q — append-only photo-proof checks (<c>ssf.question_photo_checks</c>).</summary>
    public DbSet<ShramSafal.Domain.Dfes.QuestionPhotoCheck> QuestionPhotoChecks =>
        Set<ShramSafal.Domain.Dfes.QuestionPhotoCheck>();
    public DbSet<JobCard> JobCards => Set<JobCard>();
    public DbSet<Organization> Organizations => Set<Organization>();
    public DbSet<OrganizationMembership> OrganizationMemberships => Set<OrganizationMembership>();
    public DbSet<ShramSafal.Domain.ControlRoom.ControlRoomPerson> ControlRoomPeople => Set<ShramSafal.Domain.ControlRoom.ControlRoomPerson>();
    /// <summary>spec: trusted-control-room-2026-11-20 (pilot plan v2, T3) — the team's research events; append-only (<c>ssf.pilot_research_events</c>).</summary>
    public DbSet<ShramSafal.Domain.ControlRoom.PilotResearchEvent> PilotResearchEvents => Set<ShramSafal.Domain.ControlRoom.PilotResearchEvent>();
    /// <summary>spec: trusted-control-room-2026-11-20 (pilot plan v2, T15) — who took, closed or dropped each Today item; append-only (<c>ssf.pilot_actions</c>).</summary>
    public DbSet<ShramSafal.Domain.ControlRoom.PilotAction> PilotActions => Set<ShramSafal.Domain.ControlRoom.PilotAction>();
    /// <summary>spec: trusted-control-room-2026-11-20 (pilot plan v2, T13) — the team's monthly pilot costs; append-only, no farm in it (<c>ssf.pilot_monthly_costs</c>).</summary>
    public DbSet<ShramSafal.Domain.ControlRoom.PilotMonthlyCost> PilotMonthlyCosts => Set<ShramSafal.Domain.ControlRoom.PilotMonthlyCost>();
    /// <summary>spec: trusted-control-room-2026-11-20 (pilot plan v2, T17) — each pilot farm's starting profile; append-only (<c>ssf.pilot_farm_profiles</c>).</summary>
    public DbSet<ShramSafal.Domain.ControlRoom.PilotFarmProfile> PilotFarmProfiles => Set<ShramSafal.Domain.ControlRoom.PilotFarmProfile>();
    /// <summary>spec: trusted-control-room-2026-11-20 (pilot plan v2, T18) — the team's voice checks of team test recordings; append-only, no farm in it (<c>ssf.pilot_voice_checks</c>).</summary>
    public DbSet<ShramSafal.Domain.ControlRoom.PilotVoiceCheck> PilotVoiceChecks => Set<ShramSafal.Domain.ControlRoom.PilotVoiceCheck>();
    /// <summary>spec: trusted-control-room-2026-11-20 (pilot plan v2, T19) — the pilot's change log, one release or change per row; append-only, no farm in it (<c>ssf.pilot_changes</c>).</summary>
    public DbSet<ShramSafal.Domain.ControlRoom.PilotChange> PilotChanges => Set<ShramSafal.Domain.ControlRoom.PilotChange>();
    public DbSet<OrganizationFarmScope> OrganizationFarmScopes => Set<OrganizationFarmScope>();

    // spec: correctionevent-server-persistence
    public DbSet<CorrectionEvent> CorrectionEvents => Set<CorrectionEvent>();

    // DWC v2 §3.3 / ADR 2026-05-04 wtl-v0-entity-shape — passive
    // server-side worker reuse ledger. NEVER farmer-facing in v0.
    public DbSet<Worker> Workers => Set<Worker>();
    public DbSet<WorkerAssignment> WorkerAssignments => Set<WorkerAssignment>();

    internal DbSet<SyncMutationRecord> SyncMutations => Set<SyncMutationRecord>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE_2026-05-05 Phase 02 sub-phase 02.2: persisted
    /// ref-count index for content-addressed raw blobs parked in the cold tier
    /// (S3). Mapped to <c>ssf.raw_blob_index</c>.
    /// </summary>
    public DbSet<RawBlobIndexEntry> RawBlobIndices => Set<RawBlobIndexEntry>();

    /// <summary>
    /// FINAL_SERVER_AUTHORITATIVE_EXECUTION_PLAN §P0.9: which data subject a
    /// content-addressed raw blob belongs to. Mapped to
    /// <c>ssf.raw_blob_subjects</c>. Deliberately a join table, not a column on
    /// <see cref="RawBlobIndices"/> — the store is content-addressed and
    /// ref-counted, so subject↔blob is many-to-many by construction. Written at
    /// blob-creation time so the linkage does not die with
    /// <c>ssf.ai_jobs</c> during a DPDP erasure.
    /// </summary>
    public DbSet<RawBlobSubject> RawBlobSubjects => Set<RawBlobSubject>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE_2026-05-05 Phase 02 sub-phase 02.3: warm-tier
    /// transcript projection for AI job attempts. One row per
    /// <see cref="AiJobAttempt"/>. Mapped to <c>ssf.transcripts</c>.
    /// </summary>
    public DbSet<Transcript> Transcripts => Set<Transcript>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 05 sub-phase 05.5 — DPDP §8(2) Data
    /// Processing Agreement registry (one row per third-party processor).
    /// Mapped to <c>ssf.dpa_registry</c>. The startup gap-warning in
    /// <c>Program.cs</c> queries this set for <c>IsActive=false</c> rows
    /// and emits one <c>LogWarning</c> listing the pending vendors.
    /// </summary>
    public DbSet<DpaRecord> DpaRecords => Set<DpaRecord>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 05 sub-phase 05.6 — append-only log of
    /// outbound calls to non-India processors. Mapped to
    /// <c>ssf.cross_border_transfers</c>. RLS-exempt per OQ-5: admin-only
    /// read path (Phase 08), system-only write path
    /// (<c>GeminiAiProvider</c> via <see cref="AgriSync.BuildingBlocks.Persistence.IAdminDbContextFactory{TContext}"/>).
    /// </summary>
    public DbSet<CrossBorderTransfer> CrossBorderTransfers => Set<CrossBorderTransfer>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 06 sub-phase 06.1 — live consent state
    /// for each user (one row per user, primary key
    /// <see cref="UserConsentState.UserId"/>). Mapped to
    /// <c>ssf.user_consent_state</c>. RLS-exempt: user-keyed not
    /// farm-keyed; handler-level guard via <c>ICurrentUser</c>. See
    /// ADR-DS-008.
    /// </summary>
    public DbSet<UserConsentState> UserConsentStates => Set<UserConsentState>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 06 sub-phase 06.1 — append-only ledger
    /// of every consent change. Mapped to <c>ssf.consent_audit</c>;
    /// migration REVOKEs UPDATE + DELETE from <c>agrisync_app</c>.
    /// Append-only by privilege, mirrors the Phase 04 audit-events
    /// doctrine. RLS-exempt: user-keyed; handler-level guard.
    /// </summary>
    public DbSet<ConsentAuditEntry> ConsentAuditEntries => Set<ConsentAuditEntry>();

    /// <summary>
    /// spec: dfes-companion-2026-07-11 (wave-4.2) — the CONTRACTUAL half of the
    /// first-open gate's single tap. Mapped to <c>ssf.terms_acceptance_events</c>;
    /// the migration REVOKEs UPDATE + DELETE from <c>agrisync_app</c>, so it is
    /// append-only by privilege exactly as <c>ssf.question_events</c> is. RLS is
    /// ENABLEd + FORCEd with a self-only read policy; a pre-registration row
    /// (user_id NULL) is insertable without a session and readable by nobody
    /// through it.
    /// </summary>
    public DbSet<ShramSafal.Domain.Consent.TermsAcceptanceEvent> TermsAcceptanceEvents =>
        Set<ShramSafal.Domain.Consent.TermsAcceptanceEvent>();

    /// <summary>
    /// plr-d10 I25 (founder D-36) — the OPTIONAL improvement permission, one append-only
    /// row per choice. Mapped to <c>ssf.improvement_permission_events</c>: ENABLE + FORCE
    /// row-level security with a self-only policy, UPDATE / DELETE / TRUNCATE revoked from
    /// the app role. Read only through <c>IImprovementPermissionStore</c>.
    /// </summary>
    public DbSet<ShramSafal.Domain.Consent.ImprovementPermissionEvent> ImprovementPermissionEvents =>
        Set<ShramSafal.Domain.Consent.ImprovementPermissionEvent>();

    /// <summary>
    /// spec: dfes-companion-2026-07-11 (wave-4.2) — the DATA-PROTECTION half of the
    /// same tap, and a separate legal record on purpose: withdrawing consent does
    /// not un-accept the Terms. Mapped to <c>ssf.consent_grant_events</c>, same
    /// append-only + RLS posture. A withdrawal is a NEW row, never an edit.
    /// </summary>
    public DbSet<ShramSafal.Domain.Consent.ConsentGrantEvent> ConsentGrantEvents =>
        Set<ShramSafal.Domain.Consent.ConsentGrantEvent>();

    /// <summary>
    /// Voice Diary ship (voice-diary-e2e-2026-05-17) — retained-tier
    /// voice clip metadata. One row per clip that the user has chosen
    /// to keep beyond the 30-day local journal (gated by
    /// <see cref="UserConsentState.FullHistoryJournal"/>). Mapped to
    /// <c>ssf.voice_clips_retained</c>. RLS-exempt in this ship
    /// (user-keyed; handler boundary enforces); Phase 07 layers RLS.
    /// The ciphertext lives in S3 via <c>IRetainedBlobStore</c>; this
    /// table holds the envelope metadata + S3 pointer + accounting
    /// fields. Server NEVER decrypts.
    /// </summary>
    public DbSet<VoiceClipRetained> VoiceClipsRetained => Set<VoiceClipRetained>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 08 sub-phase 08.1 — DPDP §12 erasure
    /// request queue. Mapped to <c>ssf.erasure_requests</c>. RLS-exempt
    /// (user-keyed admin-only surface). Processed asynchronously by
    /// <c>ErasureWorker</c> (08.2) per the DS-017 5-rule ANONYMIZE
    /// contract.
    /// </summary>
    public DbSet<ErasureRequest> ErasureRequests => Set<ErasureRequest>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 08 sub-phase 08.1 — DPDP §11 / §11(1)(c)
    /// data-access + portability export queue. Mapped to
    /// <c>ssf.export_requests</c>. RLS-exempt. Processed by
    /// <c>ExportWorker</c> (08.3) which writes a ZIP per the OQ-3
    /// manifest to <c>s3://agrisync-exports/{userId}/{requestId}.zip</c>
    /// and stamps a 24h-TTL presigned URL.
    /// </summary>
    public DbSet<ExportRequest> ExportRequests => Set<ExportRequest>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 08 sub-phase 08.1 / 08.4 — append-only
    /// ledger of every <c>RetentionSweepWorker</c> daily run. Mapped to
    /// <c>ssf.retention_sweep_runs</c>. RLS-exempt.
    /// </summary>
    public DbSet<RetentionSweepRun> RetentionSweepRuns => Set<RetentionSweepRun>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 08 sub-phase 08.1 / 08.5 — DPDP §8(6)
    /// + 2025 Rules Rule 7 breach incident records. Mapped to
    /// <c>ssf.breach_incidents</c>. Scaffolding only in Phase 08 (OQ-5
    /// — no SendGrid dispatch wired yet; Phase 12+ rebinds the dispatch
    /// adapter). RLS-exempt (admin-only surface).
    /// </summary>
    public DbSet<BreachIncident> BreachIncidents => Set<BreachIncident>();

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 10 sub-phase 10.2 — third-party PII
    /// review-queue ledger. Mapped to <c>ssf.pii_review_queue</c>.
    /// Admin-only surface so no farm-scoped RLS (allowlisted in
    /// <c>RlsExemptionAllowlistTests</c>); the migration revokes DELETE
    /// to keep the queue append-only. Reviewers transition row status
    /// via <see cref="ShramSafal.Domain.Privacy.Pii.PiiReviewQueueEntry.Approve"/> /
    /// <see cref="ShramSafal.Domain.Privacy.Pii.PiiReviewQueueEntry.Reject"/>.
    /// </summary>
    public DbSet<ShramSafal.Domain.Privacy.Pii.PiiReviewQueueEntry> PiiReviewQueueEntries =>
        Set<ShramSafal.Domain.Privacy.Pii.PiiReviewQueueEntry>();

    /// <summary>
    /// T-IGH-03-OUTBOX-WIRING: outbox queue. Domain events raised on
    /// any tracked aggregate are flushed into this DbSet by
    /// <see cref="DomainEventToOutboxInterceptor"/> in the same
    /// SaveChanges call as the aggregate's writes, so the OutboxMessage
    /// row is committed atomically with the business state.
    /// </summary>
    public DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();

    // ── farm_memberships.owner_account_id denormalisation ─────────────────
    // The column is NOT NULL (migration 20260516120000) and mapped as a shadow
    // property (FarmMembershipConfiguration) but the FarmMembership domain entity
    // doesn't carry it. Populate it centrally on save — for EVERY creation path
    // (bootstrap, CreateFarm, ClaimJoin) — from the membership's farm, so no caller
    // has to know about the denormalised column and no insert writes NULL/empty.
    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        await PopulateFarmMembershipOwnerAccountIdsAsync(cancellationToken);
        return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
    }

    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        PopulateFarmMembershipOwnerAccountIdsAsync(CancellationToken.None).GetAwaiter().GetResult();
        return base.SaveChanges(acceptAllChangesOnSuccess);
    }

    private async Task PopulateFarmMembershipOwnerAccountIdsAsync(CancellationToken ct)
    {
        var addedMemberships = ChangeTracker.Entries<FarmMembership>()
            .Where(e => e.State == EntityState.Added)
            .ToList();
        if (addedMemberships.Count == 0)
        {
            return;
        }

        foreach (var entry in addedMemberships)
        {
            var prop = entry.Property("owner_account_id");
            if (prop.CurrentValue is System.Guid current && current != System.Guid.Empty)
            {
                continue; // already set explicitly
            }

            var farmId = entry.Entity.FarmId;

            // Prefer a farm tracked in this same unit of work (bootstrap / CreateFarm
            // co-create the farm) to avoid a round-trip; otherwise read it (ClaimJoin
            // joins a pre-existing farm). Every farm has a non-null owner_account_id
            // (migration 20260418144911), so First is safe.
            var trackedFarm = ChangeTracker.Entries<Farm>()
                .FirstOrDefault(f => f.Entity.Id == farmId);

            var ownerAccountId = trackedFarm is not null
                ? (System.Guid)trackedFarm.Entity.OwnerAccountId
                : (System.Guid)(await Farms
                    .Where(f => f.Id == farmId)
                    .Select(f => f.OwnerAccountId)
                    .FirstAsync(ct));

            prop.CurrentValue = ownerAccountId;
        }
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("ssf");
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ShramSafalDbContext).Assembly);

        // spec: plr-d10-redesign-real-integration-2026-10-25 (gate fix after L8c-1). The three Guid lists of a task (its linked
        // logs, its former assignees, and a plot's linked logs) are stored as a uuid[] through a value converter (Npgsql). EF's
        // in-memory provider, which the database-free tests use, cannot compose that converter with its own collection converter
        // and fails the whole model, which broke every test that builds this context in memory. There the list is stored as it
        // is. The relational (Npgsql) model, and so the migration snapshot, is not touched.
        if (!Database.IsRelational())
        {
            modelBuilder.Entity<PlannedWork>().Property(x => x.LinkedDailyLogIds).HasConversion((ValueConverter?)null);
            modelBuilder.Entity<PlannedWork>().Property(x => x.FormerAssigneeUserIds).HasConversion((ValueConverter?)null);
            modelBuilder.Entity<PlannedWorkPlot>().Property(x => x.LinkedDailyLogIds).HasConversion((ValueConverter?)null);
        }

        // T-IGH-03-OUTBOX-WIRING: outbox table sits alongside the
        // ShramSafal aggregates in the ssf schema so the
        // DomainEventToOutboxInterceptor can write OutboxMessage rows
        // in the same transaction as the aggregate. Configuration is
        // shared with the OutboxDbContext / other writing contexts.
        modelBuilder.ApplyConfiguration(new OutboxMessageConfiguration());
    }
}
