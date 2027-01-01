// spec: farmer-experiments-fis-2026-11-30 (Task S2) - migration AddFarmerExperiments on real Postgres: the seven ssf.experiment* tables under FORCE RLS on
// their own farm_id, append-only by privilege (six of them), the place checks that replace the own-schedule trigger (a plot / crop season / work log of the
// farm only; a child's farm is its parent's), the प्रयोग switch column on farm_memberships, the store as agrisync_app, and Down() refusing while any row exists.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Domain.Experiments;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Experiments;

[Trait("Category", "RequiresPostgres")]
public sealed class ExperimentMigrationRealPostgresTests(ITestOutputHelper output) : IAsyncLifetime
{
    private const string ThisMigration = "AddFarmerExperiments";
    private const string MigrationBefore = "20261128091742_AddProductPurposeAnswers";
    // 20261204225411_AddDailyLogPlotEntries (plr-d10 register S4 slice 2): a new table ssf.daily_log_plot_entries (checks, indexes, forced row security with two policies,
    // SELECT/INSERT/DELETE for the app role) and three nullable columns on ssf.schedule_subscriptions (adoption_decided_at_utc, state_decided_at_utc,
    // day_zero_is_statement), no back-fill; nothing of the experiments. Down() refuses while any row of the new table exists, and while any followed schedule keeps a
    // decision time or has day_zero_is_statement false (this proof makes neither); otherwise it drops the three columns and the table.
    // 20261206005239_AddAuditEventsFarmActionIndex (plr-d10 register G69): one index on ssf.audit_events (farm_id, action); no row, policy or grant. Down() drops it.
    // 20261206010521_AddTestSampleSent (plr-d10 register G21): two nullable columns on ssf.test_instances (sent_by_user_id, sent_at_utc), no back-fill; nothing of
    // the experiments. Down() refuses while any test keeps a recorded "sample sent" (this proof makes none) and otherwise drops the two columns.
    // 20261206011602_AddFarmPacketPhotoAskSwitch (plr-d10 register G15): one boolean column on ssf.farms (default false); nothing of the experiments. Down()
    // refuses while any farm has it on (this proof turns none on) and otherwise drops the column.
    // 20261207094705_AddPlotBoundaries (plr-d10 plot boundary): one new table ssf.plot_boundaries; nothing of the experiments. Down() refuses while any boundary
    // row exists (this proof makes none) and otherwise drops the table.
    // 20261211081958_AddPilotResearchEvents (trusted-control-room-2026-11-20, pilot plan v2 T3): one new table ssf.pilot_research_events (no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the experiments. Down() refuses while any research event exists (this proof makes none) and otherwise drops the table.
    // 20261210191525_AddFarmStatedArea (plr-d10 pilot, x1): two nullable columns on ssf.farms (stated_area_acres, stated_area_set_at_utc) and their CHECK; nothing of the experiments. Down() refuses while any farm states an area (this proof states none) and otherwise drops the CHECK and the two columns.
    // 20261210040035_AddPilotCodes (User context, pilot lane A1): one new table public.pilot_codes; nothing of the experiments, and the ShramSafal rollback in this proof never reverts it. Its Down() refuses while any code exists and otherwise drops the table.
    // 20261211144854_AddDailyLogFromSamplePlot (trusted-control-room-2026-11-20, pilot plan v2 T5): one nullable boolean column ssf.daily_logs.from_sample_plot, no default or back-fill; nothing of the experiments. Down() refuses while any record says whether it was made on a sample plot (this proof says none) and otherwise drops the column.
    // 20261214091913_AddPilotActions (trusted-control-room-2026-11-20, pilot plan v2 T15): one new table ssf.pilot_actions (no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the experiments. Down() refuses while any action row exists (this proof makes none) and otherwise drops the table.
    // 20261214184901_AddPilotMonthlyCosts (trusted-control-room-2026-11-20, pilot plan v2 T13): one new table ssf.pilot_monthly_costs (no farm column, no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the experiments. Down() refuses while any cost row exists (this proof makes none) and otherwise drops the table.
    // 20261214201937_AddPilotFarmProfiles (trusted-control-room-2026-11-20, pilot plan v2 T17): one new table ssf.pilot_farm_profiles (a farm column with no foreign key, no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the experiments. Down() refuses while any profile row exists (this proof makes none) and otherwise drops the table.
    // 20261214221218_AddPilotVoiceChecks (trusted-control-room-2026-11-20, pilot plan v2 T18): one new table ssf.pilot_voice_checks (no farm column, no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the experiments. Down() refuses while any check row exists (this proof makes none) and otherwise drops the table.
    // 20261214225003_AddPilotChanges (trusted-control-room-2026-11-20, pilot plan v2 T19): one new table ssf.pilot_changes (no farm column, no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the experiments. Down() refuses while any change row exists (this proof makes none) and otherwise drops the table.
    // 20261215055030_AddPilotActionFounderOwner (trusted-control-room-2026-11-20, pilot plan v2 T14, the founder can Take): on ssf.pilot_actions only, owner_person_id drops NOT NULL, one new column owner_is_founder (boolean NOT NULL DEFAULT false) and one CHECK (one kind of owner); no grant or policy changes; nothing of the experiments. Down() refuses while any row is the founder's (this proof makes none) and otherwise drops the CHECK and the column and restores NOT NULL.
    // 20261216093454_AddCropCyclePreparation (R16 L5 land preparation, 16 Dec): two nullable date columns and one CHECK on ssf.crop_cycles, no back-fill;
    // nothing of the experiments. Down() refuses while any season carries either column (this proof makes none) and otherwise drops exactly those.
    // 20270102090000_AddSeatRights (r18-build-plan-2026-12-31, F1 and F6): three nullable boolean columns on ssf.farm_memberships and a back-fill of a
    // कामगार seat whose old प्रयोग switch is on (this proof makes none); no experiment table, policy or grant. Down() drops exactly those three columns.
    private static readonly string[] ReviewedLaterMigrations = ["20261215055030_AddPilotActionFounderOwner", "20261214225003_AddPilotChanges", "20261214221218_AddPilotVoiceChecks", "20261214201937_AddPilotFarmProfiles", "20261214184901_AddPilotMonthlyCosts", "20261214091913_AddPilotActions", "20261211144854_AddDailyLogFromSamplePlot", "20261210191525_AddFarmStatedArea", "20261210040035_AddPilotCodes", "20261211081958_AddPilotResearchEvents", "20261207094705_AddPlotBoundaries", "20261204225411_AddDailyLogPlotEntries", "20261206005239_AddAuditEventsFarmActionIndex", "20261206010521_AddTestSampleSent", "20261206011602_AddFarmPacketPhotoAskSwitch", "20261206042119_AddLabourAssignmentStatedFields", "20261206091706_AddFarmRatePurpose", "20261216093454_AddCropCyclePreparation", "20270102090000_AddSeatRights"];
    private const string AppRole = TestRoleCredentials.AppRoleUser;

