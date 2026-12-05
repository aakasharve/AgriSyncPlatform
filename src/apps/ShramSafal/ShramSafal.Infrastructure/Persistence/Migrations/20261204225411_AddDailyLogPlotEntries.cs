// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205)
using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - register S4 slice 2 (founder D-205: one record picked for several plots keeps
    /// each plot's own context). One new table, <c>ssf.daily_log_plot_entries</c>: one DERIVED row per plot of a record over several plots
    /// (that plot's crop season, day zero and where it came from, the day of the season, the stage, and each work line's schedule verdict).
    /// And three new columns on <c>ssf.schedule_subscriptions</c>, all nullable (CTO rulings 5 Dec): <c>adoption_decided_at_utc</c> and
    /// <c>state_decided_at_utc</c>, when the farmer decided to take a schedule up, and to leave or switch it, which says what a plot
    /// followed on a record's day (the server's own times stay as they are); and <c>day_zero_is_statement</c>, whether he NAMED the row's
    /// day 0 (<c>false</c> = he did not: a door copied it, or the phone's one-time carry-over upload supplied it; <c>NULL</c> = no day 0,
    /// or a row from before, which counts as named).
    ///
    /// <para><b>Behaviour (doctrine E8).</b> ADDITIVE. One new table, its two indexes, three check constraints, two policies and its grants,
    /// and the three nullable columns. No existing column, policy, grant, constraint or row changes, and NO back-fill: a record saved before
    /// this migration has no row until it is changed or sent again, a plot whose season is not known is a row of blanks (P4), and a
    /// schedule followed before it states no decision time and says nothing about its day 0. The currently deployed binary names neither
    /// the table nor the columns, so it runs unchanged against the migrated schema (P11). No quantity, labour or money column exists, on
    /// purpose (P7).</para>
    ///
    /// <para><b>Row security: farm-keyed on a DIRECT column (F8), forced from birth.</b> The tenant policy on <c>farm_id</c>, and the read
    /// policy of <c>daily_logs</c> for the farm's owner or an ACTIVE member (<c>m.status = 3</c>); WHICH member is sent WHICH row is the
    /// application's rule (the record's own scope, then the schedule's).</para>
    ///
    /// <para><b>Grants.</b> The rows are replaced by a re-derivation, never edited: <c>agrisync_app</c> keeps SELECT, INSERT and DELETE and
    /// never UPDATE or TRUNCATE. Revoked only where the role holds something, and the guard of
    /// <c>20261017080742_EnforceAppendOnlyLedgerGrants</c> REFUSES the migration if the app role can still UPDATE or TRUNCATE.</para>
    ///
    /// <para><b>No foreign keys, on purpose</b> (as <c>input_use_facts</c>): the demo-farm clear and the test-fixture reset delete farms and
    /// saved records without knowing this table; a key would fail those with 23503. A row is read only beside its record, and only while it
    /// still stands for that record's day and plots.</para>
    ///
    /// <para><b>Erasure.</b> KEEP (see <c>ErasureWorker.cs</c>): no person, no words, no money; anonymise the person, never the work.</para>
    ///
    /// <para><b>Down() REFUSES twice</b> (<see cref="DownRefusalSql"/>): while any row of the new table exists (a verdict given for a plot
    /// was given against the schedule as it stood then and nothing can work it out again); and while any followed schedule keeps a
    /// decision time (stated once, by a phone) or is marked as holding a day 0 he did not name (without the mark it would read as one
    /// he did).
    /// With neither it drops exactly what Up() added.</para>
    /// </summary>
    public partial class AddDailyLogPlotEntries : Migration
    {
        /// <summary>Spelled out (not templated): the architecture test RlsExemptionAllowlistTests reads these exact statements.</summary>
        internal const string SecuritySql = @"
ALTER TABLE ssf.daily_log_plot_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.daily_log_plot_entries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_tenant_daily_log_plot_entries ON ssf.daily_log_plot_entries;
CREATE POLICY p_tenant_daily_log_plot_entries ON ssf.daily_log_plot_entries
  USING      (farm_id = NULLIF(current_setting('agrisync.farm_id', true), '')::uuid)
  WITH CHECK (farm_id = NULLIF(current_setting('agrisync.farm_id', true), '')::uuid);
DROP POLICY IF EXISTS p_user_select_daily_log_plot_entries ON ssf.daily_log_plot_entries;
CREATE POLICY p_user_select_daily_log_plot_entries ON ssf.daily_log_plot_entries
  FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM ssf.farms f
    WHERE f.""Id"" = daily_log_plot_entries.farm_id
      AND (
        f.owner_user_id = NULLIF(current_setting('agrisync.user_id', true), '')::uuid
        OR EXISTS (
          SELECT 1 FROM ssf.farm_memberships m
          WHERE m.farm_id = f.""Id""
            AND m.user_id = NULLIF(current_setting('agrisync.user_id', true), '')::uuid
            AND m.status = 3
        )
      )
  ));
