// spec: plr-d10-redesign-real-integration-2026-10-25 (lane DFES-Q, task 3) - the migration's own Down() and Up() on real Postgres.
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
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Dfes;

/// <summary>
/// <c>20261121032701_AddDfesQuestionContext</c>, driven by its own <c>Down()</c> and <c>Up()</c> on a real database.
///
/// <para><b>What it proves.</b> Up adds only nullable columns to <c>ssf.question_events</c> (so a row an old phone wrote keeps
/// working and reads back with the new fields empty), keeps that ledger append-only, and creates
/// <c>ssf.question_photo_checks</c> append-only by privilege under FORCE RLS. Down removes exactly what Up added and nothing
/// else: the old row survives both directions. Up runs a second time cleanly after Down.</para>
///
/// <para><b>Posture.</b> <c>RequiresPostgres</c>, fail-loud; its own scratch database from the full chain, dropped after.
/// Catalog checks ask <c>has_table_privilege</c> for the real app role, not the ACL text.</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class DfesQuestionContextMigrationRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : IAsyncLifetime
{
    private const string ThisMigration = "20261121032701_AddDfesQuestionContext";
    private const string MigrationBefore = "20261120111737_AddPlotGroupName";

    /// <summary>
    /// The migrations after this one whose Down() was read in full and leaves everything asserted here alone.
    /// 20261123020241_AddScheduleTaskFormat (plr-d10 schedule slice 2): two new tables and two nullable columns on schedule_template_stages; Down() refuses while any row
    /// of them exists (none does in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    /// 20261123040137_AddOwnScheduleItems (plr-d10 schedule slice 3): two new tables (own works and their revisions) and their trigger function; Down() refuses while any
    /// row of them exists (none does in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    /// 20261123071136_AddScheduleFeed (plr-d10 schedule slice 5): nullable link columns, partial indexes, CHECKs and a trigger on planned_work, and the new
    /// schedule_task_events table; Down() refuses while any linked plan or answer exists (none does in this proof) and otherwise drops exactly what Up() added. It
    /// touches no question table.
    /// </summary>
    /// 20261123113122_AddScheduleReferenceFormat (plr-d10 schedule slice 7): four nullable columns (a chain on schedule_templates; ticked keys and a content hash on schedule_checks) and one index;
    /// Down() refuses while any of them holds a value (none does in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    // 20261124090000_SetVoiceProvidersToSarvam (voice-instant-phase-a-2026-11-23): one data-only UPDATE of ssf.ai_provider_configs each way; it touches no question table.
    // 20261124124837_AddOwnScheduleItemOrigins (plr-d10 schedule slice 9): one new table (where a taken own work came from); Down() refuses while any row exists (none does in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    // 20261124220806_AddOwnScheduleSeasonCarries (plr-d10 schedule slice 11): one new table (the season-end review answers); Down() refuses while any row exists (none does in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    // 20261125030530_AddScheduleOwnerVoice (plr-d10 schedule slice 12b): three new tables (the owner's clips, messages and the farms' state of each) and one nullable column on own_schedule_item_revisions; Down() refuses while any row exists (none does in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    // 20261125120000_AddScheduleTotals (plr-d10 schedule slice 13): one new table (the totals exclusion list), one SECURITY DEFINER function and one owner-only SELECT policy per schedule table; Down() refuses while the list has any row (none does in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    // 20261127020000_AddFarmSetup (plr-d10 repair D-9): six new tables (a farm's water sources, motors, power times, machines and plot water); Down() refuses while any row exists (none does in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    // 20261127021000_AddFarmOwnBillApprovalSwitch (plr-d10 repair D-177): one boolean column on ssf.farms (default false); Down() refuses while any farm has it on (none does in this proof) and otherwise drops the column. It touches no question table.
    // 20261127030000_AddMoneyPrivateSwitch (plr-d10 pilot lane PERM): one boolean column on ssf.farms (default false) and one nullable column with its CHECK on ssf.daily_logs; Down() refuses while any value is stored (none is in this proof) and otherwise drops exactly those. It touches no question table.
    // 20261127031000_AddMemberWorkKinds (plr-d10 pilot lane PERM): two nullable columns with one CHECK on ssf.farm_memberships (the kinds of work a seat may record); Down() refuses while any seat is limited (none is in this proof) and otherwise drops exactly those. It touches no question table.
    // 20261127040000_AddLgdPlaceList (plr-d10 pilot lane IDENT, S2): a User-context migration (public schema; the ShramSafal migrator never reverts or re-applies it): four new reference tables (the government village list); Down() drops exactly those four tables. It touches no question table.
    // 20261127041000_AddPersonIdentityProfile (plr-d10 pilot lane IDENT, S1): a User-context migration (public schema; never reverted here): one new table, a person's own identity card; Down() refuses while any card exists and otherwise drops it. It touches no question table.
    // 20261128091742_AddProductPurposeAnswers (plr-d10 part 03 B4): three nullable columns on ssf.question_events (answer_mode, answer_code, product_name) and nothing else (no grant, policy or index); Down() drops exactly those three. It leaves the nine columns, the photo-check table and the index asserted here alone, and the old-shape row reads them back NULL.
    // 20261130071724_AddFarmerExperiments (farmer-experiments-fis-2026-11-30, Task S2): seven new ssf.experiment* tables, two trigger functions and one boolean column on ssf.farm_memberships; Down() refuses while any row exists or any seat is switched on (none is in this proof) and otherwise drops exactly what Up() added. It touches no question table.
    // 20261204225411_AddDailyLogPlotEntries (plr-d10 register S4 slice 2): a new table ssf.daily_log_plot_entries (checks, indexes, forced row security with two policies, SELECT/INSERT/DELETE for the app role) and three nullable columns on ssf.schedule_subscriptions (adoption_decided_at_utc, state_decided_at_utc, day_zero_is_statement), no back-fill. Down() refuses while any row of the new table exists, and while any followed schedule keeps a decision time or has day_zero_is_statement false (this proof makes neither); otherwise it drops the three columns and the table. It touches no question table.
    // 20261206005239_AddAuditEventsFarmActionIndex (plr-d10 register G69): one index on ssf.audit_events (farm_id, action) and nothing else; Down() drops it. It touches no question table.
    // 20261206010521_AddTestSampleSent (plr-d10 register G21): two nullable columns on ssf.test_instances (sent_by_user_id, sent_at_utc), no back-fill. Down() refuses while any test keeps a recorded "sample sent" and otherwise drops the two. It touches no question table.
    // 20261206011602_AddFarmPacketPhotoAskSwitch (plr-d10 register G15): one boolean column on ssf.farms (default false). Down() refuses while any farm has it on and otherwise drops it. It touches no question table.
    // 20261207094705_AddPlotBoundaries (plr-d10 plot boundary): one new table ssf.plot_boundaries with its row security and grants. Down() refuses while any boundary row exists (none is in this proof) and otherwise drops it. It touches no question table.
    // 20261121090000_AddControlRoomPeople (CR-3 control room, joined into the test app 10 Dec): one new table ssf.control_room_people with its two partial unique indexes, row security and grants. Down() refuses while the table holds a row (none is in this proof) and otherwise drops it. It touches no question table.
    // 20261211081958_AddPilotResearchEvents (trusted-control-room-2026-11-20, pilot plan v2 T3): one new table ssf.pilot_research_events (no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the question tables. Down() refuses while any research event exists (this proof makes none) and otherwise drops the table.
    // 20261210191525_AddFarmStatedArea (plr-d10 pilot, x1): two nullable columns on ssf.farms (stated_area_acres, stated_area_set_at_utc) and their CHECK; nothing of the question tables. Down() refuses while any farm states an area (this proof states none) and otherwise drops the CHECK and the two columns.
    // 20261210040035_AddPilotCodes (User context, pilot lane A1): one new table public.pilot_codes; nothing of the question tables, and the ShramSafal rollback in this proof never reverts it. Its Down() refuses while any code exists and otherwise drops the table.
    // 20261122090000_AddOtpChallengePurpose (User context): one purpose column on public.otp_challenges, its CHECK and its pending-per-phone index; nothing of the question tables, and the ShramSafal rollback in this proof never reverts it. Its Down() ends waiting farmer sign-in codes, drops the column and restores the old index.
    // 20261211144854_AddDailyLogFromSamplePlot (trusted-control-room-2026-11-20, pilot plan v2 T5): one nullable boolean column ssf.daily_logs.from_sample_plot, no default or back-fill; nothing of the question tables. Down() refuses while any record says whether it was made on a sample plot (this proof says none) and otherwise drops the column.
    // 20261214091913_AddPilotActions (trusted-control-room-2026-11-20, pilot plan v2 T15): one new table ssf.pilot_actions (no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the question tables. Down() refuses while any action row exists (this proof makes none) and otherwise drops the table.
    // 20261214184901_AddPilotMonthlyCosts (trusted-control-room-2026-11-20, pilot plan v2 T13): one new table ssf.pilot_monthly_costs (no farm column, no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the question tables. Down() refuses while any cost row exists (this proof makes none) and otherwise drops the table.
    // 20261214201937_AddPilotFarmProfiles (trusted-control-room-2026-11-20, pilot plan v2 T17): one new table ssf.pilot_farm_profiles (a farm column with no foreign key, no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the question tables. Down() refuses while any profile row exists (this proof makes none) and otherwise drops the table.
    // 20261214221218_AddPilotVoiceChecks (trusted-control-room-2026-11-20, pilot plan v2 T18): one new table ssf.pilot_voice_checks (no farm column, no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the question tables. Down() refuses while any check row exists (this proof makes none) and otherwise drops the table.
    // 20261214225003_AddPilotChanges (trusted-control-room-2026-11-20, pilot plan v2 T19): one new table ssf.pilot_changes (no farm column, no row security; SELECT and INSERT only for the app role) and its own indexes; nothing of the question tables. Down() refuses while any change row exists (this proof makes none) and otherwise drops the table.
    // 20261215055030_AddPilotActionFounderOwner (trusted-control-room-2026-11-20, pilot plan v2 T14, the founder can Take): on ssf.pilot_actions only, owner_person_id drops NOT NULL, one new column owner_is_founder (boolean NOT NULL DEFAULT false) and one CHECK (one kind of owner); no grant or policy changes; nothing of the question tables. Down() refuses while any row is the founder's (this proof makes none) and otherwise drops the CHECK and the column and restores NOT NULL.
    // (AddPilotCodes and AddFarmStatedArea were also added on x1 by the R14 merge gate, 14 Dec: the list had stopped at 7 Dec, so this proof failed on x1 from 10 Dec.)
    // 20261216093454_AddCropCyclePreparation (R16 L5 land preparation, 16 Dec): two nullable date columns and one CHECK on ssf.crop_cycles, no back-fill; Down() refuses while any season carries either column (none does in this proof) and otherwise drops exactly those. It touches no question table.
    // 20270102090000_AddSeatRights (r18-build-plan-2026-12-31, F1 and F6): three nullable boolean columns on ssf.farm_memberships and a back-fill of a
    // कामगार seat whose old प्रयोग switch is on (this proof makes none); no experiment table, policy or grant. Down() drops exactly those three columns.
    private static readonly string[] ReviewedLaterMigrations = ["20261215055030_AddPilotActionFounderOwner", "20261214225003_AddPilotChanges", "20261214221218_AddPilotVoiceChecks", "20261214201937_AddPilotFarmProfiles", "20261214184901_AddPilotMonthlyCosts", "20261214091913_AddPilotActions", "20261211144854_AddDailyLogFromSamplePlot", "20261210191525_AddFarmStatedArea", "20261210040035_AddPilotCodes", "20261122090000_AddOtpChallengePurpose", "20261211081958_AddPilotResearchEvents", "20261207094705_AddPlotBoundaries", "20261121090000_AddControlRoomPeople", "20261123020241_AddScheduleTaskFormat", "20261123040137_AddOwnScheduleItems", "20261123071136_AddScheduleFeed", "20261123113122_AddScheduleReferenceFormat", "20261124090000_SetVoiceProvidersToSarvam", "20261124124837_AddOwnScheduleItemOrigins", "20261124220806_AddOwnScheduleSeasonCarries", "20261125030530_AddScheduleOwnerVoice", "20261125120000_AddScheduleTotals", "20261127020000_AddFarmSetup", "20261127021000_AddFarmOwnBillApprovalSwitch", "20261127030000_AddMoneyPrivateSwitch", "20261127031000_AddMemberWorkKinds", "20261127040000_AddLgdPlaceList", "20261127041000_AddPersonIdentityProfile", "20261128091742_AddProductPurposeAnswers", "20261130071724_AddFarmerExperiments", "20261204225411_AddDailyLogPlotEntries", "20261206005239_AddAuditEventsFarmActionIndex", "20261206010521_AddTestSampleSent", "20261206011602_AddFarmPacketPhotoAskSwitch", "20261206042119_AddLabourAssignmentStatedFields", "20261206091706_AddFarmRatePurpose", "20261216093454_AddCropCyclePreparation", "20270102090000_AddSeatRights"];
    private const string AppRole = "agrisync_app";

    private static readonly string[] NewColumns =
    [
        "asked_user_id", "prompt_text", "prompt_origin", "question_kind", "source_refs",
        "schedule_card_ref", "deviation_reason_code", "deviation_challenge", "photo_attachment_id",
    ];

    private static readonly Guid Farm = Guid.Parse("d0d00000-1111-4111-8111-000000000001");
    private static readonly Guid OldPhoneRow = Guid.Parse("d0d00000-2222-4222-8222-000000000001");

    private string _adminConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _superuserConn = string.Empty;

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();
        _scratchDbName = $"ssf_dfes_ctx_mig_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(_adminConn))
        {
            await admin.OpenAsync();
            await using var create = admin.CreateCommand();
            create.CommandText = $"CREATE DATABASE \"{_scratchDbName}\"";
            await create.ExecuteNonQueryAsync();
        }

        _superuserConn = new NpgsqlConnectionStringBuilder(_adminConn) { Database = _scratchDbName }.ConnectionString;
        await IntegrationMigrationChain.ApplyAsync(_superuserConn);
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

    [Fact]
    public async Task Down_removes_only_what_Up_added_and_an_old_phone_row_survives_both_ways()
    {
        var applied = await AppliedShramSafalMigrationsAsync();
        // Down to MigrationBefore reverts this migration AND every later one, so every later one must be a migration whose Down() is reviewed to leave what
        // this proof asserts alone (it used to be the head of the chain: applied.Last() == ThisMigration).
        applied.Should().Contain(ThisMigration);
        applied.Where(m => string.CompareOrdinal(m, ThisMigration) > 0).Should().BeSubsetOf(ReviewedLaterMigrations,
            "a later migration is reverted and re-applied with this one inside the proof: review its Down() and add it to ReviewedLaterMigrations");

        // ═════ Down(): the shape an old server and an old phone know. ═════
        await MigrateShramSafalToAsync(MigrationBefore);
        (await QuestionEventColumnsAsync()).Keys.Should().NotContain(NewColumns);
        (await RelationExistsAsync("ssf.question_photo_checks")).Should().BeFalse();
        (await IndexExistsAsync("ix_question_events_farm_asked_user")).Should().BeFalse();
        output.WriteLine("[EVIDENCE] after Down(): none of the nine columns, no question_photo_checks, no index");

        await InsertOldShapeQuestionEventAsync();

        // ═════ Up(): additive only. ═════
        await MigrateShramSafalToAsync(null);
        var columns = await QuestionEventColumnsAsync();
        foreach (var column in NewColumns)
        {
            columns.Should().ContainKey(column);
            columns[column].Should().Be("YES", $"{column} must be nullable so a row without it stays valid");
        }

        (await CountNonNullNewColumnsOnOldRowAsync()).Should().Be(0,
            "the row written in the old shape reads back with every new field empty, nothing invented");
        (await CountOldRowAsync()).Should().Be(1);

        (await ForceRlsAsync("ssf.question_photo_checks")).Should().Be((true, true));
        (await PolicyExistsAsync("question_photo_checks", "p_tenant_question_photo_checks")).Should().BeTrue();
        foreach (var privilege in new[] { "SELECT", "INSERT" })
        {
            (await AppRoleHasAsync("ssf.question_photo_checks", privilege)).Should().BeTrue($"{privilege} is what the table is for");
        }

        foreach (var privilege in new[] { "UPDATE", "DELETE", "TRUNCATE" })
        {
            (await AppRoleHasAsync("ssf.question_photo_checks", privilege)).Should().BeFalse($"a photo check is never rewritten: {privilege}");
        }

        foreach (var privilege in new[] { "UPDATE", "DELETE" })
        {
            (await AppRoleHasAsync("ssf.question_events", privilege)).Should().BeFalse(
                $"the new columns must not reopen the question ledger to {privilege}");
        }

        output.WriteLine("[EVIDENCE] after Up(): nine nullable columns, old row intact with them empty, photo checks FORCE RLS + policy, "
            + "agrisync_app SELECT/INSERT only, question_events still append-only");

        // ═════ Down() again, with the old row present; then Up() re-runs cleanly. ═════
        await MigrateShramSafalToAsync(MigrationBefore);
        (await CountOldRowAsync()).Should().Be(1, "Down drops the new columns, never a row");
        (await QuestionEventColumnsAsync()).Keys.Should().NotContain(NewColumns);

        await MigrateShramSafalToAsync(null);
        (await QuestionEventColumnsAsync()).Keys.Should().Contain(NewColumns);
        (await RelationExistsAsync("ssf.question_photo_checks")).Should().BeTrue();
        output.WriteLine("[EVIDENCE] Down() kept the old row; Up() re-applied cleanly");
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

    private async Task InsertOldShapeQuestionEventAsync()
    {
        await using var conn = new NpgsqlConnection(_superuserConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO ssf.question_events
                ("Id", farm_id, question_key, crop, anchor_date_type, trigger_type, question_type, lens, depth_level,
                 priority, cooldown, answer_modes, safety_class, agronomist_approved, marathi_approved, bank_version,
                 question_engine_version, response, created_at_utc)
            VALUES (@id, @farm, 'learning.what_worked', 'grape', 'pruning', 'learning', 'open', 'learning', 1,
                    8, 7, 'voice', 'none', false, true, 'v1', 'v1', 'बरं झालं', NOW());
            """;
        cmd.Parameters.AddWithValue("id", OldPhoneRow);
        cmd.Parameters.AddWithValue("farm", Farm);
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task<long> CountOldRowAsync() =>
        (long)(await ScalarAsync("SELECT count(*) FROM ssf.question_events WHERE \"Id\" = @id", ("id", OldPhoneRow)))!;

    private async Task<long> CountNonNullNewColumnsOnOldRowAsync()
    {
        var sum = string.Join(" + ", NewColumns.Select(c => $"(CASE WHEN {c} IS NULL THEN 0 ELSE 1 END)"));
        return Convert.ToInt64(await ScalarAsync($"SELECT {sum} FROM ssf.question_events WHERE \"Id\" = @id", ("id", OldPhoneRow)));
    }

    private async Task<Dictionary<string, string>> QuestionEventColumnsAsync()
    {
        await using var conn = new NpgsqlConnection(_superuserConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT column_name, is_nullable FROM information_schema.columns "
            + "WHERE table_schema = 'ssf' AND table_name = 'question_events'";
        var result = new Dictionary<string, string>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            result[reader.GetString(0)] = reader.GetString(1);
        }

        return result;
    }

    private async Task<bool> RelationExistsAsync(string relation) =>
        (bool)(await ScalarAsync("SELECT to_regclass(@r) IS NOT NULL", ("r", relation)))!;

    private async Task<bool> IndexExistsAsync(string index) =>
        (bool)(await ScalarAsync("SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'ssf' AND indexname = @i)", ("i", index)))!;

    private async Task<bool> PolicyExistsAsync(string table, string policy) =>
        (bool)(await ScalarAsync(
            "SELECT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'ssf' AND tablename = @t AND policyname = @p)",
            ("t", table), ("p", policy)))!;

    private async Task<bool> AppRoleHasAsync(string relation, string privilege) =>
        (bool)(await ScalarAsync("SELECT has_table_privilege(@role, @r, @p)", ("role", AppRole), ("r", relation), ("p", privilege)))!;

    private async Task<(bool Enabled, bool Forced)> ForceRlsAsync(string relation)
    {
        await using var conn = new NpgsqlConnection(_superuserConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = @r::regclass";
        cmd.Parameters.AddWithValue("r", relation);
        await using var reader = await cmd.ExecuteReaderAsync();
        (await reader.ReadAsync()).Should().BeTrue();
        return (reader.GetBoolean(0), reader.GetBoolean(1));
    }

    private async Task<object?> ScalarAsync(string sql, params (string Name, object Value)[] parameters)
    {
        await using var conn = new NpgsqlConnection(_superuserConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        return await cmd.ExecuteScalarAsync();
    }
}