    private static readonly string[] AppendOnly =
    [
        "experiment_versions", "experiment_answers", "experiment_observations", "experiment_observation_readings",
        "experiment_observation_reviews", "experiment_log_links",
    ];

    private static readonly string[] AllTables = ["experiments", .. AppendOnly];

    private static readonly Guid FarmA = Guid.Parse("f1500000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotA = Guid.Parse("f1500000-0000-4000-8000-0000000000a3");
    private static readonly Guid CycleA = Guid.Parse("f1500000-0000-4000-8000-0000000000a4");
    private static readonly Guid LogA = Guid.Parse("f1500000-0000-4000-8000-0000000000a5");
    private static readonly Guid FarmB = Guid.Parse("f1500000-0000-4000-8000-0000000000b1");
    private static readonly Guid PlotB = Guid.Parse("f1500000-0000-4000-8000-0000000000b3");
    private static readonly Guid CycleB = Guid.Parse("f1500000-0000-4000-8000-0000000000b4");
    private static readonly Guid LogB = Guid.Parse("f1500000-0000-4000-8000-0000000000b5");
    private static readonly Guid OwnerA = Guid.Parse("f1500000-0000-4000-8000-000000000011");
    private static readonly Guid OwnerB = Guid.Parse("f1500000-0000-4000-8000-000000000017");
    private static readonly Guid Mukadam = Guid.Parse("f1500000-0000-4000-8000-000000000013");
    private static readonly DateTime Now = new(2026, 11, 30, 6, 0, 0, DateTimeKind.Utc);

    private const string ProtocolJson = """{"schema":1,"plan":[{"id":"p1","what":"पाने पाहा","how":"दर आठवड्याला"}]}""";

    private string _rootConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _superuserConn = string.Empty;
    private string _appConn = string.Empty;

    public async Task InitializeAsync()
    {
        _rootConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();
        _scratchDbName = $"ssf_fis_mig_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(_rootConn))
        {
            await admin.OpenAsync();
            await using var create = admin.CreateCommand();
            create.CommandText = $"CREATE DATABASE \"{_scratchDbName}\"";
            await create.ExecuteNonQueryAsync();
        }

        _superuserConn = new NpgsqlConnectionStringBuilder(_rootConn) { Database = _scratchDbName }.ConnectionString;
        _appConn = new NpgsqlConnectionStringBuilder(_superuserConn) { Username = AppRole, Password = TestRoleCredentials.AppRolePassword }.ConnectionString;
        await IntegrationMigrationChain.ApplyAsync(_superuserConn);

        await ExecSuperAsync("""
            INSERT INTO ssf.farms ("Id", name, owner_user_id, owner_account_id, created_at_utc, modified_at_utc, weather_radius_km, geo_validation_status)
            VALUES (@farmA, 'FIS शेत A', @ownerA, gen_random_uuid(), NOW(), NOW(), 3.0, 'Unchecked'),
                   (@farmB, 'FIS शेत B', @ownerB, gen_random_uuid(), NOW(), NOW(), 3.0, 'Unchecked');
            INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status, permissions, can_manage_labour_records)
            VALUES (gen_random_uuid(), @farmA, @ownerA, 'PrimaryOwner', NOW(), NOW(), gen_random_uuid(), 3, NULL, FALSE),
                   (gen_random_uuid(), @farmA, @mukadam, 'Mukadam', NOW(), NOW(), gen_random_uuid(), 3, NULL, TRUE),
                   (gen_random_uuid(), @farmB, @ownerB, 'PrimaryOwner', NOW(), NOW(), gen_random_uuid(), 3, NULL, FALSE);
            INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
            VALUES (@plotA, @farmA, 'प्लॉट A', 1.0, NOW(), NOW()), (@plotB, @farmB, 'प्लॉट B', 1.0, NOW(), NOW());
            INSERT INTO ssf.crop_cycles ("Id", farm_id, plot_id, crop_name, stage, start_date, created_at_utc, modified_at_utc)
            VALUES (@cycleA, @farmA, @plotA, 'Grapes', 'Vegetative', DATE '2026-10-01', NOW(), NOW()),
                   (@cycleB, @farmB, @plotB, 'Grapes', 'Vegetative', DATE '2026-10-01', NOW(), NOW());
            INSERT INTO ssf.daily_logs ("Id", farm_id, plot_id, crop_cycle_id, plot_ids, scope, operator_user_id, log_date, created_at_utc, source, model_version, prompt_version)
            VALUES (@logA, @farmA, @plotA, @cycleA, ARRAY[@plotA], 'Plot', @ownerA, DATE '2026-11-29', NOW(), 'pre_spine', 'unknown', 'unknown'),
                   (@logB, @farmB, @plotB, @cycleB, ARRAY[@plotB], 'Plot', @ownerB, DATE '2026-11-29', NOW(), 'pre_spine', 'unknown', 'unknown');
            """,
            ("farmA", FarmA), ("farmB", FarmB), ("ownerA", OwnerA), ("ownerB", OwnerB), ("mukadam", Mukadam), ("plotA", PlotA), ("plotB", PlotB),
            ("cycleA", CycleA), ("cycleB", CycleB), ("logA", LogA), ("logB", LogB));
    }

    public async Task DisposeAsync()
    {
        if (string.IsNullOrEmpty(_scratchDbName) || string.IsNullOrEmpty(_rootConn))
        {
            return;
        }

        try
        {
            NpgsqlConnection.ClearAllPools();
            await using var admin = new NpgsqlConnection(_rootConn);
            await admin.OpenAsync();
            await using var drop = admin.CreateCommand();
            drop.CommandText = $"DROP DATABASE IF EXISTS \"{_scratchDbName}\" WITH (FORCE)";
            await drop.ExecuteNonQueryAsync();
        }
        catch (NpgsqlException ex)
        {
            output.WriteLine($"[teardown] scratch DB not dropped: {ex.GetType().Name}");
        }
    }

    // ── Catalog ─────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Seven_tables_have_force_rls_and_farm_policy()
    {
        foreach (var table in AllTables)
        {
            (await ScalarSuperAsync<bool>(
                "SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'ssf' AND c.relname = @t",
                ("t", table))).Should().BeTrue($"{table} is under ENABLE + FORCE row security");
            foreach (var policy in new[] { $"p_tenant_{table}", $"p_user_select_{table}" })
            {
                (await ScalarSuperAsync<long>(
                    "SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relname = @t AND p.polname = @p",
                    ("t", table), ("p", policy))).Should().Be(1, $"{table} carries {policy}");
            }
        }

        output.WriteLine("[EVIDENCE] seven ssf.experiment* tables: ENABLE + FORCE RLS, p_tenant_ and p_user_select_ on each");
    }

    [Fact]
    public async Task No_fis_table_carries_the_own_schedule_place_trigger()
    {
        var fisTables = string.Join(", ", AllTables.Select(t => $"'{t}'"));
        (await ScalarSuperAsync<long>($"""
            SELECT count(*) FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_proc p ON p.oid = tg.tgfoid
            WHERE c.relname IN ({fisTables}) AND NOT tg.tgisinternal
              AND (p.proname = 'enforce_own_schedule_row_place' OR tg.tgname LIKE 'tr\_%\_place')
            """)).Should().Be(0, "the own-schedule trigger checks columns these tables do not have");
        (await ScalarSuperAsync<long>("""
            SELECT count(*) FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_proc p ON p.oid = tg.tgfoid
            WHERE NOT tg.tgisinternal AND ((c.relname = 'experiments' AND p.proname = 'enforce_experiment_place')
               OR (c.relname = 'experiment_log_links' AND p.proname = 'enforce_experiment_log_link_place'))
            """)).Should().Be(2, "the experiment place checks replace it");
    }

    [Fact]
    public async Task App_role_cannot_update_or_delete_append_only_tables()
    {
        await AssertAppRoleIsNotVacuousAsync();
        foreach (var table in AppendOnly)
        {
            foreach (var privilege in new[] { "SELECT", "INSERT" })
            {
                (await AppRoleHasAsync(table, privilege)).Should().BeTrue($"{privilege} on {table} is what it is for");
            }

            foreach (var privilege in new[] { "UPDATE", "DELETE", "TRUNCATE" })
            {
                (await AppRoleHasAsync(table, privilege)).Should().BeFalse($"{table} is append-only: no {privilege}");
            }

            var update = await ExecAsAppExpectingErrorAsync(FarmA, null, $"UPDATE ssf.{table} SET farm_id = farm_id");
            update.Should().Be("42501", $"UPDATE on {table} is refused by privilege");
        }

        foreach (var privilege in new[] { "SELECT", "INSERT", "UPDATE" })
        {
            (await AppRoleHasAsync("experiments", privilege)).Should().BeTrue();
        }

        (await AppRoleHasAsync("experiments", "DELETE")).Should().BeFalse("an experiment ends as a state, never a deleted row");
        (await AppRoleHasAsync("experiments", "TRUNCATE")).Should().BeFalse();
    }

    // ── Place checks ────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Experiment_on_plot_of_other_farm_is_refused()
    {
        (await ExecSuperExpectingErrorAsync(InsertExperimentSql(Guid.NewGuid(), FarmA, PlotB, null)))
            .Should().Be("42501", "a plot of farm B is not a place of farm A");
        (await ExecSuperExpectingErrorAsync(InsertExperimentSql(Guid.NewGuid(), FarmA, PlotA, CycleB)))
            .Should().Be("42501", "a crop season of farm B is not a season of farm A's plot");
        (await ExecSuperExpectingErrorAsync(InsertExperimentSql(Guid.NewGuid(), FarmA, PlotA, CycleA))).Should().BeNull();
        (await ExecSuperExpectingErrorAsync(InsertExperimentSql(Guid.NewGuid(), FarmA, PlotA, null))).Should().BeNull();

        var id = Guid.NewGuid();
        await ExecSuperAsync(InsertExperimentSql(id, FarmA, PlotA, null));
        (await ExecSuperExpectingErrorAsync($"UPDATE ssf.experiments SET plot_id = '{PlotB}' WHERE id = '{id}'"))
            .Should().Be("42501", "moving an experiment to another farm's plot is refused too");
    }

    [Fact]
    public async Task Child_row_with_other_farm_id_than_its_parent_is_refused()
    {
        var experiment = Guid.NewGuid();
        await ExecSuperAsync(InsertExperimentSql(experiment, FarmA, PlotA, CycleA));
        (await ExecSuperExpectingErrorAsync(InsertVersionSql(Guid.NewGuid(), experiment, FarmB))).Should().Be("23503");
        (await ExecSuperExpectingErrorAsync(InsertVersionSql(Guid.NewGuid(), experiment, FarmA))).Should().BeNull();

        var observation = Guid.NewGuid();
        (await ExecSuperExpectingErrorAsync(InsertObservationSql(observation, experiment, FarmB, PlotA))).Should().Be("23503");
        await ExecSuperAsync(InsertObservationSql(observation, experiment, FarmA, PlotA));
        (await ExecSuperExpectingErrorAsync(InsertReviewSql(Guid.NewGuid(), observation, experiment, FarmB))).Should().Be("23503",
            "a review names its observation's farm");
        (await ExecSuperExpectingErrorAsync(InsertReviewSql(Guid.NewGuid(), observation, experiment, FarmA))).Should().BeNull();
    }

    [Fact]
    public async Task Log_link_to_other_farm_log_is_refused()
    {
        var experiment = Guid.NewGuid();
        await ExecSuperAsync(InsertExperimentSql(experiment, FarmA, PlotA, CycleA));
        (await ExecSuperExpectingErrorAsync(InsertLogLinkSql(Guid.NewGuid(), experiment, FarmA, LogB))).Should().Be("42501");
        (await ExecSuperExpectingErrorAsync(InsertLogLinkSql(Guid.NewGuid(), experiment, FarmA, LogA))).Should().BeNull();
        (await ExecSuperExpectingErrorAsync(InsertLogLinkSql(Guid.NewGuid(), experiment, FarmA, LogA))).Should().Be("23505",
            "one link per experiment and work log");
    }

    // ── Row security ────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Other_farm_rows_are_invisible_under_tenant_guc()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var experimentA = Guid.NewGuid();
        var experimentB = Guid.NewGuid();
        await ExecSuperAsync(InsertExperimentSql(experimentA, FarmA, PlotA, null) + InsertVersionSql(Guid.NewGuid(), experimentA, FarmA));
        await ExecSuperAsync(InsertExperimentSql(experimentB, FarmB, PlotB, null) + InsertVersionSql(Guid.NewGuid(), experimentB, FarmB));

        (await CountAsAppAsync(FarmA, null, "experiments")).Should().Be(1);
        (await CountAsAppAsync(FarmA, null, "experiment_versions")).Should().Be(1);
        (await CountAsAppAsync(FarmB, null, "experiments")).Should().Be(1);
        (await CountAsAppAsync(Guid.Empty, null, "experiments")).Should().Be(0, "no scope reads nothing");
        (await CountAsAppAsync(Guid.Empty, Mukadam, "experiments")).Should().Be(1, "an Active seat of farm A reads farm A's only");
        (await CountAsAppAsync(Guid.Empty, OwnerB, "experiment_versions")).Should().Be(1);

        (await ExecAsAppExpectingErrorAsync(FarmB, null, InsertExperimentSql(Guid.NewGuid(), FarmA, PlotA, null)))
            .Should().Be("42501", "farm B's scope cannot write a row of farm A");
    }

