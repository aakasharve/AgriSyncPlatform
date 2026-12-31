using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3). Creates
    /// <c>ssf.pilot_research_events</c>: the team's research events, one row per call, visit, reminder, watched use, farmer remark
    /// or demo about one farm (never one row per farm-day). Trigger, assistance and evidence are separate columns; the person
    /// involved, the contact time, the record it is about, the two tile-6 research signals and the follow-up owner and due day
    /// are optional (each left out = not given).
    ///
    /// <para><b>Behaviour: ADDITIVE.</b> One new table and its own indexes, nothing else: no column on any existing table, no
    /// policy, no grant on any other table, no data. The binary deployed before this release never names the table, so it runs
    /// unchanged against the migrated schema.</para>
    ///
    /// <para><b>Why no row-level security.</b> It is ShramSafal's staff record about farms, not a farm's own data: farmers and
    /// farm members never read or write it, and it is reached only through the Platform-seat routes behind tick
    /// <c>visits.mine</c> (writing) and the pilot page (reading). A farm policy would hide every row from those staff routes,
    /// which hold no farm's scope. On the <c>RlsExemptionAllowlistTests</c> list with that reason, as
    /// <c>control_room_people</c> is.</para>
    ///
    /// <para><b>Why no foreign key to farms or records.</b> <c>farm_id</c> and <c>record_id</c> are plain columns (checked by the
    /// route through the audited cross-farm read): the event must outlive anything done to the farm or record rows. The one
    /// foreign key is the correction chain: <c>replaces_event_id</c> names a row of this table (rows are never deleted, so the
    /// chain cannot break), and a partial unique index allows ONE correction per row, so a history never forks.</para>
    ///
    /// <para><b>Grants: append-only.</b> Everything is revoked from <c>agrisync_app</c>, then SELECT and INSERT are granted.
    /// The effective-privilege guard of <c>20261017080742_EnforceAppendOnlyLedgerGrants</c> is kept, written as an ALLOW-list:
    /// the migration RAISES if the app role effectively holds ANY table privilege other than SELECT and INSERT (so it cannot
    /// change, remove or empty a row), naming every role the privilege flows through. (Written this way it also names no
    /// destructive statement outside a GRANT or REVOKE, which <c>LaterMigrationsMustNotDestroyDataTests</c> reads for.)
    /// A correction is a new row; the old row stays.</para>
    ///
    /// <para><b>The privacy exception (P6; audit 3, correction 6).</b> The free words (<c>what_happened</c>, <c>follow_up</c>)
    /// are removed in place, with <c>words_erased_at_utc</c> stamped, ONLY on the privileged (migration-role) connection: by owner
    /// erasure (ErasureWorker, every event of every farm the person owns) and by the founder's redaction route (one event's
    /// whole correction chain, through the audited cross-farm factory). Every closed answer, the farm, the dates and the chain
    /// stay. The app role is never given UPDATE.</para>
    ///
    /// <para><b>Down()</b> raises while the table holds a row (research events are pilot data and pilot data is never erased),
    /// else drops only the table this migration made.</para>
    /// </summary>
    public partial class AddPilotResearchEvents : Migration
    {
        /// <summary>The exact SQL <see cref="Up"/> runs after the table exists; tests execute this same text.</summary>
        internal const string GrantsSql = @"
DO $$
DECLARE
    v_rel      regclass := 'ssf.pilot_research_events'::regclass;
    v_priv     text;
    v_holders  text;
    v_failures text := '';
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; pilot research events grants not applicable here.';
        RETURN;
    END IF;

    -- Append-only: read and add, nothing else. Whatever default privileges handed the app role is taken back first; a correction
    -- is a new row, and the privacy exception runs on the migration role.
    REVOKE ALL ON ssf.pilot_research_events FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.pilot_research_events TO agrisync_app;

    -- The guard, after 20261017080742_EnforceAppendOnlyLedgerGrants (the EFFECTIVE privilege, not the ACL text), written as an
    -- ALLOW-list: every table privilege this Postgres knows (read from the owner's default ACL, so one a later Postgres adds is
    -- checked too) other than SELECT and INSERT must be effectively absent, however it would reach the app role.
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
            'ssf.pilot_research_events is not append-only for agrisync_app after the grants (runner %); it still holds:%',
            current_user, v_failures
            USING HINT = 'A privilege the app role inherits from another role cannot be taken back on the app role itself. Remove the membership or move the table to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>The exact SQL <see cref="Down"/> runs before it drops the table.</summary>
        internal const string DownGuardSql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM ssf.pilot_research_events) THEN
        RAISE EXCEPTION 'ssf.pilot_research_events still holds rows; Down() would destroy the team''s pilot research events, and pilot data is never erased. Take a snapshot and decide what happens to them first (a founder decision). Nothing changed.';
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "pilot_research_events",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    event_date = table.Column<DateOnly>(type: "date", nullable: false),
                    interaction_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    kind = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    record_id = table.Column<Guid>(type: "uuid", nullable: true),
                    person_role = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    person_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    about_use = table.Column<bool>(type: "boolean", nullable: false),
                    work_day = table.Column<DateOnly>(type: "date", nullable: true),
                    trigger = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    assistance = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    evidence = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    jobs_noted = table.Column<int>(type: "integer", nullable: true),
                    jobs_found = table.Column<int>(type: "integer", nullable: true),
                    used_for_decision = table.Column<bool>(type: "boolean", nullable: true),
                    replaced_notebook_memory_or_calls = table.Column<bool>(type: "boolean", nullable: true),
                    part = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    team_minutes = table.Column<int>(type: "integer", nullable: true),
                    reason = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    outcome = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: true),
                    helped = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    what_happened = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    follow_up = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    follow_up_owner_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    follow_up_due = table.Column<DateOnly>(type: "date", nullable: true),
                    words_erased_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    entered_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    entered_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    replaces_event_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pilot_research_events", x => x.id);
                    table.CheckConstraint("ck_pilot_research_events_about_use", "(about_use AND kind <> 'demo' AND work_day IS NOT NULL AND trigger IS NOT NULL AND assistance IS NOT NULL) OR (NOT about_use AND work_day IS NULL AND trigger IS NULL AND assistance IS NULL AND jobs_noted IS NULL AND jobs_found IS NULL)");
                    table.CheckConstraint("ck_pilot_research_events_assistance", "assistance IS NULL OR assistance IN ('alone','small_tip','team_reminded','step_by_step','team_completed','unknown')");
                    table.CheckConstraint("ck_pilot_research_events_evidence", "evidence IS NULL OR evidence IN ('observed','farmer_report','inferred')");
                    table.CheckConstraint("ck_pilot_research_events_follow_up_due", "follow_up_due IS NULL OR follow_up_due >= event_date");
                    table.CheckConstraint("ck_pilot_research_events_helped", "helped IN ('yes','not_seen')");
                    table.CheckConstraint("ck_pilot_research_events_jobs", "(jobs_noted IS NULL AND jobs_found IS NULL) OR (jobs_noted IS NOT NULL AND jobs_found IS NOT NULL AND jobs_found >= 0 AND jobs_found <= jobs_noted)");
                    table.CheckConstraint("ck_pilot_research_events_kind", "kind IN ('call','visit','reminder_from_us','watched_use','farmer_told','demo')");
                    table.CheckConstraint("ck_pilot_research_events_not_self", "replaces_event_id IS NULL OR replaces_event_id <> id");
                    table.CheckConstraint("ck_pilot_research_events_outcome", "outcome IS NULL OR outcome IN ('solved','partly','not_solved','observation_only')");
                    table.CheckConstraint("ck_pilot_research_events_part", "part IN ('voice_diary','attendance','labour_payment','expense','bill_photo','work_schedule','past_days','worker_invite','approval','sign_in','none')");
                    table.CheckConstraint("ck_pilot_research_events_person", "person_user_id IS NULL OR person_role IS NOT NULL");
                    table.CheckConstraint("ck_pilot_research_events_person_role", "person_role IS NULL OR person_role IN ('owner','family','worker','mukadam','other')");
                    table.CheckConstraint("ck_pilot_research_events_reason", "reason IN ('not_established','could_not_find','did_not_understand','app_failed','phone_or_network','no_farm_work','voice_misunderstood','farmer_forgot','farmer_saw_no_value','other')");
                    table.CheckConstraint("ck_pilot_research_events_team_minutes", "team_minutes IS NULL OR (team_minutes >= 0 AND team_minutes <= 1440)");
                    table.CheckConstraint("ck_pilot_research_events_trigger", "trigger IS NULL OR trigger IN ('they_did','app_reminder','our_reminder','family_or_mukadam','dont_know')");
                    table.CheckConstraint("ck_pilot_research_events_words", "what_happened IS NOT NULL OR words_erased_at_utc IS NOT NULL");
                    table.CheckConstraint("ck_pilot_research_events_work_day", "work_day IS NULL OR work_day <= event_date");
                    table.ForeignKey(
                        name: "fk_pilot_research_events_replaces",
                        column: x => x.replaces_event_id,
                        principalSchema: "ssf",
                        principalTable: "pilot_research_events",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_pilot_research_events_farm_event_date",
                schema: "ssf",
                table: "pilot_research_events",
                columns: new[] { "farm_id", "event_date" });

            migrationBuilder.CreateIndex(
                name: "ux_pilot_research_events_replaces",
                schema: "ssf",
                table: "pilot_research_events",
                column: "replaces_event_id",
                unique: true,
                filter: "replaces_event_id IS NOT NULL");

            migrationBuilder.Sql(GrantsSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(DownGuardSql);

            migrationBuilder.DropTable(
                name: "pilot_research_events",
                schema: "ssf");
        }
    }
}
