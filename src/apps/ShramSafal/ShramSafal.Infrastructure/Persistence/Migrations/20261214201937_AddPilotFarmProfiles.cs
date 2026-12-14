using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17). Creates
    /// <c>ssf.pilot_farm_profiles</c>: each pilot farm's starting profile, entered by the team in the control room (no screen on
    /// the farmer's phone): the day it was taken, the farmer's yes or no, and his answers in short words (age group, phone comfort,
    /// reading comfort and language, main crop and stage, plots used, labour dependency, how records were kept before, who manages
    /// the farm, network at the farm, why they tried it). A correction is a new row that names the row it replaces; the old row
    /// stays in the history. The Pilot Overview's Today list raises "research check due" for a pilot farm with no profile by pilot
    /// day 3.
    ///
    /// <para><b>Behaviour: ADDITIVE.</b> One new table and its own indexes, nothing else: no column on any existing table, no
    /// policy, no grant on any other table, no data. The binary deployed before this release never names the table, so it runs
    /// unchanged against the migrated schema.</para>
    ///
    /// <para><b>Why no row-level security.</b> The same reasoning as <c>pilot_research_events</c> and <c>pilot_actions</c>: it is
    /// ShramSafal's staff record about farms, not a farm's own data. Farmers and farm members never read or write it; it is reached
    /// only through the Platform-seat routes behind tick <c>visits.mine</c> (writing) and the pilot pages (reading, by the pilot
    /// farms' ids). A farm policy would hide every row from those staff routes, which hold no farm's scope. On the
    /// <c>RlsExemptionAllowlistTests</c> list with that reason.</para>
    ///
    /// <para><b>Why no foreign key to farms.</b> <c>farm_id</c> is a plain column, checked by the route (the farm must be a pilot
    /// farm, through the farm page's audited one-farm read): the history must outlive anything done to the farm's row. The one
    /// foreign key is the correction line: <c>replaces_profile_id</c> names the row a correction replaces (rows are never deleted,
    /// so the line cannot break). Two partial unique indexes keep each farm's history ONE line, so a farm has exactly one current
    /// profile: one first row per farm, and one correction per row.</para>
    ///
    /// <para><b>Checks.</b> No answer without the farmer's yes (a no is stored with every answer empty); an erased row holds no
    /// answer; a row never replaces itself. Each answer is 100 characters at most, "why they tried it" 500.</para>
    ///
    /// <para><b>Grants: append-only.</b> Everything is revoked from <c>agrisync_app</c>, then SELECT and INSERT are granted, with
    /// the ALLOW-list effective-privilege guard of <c>20261211081958_AddPilotResearchEvents</c>: the migration RAISES if the app
    /// role effectively holds ANY table privilege other than SELECT and INSERT, naming every role it flows through.</para>
    ///
    /// <para><b>The privacy exception (P6).</b> The farmer is the data subject of his answers. Owner erasure clears all ten answer
    /// columns in place, stamping <c>answers_erased_at_utc</c>, ONLY on the privileged (migration-role) connection (ErasureWorker,
    /// every row of every farm the person owns). The farm, the day, the yes, who entered it and the line stay. The app role is
    /// never given UPDATE.</para>
    ///
    /// <para><b>Down()</b> raises while the table holds a row (the starting profiles are pilot data and pilot data is never
    /// erased), else drops only the table this migration made.</para>
    /// </summary>
    public partial class AddPilotFarmProfiles : Migration
    {
        /// <summary>The exact SQL <see cref="Up"/> runs after the table exists; tests execute this same text.</summary>
        internal const string GrantsSql = @"
DO $$
DECLARE
    v_rel      regclass := 'ssf.pilot_farm_profiles'::regclass;
    v_priv     text;
    v_holders  text;
    v_failures text := '';
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; pilot farm profiles grants not applicable here.';
        RETURN;
    END IF;

    -- Append-only: read and add, nothing else. Whatever default privileges handed the app role is taken back first; a correction
    -- is a new row that names the row it replaces, and the privacy exception runs on the migration role.
    REVOKE ALL ON ssf.pilot_farm_profiles FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.pilot_farm_profiles TO agrisync_app;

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
            'ssf.pilot_farm_profiles is not append-only for agrisync_app after the grants (runner %); it still holds:%',
            current_user, v_failures
            USING HINT = 'A privilege the app role inherits from another role cannot be taken back on the app role itself. Remove the membership or move the table to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>The exact SQL <see cref="Down"/> runs before it drops the table.</summary>
        internal const string DownGuardSql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM ssf.pilot_farm_profiles) THEN
        RAISE EXCEPTION 'ssf.pilot_farm_profiles still holds rows; Down() would destroy the pilot farms'' starting profiles, and pilot data is never erased. Take a snapshot and decide what happens to them first (a founder decision). Nothing changed.';
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "pilot_farm_profiles",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    recorded_on = table.Column<DateOnly>(type: "date", nullable: false),
                    farmer_said_yes = table.Column<bool>(type: "boolean", nullable: false),
                    age_group = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    phone_comfort = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    reading_comfort_and_language = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    main_crop_and_stage = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    plots_used = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    labour_dependency = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    records_kept_before = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    who_manages_the_farm = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    network_at_the_farm = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    why_they_tried_it = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    answers_erased_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    entered_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    entered_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    replaces_profile_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pilot_farm_profiles", x => x.id);
                    table.CheckConstraint("ck_pilot_farm_profiles_erased_means_empty", "answers_erased_at_utc IS NULL OR (age_group IS NULL AND phone_comfort IS NULL AND reading_comfort_and_language IS NULL AND main_crop_and_stage IS NULL AND plots_used IS NULL AND labour_dependency IS NULL AND records_kept_before IS NULL AND who_manages_the_farm IS NULL AND network_at_the_farm IS NULL AND why_they_tried_it IS NULL)");
                    table.CheckConstraint("ck_pilot_farm_profiles_no_answers_without_yes", "farmer_said_yes OR (age_group IS NULL AND phone_comfort IS NULL AND reading_comfort_and_language IS NULL AND main_crop_and_stage IS NULL AND plots_used IS NULL AND labour_dependency IS NULL AND records_kept_before IS NULL AND who_manages_the_farm IS NULL AND network_at_the_farm IS NULL AND why_they_tried_it IS NULL)");
                    table.CheckConstraint("ck_pilot_farm_profiles_not_self", "replaces_profile_id IS NULL OR replaces_profile_id <> id");
                    table.ForeignKey(
                        name: "fk_pilot_farm_profiles_replaces",
                        column: x => x.replaces_profile_id,
                        principalSchema: "ssf",
                        principalTable: "pilot_farm_profiles",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_pilot_farm_profiles_farm_entered",
                schema: "ssf",
                table: "pilot_farm_profiles",
                columns: new[] { "farm_id", "entered_at_utc" });

            migrationBuilder.CreateIndex(
                name: "ux_pilot_farm_profiles_farm_first_row",
                schema: "ssf",
                table: "pilot_farm_profiles",
                column: "farm_id",
                unique: true,
                filter: "replaces_profile_id IS NULL");

            migrationBuilder.CreateIndex(
                name: "ux_pilot_farm_profiles_replaces",
                schema: "ssf",
                table: "pilot_farm_profiles",
                column: "replaces_profile_id",
                unique: true,
                filter: "replaces_profile_id IS NOT NULL");

            migrationBuilder.Sql(GrantsSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(DownGuardSql);

            migrationBuilder.DropTable(
                name: "pilot_farm_profiles",
                schema: "ssf");
        }
    }
}