    [Fact]
    public async Task Store_writes_an_experiment_with_its_version_and_observation_in_one_save_as_app_role_and_reads_them_back()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var created = Experiment.Create(Guid.NewGuid(), new FarmId(FarmA), PlotA, CycleA, "पानांवर ताक फवारून पाहतो", IdeaMode.Voice, StartKind.Now,
            new UserId(OwnerA), Now);
        Assert.True(created.IsSuccess);
        var experiment = created.Value;
        var drafted = ExperimentProtocol.Create(ProtocolJson);
        Assert.True(drafted.IsSuccess);
        var confirmed = experiment.Confirm(Guid.NewGuid(), drafted.Value, new DateOnly(2026, 11, 30), true, null, new UserId(OwnerA), Now);
        Assert.True(confirmed.IsSuccess);
        var version = confirmed.Value;
        var recorded = ExperimentObservation.Record(Guid.NewGuid(), experiment, "p1", 0, "पाने हिरवी आहेत", SaidMode.Voice, Outcome.Base, null,
            new UserId(OwnerA), Now, Now, ExperimentObservationSource.Farmer, null, reviewedAtRecord: true);
        Assert.True(recorded.IsSuccess);
        var observation = recorded.Value;

        await using (var db = await OpenAppContextAsync(FarmA))
        {
            var store = new ExperimentStore(db.Context);
            await store.AddAsync(experiment);
            await store.AddVersionAsync(version);
            await store.AddObservationAsync(observation, null);
            await db.Context.SaveChangesAsync();
            await db.Transaction.CommitAsync();
        }

