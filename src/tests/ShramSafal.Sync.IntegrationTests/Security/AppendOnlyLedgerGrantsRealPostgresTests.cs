// spec: 2026-08-25-prod-cutover-waves
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Migrations;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Security;

/// <summary>
/// The append-only ledgers, proven append-only by the EFFECTIVE privilege of the
/// real application role — not by the text of a GRANT.
///
/// <para><b>Why the earlier guard missed it.</b> <c>AttendanceAttachabilityRules</c>
/// pinned the creating migration's <c>GRANT SELECT, INSERT</c> text and that no GRANT
/// widened it. Both were true and the table was still writable:
/// <c>20260515090000_BootstrapDbRoles</c>' default privileges hand every new <c>ssf</c>
/// table <c>SELECT, INSERT, UPDATE, DELETE</c> for the app role, and a GRANT never
/// removes anything. Only asking the database (<c>has_table_privilege</c>) and issuing
/// the statement show what the role can do, so that is all this class trusts.</para>
///
/// <para><b>Three database shapes, because one migration meets all three.</b></para>
/// <list type="bullet">
/// <item><b>Fresh</b> — the chain runs as a superuser (this harness, CI): the table is
/// superuser-owned and the app role's UPDATE/DELETE come from default privileges.</item>
/// <item><b>App-owned</b> — the chain runs as the application role: the table is OWNED
/// by it and the owner's default ACL adds TRUNCATE. Reproduced here by transferring
/// ownership inside the scratch database, and the migration's SQL is executed AS the
/// app role, as that runner would.</item>
/// <item><b>Inherited</b> — the app role is a MEMBER of the role that owns the table.
/// A REVOKE on the app role cannot touch what it inherits, so the migration must stop
/// rather than record success. Reproduced with a test-unique owner role that is
/// removed again in a <c>finally</c>.</item>
/// </list>
///
/// <para><b>Doctrine E3.</b> Every privilege and statement proof runs on the
/// <c>agrisync_app</c> connection, and each fact first asserts that role is neither
/// superuser nor BYPASSRLS. Seeding and catalog reads use the superuser connection.</para>
///
/// <para><b>Native :5433, fail-loud.</b> <c>RequiresPostgres</c>; each fact builds its
/// own scratch database from the full migration chain and drops it afterwards.</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class AppendOnlyLedgerGrantsRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : IAsyncLifetime
{
    private const string RoleVacuityGuardSql =
        "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user";

    private const string AppRoleUser = TestRoleCredentials.AppRoleUser;
    private static string AppRolePassword => TestRoleCredentials.AppRolePassword;

    private const string ThisMigration = "20261017080742_EnforceAppendOnlyLedgerGrants";
    private const string MigrationBefore = "20261015060121_WidenVoiceClipRetainedDekId";

    private const string Corrections = "ssf.attendance_mark_corrections";

    /// <summary>
    /// Every ssf ledger whose own migration declares it append-only BY PRIVILEGE. Stated
    /// here independently of the migration's SQL on purpose: this list is the
    /// expectation, the migration is the implementation.
    /// </summary>
    private static readonly string[] AppendOnlyLedgers =
    [
        "ssf.attendance_mark_corrections",
        "ssf.audit_events",
        "ssf.correction_events",
        "ssf.ai_job_attempts",
        "ssf.cross_border_transfers",
        "ssf.consent_audit",
        "ssf.question_events",
        "ssf.terms_acceptance_events",
        "ssf.consent_grant_events",
        // plr-d10 I25 (founder D-36) — the optional improvement permission, one row per choice.
        "ssf.improvement_permission_events",
        // plr-d10 lane F1 — what Sathi understood, one unchangeable row per record version.
        "ssf.daily_log_contents",
        // plr-d10 lane WID (R5) — every link, unlink, merge, number move and card reissue, one unchangeable row each.
        "ssf.shram_identity_events",
        // plr-d10 lane RATE-1 part A (founder D-72) — each farm's own rate list, one unchangeable row per version of a rate.
        "ssf.farm_rates",
        // plr-d10 lane BILL-1 (founder D-12) — a bill's मंजूर stamps (who, when, which version), one unchangeable row each.
        "ssf.cost_entry_approvals",
        // dfes-input-truth-and-mix-check-2026-11-06 lane IT2 (founders D-92 / D-95) — his हो / नाही / फोटो answers about the
        // products of saved records, one unchangeable row each.
        "ssf.input_identity_assertions",
        // spec plr-d10 lane SCH-A (founder D-74) - 20261108120000_AddScheduleCheckAndStoredDays: ShramSafal's checks of library schedules.
        "ssf.schedule_checks",
        // spec plr-d10 lane ATT-W (R29) - 20261113090000_AddScheduleStepMoves: each "पुढे ठरवा" on a followed schedule's step, ids and dates only.
        "ssf.schedule_step_moves",
        // spec plr-d10 lane CMP-D3 (founder D-68 round 2) - 20261113120000_AddLogPracticeReasons: the reason kept on one item of one saved record; a later one supersedes, both stay.
        "ssf.log_practice_reasons",
        // spec plr-d10 lane DFES-Q (founder D-E) - 20261121032701_AddDfesQuestionContext: each check of a photo given as proof of an observation, one unchangeable row each.
        "ssf.question_photo_checks",
        // spec trusted-control-room-2026-11-20 (pilot plan v2 T3) - 20261211081958_AddPilotResearchEvents: the team's research events, one row per
        // call, visit, reminder, watched use, farmer remark or demo; a correction is a new row naming the one it replaces, both stay.
        "ssf.pilot_research_events",
        // spec trusted-control-room-2026-11-20 (pilot plan v2 T15) - 20261214091913_AddPilotActions: who took, closed or dropped each Today item; each is a new
        // row following the item's newest row, every row stays.
        "ssf.pilot_actions",
        // spec trusted-control-room-2026-11-20 (pilot plan v2 T13) - 20261214184901_AddPilotMonthlyCosts: the team's monthly pilot costs; a correction is a new row naming
        // the one it replaces, both stay.
        "ssf.pilot_monthly_costs",
        // spec trusted-control-room-2026-11-20 (pilot plan v2 T17) - 20261214201937_AddPilotFarmProfiles: each pilot farm's starting profile; a correction is a new row
        // naming the one it replaces, both stay; owner erasure clears the answers on the migration role only.
        "ssf.pilot_farm_profiles",
        // spec trusted-control-room-2026-11-20 (pilot plan v2 T18) - 20261214221218_AddPilotVoiceChecks: the team's voice checks of team test recordings; a
        // correction is a new row naming the one it replaces, both stay.
        "ssf.pilot_voice_checks",
        // spec trusted-control-room-2026-11-20 (pilot plan v2 T19) - 20261214225003_AddPilotChanges: the pilot's change log; what we saw is a new row
        // naming the one it replaces, both stay.
        "ssf.pilot_changes",
    ];

    private static readonly string[] ForbiddenPrivileges = ["UPDATE", "DELETE", "TRUNCATE"];

    /// <summary>
    /// ShramSafal migrations applied AFTER this one, reviewed as safe to revert and
    /// re-apply inside a per-fact scratch database. The facts below drive the migrator
    /// back to <see cref="MigrationBefore"/>, which reverts everything after it.
    /// Add an entry only after reading its Down(); never delete the guard.
    /// </summary>
    private static readonly string[] ReviewedMigrationsAfterThisOne =
    [
        // ── Reviewed 2026-10-26 (spec: plr-d7-m1-multiuser-2026-10-26, step 1); both Down()s
        //    read in full. Policy DDL only: no table, column, row or GRANT/REVOKE, and neither
        //    touches any of the nine append-only ledgers this suite asserts about.
        //
        // One permissive FOR SELECT policy on ssf.farms (agrisync.join_code GUC); Down() drops
        // it. Nothing here sets that GUC. Safe to revert and re-apply mid-proof.
        "20261025192535_AddFarmJoinCodeReadPolicy",

        // ALTER POLICY on every ssf p_user_select_* DATA policy: m.status NOT IN (5, 6) ->
        // m.status = 3, Down() the exact reverse on the same set. No privilege changes, so it
        // cannot mask or undo the ledger REVOKEs proven here. Safe mid-proof. (On production a
        // Down() re-opens farm data to pending / paused seats — see the migration's summary.)
        "20261025204459_RequireActiveMembershipForUserScopedDataReads",

        // ── Reviewed 2026-10-26 (spec: plr-d7-m1-multiuser-2026-10-26, step 2); Down() read in
        //    full. Five NULLABLE columns on ssf.farm_memberships (Down() drops exactly those). No
        //    privilege change, no ledger table. Safe mid-proof.
        "20261026141837_AddMembershipAccessFields",

        // ── Reviewed 2026-10-27 (spec: pre-launch repair R-11 b); Down()s read in full.
        //    AddAccessExtensions (an ACCOUNTS migration, listed because this harness shares one
        //    history table; the ssf migrator never reverts it) drops accounts.access_extensions;
        //    AddAccessExtensionProjection drops the read-only view ssf.access_extension_projections
        //    (its only grant is SELECT on that view). No ssf ledger table, no ledger grant. Safe mid-proof.
        "20261027040015_AddAccessExtensions",
        "20261027040113_AddAccessExtensionProjection",

        // ── Reviewed 2026-10-30 (spec: plr-d10 I25, founder D-36 / D-31); Down() read in full.
        //    Down() drops policy p_self_improvement_permission_events, the table
        //    ssf.improvement_permission_events and the nullable column
        //    user_consent_state.full_history_journal_wording_version — only what Up() added. Up()
        //    creates the table append-only by privilege (it is on AppendOnlyLedgers above) with the
        //    same effective-privilege guard as this migration. Touches none of the other ledgers'
        //    grants. Safe to revert and re-apply mid-proof.
        "20261029224212_AddImprovementPermissionAndVoiceWordingVersion",

        // ── Reviewed 2026-10-30 (spec: plr-d10 I27, founder D-44 / D-46 / D-31); Down() read in full.
        //    Down() drops the check constraint ck_verification_events_review_basis and four
        //    columns it added: verification_events.confirmed_log_version / review_basis and
        //    daily_logs.content_version / voice_clip_id. Up() only ADDs those columns (and the
        //    check); no table, no policy, no grant, no ledger privilege is touched. Safe to revert
        //    and re-apply mid-proof.
        "20261030022054_AddOwnerConfirmationEvidence",

        // ── Reviewed 2026-10-30 (spec: plr-d10 lane F1); Down() read in full. Down() drops the two
        //    policies on ssf.daily_log_contents and the table itself (with its two indexes and two
        //    FKs). Up() only CREATEs that table — FORCE RLS, two policies, SELECT + INSERT for the
        //    app role and the effective-privilege guard copied from this class's migration. No
        //    existing table, policy or ledger privilege is touched. Safe to revert and re-apply
        //    mid-proof (the scratch database holds no content rows).
        "20261030102448_AddDailyLogContents",

        // ── Reviewed 2026-10-31 (spec: pre-launch repair lane 2b, MU design §11.1); Down() read in
        //    full. Up() ADDs one nullable jsonb column (farm_memberships.authority_expires_at) and
        //    rewrites the permissions / labour-grant VALUES of let-in non-primary seats; Down()
        //    collapses those values back and drops the column. Row values on farm_memberships
        //    only: no table, no policy, no grant, no ledger privilege. Safe to revert and re-apply
        //    mid-proof.
        "20261031021129_SplitFarmAuthorities",

        // ── Reviewed 2026-11-01 (spec: plr-d10 lane PRV, founder D-26); Down() read in full. Up() ADDs the
        //    audience columns (NOT NULL DEFAULT 'Team', CHECK-constrained) on daily_logs and cost_entries and CREATEs
        //    ssf.record_audience_members (FORCE RLS, two policies, SELECT + INSERT + DELETE for the app role — current
        //    state, not a ledger). Down() drops those. No append-only ledger, policy or privilege is touched. Safe to
        //    revert and re-apply mid-proof.
        "20261101110309_AddRecordAudience",

        // ── Reviewed 2026-11-02 (spec: plr-d10 lane MU-4); Down() read in full. Up() ADDs plot_scope (NOT NULL DEFAULT
        //    'AllPlots') and scope_plot_ids (uuid[] NOT NULL DEFAULT '{}') with one CHECK on ssf.farm_memberships. Down()
        //    drops the CHECK and both columns. Fix pass 1 (M2) added, in the same migration, place_changed_at_utc (NULL)
        //    and former_plot_ids (uuid[] NOT NULL DEFAULT '{}') on ssf.daily_logs and ssf.cost_entries; Down() drops those
        //    four. No table, append-only ledger, policy or privilege is touched. Safe to revert and re-apply mid-proof.
        "20261101221236_AddMembershipPlotScope",

        // ── Reviewed 2026-11-02 (spec: plr-d10 lane WID, founder D-54); Down() read in full. Up() CREATEs five tables:
        //    shram_persons, shram_person_phones, shram_cards and shram_phone_challenges (FORCE RLS on the identity setting;
        //    SELECT/INSERT/UPDATE for the app role, DELETE and TRUNCATE revoked) and shram_identity_events (farm-scoped FORCE
        //    RLS, APPEND-ONLY BY PRIVILEGE with this migration's own effective-privilege guard; it is on AppendOnlyLedgers
        //    above). It ADDs the nullable field_operators.person_id (FK, back-filled) and farms.pin_code (CHECK). Down()
        //    drops the five policies, the five tables, both columns and the farm CHECK — only what Up() added. Touches no
        //    other ledger's grants. Safe to revert and re-apply mid-proof.
        "20261102163914_AddWorkerIdentity",

        // ── Reviewed 2026-11-06 (spec: plr-d10 lane OPS-1, L-1, fix round 2); Down() read in full: drops ONE partial unique index,
        //    ux_erasure_requests_one_waiting_per_person, on ssf.erasure_requests. Up() DOES touch ssf.audit_events: it first marks
        //    duplicate WAITING requests (the oldest per person is kept) Cancelled and INSERTS one audit row per cancelled duplicate
        //    (actor system_migration), lifting FORCE ROW LEVEL SECURITY on ssf.audit_events for that single insert and restoring it exactly
        //    as found (only when there is a duplicate to cancel); it then creates the index. No table, column, policy or grant is created,
        //    changed or dropped; no ledger's grants are touched. Safe to revert and re-apply mid-proof.
        "20261105190000_AddOneWaitingErasureRequestIndex",
        // ── Reviewed 2026-11-06 (spec: plr-d10 lane L8b-1); Down() read in full. Up() ADDs the nullable
        //    schedule_subscriptions.reference_date and puts ssf.schedule_subscriptions and ssf.schedule_migration_events under
        //    ENABLE + FORCE RLS with three policies (tenant on both, user-scoped select on subscriptions). Down() drops the
        //    three policies, the RLS flags and the column — only what Up() added. No append-only ledger, privilege or grant
        //    is touched. Safe to revert and re-apply mid-proof.
        "20261106054532_AddScheduleSubscriptionDayZeroAndRls",
        // ── Reviewed 2026-11-06 (lane WID fix pass 2, N3); Down() read in full: drops only the two indexes Up() adds
        //    on ssf.shram_person_phones. No table, column, policy or grant; no ledger is touched. Safe mid-proof.
        "20261106060953_AddOneVerifiedNumberPerPerson",
        // ── Reviewed 2026-11-06 (spec: plr-d10 lane MU-2); Down() read in full. Up() CREATEs ssf.farm_personal_invitations
        //    (FORCE RLS on its own farm_id, three policies; SELECT + INSERT + UPDATE for the app role, DELETE and TRUNCATE
        //    revoked — current state with a status, not a ledger) and ADDs three nullable farm_memberships columns with one
        //    CHECK. Down() drops the policies, the table, the CHECK and the three columns — only what Up() added. No
        //    append-only ledger, policy or privilege of another table is touched. Safe to revert and re-apply mid-proof.
        "20261106063315_AddPersonalInvitations",
        // 20261106212345_PersonalInvitationsGoWithTheirFarm (lane MU-2 fix round 1, L-10): Up() and Down() read in full —
        //    drops and re-adds the invitation table's farm foreign key (CASCADE; Down() RESTRICT). No grant, policy or
        //    append-only ledger is touched; the app role still holds no DELETE on the invitations. Safe mid-proof.
        "20261106212345_PersonalInvitationsGoWithTheirFarm",
        // ── Reviewed 2026-11-06 (spec: plr-d10 lane RATE-1 part A, founder D-72); Down() read in full: drops the two policies
        //    on ssf.farm_rates and the table (with its CHECKs and indexes) — only what Up() added. Up() creates the table
        //    FORCE-RLS and APPEND-ONLY BY PRIVILEGE with its own effective-privilege guard (it is on AppendOnlyLedgers above).
        //    Touches no other ledger's grants. Safe to revert and re-apply mid-proof.
        "20261106112244_AddFarmRates",
        // ── Reviewed 2026-11-07 (spec: plr-d10 lane BILL-1, founder D-12); Down() read in full: drops the two policies on
        //    ssf.cost_entry_approvals, the table (with its CHECK and indexes) and the additive cost_entries.content_version
        //    column — only what Up() added. Up() creates the table FORCE-RLS and APPEND-ONLY BY PRIVILEGE with its own
        //    effective-privilege guard (it is on AppendOnlyLedgers above). Touches no other ledger's grants. Safe to revert and
        //    re-apply mid-proof.
        "20261106221812_AddCostEntryApprovals",
        // ── Reviewed 2026-11-07 (spec: plr-d10 lane RLS-2, F113); Down() read in full: drops the policies Up() created on
        //    ssf.day_ledgers, day_ledger_allocations, log_tasks, planned_activities (and the February *_legacy_financev2
        //    tables, when present) and takes those tables back out of RLS — only what Up() added. Up() adds ENABLE + FORCE
        //    RLS and policies only: no grant, privilege or append-only ledger is touched. Safe to revert and re-apply mid-proof.
        "20261107034303_AddRlsToDayLedgersLogTasksAndPlannedActivities",
        // ── Reviewed 2026-11-07 (spec: plr-d10 lane NP-1, founder D-56 / CTO call D-85); Down() read in full: drops the CHECK
        //    ck_refresh_tokens_device_check and the two nullable columns device_check / device_check_answered_at_utc on
        //    public.refresh_tokens (USER context; the ShramSafal migrator never reverts or re-applies it, it only shares the
        //    scratch database's history table). No grant, policy or append-only ledger is touched. Safe mid-proof.
        "20261107061500_AddNewPhoneQuestion",
        // ── Reviewed 2026-11-07 (spec: plr-d10 lane IT1c, D-107 B / D-108 3); Down() read in full: drops the five new
        //    ssf.input_library_* tables (with their policies, indexes and seeded rows) and nothing else. Up() creates those tables,
        //    seeds source 1, puts them under ENABLE + FORCE RLS and adds ONE grant: SELECT on those five new tables to agrisync_app
        //    (the deny-write policies still block its writes). No existing grant, privilege or append-only ledger is touched. Safe to
        //    revert and re-apply mid-proof.
        "20261107080000_AddInputLibrary",
        // ── Reviewed 2026-11-08 (spec: dfes-input-truth-and-mix-check-2026-11-06 lane IT2, founders D-92 / D-95); Down() read in
        //    full: drops the two policies on ssf.input_identity_assertions and the table (its CHECKs, indexes and foreign keys go
        //    with it) - only what Up() added. Up() creates that table FORCE-RLS and APPEND-ONLY BY PRIVILEGE with its own
        //    effective-privilege guard (it is on AppendOnlyLedgers above). It adds no column to any existing table and touches no
        //    other ledger's grants. Safe to revert and re-apply mid-proof.
        "20261108090000_AddInputIdentityAssertions",
        // ── Reviewed 2026-11-08 (spec: plr-d10 lane SCH-A, founder D-74); Down() read in full: it REFUSES while any
        //    ssf.schedule_checks row exists (none here), then drops ssf.schedule_checks, ssf.schedule_template_stages and the
        //    nullable columns Up() added - only what Up() added. Up() creates schedule_checks APPEND-ONLY BY PRIVILEGE with its
        //    own effective-privilege guard (it is on AppendOnlyLedgers above) and touches no other ledger's grants. Safe to
        //    revert and re-apply mid-proof.
        "20261108120000_AddScheduleCheckAndStoredDays",
        // ── Reviewed 2026-11-08 (spec: plr-d10 lane L8b-1F, founders D-82 / D-91); Down() read in full: drops the two CHECKs and the two
        //    nullable columns Up() added to ssf.schedule_subscriptions - only what Up() added. Up() touches no ledger, no grant and no
        //    privilege (the table keeps its table-level grants and its row-level security). Safe to revert and re-apply mid-proof.
        "20261108150000_AddScheduleSubscriptionOriginAndCheck",
        // ── Reviewed 2026-11-08 (spec: plr-d10 lane L8c-1, founder D-24c); Down() read in full: drops the four policies and the two new
        //    tables - only what Up() added. Up() grants SELECT, INSERT, UPDATE on its own two tables and revokes DELETE / TRUNCATE
        //    there; it touches no existing ledger, grant or privilege. Safe to revert and re-apply mid-proof.
        "20261108180000_AddPlannedWork",
        // ── Reviewed 2026-11-09 (spec: plr-d10 lane L8b-3, founder D-74); Up() and Down() read in full: ssf.schedule_subscriptions only (not a ledger):
        //    a nullable column, its back-fill, two CHECKs, two partial unique indexes. No grant or privilege is touched anywhere. Down() raises while any
        //    plot-season follows two or more schedules (this proof's data has none), else drops only what Up() added. Safe to revert and re-apply mid-proof.
        "20261109090000_AllowThreePlusOneSchedulesPerPlot",
        // ── Reviewed 2026-11-09 (spec: plr-d10 lane SCH-OWN, founders D-74 / D-82); Up() and Down() read in full: ssf.schedule_templates only (not a ledger): a
        //    nullable column, a partial index, a foreign key to ssf.farms, two partial unique indexes. No grant or privilege is touched anywhere. Down() raises
        //    while a schedule row names a farm (this proof's data has none), else drops only what Up() added. Safe to revert and re-apply mid-proof.
        "20261109120000_AddScheduleTemplateOwnFarm",
        // ── Reviewed 2026-11-10 (spec: plr-d10 lane SCH-OWN-c, founder D-137); Up() and Down() read in full: ssf.schedule_templates only (not a ledger): a
        //    nullable owner_user_id and four nullable tag columns, one UPDATE converting SOWN-a's own-farm rows to their farm's owner, two partial unique indexes
        //    re-keyed, SOWN-a's own-farm column dropped with its foreign key and index. No grant or privilege is touched anywhere. Down() raises while any row has an owner
        //    or a tag (this proof's data has none), else rebuilds SOWN-a's shape and drops only what Up() added. Safe to revert and re-apply mid-proof.
        "20261110120000_ScheduleTemplateOwnerAndMadeFor",
        // ── Reviewed 2026-11-11 (spec: plr-d10 lane REM-1, founder D-78 / D-84 = 1); Up() and Down() read in full: Up() adds one nullable column to
        //    ssf.planned_work and creates two tables, ssf.farm_reminder_settings and ssf.reminder_always_show, granting SELECT, INSERT, UPDATE and DELETE on
        //    THOSE TWO (current state, not ledgers; the history is the append-only audit row) to agrisync_app. It grants nothing on any ledger and revokes
        //    nothing from any ledger. Down() drops the policies, the two tables and the column. Safe to revert and re-apply mid-proof.
        "20261111090000_AddReminderSettings",
        // ── Reviewed 2026-11-13 (spec: plr-d10 lane ATT-W, R29); Up() and Down() read in full: Up() creates ssf.schedule_step_moves (FORCE RLS, its two
        //    policies) APPEND-ONLY BY PRIVILEGE with its own effective-privilege guard (it is on AppendOnlyLedgers above) and touches no
        //    other ledger's grants; it adds no column to any existing table. Down() drops its two policies and the table - only what
        //    Up() added. Safe to revert and re-apply mid-proof.
        "20261113090000_AddScheduleStepMoves",
        // ── Reviewed 2026-11-13 (spec: plr-d10 lane CMP-D3, founder D-68 round 2); Up() and Down() read in full: Up() creates ssf.log_practice_reasons (FORCE RLS, its
        //    tenant policy) APPEND-ONLY BY PRIVILEGE with its own effective-privilege guard (it is on AppendOnlyLedgers above) and touches no other
        //    ledger's grants; it adds no column to any existing table. Down() drops its policy and the table - only what Up() added. Safe to revert and
        //    re-apply mid-proof.
        "20261113120000_AddLogPracticeReasons",
        // ── Reviewed 2026-11-17 (spec: plr-d10 lane SCH-ID-S, founder D-146); Up() and Down() read in full: Up() creates ssf.pictures only (FORCE RLS, four
        //    policies, SELECT + INSERT + UPDATE + DELETE for the app role on THIS new table - current state, not a ledger - and a TRUNCATE revoke on it); it
        //    adds no column to any existing table and grants or revokes nothing on any ledger. Down() REFUSES while a picture row exists (the proof's data has
        //    none), else drops its four policies and the table - only what Up() added. Safe to revert and re-apply mid-proof.
        "20261117041736_AddPictures",
        // ── Reviewed 2026-11-19 (spec: facts-card-input-truth-2026-11-19, lane FACTS slice B); Up() and Down() read in full: Up() adds two NULLABLE columns
        //    (method, carrier_water_litres) to ssf.application_input_items and creates ssf.input_use_facts and ssf.input_use_ingredients (FORCE RLS on their own
        //    farm_id, a read policy, SELECT + INSERT + DELETE for the app role and a revoke of UPDATE and TRUNCATE with its own effective-privilege guard - derived,
        //    rebuildable rows, not a ledger). It grants or revokes nothing on any append-only ledger. Down() drops the four policies, both tables and the two
        //    columns - only what Up() added. Safe to revert and re-apply mid-proof.
        "20261119105639_AddInputUseFacts",
        // ── Reviewed 2026-11-20 (spec: plr-d10 lane GRP-1a, owner-named groups of plots); Up() and Down() read in full: Up() adds ONE NULLABLE column (group_name,
        //    varchar(30)) to ssf.plots - current state, not a ledger - and nothing else: it grants or revokes nothing, on any table or ledger, and creates no table.
        //    Down() is DATA-DESTROYING by design: it drops that one column (a rollback loses every group name typed since; the plots stay), and the deploy rollback
        //    plan relies on the snapshot, not on Down(). Safe to revert and re-apply mid-proof (re-Up recreates the column empty).
        "20261120111737_AddPlotGroupName",
        // ── Reviewed 2026-11-21 (spec: plr-d10 lane DFES-Q, founder D-B / D-D / D-E); Up() and Down() read in full: Up() adds NINE NULLABLE columns to
        //    ssf.question_events (asked_user_id, prompt_text, prompt_origin, question_kind, source_refs, schedule_card_ref, deviation_reason_code,
        //    deviation_challenge, photo_attachment_id) and one index on (farm_id, asked_user_id) - that ledger's grants are untouched, it stays append-only
        //    by privilege - and creates ssf.question_photo_checks (FORCE RLS, its tenant policy) APPEND-ONLY BY PRIVILEGE with its own effective-privilege
        //    guard (it is on AppendOnlyLedgers above); it grants or revokes nothing on any other ledger. Down() drops the policy, the new table, the index
        //    and the nine columns - only what Up() added (DATA-DESTROYING for those columns and checks, by design). Safe to revert and re-apply mid-proof.
        "20261121032701_AddDfesQuestionContext",
        // spec: trusted-control-room-2026-11-20 (plan CR-3, Task A2) - Reviewed 2026-11-21; Up() and Down() read in full: Up() creates ssf.control_room_people only (no RLS by design;
        //    SELECT + INSERT + UPDATE for the app role on THIS new table - current state, not a ledger - and a DELETE and TRUNCATE revoke on it with its own effective-privilege
        //    guard); it adds no column to any existing table and grants or revokes nothing on any ledger. Down() raises while a row exists (the proof's data has none), else drops
        //    only the table. Safe to revert and re-apply mid-proof.
        "20261121090000_AddControlRoomPeople",
        // spec: trusted-control-room-2026-11-20 (CR-3 fix wave S-A1, founder D-159) - Reviewed 2026-11-22; Up() and Down() read in full: Up() adds
        //    the column purpose (smallint NOT NULL DEFAULT 1) to public.otp_challenges, swaps its one-pending-per-phone unique index for one per phone
        //    and purpose, and adds the CHECK ck_otp_challenges_purpose; Down() drops the CHECK, expires any pending door code, swaps the index back and
        //    drops the column. USER context: the ShramSafal migrator never reverts or re-applies it, it only shares the scratch database's history
        //    table. No GRANT, REVOKE, policy, ownership change or append-only ledger is touched. Safe mid-proof.
        "20261122090000_AddOtpChallengePurpose",
        // ── Reviewed 2026-11-23 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, slice 2); Up() and Down() read in full: Up() creates ssf.schedule_tasks and
        //    ssf.schedule_challenges (FORCE RLS, their own tenant columns, a tenant trigger, SELECT + INSERT only for the app role) and adds two NULLABLE columns to
        //    ssf.schedule_template_stages. It GRANTs and REVOKEs on those two new tables only; no ledger this suite asserts about is touched. Down() REFUSES while
        //    any task, challenge or stage sign exists and otherwise drops exactly what Up() added, so on this harness's empty schema it reverts and re-applies mid-proof.
        "20261123020241_AddScheduleTaskFormat",
        // ── Reviewed 2026-11-23 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, slice 3); Up() and Down() read in full: Up() creates ssf.own_schedule_items and
        //    ssf.own_schedule_item_revisions (FORCE RLS on their own farm_id, an owner/place trigger). It GRANTs SELECT, INSERT, UPDATE and REVOKEs DELETE, TRUNCATE on the
        //    items, GRANTs SELECT, INSERT and REVOKEs UPDATE, DELETE, TRUNCATE on the revisions - those two new tables only; no ledger this suite asserts about is touched.
        //    Down() REFUSES while any own work or revision exists and otherwise drops exactly what Up() added, so on this harness's empty schema it reverts and re-applies.
        "20261123040137_AddOwnScheduleItems",
        // ── Reviewed 2026-11-23 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, slice 5); Up() and Down() read in full: Up() adds nullable columns, partial
        //    indexes, CHECKs and a link trigger to ssf.planned_work (its grants unchanged), and creates ssf.schedule_task_events (FORCE RLS on its own farm_id, a place
        //    trigger), GRANTing SELECT, INSERT and REVOKEing UPDATE, DELETE, TRUNCATE on that new table only; no ledger this suite asserts about is touched. Down()
        //    REFUSES while any linked plan or answer exists and otherwise drops exactly what Up() added, so on this harness's empty schema it reverts and re-applies.
        "20261123071136_AddScheduleFeed",
        // ── Reviewed 2026-11-23 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, slice 7); Up() and Down() read in full: four NULLABLE columns (ssf.schedule_templates.chain_id;
        //    ssf.schedule_checks.checked_task_keys / checked_challenge_keys / content_hash) and one index. No GRANT or REVOKE: the append-only ledger ssf.schedule_checks keeps
        //    SELECT / INSERT only (grants are per table). Down() REFUSES while any of the columns holds a value and otherwise drops exactly what Up() added, so on this
        //    harness's empty schema it reverts and re-applies.
        "20261123113122_AddScheduleReferenceFormat",
        // spec: voice-instant-phase-a-2026-11-23 - Up() and Down() read in full: each is ONE data-only UPDATE of ssf.ai_provider_configs
        // (transcriber_provider, structurer_provider, modified_at_utc). No table, policy, grant or seat; safe to revert and re-apply mid-proof.
        "20261124090000_SetVoiceProvidersToSarvam",
        // ── Reviewed 2026-11-24 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, slice 9); Up() and Down() read in full: Up() creates ssf.own_schedule_item_origins (FORCE RLS
        //    on its own farm_id, the existing owner/place trigger). It GRANTs SELECT, INSERT and REVOKEs UPDATE, DELETE, TRUNCATE on that new table only; no ledger this suite
        //    asserts about is touched. Down() REFUSES while any origin exists and otherwise drops exactly what Up() added, so on this harness's empty schema it reverts and re-applies.
        "20261124124837_AddOwnScheduleItemOrigins",
        // ── Reviewed 2026-11-25 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, slice 11); Up() and Down() read in full: Up() creates ssf.own_schedule_season_carries (FORCE RLS
        //    on its own farm_id, the existing owner/place trigger). It GRANTs SELECT, INSERT and REVOKEs UPDATE, DELETE, TRUNCATE on that new table only; no ledger this suite
        //    asserts about is touched. Down() REFUSES while any row exists and otherwise drops exactly what Up() added, so on this harness's empty schema it reverts and re-applies.
        "20261124220806_AddOwnScheduleSeasonCarries",
        // ── Reviewed 2026-11-25 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, slice 12b); Up() and Down() read in full: Up() creates ssf.schedule_owner_clips, ssf.schedule_owner_messages and
        //    ssf.schedule_owner_message_states (FORCE RLS each) and adds one nullable column to ssf.own_schedule_item_revisions. It GRANTs SELECT, INSERT and REVOKEs UPDATE, DELETE, TRUNCATE on the three new
        //    tables only; no ledger this suite asserts about is touched. Down() REFUSES while any row exists and otherwise drops exactly what Up() added, so on this harness's empty schema it reverts and re-applies.
        "20261125030530_AddScheduleOwnerVoice",
        // ── Reviewed 2026-11-25 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, slice 13); Up() and Down() read in full: Up() creates ssf.schedule_totals_excluded_farms (FORCE RLS; every privilege REVOKEd from the app role),
        //    the SECURITY DEFINER function ssf.schedule_chain_totals (EXECUTE for the app role only) and an owner-only SELECT policy on eight tables. It GRANTs nothing on any ledger this suite asserts about and touches none of them.
        //    Down() REFUSES while the list has any row and otherwise drops exactly what Up() added, so on this harness's empty schema it reverts and re-applies.
        "20261125120000_AddScheduleTotals",
        // ── Reviewed 2026-11-27 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, repair D-9); Up() and Down() read in full: Up() creates six new tables (ssf.farm_water_sources, farm_motors, farm_power_times,
        //    farm_machines, plot_water_setups, plot_water_links; FORCE RLS each). It GRANTs SELECT, INSERT, UPDATE and REVOKEs DELETE, TRUNCATE on those six tables only; no ledger this suite asserts about is touched.
        //    Down() REFUSES while any row exists and otherwise drops exactly what Up() added, so on this harness's empty schema it reverts and re-applies.
        "20261127020000_AddFarmSetup",
        // ── Reviewed 2026-11-27 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, repair D-177); Up() and Down() read in full: Up() adds ONE boolean column (NOT NULL DEFAULT false) to ssf.farms. It GRANTs and
        //    REVOKEs nothing and touches no ledger this suite asserts about. Down() REFUSES while any farm has the switch on and otherwise drops the column, so on this harness's schema it reverts and re-applies.
        "20261127021000_AddFarmOwnBillApprovalSwitch",
        // ── Reviewed 2026-11-27 by its author (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, pilot lane PERM); Up() and Down() read in full: Up() adds ONE boolean column (NOT NULL DEFAULT false) to
        //    ssf.farms and ONE nullable column with its CHECK to ssf.daily_logs. It GRANTs and REVOKEs nothing and touches no ledger this suite asserts about. Down() REFUSES while any value is stored and
        //    otherwise drops exactly those, so on this harness's schema it reverts and re-applies.
        "20261127030000_AddMoneyPrivateSwitch",
        // ── Reviewed 2026-11-27 by its author (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, pilot lane PERM); Up() and Down() read in full: Up() adds TWO nullable columns with one CHECK to
        //    ssf.farm_memberships. It GRANTs and REVOKEs nothing and touches no ledger this suite asserts about. Down() REFUSES while any seat is limited and otherwise drops exactly those, so on this
        //    harness's schema it reverts and re-applies.
        "20261127031000_AddMemberWorkKinds",
        // ── Reviewed 2026-11-27 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, pilot lane IDENT S2); Up() and Down() read in full: a User-context migration (public schema;
        //    the ShramSafal migrator never reverts or re-applies it, it only shares the scratch database's history table). Up() creates the four public.lgd_* reference tables,
        //    GRANTs SELECT and REVOKEs INSERT, UPDATE, DELETE, TRUNCATE on those four new tables only; no ledger this suite asserts about is touched. Down() drops exactly
        //    those four tables.
        "20261127040000_AddLgdPlaceList",
        // ── Reviewed 2026-11-27 (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, pilot lane IDENT S1); Up() and Down() read in full: a User-context migration (public schema;
        //    the ShramSafal migrator never reverts or re-applies it). Up() creates public.user_identity_profiles and GRANTs SELECT, INSERT, UPDATE on that new table only;
        //    no ledger this suite asserts about is touched. Down() refuses while any card exists and otherwise drops the table.
        "20261127041000_AddPersonIdentityProfile",
        // ── Reviewed 2026-11-28 by its author (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, part 03 B4); Up() and Down() read in full: Up() adds THREE nullable columns
        //    (answer_mode, answer_code, product_name) to ssf.question_events. It GRANTs and REVOKEs nothing, so that ledger stays append-only exactly as before (a new column
        //    inherits the table's privileges). Down() drops exactly those three, so on this harness's schema it reverts and re-applies.
        "20261128091742_AddProductPurposeAnswers",
        // ── Reviewed 2026-11-30 by its author (spec: farmer-experiments-fis-2026-11-30, Task S2); Up() and Down() read in full: Up() adds seven new ssf.experiment* tables
        //    (six of them append-only by its own GRANT/REVOKE with the effective-privilege guard) and one column on ssf.farm_memberships. It grants and revokes nothing on
        //    an existing ledger. Down() refuses while any experiment row exists or any seat is switched on (none is in this proof) and otherwise drops exactly what Up() added.
        "20261130071724_AddFarmerExperiments",
        // ── Reviewed 2026-12-05 by its author (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, register S4 slice 2); Up() and Down() read in full: Up() creates one
        //    table, ssf.daily_log_plot_entries, GRANTs SELECT, INSERT, DELETE (REVOKEs UPDATE, TRUNCATE where held) on that new table only, with the effective-privilege
        //    guard; and adds three nullable columns to ssf.schedule_subscriptions (adoption_decided_at_utc, state_decided_at_utc, day_zero_is_statement) with no
        //    back-fill and no change of grant there. No ledger this suite asserts about is touched. Down() refuses while any row of the new table exists, and while any
        //    followed schedule keeps a decision time or has day_zero_is_statement false (this proof makes neither); otherwise it drops the three columns and the table.
        "20261204225411_AddDailyLogPlotEntries",
        // ── Reviewed 2026-12-06 by its author (spec: plr-d10-schedule-mechanism-pilot-2026-11-22, register G69); Up() and Down() read in full: Up() creates ONE index on
        //    ssf.audit_events (farm_id, action) and nothing else: it grants and revokes nothing, so that ledger stays append-only exactly as before. Down() drops the index.
        "20261206005239_AddAuditEventsFarmActionIndex",
        // ── Reviewed 2026-12-06 by its author (register G21; founder D-20); Up() and Down() read in full: Up() adds two nullable columns to ssf.test_instances
        //    (sent_by_user_id, sent_at_utc) and nothing else: it grants and revokes nothing and touches no ledger asserted here. Down() refuses while any test
        //    keeps a recorded "sample sent" (this proof makes none) and otherwise drops the two columns.
        "20261206010521_AddTestSampleSent",
        // ── Reviewed 2026-12-06 by its author (register G15); Up() and Down() read in full: Up() adds ONE boolean column (default false) to ssf.farms,
        //    ask_packet_photo_every_time, and nothing else: it grants and revokes nothing and touches no ledger asserted here. Down() refuses while any farm
        //    has it on (this proof turns none on) and otherwise drops that column.
        "20261206011602_AddFarmPacketPhotoAskSwitch", "20261206042119_AddLabourAssignmentStatedFields", "20261206091706_AddFarmRatePurpose",
        // ── Reviewed 2026-12-07 by its author (plot boundary measured in the field); Up() and Down() read in full: Up() creates ONE new table, ssf.plot_boundaries,
        //    and grants SELECT, INSERT, UPDATE on that table alone to the app role (revoking DELETE and TRUNCATE there): no ledger asserted here is touched. Down()
        //    refuses while any boundary row exists (this proof makes none) and otherwise drops the table and its trigger function.
        "20261207094705_AddPlotBoundaries",
        // ── Reviewed 2026-12-11 (spec: plr-d10 pilot APK day, lane A); Down() read in full: a User-context migration (public schema; the ShramSafal
        //    migrator never reverts or re-applies it). Up() creates public.pilot_codes and, role-guarded, GRANTs SELECT, UPDATE and REVOKEs INSERT,
        //    DELETE, TRUNCATE, REFERENCES, TRIGGER on that new table only; no ledger this suite asserts about is touched. Down() refuses while any
        //    code exists (this proof issues none) and otherwise drops the table.
        "20261210040035_AddPilotCodes",
        // ── Reviewed 2026-12-11 (spec: plr-d10 pilot APK day, lane A); Down() read in full: Up() adds two nullable columns to ssf.farms
        //    (stated_area_acres, stated_area_set_at_utc) and one CHECK, and nothing else: it grants and revokes nothing and touches no ledger asserted
        //    here. Down() refuses while any farm states an area (this proof states none) and otherwise drops the CHECK and both columns.
        "20261210191525_AddFarmStatedArea",
        // ── Reviewed 2026-12-11 (spec: trusted-control-room-2026-11-20, pilot plan v2 T3); Up() and Down() read in full (by their author): Up()
        //    creates ONE new table, ssf.pilot_research_events, APPEND-ONLY BY PRIVILEGE with its own effective-privilege guard (it is on
        //    AppendOnlyLedgers above): REVOKE ALL, then SELECT, INSERT for the app role; the guard raises on any other privilege. It touches no other ledger's grants.
        //    Down() refuses while any research event exists (this proof makes none) and otherwise drops the table. Safe to revert and re-apply.
        "20261211081958_AddPilotResearchEvents",
        // ── Reviewed 2026-12-11 (spec: trusted-control-room-2026-11-20, pilot plan v2 T5); Up() and Down() read in full (by their author): Up()
        //    adds ONE nullable boolean column, ssf.daily_logs.from_sample_plot, with no default, back-fill, index, policy or grant. It touches no
        //    ledger's grants. Down() refuses while any record says whether it was made on a sample plot (this proof says none) and otherwise
        //    drops the column. Safe to revert and re-apply.
        "20261211144854_AddDailyLogFromSamplePlot",
        // ── Reviewed 2026-12-14 (spec: trusted-control-room-2026-11-20, pilot plan v2 T15); Up() and Down() read in full (by their author): Up()
        //    creates ONE new table, ssf.pilot_actions, APPEND-ONLY BY PRIVILEGE with its own effective-privilege guard (it is on AppendOnlyLedgers
        //    above): REVOKE ALL, then SELECT, INSERT for the app role; the guard raises on any other privilege. It touches no other ledger's grants.
        //    Down() refuses while any action row exists (this proof makes none) and otherwise drops the table. Safe to revert and re-apply.
        "20261214091913_AddPilotActions",
        // ── Reviewed 2026-12-14 (spec: trusted-control-room-2026-11-20, pilot plan v2 T13); Up() and Down() read in full (by their author): Up()
        //    creates ONE new table, ssf.pilot_monthly_costs, APPEND-ONLY BY PRIVILEGE with its own effective-privilege guard (it is on
        //    AppendOnlyLedgers above): REVOKE ALL, then SELECT, INSERT for the app role; the guard raises on any other privilege. It touches no
        //    other ledger's grants. Down() refuses while any cost row exists (this proof makes none) and otherwise drops the table. Safe to
        //    revert and re-apply.
        "20261214184901_AddPilotMonthlyCosts",
        // ── Reviewed 2026-12-14 (spec: trusted-control-room-2026-11-20, pilot plan v2 T17); Up() and Down() read in full (by their author): Up()
        //    creates ONE new table, ssf.pilot_farm_profiles, APPEND-ONLY BY PRIVILEGE with its own effective-privilege guard (it is on
        //    AppendOnlyLedgers above): REVOKE ALL, then SELECT, INSERT for the app role; the guard raises on any other privilege. It touches no
        //    other ledger's grants. Down() refuses while any profile row exists (this proof makes none) and otherwise drops the table. Safe to
        //    revert and re-apply.
        "20261214201937_AddPilotFarmProfiles",
        // ── Reviewed 2026-12-15 (spec: trusted-control-room-2026-11-20, pilot plan v2 T18); Up() and Down() read in full (by their author): Up()
        //    creates ONE new table, ssf.pilot_voice_checks (its own CHECKs, two indexes, a self foreign key for corrections, no farm column, no policy) and,
        //    role-guarded, REVOKEs ALL then GRANTs SELECT, INSERT on that table alone (an allow-list guard). It is on AppendOnlyLedgers above; the guard raises on any other privilege. It touches no other ledger's grants. Safe to revert and re-apply.
        //    Down() refuses while any check row exists (this proof makes none) and otherwise drops the table.
        "20261214221218_AddPilotVoiceChecks",
        // ── Reviewed 2026-12-15 (spec: trusted-control-room-2026-11-20, pilot plan v2 T19); Up() and Down() read in full (by their author): Up()
        //    creates ONE new table, ssf.pilot_changes (its own CHECKs, two indexes, a self foreign key for corrections, no farm column, no policy) and,
        //    role-guarded, REVOKEs ALL then GRANTs SELECT, INSERT on that table alone (an allow-list guard). It is on AppendOnlyLedgers above; the guard raises on any other privilege. It touches no other ledger's grants. Safe to revert and re-apply.
        //    Down() refuses while any change row exists (this proof makes none) and otherwise drops the table.
        "20261214225003_AddPilotChanges",
        // ── Reviewed 2026-12-15 (spec: trusted-control-room-2026-11-20, pilot plan v2 T14, the founder can Take); Up() and Down() read in full (by their
        //    author): Up() changes ONE table, ssf.pilot_actions: owner_person_id drops NOT NULL, one new column owner_is_founder boolean NOT NULL DEFAULT
        //    false, one CHECK ck_pilot_actions_one_owner_kind ((owner_person_id IS NULL) = owner_is_founder). No grant changes: the app role keeps SELECT, INSERT on the whole table (it stays on AppendOnlyLedgers above). Safe to revert and re-apply.
        //    Down() refuses while any row is the founder's (this proof makes none) and otherwise drops the CHECK and the column and restores NOT NULL.
        "20261215055030_AddPilotActionFounderOwner",
        // ── Reviewed 2026-12-16 by its author (spec: r14-test-build-review-repair-plan-2026-12-14, R16 L5 land preparation); Up() and Down() read
        //    in full: Up() adds two nullable date columns to ssf.crop_cycles (preparation_started_on, day_one_on) and one CHECK, and nothing else:
        //    it grants and revokes nothing and touches no ledger asserted here. Down() refuses while any season carries either column (this proof
        //    makes none) and otherwise drops the CHECK and both columns.
        "20261216093454_AddCropCyclePreparation",
        // ── Reviewed 2027-01-02 by its author (spec: r18-build-plan-2026-12-31, F1 and F6 option B); Up() and Down() read in full: Up() adds three
        //    nullable boolean columns to ssf.farm_memberships and back-fills the two experiment rights of a कामगार seat whose old switch is on; it
        //    grants and revokes nothing and touches no ledger asserted here. Down() drops the three columns.
        "20270102090000_AddSeatRights",
    ];

    private static readonly Guid Farm = Guid.Parse("a0a00000-1111-4111-8111-000000000001");
    private static readonly Guid Mark = Guid.Parse("a0a00000-2222-4222-8222-000000000001");
    private static readonly Guid Farmer = Guid.Parse("a0a00000-3333-4333-8333-000000000001");
    private static readonly Guid PlantedCorrection = Guid.Parse("a0a00000-4444-4444-8444-000000000001");

    private string _adminConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _superuserConn = string.Empty;
    private string _appConn = string.Empty;

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();

        _scratchDbName = $"ssf_ledger_grants_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(_adminConn))
        {
            await admin.OpenAsync();
            await using var create = admin.CreateCommand();
            create.CommandText = $"CREATE DATABASE \"{_scratchDbName}\"";
            await create.ExecuteNonQueryAsync();
        }

        _superuserConn = new NpgsqlConnectionStringBuilder(_adminConn) { Database = _scratchDbName }.ConnectionString;
        _appConn = new NpgsqlConnectionStringBuilder(_superuserConn)
        {
            Username = AppRoleUser,
            Password = AppRolePassword,
        }.ConnectionString;

        await IntegrationMigrationChain.ApplyAsync(_superuserConn);
        await AssertAppRoleIsNotVacuousAsync(quiet: true);

        // One real correction row, planted as superuser (RLS bypassed), so every
        // UPDATE/DELETE/TRUNCATE below has something to change or destroy.
        await ExecuteAsSuperuserAsync($"""
            INSERT INTO {Corrections}
                ("Id", attendance_mark_id, farm_id, changed_field, original_value, new_value,
                 corrected_by_user_id, corrected_at_utc)
            VALUES (@id, @mark, @farm, 'day_mark', 'Full', 'Half', @farmer, NOW());
            """, ("id", PlantedCorrection), ("mark", Mark), ("farm", Farm), ("farmer", Farmer));
    }

    public async Task DisposeAsync()
    {
        if (string.IsNullOrEmpty(_scratchDbName) || string.IsNullOrEmpty(_adminConn))
        {
            return;
        }

        try
        {
            await using var admin = new NpgsqlConnection(_adminConn);
            await admin.OpenAsync();
            await using var drop = admin.CreateCommand();
            drop.CommandText = $"DROP DATABASE IF EXISTS \"{_scratchDbName}\" WITH (FORCE)";
            await drop.ExecuteNonQueryAsync();
        }
        catch
        {
            // Best-effort teardown; a leaked scratch database is harmless.
        }
    }

    // ═════════════════════════════════════════════════════════════════════════
    // 1. The whole privilege-append-only family, as the app role sees it.
    // ═════════════════════════════════════════════════════════════════════════

    [Fact]
    public async Task No_append_only_ledger_lets_the_app_role_update_delete_or_truncate_but_every_one_still_appends_and_reads()
    {
        await AssertAppRoleIsNotVacuousAsync();

        var held = new List<string>();
        var missing = new List<string>();
        output.WriteLine("[EVIDENCE] === effective privileges of agrisync_app, asked on its own connection ===");
        foreach (var ledger in AppendOnlyLedgers)
        {
            var row = new List<string>();
            foreach (var privilege in new[] { "SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE" })
            {
                var has = await AppHasPrivilegeAsync(ledger, privilege);
                row.Add($"{privilege}={has}");
                if (ForbiddenPrivileges.Contains(privilege) && has)
                {
                    held.Add($"{ledger} {privilege}");
                }

                if (privilege is "SELECT" or "INSERT" && !has)
                {
                    missing.Add($"{ledger} {privilege}");
                }
            }

            var (owner, acl) = await ReadOwnerAndAclAsync(ledger);
            output.WriteLine($"[EVIDENCE] {ledger,-34} {string.Join(" ", row)}  owner={owner} acl={acl}");
        }

        held.Should().BeEmpty(
            "a ledger that answers 'what did it say before' cannot be rewritable by the role every "
            + "request runs as. Before 20261017080742 ssf.attendance_mark_corrections failed this: its "
            + "migration granted only SELECT, INSERT, but BootstrapDbRoles' default privileges had "
            + "already handed the app role UPDATE and DELETE");
        missing.Should().BeEmpty(
            "and the fix must not over-reach: appending and reading are what these ledgers are for, "
            + "and a revoke that took INSERT would silently stop the history being recorded at all");

        // Recorded, not asserted: the one documented append-only table deliberately left
        // out of the migration, because creator erasure UPDATEs it by design.
        output.WriteLine(
            $"[EVIDENCE] NOT IN SCOPE ssf.labour_corrections UPDATE={await AppHasPrivilegeAsync("ssf.labour_corrections", "UPDATE")} "
            + "(ErasureWorker.AnonymizeLabourCorrectionsAsync relies on it; founder ruling 2026-08-27)");
    }

    // ═════════════════════════════════════════════════════════════════════════
    // 2. The defect and the fix, executed — produced by the migration's own
    //    Down() and Up(), so this cannot pass with an empty Up().
    // ═════════════════════════════════════════════════════════════════════════

    [Fact]
    public async Task The_attendance_correction_ledger_could_be_rewritten_before_the_migration_and_is_refused_after_it()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await AssertNoUnreviewedMigrationAfterThisOneAsync();

        var rowsBefore = await CountCorrectionsAsSuperuserAsync();
        rowsBefore.Should().Be(1, "the planted row must exist, or a refused DELETE proves nothing");

        // ═════ BEFORE: the migration's own Down() reproduces the shipped state. ═════
        await MigrateShramSafalToAsync(MigrationBefore);

        (await AppHasPrivilegeAsync(Corrections, "UPDATE")).Should().BeTrue(
            "LOADABILITY of the defect: on a freshly migrated database the app role holds UPDATE "
            + "through BootstrapDbRoles' default privileges");
        (await AppHasPrivilegeAsync(Corrections, "DELETE")).Should().BeTrue("and DELETE the same way");

        var updatedBefore = await TryAsAppAsync(
            $"UPDATE {Corrections} SET new_value = 'Absent' WHERE \"Id\" = @id");
        var deletedBefore = await TryAsAppAsync(
            $"DELETE FROM {Corrections} WHERE \"Id\" = @id");
        updatedBefore.Error.Should().BeNull("the defect, executed: the app role could rewrite history");
        updatedBefore.Affected.Should().Be(1);
        deletedBefore.Error.Should().BeNull("and could erase it");
        deletedBefore.Affected.Should().Be(1);
        (await CountCorrectionsAsSuperuserAsync()).Should().Be(rowsBefore,
            "both probes ran in transactions that were rolled back");

        // ═════ AFTER: the migration's own Up(). ═════════════════════════════════════
        await MigrateShramSafalToAsync(null);

        foreach (var privilege in ForbiddenPrivileges)
        {
            (await AppHasPrivilegeAsync(Corrections, privilege)).Should().BeFalse(
                $"{privilege} must be gone at the catalog after Up()");
        }

        // A catalog bit is not an enforcement proof. Issue the statements.
        var update = await TryAsAppAsync(
            $"UPDATE {Corrections} SET new_value = 'Absent' WHERE \"Id\" = @id");
        var delete = await TryAsAppAsync($"DELETE FROM {Corrections} WHERE \"Id\" = @id");
        var truncate = await TryAsAppAsync($"TRUNCATE {Corrections}");

        foreach (var (verb, attempt) in new[] { ("UPDATE", update), ("DELETE", delete), ("TRUNCATE", truncate) })
        {
            attempt.Error.Should().NotBeNull($"{verb} as agrisync_app must be REFUSED, not merely un-granted on paper");
            attempt.Error!.SqlState.Should().Be("42501",
                $"{verb} must be refused by the privilege system (insufficient_privilege), not fail for an "
                + "incidental reason another cluster might not have");
        }

        (await CountCorrectionsAsSuperuserAsync()).Should().Be(rowsBefore, "the refused statements destroyed nothing");

        // ── The other half: the real write still lands, and reads back. ──────────
        var appended = await AppendCorrectionAsAppAsync();
        appended.Should().Be(1, "INSERT is the ledger's purpose; a fix that took it would silence corrections");
        var readBack = await CountVisibleCorrectionsAsAppAsync();
        readBack.Should().Be(2, "SELECT still returns the planted row and the one just appended");

        output.WriteLine("[EVIDENCE] === attendance_mark_corrections, fresh shape (owner = migration superuser) ===");
        output.WriteLine($"[EVIDENCE] after Down(): UPDATE affected={updatedBefore.Affected} DELETE affected={deletedBefore.Affected} (both rolled back)");
        output.WriteLine($"[EVIDENCE] after Up():   UPDATE->{update.Error!.SqlState} DELETE->{delete.Error!.SqlState} TRUNCATE->{truncate.Error!.SqlState} (expect 42501 x3)");
        output.WriteLine($"[EVIDENCE] after Up():   INSERT affected={appended} rows visible to app={readBack} rows stored={await CountCorrectionsAsSuperuserAsync()}");
        output.WriteLine($"[EVIDENCE] acl after Up(): {(await ReadOwnerAndAclAsync(Corrections)).Acl}");
    }

    // ═════════════════════════════════════════════════════════════════════════
    // 3. App-owned: the shape where the application role runs the migrations.
    // ═════════════════════════════════════════════════════════════════════════

    [Fact]
    public async Task Where_the_app_role_owns_the_ledger_the_revoke_binds_its_statements_and_the_owner_regrant_limit_is_recorded()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await AssertNoUnreviewedMigrationAfterThisOneAsync();

        await MigrateShramSafalToAsync(MigrationBefore);
        await ExecuteAsSuperuserAsync($"ALTER TABLE {Corrections} OWNER TO {AppRoleUser}");

        var (ownerBefore, aclBefore) = await ReadOwnerAndAclAsync(Corrections);
        ownerBefore.Should().Be(AppRoleUser);
        foreach (var privilege in ForbiddenPrivileges)
        {
            (await AppHasPrivilegeAsync(Corrections, privilege)).Should().BeTrue(
                $"LOADABILITY: as owner the app role holds {privilege}, TRUNCATE included — TRUNCATE is "
                + "not a row operation, so row level security never sees it");
        }

        // The migration's Up() SQL, executed BY the app role, as an app-role runner would.
        var notices = await RunMigrationSqlAsync(_appConn, EnforceAppendOnlyLedgerGrants.UpSql);

        foreach (var privilege in ForbiddenPrivileges)
        {
            (await AppHasPrivilegeAsync(Corrections, privilege)).Should().BeFalse(
                $"revoking from the owner's own ACL entry removes {privilege} from its statements");
        }

        var update = await TryAsAppAsync($"UPDATE {Corrections} SET new_value = 'Absent' WHERE \"Id\" = @id");
        var truncate = await TryAsAppAsync($"TRUNCATE {Corrections}");
        update.Error.Should().NotBeNull("the owner's UPDATE must now be refused");
        update.Error!.SqlState.Should().Be("42501");
        truncate.Error.Should().NotBeNull("and its TRUNCATE");
        truncate.Error!.SqlState.Should().Be("42501");
        (await AppendCorrectionAsAppAsync()).Should().Be(1, "while the append still lands");

        notices.Should().Contain(n => n.Severity == "WARNING"
                && n.Text.Contains($"{Corrections} is owned by {AppRoleUser}", StringComparison.Ordinal),
            "the migration must SAY that containment holds against the app role's statements but not "
            + "against an owner, rather than let a green run imply more than it proved");

        // ── The known limit, recorded so nobody reads this ledger as owner-proof. ──
        var regrant = await TryAsAppAsync(
            $"GRANT UPDATE ON {Corrections} TO {AppRoleUser}; "
            + $"UPDATE {Corrections} SET new_value = 'Absent' WHERE \"Id\" = @id");
        regrant.Error.Should().BeNull(
            "RECORDED, NOT FIXED: an owner can always re-grant to itself. If this ever fails, ledger "
            + "ownership was moved off the app role — update the role-model decision record");
        regrant.Affected.Should().Be(1);
        (await AppHasPrivilegeAsync(Corrections, "UPDATE")).Should().BeFalse("the re-grant was rolled back");

        // ── Down() restores exactly the owner-default state, and Up() closes it again. ──
        await RunMigrationSqlAsync(_appConn, EnforceAppendOnlyLedgerGrants.DownSql);
        var restored = new Dictionary<string, bool>();
        foreach (var privilege in ForbiddenPrivileges)
        {
            restored[privilege] = await AppHasPrivilegeAsync(Corrections, privilege);
            restored[privilege].Should().BeTrue(
                $"where the app role owns the table, Down() gives back {privilege} — exactly what ownership "
                + "gave before Up()");
        }

        await RunMigrationSqlAsync(_appConn, EnforceAppendOnlyLedgerGrants.UpSql);
        (await AppHasPrivilegeAsync(Corrections, "TRUNCATE")).Should().BeFalse("and Up() is repeatable");

        output.WriteLine("[EVIDENCE] === attendance_mark_corrections, app-owned shape (Up SQL run AS agrisync_app) ===");
        output.WriteLine($"[EVIDENCE] before: owner={ownerBefore} acl={aclBefore}");
        output.WriteLine($"[EVIDENCE] after:  acl={(await ReadOwnerAndAclAsync(Corrections)).Acl}");
        output.WriteLine($"[EVIDENCE] UPDATE->{update.Error?.SqlState} TRUNCATE->{truncate.Error?.SqlState} (expect 42501)");
        output.WriteLine($"[EVIDENCE] owner self-regrant then UPDATE: affected={regrant.Affected} (RECORDED LIMIT, rolled back)");
        output.WriteLine($"[EVIDENCE] Down() restored: {string.Join(" ", restored.Select(kv => $"{kv.Key}={kv.Value}"))}");
        foreach (var notice in notices.Where(n => n.Severity == "WARNING"))
        {
            output.WriteLine($"[EVIDENCE] migration WARNING: {notice.Text}");
        }
    }

    // ═════════════════════════════════════════════════════════════════════════
    // 4. Inherited: the app role is a member of the role that owns the ledger.
    // ═════════════════════════════════════════════════════════════════════════

    [Fact]
    public async Task When_the_app_role_inherits_the_privilege_through_membership_the_migration_refuses_instead_of_recording_success()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await AssertNoUnreviewedMigrationAfterThisOneAsync();

        // Roles are CLUSTER-wide: a unique name, owning objects only in this scratch
        // database, removed in the finally below.
        var ownerRole = $"ssf_test_ledger_owner_{Guid.NewGuid():N}";
        try
        {
            await MigrateShramSafalToAsync(MigrationBefore);
            await ExecuteAsSuperuserAsync($"""
                CREATE ROLE {ownerRole} NOLOGIN;
                GRANT {ownerRole} TO {AppRoleUser};
                ALTER TABLE {Corrections} OWNER TO {ownerRole};
                """);

            PostgresException? refusal = null;
            try
            {
                await RunMigrationSqlAsync(_superuserConn, EnforceAppendOnlyLedgerGrants.UpSql);
            }
            catch (PostgresException ex)
            {
                refusal = ex;
            }

            refusal.Should().NotBeNull(
                "a REVOKE on agrisync_app cannot remove what it inherits from the owner role, so the "
                + "migration must stop rather than enter the history claiming an append-only ledger");
            refusal!.SqlState.Should().Be("P0001", "the refusal is the guard's own RAISE EXCEPTION");
            refusal.MessageText.Should().Contain(
                $"{Corrections} UPDATE via {ownerRole} (inherited by membership, table owner)",
                "the refusal must name the table, the privilege and the role it still flows through");
            refusal.MessageText.Should().Contain($"{Corrections} DELETE via {ownerRole}");
            refusal.MessageText.Should().Contain($"{Corrections} TRUNCATE via {ownerRole}");

            // The refusal reflects reality: the privilege really is still exercisable.
            var update = await TryAsAppAsync(
                $"UPDATE {Corrections} SET new_value = 'Absent' WHERE \"Id\" = @id");
            update.Error.Should().BeNull(
                "the app role can genuinely still rewrite the row through the membership — which is "
                + "exactly why the migration refused to report success");
            update.Affected.Should().Be(1);

            output.WriteLine("[EVIDENCE] === attendance_mark_corrections, inherited shape (app role is a member of the owner) ===");
            output.WriteLine($"[EVIDENCE] migration refused: SQLSTATE={refusal.SqlState}");
            output.WriteLine($"[EVIDENCE] message: {refusal.MessageText.Replace(ownerRole, "<test-owner-role>")}");
            output.WriteLine($"[EVIDENCE] hint: {refusal.Hint}");
            output.WriteLine($"[EVIDENCE] UPDATE as agrisync_app through the membership: affected={update.Affected} (rolled back)");
        }
        finally
        {
            await DropTestRoleAsync(ownerRole);
        }
    }

    // ═════════════════════════════════════════════════════════════════════════
    // Harness
    // ═════════════════════════════════════════════════════════════════════════

    private async Task AssertNoUnreviewedMigrationAfterThisOneAsync()
    {
        var opts = new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(_superuserConn).Options;
        await using var ctx = new ShramSafalDbContext(opts);
        var applied = await ctx.Database.GetAppliedMigrationsAsync();
        applied.Should().Contain(ThisMigration, "the migration under test must be part of the chain");

        var after = applied.Where(m => string.CompareOrdinal(m, ThisMigration) > 0).ToList();
        after.Should().BeSubsetOf(ReviewedMigrationsAfterThisOne,
            "these facts drive the migrator back past this migration and forward again, so every later "
            + "migration is reverted and re-applied inside the proof. Review its Down() and add it to "
            + "ReviewedMigrationsAfterThisOne — do not delete this guard. Unreviewed: "
            + string.Join(", ", after.Except(ReviewedMigrationsAfterThisOne)));
    }

    private async Task MigrateShramSafalToAsync(string? targetMigration)
    {
        var opts = new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(_superuserConn).Options;
        await using var ctx = new ShramSafalDbContext(opts);
        if (targetMigration is null)
        {
            await ctx.Database.MigrateAsync();
        }
        else
        {
            await ctx.Database.GetService<IMigrator>().MigrateAsync(targetMigration);
        }
    }

    /// <summary>
    /// Runs migration SQL in one transaction, as a migrator would, and returns every
    /// notice and warning it raised.
    /// </summary>
    private static async Task<List<(string Severity, string Text)>> RunMigrationSqlAsync(string connection, string sql)
    {
        var notices = new List<(string Severity, string Text)>();
        await using var db = new NpgsqlConnection(connection);
        db.Notice += (_, e) => notices.Add((e.Notice.InvariantSeverity, e.Notice.MessageText));
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        await using (var cmd = db.CreateCommand())
        {
            cmd.CommandText = sql;
            await cmd.ExecuteNonQueryAsync();
        }

        await tx.CommitAsync();
        return notices;
    }

    /// <summary>
    /// Runs <paramref name="sql"/> as agrisync_app inside a transaction scoped to the
    /// planted row's farm (FORCE RLS would otherwise hide it) and ALWAYS rolls it back,
    /// so a probe that succeeds destroys nothing. <c>@id</c> is the planted row.
    /// Returns rows affected, or the refusal.
    /// </summary>
    private async Task<(int Affected, PostgresException? Error)> TryAsAppAsync(string sql)
    {
        await using var db = new NpgsqlConnection(_appConn);
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        try
        {
            await SetFarmGucAsync(db);
            await using var cmd = db.CreateCommand();
            cmd.CommandText = sql;
            if (sql.Contains("@id", StringComparison.Ordinal))
            {
                cmd.Parameters.AddWithValue("id", PlantedCorrection);
            }

            var affected = await cmd.ExecuteNonQueryAsync();
            return (affected, null);
        }
        catch (PostgresException ex)
        {
            return (0, ex);
        }
        finally
        {
            await tx.RollbackAsync();
        }
    }

    /// <summary>The ledger's real write: one correction row, as agrisync_app, committed.</summary>
    private async Task<int> AppendCorrectionAsAppAsync()
    {
        await using var db = new NpgsqlConnection(_appConn);
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        await SetFarmGucAsync(db);
        await using var cmd = db.CreateCommand();
        cmd.CommandText = $"""
            INSERT INTO {Corrections}
                ("Id", attendance_mark_id, farm_id, changed_field, original_value, new_value,
                 corrected_by_user_id, corrected_at_utc)
            VALUES (@id, @mark, @farm, 'night_mark', 'Unmarked', 'Worked', @farmer, NOW());
            """;
        cmd.Parameters.AddWithValue("id", Guid.NewGuid());
        cmd.Parameters.AddWithValue("mark", Mark);
        cmd.Parameters.AddWithValue("farm", Farm);
        cmd.Parameters.AddWithValue("farmer", Farmer);
        var affected = await cmd.ExecuteNonQueryAsync();
        await tx.CommitAsync();
        return affected;
    }

    private async Task<long> CountVisibleCorrectionsAsAppAsync()
    {
        await using var db = new NpgsqlConnection(_appConn);
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        await SetFarmGucAsync(db);
        await using var cmd = db.CreateCommand();
        cmd.CommandText = $"SELECT COUNT(*) FROM {Corrections} WHERE farm_id = @farm";
        cmd.Parameters.AddWithValue("farm", Farm);
        var count = Convert.ToInt64(await cmd.ExecuteScalarAsync());
        await tx.RollbackAsync();
        return count;
    }

    private static async Task SetFarmGucAsync(NpgsqlConnection db)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT set_config('agrisync.farm_id', @farm, true)";
        cmd.Parameters.AddWithValue("farm", Farm.ToString());
        await cmd.ExecuteScalarAsync();
    }

    private async Task<long> CountCorrectionsAsSuperuserAsync()
    {
        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = $"SELECT COUNT(*) FROM {Corrections}";
        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    /// <summary>Asked on the app connection about itself, so it cannot be a superuser's view.</summary>
    private async Task<bool> AppHasPrivilegeAsync(string table, string privilege)
    {
        await using var db = new NpgsqlConnection(_appConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT has_table_privilege(current_user, @t, @p)";
        cmd.Parameters.AddWithValue("t", table);
        cmd.Parameters.AddWithValue("p", privilege);
        return Convert.ToBoolean(await cmd.ExecuteScalarAsync());
    }

    private async Task<(string Owner, string Acl)> ReadOwnerAndAclAsync(string table)
    {
        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText =
            "SELECT pg_get_userbyid(relowner), COALESCE(relacl::text, '(owner default)') "
            + "FROM pg_class WHERE oid = @t::regclass";
        cmd.Parameters.AddWithValue("t", table);
        await using var reader = await cmd.ExecuteReaderAsync();
        await reader.ReadAsync();
        return (reader.GetString(0), reader.GetString(1));
    }

    private async Task ExecuteAsSuperuserAsync(string sql, params (string Name, object Value)[] args)
    {
        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        await cmd.ExecuteNonQueryAsync();
    }

    /// <summary>
    /// Removes the test-unique owner role: hand anything it owns in the scratch database
    /// back to the superuser, drop its privileges there, then drop the role (which also
    /// removes the membership edge). Asserts it is gone, so a leak fails loudly.
    /// </summary>
    private async Task DropTestRoleAsync(string role)
    {
        await using (var scratch = new NpgsqlConnection(_superuserConn))
        {
            await scratch.OpenAsync();
            await using var cmd = scratch.CreateCommand();
            cmd.CommandText = $"""
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{role}') THEN
                        EXECUTE 'REASSIGN OWNED BY {role} TO ' || quote_ident(current_user);
                        EXECUTE 'DROP OWNED BY {role}';
                        EXECUTE 'DROP ROLE {role}';
                    END IF;
                END $$;
                """;
            await cmd.ExecuteNonQueryAsync();
        }

        await using var check = new NpgsqlConnection(_superuserConn);
        await check.OpenAsync();
        await using var count = check.CreateCommand();
        count.CommandText = "SELECT COUNT(*) FROM pg_roles WHERE rolname = @r";
        count.Parameters.AddWithValue("r", role);
        Convert.ToInt64(await count.ExecuteScalarAsync()).Should().Be(0,
            "the cluster-wide test role must not outlive the fact");
    }

    private async Task AssertAppRoleIsNotVacuousAsync(bool quiet = false)
    {
        await using var db = new NpgsqlConnection(_appConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT current_user";
        var role = Convert.ToString(await cmd.ExecuteScalarAsync());
        cmd.CommandText = RoleVacuityGuardSql;
        var superOrBypass = Convert.ToBoolean(await cmd.ExecuteScalarAsync());

        role.Should().Be(AppRoleUser, "the proofs must run as the role the API actually connects as");
        superOrBypass.Should().BeFalse(
            "doctrine E3 — a privilege proof taken as a superuser or BYPASSRLS role passes for the wrong reason");
        if (!quiet)
        {
            output.WriteLine($"[EVIDENCE] role guard: current_user='{role}' rolsuper OR rolbypassrls={superOrBypass} (required False)");
        }
    }
}
