using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15). Creates
    /// <c>ssf.pilot_actions</c>: who took, closed or dropped each item of the Pilot Overview's Today list. One row per take, close or
    /// drop; the newest row of an item says where it stands (open with its owner and due date, done, or dropped with what happened).
    ///
    /// <para><b>Behaviour: ADDITIVE.</b> One new table and its own indexes, nothing else: no column on any existing table, no
    /// policy, no grant on any other table, no data. The binary deployed before this release never names the table, so it runs
    /// unchanged against the migrated schema.</para>
    ///
    /// <para><b>Why no row-level security.</b> The same reasoning as <c>pilot_research_events</c>: it is ShramSafal's staff record
    /// about farms, not a farm's own data. Farmers and farm members never read or write it; it is reached only through the
    /// Platform-seat routes behind tick <c>visits.mine</c> (writing) and the pilot page (reading). A farm policy would hide every row
    /// from those staff routes, which hold no farm's scope, and an item may be about no farm at all (an alert about the whole
    /// system, a release). On the <c>RlsExemptionAllowlistTests</c> list with that reason, as <c>pilot_research_events</c> and
    /// <c>control_room_people</c> are.</para>
    ///
    /// <para><b>Why no foreign key to farms or people.</b> <c>farm_id</c> and <c>owner_person_id</c> are plain columns, checked by
    /// the route (the farm through the audited cross-farm read; the owner must be an active person of
    /// <c>ssf.control_room_people</c>): the history must outlive anything done to those rows. The one foreign key is the item's line:
    /// <c>replaces_action_id</c> names the row a new row follows (rows are never deleted, so the line cannot break). Two partial
    /// unique indexes keep each item's history ONE line: one first row per item key, and one follower per row.</para>
    ///
    /// <para><b>Grants: append-only.</b> Everything is revoked from <c>agrisync_app</c>, then SELECT and INSERT are granted, with
    /// the ALLOW-list effective-privilege guard of <c>20261211081958_AddPilotResearchEvents</c>: the migration RAISES if the app
    /// role effectively holds ANY table privilege other than SELECT and INSERT, naming every role it flows through.</para>
    ///
    /// <para><b>The privacy exception (P6).</b> <c>resolution</c> (what happened) is the team's free words about a farm. Owner
    /// erasure removes it in place, stamping <c>resolution_erased_at_utc</c>, ONLY on the privileged (migration-role) connection
    /// (ErasureWorker, every row of every farm the person owns). The item, the farm, the owner, the dates, the status and the line
    /// stay. The app role is never given UPDATE.</para>
    ///
    /// <para><b>Down()</b> raises while the table holds a row (the Today history is pilot data and pilot data is never erased),
    /// else drops only the table this migration made.</para>
    /// </summary>
    public partial class AddPilotActions : Migration
    {
        /// <summary>The exact SQL <see cref="Up"/> runs after the table exists; tests execute this same text.</summary>
        internal const string GrantsSql = @"
DO $$
DECLARE
    v_rel      regclass := 'ssf.pilot_actions'::regclass;
    v_priv     text;
    v_holders  text;
    v_failures text := '';
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; pilot actions grants not applicable here.';
        RETURN;
    END IF;

    -- Append-only: read and add, nothing else. Whatever default privileges handed the app role is taken back first; taking,
    -- closing or dropping an item is a new row, and the privacy exception runs on the migration role.
    REVOKE ALL ON ssf.pilot_actions FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.pilot_actions TO agrisync_app;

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
            'ssf.pilot_actions is not append-only for agrisync_app after the grants (runner %); it still holds:%',
            current_user, v_failures
            USING HINT = 'A privilege the app role inherits from another role cannot be taken back on the app role itself. Remove the membership or move the table to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>The exact SQL <see cref="Down"/> runs before it drops the table.</summary>
        internal const string DownGuardSql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM ssf.pilot_actions) THEN
        RAISE EXCEPTION 'ssf.pilot_actions still holds rows; Down() would destroy the team''s Today history, and pilot data is never erased. Take a snapshot and decide what happens to them first (a founder decision). Nothing changed.';
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "pilot_actions",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    item_key = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: true),
                    owner_person_id = table.Column<Guid>(type: "uuid", nullable: false),
                    due_date = table.Column<DateOnly>(type: "date", nullable: false),
                    status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    resolution = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    resolution_erased_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    entered_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    entered_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    replaces_action_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pilot_actions", x => x.id);
                    table.CheckConstraint("ck_pilot_actions_item_key", "length(btrim(item_key)) > 0");
                    table.CheckConstraint("ck_pilot_actions_not_self", "replaces_action_id IS NULL OR replaces_action_id <> id");
                    table.CheckConstraint("ck_pilot_actions_resolution", "status = 'open' OR resolution IS NOT NULL OR resolution_erased_at_utc IS NOT NULL");
                    table.CheckConstraint("ck_pilot_actions_status", "status IN ('open','done','dropped')");
                    table.ForeignKey(
                        name: "fk_pilot_actions_replaces",
                        column: x => x.replaces_action_id,
                        principalSchema: "ssf",
                        principalTable: "pilot_actions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_pilot_actions_farm_entered",
                schema: "ssf",
                table: "pilot_actions",
                columns: new[] { "farm_id", "entered_at_utc" });

            migrationBuilder.CreateIndex(
                name: "ux_pilot_actions_item_first_row",
                schema: "ssf",
                table: "pilot_actions",
                column: "item_key",
                unique: true,
                filter: "replaces_action_id IS NULL");

            migrationBuilder.CreateIndex(
                name: "ux_pilot_actions_replaces",
                schema: "ssf",
                table: "pilot_actions",
                column: "replaces_action_id",
                unique: true,
                filter: "replaces_action_id IS NOT NULL");

            migrationBuilder.Sql(GrantsSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(DownGuardSql);

            migrationBuilder.DropTable(
                name: "pilot_actions",
                schema: "ssf");
        }
    }
}
