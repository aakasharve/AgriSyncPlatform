using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18). Creates
    /// <c>ssf.pilot_voice_checks</c>: the team's voice checks. A person on our team plays back one TEAM TEST recording (a short
    /// label for it, never the sound: nothing is uploaded) and records the India day, the speech and understanding models with their
    /// versions and the prompt version as typed, what was said and what the app got, the plot, workers, amount and money each right,
    /// wrong or not said, the kind of miss when a detail is wrong (heard wrong, understood wrong, added, missing), the wait in
    /// seconds and the cost units. A correction is a new row that names the row it replaces; the old row stays. Tile 8 counts the
    /// checks with every key detail right.
    ///
    /// <para><b>Behaviour: ADDITIVE.</b> One new table and its own indexes, nothing else: no column on any existing table, no
    /// policy, no grant on any other table, no data. The binary deployed before this release never names the table.</para>
    ///
    /// <para><b>Team test recordings only.</b> CHECK <c>ck_pilot_voice_checks_team_test_only</c>: a farmer's own recording waits for
    /// the legal check of the consent notice (and then a farm column and an erasure scrub, by a reviewed migration).</para>
    ///
    /// <para><b>Why no row-level security.</b> It has no farm column and no person column: the team's own test results, not any
    /// farm's data. Reached only through the Platform-seat routes behind tick <c>visits.mine</c> (writing) and the pilot page
    /// (reading). On the <c>RlsExemptionAllowlistTests</c> list with that reason.</para>
    ///
    /// <para><b>Checks.</b> Each detail is right, wrong or not said, and at least one was said; a kind of miss is given exactly when
    /// a detail is wrong; the wait is 0 to 3600 seconds and the cost not below zero; a row never replaces itself. One correction per
    /// row (a partial unique index); the correction line is a self foreign key (rows are never deleted).</para>
    ///
    /// <para><b>Grants: append-only.</b> Everything is revoked from <c>agrisync_app</c>, then SELECT and INSERT are granted, with
    /// the ALLOW-list effective-privilege guard of <c>20261211081958_AddPilotResearchEvents</c>.</para>
    ///
    /// <para><b>Down()</b> raises while the table holds a row (pilot data is never erased), else drops only this table.</para>
    /// </summary>
    public partial class AddPilotVoiceChecks : Migration
    {
        /// <summary>The exact SQL <see cref="Up"/> runs after the table exists; tests execute this same text.</summary>
        internal const string GrantsSql = @"
DO $$
DECLARE
    v_rel      regclass := 'ssf.pilot_voice_checks'::regclass;
    v_priv     text;
    v_holders  text;
    v_failures text := '';
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; pilot voice checks grants not applicable here.';
        RETURN;
    END IF;

    -- Append-only: read and add, nothing else. Whatever default privileges handed the app role is taken back first; a correction
    -- is a new row that names the row it replaces.
    REVOKE ALL ON ssf.pilot_voice_checks FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.pilot_voice_checks TO agrisync_app;

    -- The guard of 20261211081958_AddPilotResearchEvents (the EFFECTIVE privilege, not the ACL text), an ALLOW-list: every table
    -- privilege this Postgres knows (read from the owner's default ACL, so one a later Postgres adds is checked too) other than
    -- SELECT and INSERT must be effectively absent, however it would reach the app role.
    FOR v_priv IN
        SELECT DISTINCT d.privilege_type
          FROM pg_class c, aclexplode(acldefault('r', c.relowner)) d
         WHERE c.oid = v_rel
           AND d.privilege_type NOT IN ('SELECT', 'INSERT')
         ORDER BY 1
    LOOP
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

            v_failures := v_failures || format(E'
  %s %s via %s', v_rel, v_priv,
                COALESCE(v_holders, 'superuser (agrisync_app bypasses privilege checks)'));
        END IF;
    END LOOP;

    IF v_failures <> '' THEN
        RAISE EXCEPTION
            'ssf.pilot_voice_checks is not append-only for agrisync_app after the grants (runner %); it still holds:%',
            current_user, v_failures
            USING HINT = 'A privilege the app role inherits from another role cannot be taken back on the app role itself. Remove the membership or move the table to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>The exact SQL <see cref="Down"/> runs before it drops the table.</summary>
        internal const string DownGuardSql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM ssf.pilot_voice_checks) THEN
        RAISE EXCEPTION 'ssf.pilot_voice_checks still holds rows; Down() would destroy the team''s voice checks, and pilot data is never erased. Take a snapshot and decide what happens to them first (a founder decision). Nothing changed.';
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "pilot_voice_checks",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    checked_on = table.Column<DateOnly>(type: "date", nullable: false),
                    recording_from = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    recording_label = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    speech_model = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    speech_model_version = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    understanding_model = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    understanding_model_version = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    prompt_version = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    what_was_said = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false),
                    what_the_app_got = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false),
                    plot = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    workers = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    amount = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    money = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    kind_of_miss = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    wait_seconds = table.Column<decimal>(type: "numeric(6,1)", precision: 6, scale: 1, nullable: true),
                    cost_units = table.Column<decimal>(type: "numeric(10,4)", precision: 10, scale: 4, nullable: true),
                    entered_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    entered_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    replaces_check_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pilot_voice_checks", x => x.id);
                    table.CheckConstraint("ck_pilot_voice_checks_a_detail_said", "NOT (plot = 'not_said' AND workers = 'not_said' AND amount = 'not_said' AND money = 'not_said')");
                    table.CheckConstraint("ck_pilot_voice_checks_cost", "cost_units IS NULL OR cost_units >= 0");
                    table.CheckConstraint("ck_pilot_voice_checks_details", "plot IN ('right','wrong','not_said') AND workers IN ('right','wrong','not_said') AND amount IN ('right','wrong','not_said') AND money IN ('right','wrong','not_said')");
                    table.CheckConstraint("ck_pilot_voice_checks_miss", "(kind_of_miss IS NULL) = NOT ('wrong' IN (plot, workers, amount, money)) AND (kind_of_miss IS NULL OR kind_of_miss IN ('heard_wrong','understood_wrong','added','missing'))");
                    table.CheckConstraint("ck_pilot_voice_checks_not_self", "replaces_check_id IS NULL OR replaces_check_id <> id");
                    table.CheckConstraint("ck_pilot_voice_checks_team_test_only", "recording_from = 'team_test'");
                    table.CheckConstraint("ck_pilot_voice_checks_wait", "wait_seconds IS NULL OR (wait_seconds >= 0 AND wait_seconds <= 3600)");
                    table.ForeignKey(
                        name: "fk_pilot_voice_checks_replaces",
                        column: x => x.replaces_check_id,
                        principalSchema: "ssf",
                        principalTable: "pilot_voice_checks",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_pilot_voice_checks_entered",
                schema: "ssf",
                table: "pilot_voice_checks",
                column: "entered_at_utc");

            migrationBuilder.CreateIndex(
                name: "ux_pilot_voice_checks_replaces",
                schema: "ssf",
                table: "pilot_voice_checks",
                column: "replaces_check_id",
                unique: true,
                filter: "replaces_check_id IS NOT NULL");

            migrationBuilder.Sql(GrantsSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(DownGuardSql);

            migrationBuilder.DropTable(
                name: "pilot_voice_checks",
                schema: "ssf");
        }
    }
}