        await using (var db = await OpenAppContextAsync(FarmA))
        {
            var store = new ExperimentStore(db.Context);
            var read = await store.GetAsync(experiment.Id);
            read.Should().NotBeNull();
            read!.Status.Should().Be(ExperimentStatus.Running);
            read.IdeaText.Should().Be("पानांवर ताक फवारून पाहतो");
            read.Versions.Should().ContainSingle().Which.ProtocolJson.Should().Contain("पाने पाहा");
            (await store.GetObservationAsync(observation.Id))!.Said.Should().Be("पाने हिरवी आहेत");
            (await store.GetRunningOnPlotAsync(FarmA, PlotA)).Should().ContainSingle();
            var rows = await store.GetOfFarmsAsync([FarmA]);
            rows.Experiments.Should().ContainSingle().Which.Versions.Should().ContainSingle();
            rows.Observations.Should().ContainSingle();
            var places = await store.GetObservationPlacesAsync([observation.Id, Guid.NewGuid()]);
            places.Should().ContainSingle().Which.Value.Should().Be(new Application.Ports.ExperimentObservationPlace(observation.Id, FarmA, PlotA, OwnerA));
        }

        await using (var db = await OpenAppContextAsync(FarmB))
        {
            (await new ExperimentStore(db.Context).GetAsync(experiment.Id)).Should().BeNull("another farm's id reads as nothing");
        }
    }

    // ── The प्रयोग switch and Down() ────────────────────────────────────────────────────────────

    [Fact]
    public async Task May_start_defaults_false_and_existing_work_kinds_check_is_unchanged()
    {
        (await ScalarSuperAsync<string>("""
            SELECT is_nullable || '|' || column_default || '|' || data_type FROM information_schema.columns
            WHERE table_schema = 'ssf' AND table_name = 'farm_memberships' AND column_name = 'may_start_experiments'
            """)).Should().Be("NO|false|boolean");
        (await ScalarSuperAsync<long>("SELECT count(*) FROM ssf.farm_memberships WHERE may_start_experiments")).Should().Be(0,
            "no back-fill: every existing seat reads off");
        (await ScalarSuperAsync<string>("""
            SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'ck_farm_memberships_work_kinds'
            """)).Should().Contain("allowed_work_kinds");
    }

    [Fact]
    public async Task Down_refuses_when_rows_exist()
    {
        var applied = await AppliedShramSafalMigrationsAsync();
        // No longer the head of the chain: whatever comes after it is reverted first, and re-applied at the end, so each is reviewed here.
        applied.SkipWhile(m => !m.EndsWith("_" + ThisMigration, StringComparison.Ordinal)).Skip(1).Should().BeSubsetOf(ReviewedLaterMigrations,
            "read its Down() and add it to ReviewedLaterMigrations; do not delete this guard");

        var experiment = Guid.NewGuid();
        await ExecSuperAsync(InsertExperimentSql(experiment, FarmA, PlotA, null));
        var refused = async () => await MigrateShramSafalToAsync(MigrationBefore);
        (await refused.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should().Contain("Down refused");
        (await ScalarSuperAsync<long>("SELECT count(*) FROM ssf.experiments")).Should().Be(1, "nothing changed");

        await ExecSuperAsync("""
            DELETE FROM ssf.experiments;
            UPDATE ssf.farm_memberships SET may_start_experiments = TRUE WHERE user_id = @m;
            """, ("m", Mukadam));
        var switched = async () => await MigrateShramSafalToAsync(MigrationBefore);
        (await switched.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should().Contain("Down refused",
            "a seat switched on is the owner's decision; rolling back would silently take it away");

        await ExecSuperAsync("UPDATE ssf.farm_memberships SET may_start_experiments = FALSE");
        await MigrateShramSafalToAsync(MigrationBefore);
        (await ScalarSuperAsync<long>("SELECT count(*) FROM pg_class WHERE relname LIKE 'experiment%' AND relkind = 'r'")).Should().Be(0);
        (await ScalarSuperAsync<long>("""
            SELECT count(*) FROM information_schema.columns WHERE table_schema = 'ssf' AND table_name = 'farm_memberships' AND column_name = 'may_start_experiments'
            """)).Should().Be(0);
        await MigrateShramSafalToAsync(null);
        (await ScalarSuperAsync<long>("SELECT count(*) FROM pg_class WHERE relname LIKE 'experiment%' AND relkind = 'r'")).Should().Be(7);
        output.WriteLine("[EVIDENCE] Down refused with a row and with a switched-on seat; with none it dropped exactly the tables and column; Up re-ran");
    }

    // ── SQL rows ────────────────────────────────────────────────────────────────────────────────

    private static string InsertExperimentSql(Guid id, Guid farm, Guid plot, Guid? cycle) => $"""
        INSERT INTO ssf.experiments (id, farm_id, plot_id, crop_cycle_id, idea_text, idea_mode, start_kind, status, current_version_no, reminders_on,
                                     created_by_user_id, created_at_utc, modified_at_utc)
        VALUES ('{id}', '{farm}', '{plot}', {(cycle is null ? "NULL" : $"'{cycle}'")}, 'कल्पना', 0, 0, 0, 0, FALSE, '{OwnerA}', NOW(), NOW());
        """;

    private static string InsertVersionSql(Guid id, Guid experiment, Guid farm) => $"""
        INSERT INTO ssf.experiment_versions (id, experiment_id, farm_id, version_no, kind, protocol_schema, protocol_json, created_by_user_id, created_at_utc)
        VALUES ('{id}', '{experiment}', '{farm}', 1, 0, 1, '{ProtocolJson}'::jsonb, '{OwnerA}', NOW());
        """;

    private static string InsertObservationSql(Guid id, Guid experiment, Guid farm, Guid plot) => $"""
        INSERT INTO ssf.experiment_observations (id, experiment_id, farm_id, plot_id, day_number, said, said_mode, by_user_id, recorded_at_utc, created_at_utc,
                                                 source, reviewed_at_record)
        VALUES ('{id}', '{experiment}', '{farm}', '{plot}', 0, 'पाहिले', 0, '{OwnerA}', NOW(), NOW(), 0, TRUE);
        """;

    private static string InsertReviewSql(Guid id, Guid observation, Guid experiment, Guid farm) => $"""
        INSERT INTO ssf.experiment_observation_reviews (id, observation_id, experiment_id, farm_id, decision, by_user_id, at_utc)
        VALUES ('{id}', '{observation}', '{experiment}', '{farm}', 0, '{OwnerA}', NOW());
        """;

    private static string InsertLogLinkSql(Guid id, Guid experiment, Guid farm, Guid log) => $"""
        INSERT INTO ssf.experiment_log_links (id, experiment_id, farm_id, daily_log_id, feed_outcome, prompt_version, prompt_hash, model, created_at_utc)
        VALUES ('{id}', '{experiment}', '{farm}', '{log}', 1, 'fis-logfeed.v1', '{new string('a', 64)}', 'gemini-3.5-flash-lite', NOW());
        """;

    // ── Helpers ─────────────────────────────────────────────────────────────────────────────────

    private sealed class AppContext(ShramSafalDbContext context, Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction transaction) : IAsyncDisposable
    {
        public ShramSafalDbContext Context { get; } = context;
        public Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction Transaction { get; } = transaction;

        public async ValueTask DisposeAsync()
        {
            await Transaction.DisposeAsync();
            await Context.DisposeAsync();
        }
    }

    /// <summary>A context as agrisync_app inside one transaction with the farm scope set the way the doors set it (SET LOCAL semantics).</summary>
    private async Task<AppContext> OpenAppContextAsync(Guid farm)
    {
        var context = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(_appConn).Options);
        var tx = await context.Database.BeginTransactionAsync();
        await context.Database.ExecuteSqlRawAsync(
            "SELECT set_config('agrisync.farm_id', {0}, true), set_config('agrisync.user_id', '', true)", farm.ToString());
        return new AppContext(context, tx);
    }

    private async Task AssertAppRoleIsNotVacuousAsync()
    {
        (await ScalarAppAsync<bool>("SELECT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user)")).Should()
            .BeFalse("doctrine E3 - a proof run as a superuser or BYPASSRLS role proves nothing");
    }

    private async Task<bool> AppRoleHasAsync(string table, string privilege) =>
        await ScalarSuperAsync<bool>($"SELECT has_table_privilege('{AppRole}', 'ssf.{table}', '{privilege}')");

    private async Task<long> CountAsAppAsync(Guid farm, Guid? user, string table)
    {
        await using var db = new NpgsqlConnection(_appConn);
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        await SetScopeAsync(db, farm, user);
        await using var cmd = db.CreateCommand();
        cmd.CommandText = $"SELECT count(*) FROM ssf.{table}";
        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    private async Task<string?> ExecAsAppExpectingErrorAsync(Guid farm, Guid? user, string sql)
    {
        await using var db = new NpgsqlConnection(_appConn);
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        await SetScopeAsync(db, farm, user);
        try
        {
            await using var cmd = db.CreateCommand();
            cmd.CommandText = sql;
            await cmd.ExecuteNonQueryAsync();
            return null;
        }
        catch (PostgresException ex)
        {
            output.WriteLine($"[refused as app] {ex.SqlState}: {ex.MessageText}");
            return ex.SqlState;
        }
        finally
        {
            await tx.RollbackAsync();
        }
    }

    private static async Task SetScopeAsync(NpgsqlConnection db, Guid farm, Guid? user)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT set_config('agrisync.farm_id', @farm, true), set_config('agrisync.user_id', @user, true)";
        cmd.Parameters.AddWithValue("farm", farm.ToString());
        cmd.Parameters.AddWithValue("user", user?.ToString() ?? string.Empty);
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task<string?> ExecSuperExpectingErrorAsync(string sql)
    {
        try
        {
            await ExecSuperAsync(sql);
            return null;
        }
        catch (PostgresException ex)
        {
            output.WriteLine($"[refused] {ex.SqlState}: {ex.MessageText}");
            return ex.SqlState;
        }
    }

    private async Task ExecSuperAsync(string sql, params (string Name, object Value)[] args)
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

    private async Task<T> ScalarSuperAsync<T>(string sql, params (string Name, object Value)[] args) => await ScalarAsync<T>(_superuserConn, sql, args);

    private async Task<T> ScalarAppAsync<T>(string sql) => await ScalarAsync<T>(_appConn, sql);

    private static async Task<T> ScalarAsync<T>(string conn, string sql, params (string Name, object Value)[] args)
    {
        await using var db = new NpgsqlConnection(conn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        var result = await cmd.ExecuteScalarAsync();
        return (T)Convert.ChangeType(result!, typeof(T));
    }

    private async Task MigrateShramSafalToAsync(string? target)
    {
        var options = new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(_superuserConn).Options;
        await using var db = new ShramSafalDbContext(options);
        if (target is null)
        {
            await db.Database.MigrateAsync();
        }
        else
        {
            await db.Database.GetService<IMigrator>().MigrateAsync(target);
        }
    }

    private async Task<List<string>> AppliedShramSafalMigrationsAsync()
    {
        var options = new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(_superuserConn).Options;
        await using var db = new ShramSafalDbContext(options);
        return (await db.Database.GetAppliedMigrationsAsync()).ToList();
    }
}
