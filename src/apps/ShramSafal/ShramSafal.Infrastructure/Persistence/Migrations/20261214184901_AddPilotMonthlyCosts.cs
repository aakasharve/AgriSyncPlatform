using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13). Creates
    /// <c>ssf.pilot_monthly_costs</c>: the team's own monthly cost of running the pilot (technology, team time, visits and travel),
    /// one row per entry, in whole rupees. Tile 12 of the Pilot Overview shares the month's costs over the pilot farms; one-off
    /// research costs are kept apart. A correction is a new row that names the row it replaces; the old row stays in the history.
    ///
    /// <para><b>Behaviour: ADDITIVE.</b> One new table and its own indexes, nothing else: no column on any existing table, no
    /// policy, no grant on any other table, no data. The binary deployed before this release never names the table, so it runs
    /// unchanged against the migrated schema.</para>
    ///
    /// <para><b>Why no row-level security.</b> It is ShramSafal's staff record about the company, not a farm's data: it has no farm
    /// column at all. Farmers and farm members never read or write it; it is reached only through the Platform-seat route behind
    /// tick <c>visits.mine</c> (writing) and the pilot page (reading). On the <c>RlsExemptionAllowlistTests</c> list with that
    /// reason, as <c>pilot_research_events</c> and <c>pilot_actions</c> are.</para>
    ///
    /// <para><b>Checks.</b> Rupees are never below zero; the kind is one of the three words; the month is stored as its first day; a
    /// row never replaces itself. The one foreign key is the correction line: <c>replaces_cost_id</c> names the row a correction
    /// replaces (rows are never deleted, so the line cannot break), and a partial unique index lets each row be replaced once.</para>
    ///
    /// <para><b>Grants: append-only.</b> Everything is revoked from <c>agrisync_app</c>, then SELECT and INSERT are granted, with
    /// the ALLOW-list effective-privilege guard of <c>20261211081958_AddPilotResearchEvents</c>: the migration RAISES if the app
    /// role effectively holds ANY table privilege other than SELECT and INSERT, naming every role it flows through.</para>
    ///
    /// <para><b>Privacy.</b> The note is the team's own words about the company's spending; the table names no farm and no person
    /// other than the staff member who entered the row. Owner erasure keeps it untouched (the reasoning is in the ErasureWorker's
    /// header); the entry form (T14) must not invite a farmer's name.</para>
    ///
    /// <para><b>Down()</b> raises while the table holds a row (the cost history is pilot data and pilot data is never erased),
    /// else drops only the table this migration made.</para>
    /// </summary>
    public partial class AddPilotMonthlyCosts : Migration
    {
        /// <summary>The exact SQL <see cref="Up"/> runs after the table exists; tests execute this same text.</summary>
        internal const string GrantsSql = @"
DO $$
DECLARE
    v_rel      regclass := 'ssf.pilot_monthly_costs'::regclass;
    v_priv     text;
    v_holders  text;
    v_failures text := '';
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; pilot monthly costs grants not applicable here.';
        RETURN;
    END IF;

    -- Append-only: read and add, nothing else. Whatever default privileges handed the app role is taken back first; a correction
    -- is a new row that names the row it replaces.
    REVOKE ALL ON ssf.pilot_monthly_costs FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.pilot_monthly_costs TO agrisync_app;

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
            'ssf.pilot_monthly_costs is not append-only for agrisync_app after the grants (runner %); it still holds:%',
            current_user, v_failures
            USING HINT = 'A privilege the app role inherits from another role cannot be taken back on the app role itself. Remove the membership or move the table to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>The exact SQL <see cref="Down"/> runs before it drops the table.</summary>
        internal const string DownGuardSql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM ssf.pilot_monthly_costs) THEN
        RAISE EXCEPTION 'ssf.pilot_monthly_costs still holds rows; Down() would destroy the team''s cost history, and pilot data is never erased. Take a snapshot and decide what happens to them first (a founder decision). Nothing changed.';
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "pilot_monthly_costs",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    month = table.Column<DateOnly>(type: "date", nullable: false),
                    kind = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    rupees = table.Column<long>(type: "bigint", nullable: false),
                    one_off_research = table.Column<bool>(type: "boolean", nullable: false),
                    note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    entered_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    entered_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    replaces_cost_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pilot_monthly_costs", x => x.id);
                    table.CheckConstraint("ck_pilot_monthly_costs_kind", "kind IN ('technology','team_time','visits_and_travel')");
                    table.CheckConstraint("ck_pilot_monthly_costs_month", "EXTRACT(DAY FROM month) = 1");
                    table.CheckConstraint("ck_pilot_monthly_costs_not_self", "replaces_cost_id IS NULL OR replaces_cost_id <> id");
                    table.CheckConstraint("ck_pilot_monthly_costs_rupees", "rupees >= 0");
                    table.ForeignKey(
                        name: "fk_pilot_monthly_costs_replaces",
                        column: x => x.replaces_cost_id,
                        principalSchema: "ssf",
                        principalTable: "pilot_monthly_costs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_pilot_monthly_costs_month",
                schema: "ssf",
                table: "pilot_monthly_costs",
                column: "month");

            migrationBuilder.CreateIndex(
                name: "ux_pilot_monthly_costs_replaces",
                schema: "ssf",
                table: "pilot_monthly_costs",
                column: "replaces_cost_id",
                unique: true,
                filter: "replaces_cost_id IS NOT NULL");

            migrationBuilder.Sql(GrantsSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(DownGuardSql);

            migrationBuilder.DropTable(
                name: "pilot_monthly_costs",
                schema: "ssf");
        }
    }
}