";

        /// <summary>SELECT, INSERT, DELETE for the app role; the effective-privilege guard refuses UPDATE or TRUNCATE.</summary>
        internal const string GrantsSql = @"
DO $$
DECLARE
    v_rel      regclass;
    v_priv     text;
    v_holders  text;
    v_failures text := '';
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; plot-entry grants not applicable here.';
        RETURN;
    END IF;

    v_rel := 'ssf.daily_log_plot_entries'::regclass;
    -- Derived rows are replaced by a re-derivation (delete + insert), never edited: SELECT, INSERT, DELETE only.
    GRANT SELECT, INSERT, DELETE ON ssf.daily_log_plot_entries TO agrisync_app;
    IF has_table_privilege('agrisync_app', v_rel, 'UPDATE')
       OR has_table_privilege('agrisync_app', v_rel, 'TRUNCATE') THEN
        REVOKE UPDATE, TRUNCATE ON ssf.daily_log_plot_entries FROM agrisync_app;
    END IF;

    -- The guard, copied from 20261017080742_EnforceAppendOnlyLedgerGrants: the EFFECTIVE privilege, not the ACL text.
    FOREACH v_priv IN ARRAY ARRAY['UPDATE', 'TRUNCATE'] LOOP
        IF has_table_privilege('agrisync_app', v_rel, v_priv) THEN
            SELECT string_agg(
                       CASE WHEN a.grantee = 0 THEN 'PUBLIC'
                            WHEN a.grantee = 'agrisync_app'::regrole THEN 'agrisync_app (direct grant)'
                            ELSE a.grantee::regrole::text || ' (inherited by membership'
                                 || CASE WHEN a.grantee = c.relowner THEN ', table owner' ELSE '' END || ')'
                       END, ', ')
              INTO v_holders
              FROM pg_class c,
                   aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
             WHERE c.oid = v_rel
               AND a.privilege_type = v_priv
               AND (a.grantee = 0 OR pg_has_role('agrisync_app', a.grantee, 'USAGE'));

            v_failures := v_failures || format(E'\n  %s %s via %s', v_rel, v_priv,
                COALESCE(v_holders, 'superuser (agrisync_app bypasses privilege checks)'));
        END IF;
    END LOOP;

    IF v_failures <> '' THEN
        RAISE EXCEPTION
            'ssf.daily_log_plot_entries is still editable by agrisync_app after the revoke (runner %):%',
            current_user, v_failures
            USING HINT = 'A REVOKE on agrisync_app cannot remove a privilege it inherits from another role. Remove the membership or move the table to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>Down()'s refusal (E8). Row security is switched off for the counts so a runner subject to it cannot see an empty table where there is none.</summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_rows bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_rows FROM ssf.daily_log_plot_entries;
    IF v_rows > 0 THEN
        RAISE EXCEPTION 'Down refused: % per-plot context row(s) exist and rolling back would destroy them. Remove them deliberately (a founder decision) before rolling this migration back. Nothing changed.', v_rows;
    END IF;
    SELECT count(*) INTO v_rows FROM ssf.schedule_subscriptions
        WHERE adoption_decided_at_utc IS NOT NULL OR state_decided_at_utc IS NOT NULL OR day_zero_is_statement IS FALSE;
    IF v_rows > 0 THEN
        RAISE EXCEPTION 'Down refused: % followed schedule(s) keep the time the farmer decided, or the mark that their day 0 was only copied, and rolling back would destroy it. Remove those deliberately (a founder decision) before rolling this migration back. Nothing changed.', v_rows;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "daily_log_plot_entries",
                schema: "ssf",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    daily_log_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plot_id = table.Column<Guid>(type: "uuid", nullable: false),
                    record_date = table.Column<DateOnly>(type: "date", nullable: false),
                    crop_cycle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    crop_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    day_zero_date = table.Column<DateOnly>(type: "date", nullable: true),
                    day_zero_source = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    schedule_template_id = table.Column<Guid>(type: "uuid", nullable: true),
                    day_of_season = table.Column<int>(type: "integer", nullable: true),
                    stage_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    schedule_checks = table.Column<string>(type: "jsonb", nullable: true),
                    derived_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_daily_log_plot_entries", x => x.Id);
                    table.CheckConstraint("ck_daily_log_plot_entries_context", "(crop_cycle_id IS NOT NULL OR (crop_name IS NULL AND day_zero_date IS NULL AND schedule_checks IS NULL)) AND (day_zero_date IS NULL) = (day_zero_source IS NULL) AND (day_zero_date IS NOT NULL OR (schedule_template_id IS NULL AND day_of_season IS NULL)) AND (stage_name IS NULL OR day_of_season IS NOT NULL)");
                    table.CheckConstraint("ck_daily_log_plot_entries_day_of_season", "day_of_season IS NULL OR day_of_season >= 0");
                    table.CheckConstraint("ck_daily_log_plot_entries_day_zero_source", "day_zero_source IS NULL OR day_zero_source IN ('schedule', 'crop-cycle-start', 'stated-later')");
                });

            migrationBuilder.CreateIndex(
                name: "ix_daily_log_plot_entries_farm_id",
                schema: "ssf",
                table: "daily_log_plot_entries",
                column: "farm_id");

            migrationBuilder.CreateIndex(
                name: "ux_daily_log_plot_entries_log_plot",
                schema: "ssf",
                table: "daily_log_plot_entries",
                columns: new[] { "daily_log_id", "plot_id" },
                unique: true);

            migrationBuilder.Sql(SecuritySql);
            migrationBuilder.Sql(GrantsSql);

            migrationBuilder.AddColumn<DateTime>(
                name: "adoption_decided_at_utc",
                schema: "ssf",
                table: "schedule_subscriptions",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "state_decided_at_utc",
                schema: "ssf",
                table: "schedule_subscriptions",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "day_zero_is_statement",
                schema: "ssf",
                table: "schedule_subscriptions",
                type: "boolean",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // E8: never silently erases what was worked out for a plot, a time the farmer stated, or the mark on a copied day 0. Raises
            // (and so changes nothing) while any exists.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropColumn(
                name: "adoption_decided_at_utc",
                schema: "ssf",
                table: "schedule_subscriptions");

            migrationBuilder.DropColumn(
                name: "state_decided_at_utc",
                schema: "ssf",
                table: "schedule_subscriptions");

            migrationBuilder.DropColumn(
                name: "day_zero_is_statement",
                schema: "ssf",
                table: "schedule_subscriptions");

            migrationBuilder.DropTable(
                name: "daily_log_plot_entries",
                schema: "ssf");
        }
    }
}
