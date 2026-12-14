using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19). Creates
    /// <c>ssf.pilot_changes</c>: the pilot's change log, one release or change the pilot farmers got. Its build fields come exactly
    /// from the app build's <c>release-manifest.json</c> (app version, version code, git commit, the build time kept as the text the
    /// build wrote, build mode, the build switches as one JSON object of name to true or false, the voice model, the sorting model
    /// and the prompt version) or are typed by the team when there is no build; the team adds the India day it reached farmers, what
    /// we hoped to improve, the part of the app affected and, later, what we saw (as a new row that names the row it replaces; the
    /// old row stays). Today raises "check: voice after a release" for a release that changed the voice, sorting or prompt.
    ///
    /// <para><b>Behaviour: ADDITIVE.</b> One new table and its own indexes, nothing else: no column on any existing table, no
    /// policy, no grant on any other table, no data. The binary deployed before this release never names the table.</para>
    ///
    /// <para><b>Why no row-level security.</b> It has no farm column and no person column: a record of our own releases, not any
    /// farm's data. Reached only through the Platform-seat routes behind tick <c>visits.mine</c> (writing) and the pilot page
    /// (reading). On the <c>RlsExemptionAllowlistTests</c> list with that reason.</para>
    ///
    /// <para><b>Checks.</b> The source is <c>manifest</c> or <c>typed</c>; the part is a research-event part word; the version code
    /// is not below zero; the switches are one JSON object; a row never replaces itself. One correction per row (a partial unique
    /// index); the correction line is a self foreign key (rows are never deleted). The switch names are never a list.</para>
    ///
    /// <para><b>Grants: append-only.</b> Everything is revoked from <c>agrisync_app</c>, then SELECT and INSERT are granted, with
    /// the ALLOW-list effective-privilege guard of <c>20261211081958_AddPilotResearchEvents</c>.</para>
    ///
    /// <para><b>Down()</b> raises while the table holds a row (pilot data is never erased), else drops only this table.</para>
    /// </summary>
    public partial class AddPilotChanges : Migration
    {
        /// <summary>The exact SQL <see cref="Up"/> runs after the table exists; tests execute this same text.</summary>
        internal const string GrantsSql = @"
DO $$
DECLARE
    v_rel      regclass := 'ssf.pilot_changes'::regclass;
    v_priv     text;
    v_holders  text;
    v_failures text := '';
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; pilot change log grants not applicable here.';
        RETURN;
    END IF;

    -- Append-only: read and add, nothing else. Whatever default privileges handed the app role is taken back first; a correction
    -- is a new row that names the row it replaces.
    REVOKE ALL ON ssf.pilot_changes FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.pilot_changes TO agrisync_app;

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
            'ssf.pilot_changes is not append-only for agrisync_app after the grants (runner %); it still holds:%',
            current_user, v_failures
            USING HINT = 'A privilege the app role inherits from another role cannot be taken back on the app role itself. Remove the membership or move the table to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>The exact SQL <see cref="Down"/> runs before it drops the table.</summary>
        internal const string DownGuardSql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM ssf.pilot_changes) THEN
        RAISE EXCEPTION 'ssf.pilot_changes still holds rows; Down() would destroy the pilot''s change log, and pilot data is never erased. Take a snapshot and decide what happens to them first (a founder decision). Nothing changed.';
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "pilot_changes",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    source = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    app_version = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    version_code = table.Column<long>(type: "bigint", nullable: true),
                    git_sha = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    built_at_utc = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    build_mode = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    flags = table.Column<string>(type: "jsonb", nullable: true),
                    voice_model = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    sorting_model = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    prompt_version = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    reached_farmers_on = table.Column<DateOnly>(type: "date", nullable: true),
                    hoped_to_improve = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    part_affected = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    what_we_saw = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    entered_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    entered_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    replaces_change_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pilot_changes", x => x.id);
                    table.CheckConstraint("ck_pilot_changes_flags", "flags IS NULL OR jsonb_typeof(flags) = 'object'");
                    table.CheckConstraint("ck_pilot_changes_not_self", "replaces_change_id IS NULL OR replaces_change_id <> id");
                    table.CheckConstraint("ck_pilot_changes_part", "part_affected IS NULL OR part_affected IN ('voice_diary','attendance','labour_payment','expense','bill_photo','work_schedule','past_days','worker_invite','approval','sign_in','none')");
                    table.CheckConstraint("ck_pilot_changes_source", "source IN ('manifest','typed')");
                    table.CheckConstraint("ck_pilot_changes_version_code", "version_code IS NULL OR version_code >= 0");
                    table.ForeignKey(
                        name: "fk_pilot_changes_replaces",
                        column: x => x.replaces_change_id,
                        principalSchema: "ssf",
                        principalTable: "pilot_changes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_pilot_changes_entered",
                schema: "ssf",
                table: "pilot_changes",
                column: "entered_at_utc");

            migrationBuilder.CreateIndex(
                name: "ux_pilot_changes_replaces",
                schema: "ssf",
                table: "pilot_changes",
                column: "replaces_change_id",
                unique: true,
                filter: "replaces_change_id IS NOT NULL");

            migrationBuilder.Sql(GrantsSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(DownGuardSql);

            migrationBuilder.DropTable(
                name: "pilot_changes",
                schema: "ssf");
        }
    }
}
