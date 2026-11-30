// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S2)
using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: farmer-experiments-fis-2026-11-30 - शेतीतील प्रयोग: <c>ssf.experiments</c> (the current state of one experiment on one plot) and six APPEND-ONLY tables
    /// (its versions, answers, observations, readings, reviews and work-log links), plus <c>ssf.farm_memberships.may_start_experiments</c> (D-208).
    ///
    /// <para><b>Behaviour (doctrine E8).</b> ADDITIVE. Seven new tables, two trigger functions, their policies and grants, and one boolean column (NOT NULL
    /// DEFAULT false, no back-fill: every seat reads off). No existing table, policy, grant, constraint or row changes; <c>ck_farm_memberships_work_kinds</c>
    /// is untouched. The deployed binary never names the new tables or column, so it runs unchanged against the migrated schema (P11).</para>
    ///
    /// <para><b>Row security: farm-keyed on a DIRECT column (F8).</b> Every table carries <c>farm_id</c>, ENABLE + FORCE ROW LEVEL SECURITY, and the
    /// <c>p_tenant_</c> / <c>p_user_select_</c> policies of <c>20261123040137_AddOwnScheduleItems</c> (its policy lines only: its own-schedule trigger checks
    /// columns these tables do not have and is NOT attached here).</para>
    ///
    /// <para><b>The place is the farm's.</b> (a) <c>ssf.enforce_experiment_place</c> refuses (42501) an experiment whose plot is not of its farm, or whose crop
    /// season is not that plot's on that farm. (b) Every child of an experiment has a composite foreign key (<c>experiment_id</c>, <c>farm_id</c>) onto
    /// <c>ux_experiments_id_farm</c>, and (c) readings and reviews onto <c>ux_experiment_observations_id_farm</c>, so a child's farm is always its parent's.
    /// (d) <c>ssf.enforce_experiment_log_link_place</c> refuses (42501) a link to a work log of another farm. The checks run as the caller, under his farm scope.</para>
    ///
    /// <para><b>Grants.</b> <c>agrisync_app</c>: SELECT, INSERT, UPDATE on <c>experiments</c> (it ends as a state; DELETE and TRUNCATE revoked); SELECT and
    /// INSERT only on the six others. The effective-privilege guard of <c>20261017080742_EnforceAppendOnlyLedgerGrants</c> REFUSES the migration if the app role
    /// can still do what is revoked.</para>
    ///
    /// <para><b>Erasure.</b> KEEP (see <c>ErasureWorker.cs</c>): anonymise the person, never the work.</para>
    ///
    /// <para><b>Down() REFUSES while any FIS row exists or any seat has प्रयोग switched on</b> (<see cref="DownRefusalSql"/>). With none it drops exactly what
    /// Up() added.</para>
    /// </summary>
    public partial class AddFarmerExperiments : Migration
    {
        private const string UserScope = "NULLIF(current_setting('agrisync.user_id', true), '')::uuid";
        private const string FarmScope = "NULLIF(current_setting('agrisync.farm_id', true), '')::uuid";

        /// <summary>The seven tables, parents first.</summary>
        internal static readonly string[] Tables =
        [
            "experiments", "experiment_versions", "experiment_answers", "experiment_observations", "experiment_observation_readings",
            "experiment_observation_reviews", "experiment_log_links",
        ];

        /// <summary>Spelled out table by table (not templated): the architecture test RlsExemptionAllowlistTests reads these exact statements.</summary>
        internal const string EnableRlsSql = @"
ALTER TABLE ssf.experiments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiments FORCE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_answers FORCE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_observations FORCE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_observation_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_observation_readings FORCE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_observation_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_observation_reviews FORCE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_log_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.experiment_log_links FORCE ROW LEVEL SECURITY;
";

        /// <summary>(a) and (d) of the place checks. Run as the caller (not SECURITY DEFINER), so under his farm scope only his farm's places exist.</summary>
        internal const string PlaceFunctionsSql = @"
CREATE OR REPLACE FUNCTION ssf.enforce_experiment_place() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM ssf.plots p WHERE p.""Id"" = NEW.plot_id AND p.farm_id = NEW.farm_id)
       OR (NEW.crop_cycle_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM ssf.crop_cycles c WHERE c.""Id"" = NEW.crop_cycle_id AND c.plot_id = NEW.plot_id AND c.farm_id = NEW.farm_id)) THEN
        RAISE EXCEPTION 'an experiment names a plot of its farm and, when it names one, a crop season of that plot' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$fn$;
DROP TRIGGER IF EXISTS tr_experiments_place_check ON ssf.experiments;
CREATE TRIGGER tr_experiments_place_check BEFORE INSERT OR UPDATE OF farm_id, plot_id, crop_cycle_id ON ssf.experiments
  FOR EACH ROW EXECUTE FUNCTION ssf.enforce_experiment_place();

CREATE OR REPLACE FUNCTION ssf.enforce_experiment_log_link_place() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM ssf.daily_logs d WHERE d.""Id"" = NEW.daily_log_id AND d.farm_id = NEW.farm_id) THEN
        RAISE EXCEPTION 'an experiment log link names a work log of its own farm' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$fn$;
DROP TRIGGER IF EXISTS tr_experiment_log_links_place_check ON ssf.experiment_log_links;
CREATE TRIGGER tr_experiment_log_links_place_check BEFORE INSERT ON ssf.experiment_log_links
  FOR EACH ROW EXECUTE FUNCTION ssf.enforce_experiment_log_link_place();
";

        /// <summary>The farm policies, copied from <c>AddOwnScheduleItems.PolicySql</c> lines 64-84 only (never its <c>tr_{0}_place</c> trigger).</summary>
        internal static string PolicySql(string table) => (@"
DROP POLICY IF EXISTS p_tenant_{0} ON ssf.{0};
CREATE POLICY p_tenant_{0} ON ssf.{0}
  USING      (farm_id = " + FarmScope + @")
  WITH CHECK (farm_id = " + FarmScope + @");
DROP POLICY IF EXISTS p_user_select_{0} ON ssf.{0};
CREATE POLICY p_user_select_{0} ON ssf.{0}
  FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM ssf.farms f
    WHERE f.""Id"" = {0}.farm_id
      AND (
        f.owner_user_id = " + UserScope + @"
        OR EXISTS (
          SELECT 1 FROM ssf.farm_memberships m
          WHERE m.farm_id = f.""Id""
            AND m.user_id = " + UserScope + @"
            AND m.status = 3
        )
      )
  ));
").Replace("{0}", table);

        /// <summary>The grants and the effective-privilege guard (experiments: no DELETE / TRUNCATE; the six others: no UPDATE / DELETE / TRUNCATE).</summary>
        internal const string GrantsSql = @"
DO $$
DECLARE
    v_spec     text[];
    v_table    text;
    v_rel      regclass;
    v_owner    name;
    v_priv     text;
    v_holders  text;
    v_failures text := '';
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; experiment grants not applicable here.';
        RETURN;
    END IF;

    GRANT SELECT, INSERT, UPDATE ON ssf.experiments TO agrisync_app;
    REVOKE DELETE, TRUNCATE ON ssf.experiments FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.experiment_versions TO agrisync_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON ssf.experiment_versions FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.experiment_answers TO agrisync_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON ssf.experiment_answers FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.experiment_observations TO agrisync_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON ssf.experiment_observations FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.experiment_observation_readings TO agrisync_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON ssf.experiment_observation_readings FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.experiment_observation_reviews TO agrisync_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON ssf.experiment_observation_reviews FROM agrisync_app;
    GRANT SELECT, INSERT ON ssf.experiment_log_links TO agrisync_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON ssf.experiment_log_links FROM agrisync_app;

    -- The guard, copied from 20261017080742_EnforceAppendOnlyLedgerGrants: the EFFECTIVE privilege, not the ACL text.
    FOREACH v_spec SLICE 1 IN ARRAY ARRAY[
        ARRAY['ssf.experiments', 'DELETE'],
        ARRAY['ssf.experiments', 'TRUNCATE'],
        ARRAY['ssf.experiment_versions', 'UPDATE'],
        ARRAY['ssf.experiment_versions', 'DELETE'],
        ARRAY['ssf.experiment_versions', 'TRUNCATE'],
        ARRAY['ssf.experiment_answers', 'UPDATE'],
        ARRAY['ssf.experiment_answers', 'DELETE'],
        ARRAY['ssf.experiment_answers', 'TRUNCATE'],
        ARRAY['ssf.experiment_observations', 'UPDATE'],
        ARRAY['ssf.experiment_observations', 'DELETE'],
        ARRAY['ssf.experiment_observations', 'TRUNCATE'],
        ARRAY['ssf.experiment_observation_readings', 'UPDATE'],
        ARRAY['ssf.experiment_observation_readings', 'DELETE'],
        ARRAY['ssf.experiment_observation_readings', 'TRUNCATE'],
        ARRAY['ssf.experiment_observation_reviews', 'UPDATE'],
        ARRAY['ssf.experiment_observation_reviews', 'DELETE'],
        ARRAY['ssf.experiment_observation_reviews', 'TRUNCATE'],
        ARRAY['ssf.experiment_log_links', 'UPDATE'],
        ARRAY['ssf.experiment_log_links', 'DELETE'],
        ARRAY['ssf.experiment_log_links', 'TRUNCATE']] LOOP
        v_table := v_spec[1];
        v_priv := v_spec[2];
        v_rel := v_table::regclass;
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

    FOREACH v_table IN ARRAY ARRAY['ssf.experiments', 'ssf.experiment_versions', 'ssf.experiment_answers', 'ssf.experiment_observations', 'ssf.experiment_observation_readings', 'ssf.experiment_observation_reviews', 'ssf.experiment_log_links'] LOOP
        v_rel := v_table::regclass;
        SELECT pg_get_userbyid(relowner) INTO v_owner FROM pg_class WHERE oid = v_rel;
        IF pg_has_role('agrisync_app', v_owner, 'MEMBER') THEN
            RAISE WARNING
                '% is owned by % and agrisync_app can act as that owner: statements issued as agrisync_app are refused what is revoked, but the owner can re-grant it and can drop the table. Containment against the owner needs ownership moved to a role agrisync_app is not a member of.',
                v_rel, v_owner;
        END IF;
    END LOOP;

    IF v_failures <> '' THEN
        RAISE EXCEPTION
            'experiment tables still allow agrisync_app what is revoked (runner %):%',
            current_user, v_failures
            USING HINT = 'A REVOKE on agrisync_app cannot remove a privilege it inherits from another role. Remove the membership or move the tables to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>Down()'s refusal (E8). Row security is switched off for the count so a runner subject to it cannot see an empty table where there is none.</summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_0 bigint;
    v_1 bigint;
    v_2 bigint;
    v_3 bigint;
    v_4 bigint;
    v_5 bigint;
    v_6 bigint;
    v_switched bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_0 FROM ssf.experiments;
    SELECT count(*) INTO v_1 FROM ssf.experiment_versions;
    SELECT count(*) INTO v_2 FROM ssf.experiment_answers;
    SELECT count(*) INTO v_3 FROM ssf.experiment_observations;
    SELECT count(*) INTO v_4 FROM ssf.experiment_observation_readings;
    SELECT count(*) INTO v_5 FROM ssf.experiment_observation_reviews;
    SELECT count(*) INTO v_6 FROM ssf.experiment_log_links;
    SELECT count(*) INTO v_switched FROM ssf.farm_memberships WHERE may_start_experiments;
    IF v_0 + v_1 + v_2 + v_3 + v_4 + v_5 + v_6 > 0 OR v_switched > 0 THEN
        RAISE EXCEPTION 'Down refused: % experiment row(s) exist and % seat(s) have experiments switched on, and rolling back would destroy them. Remove them deliberately (a founder decision) before rolling this migration back. Nothing changed.', v_0 + v_1 + v_2 + v_3 + v_4 + v_5 + v_6, v_switched;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "may_start_experiments",
                schema: "ssf",
                table: "farm_memberships",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "experiments",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plot_id = table.Column<Guid>(type: "uuid", nullable: false),
                    crop_cycle_id = table.Column<Guid>(type: "uuid", nullable: true),
                    idea_text = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    idea_mode = table.Column<short>(type: "smallint", nullable: false),
                    start_kind = table.Column<short>(type: "smallint", nullable: false),
                    status = table.Column<short>(type: "smallint", nullable: false),
                    current_version_no = table.Column<int>(type: "integer", nullable: false),
                    confirmed_version_id = table.Column<Guid>(type: "uuid", nullable: true),
                    start_date = table.Column<DateOnly>(type: "date", nullable: true),
                    reminders_on = table.Column<bool>(type: "boolean", nullable: false),
                    created_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    modified_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    close_id = table.Column<Guid>(type: "uuid", nullable: true),
                    close_kind = table.Column<short>(type: "smallint", nullable: true),
                    conclusion = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    conclusion_mode = table.Column<short>(type: "smallint", nullable: true),
                    final_outcome = table.Column<short>(type: "smallint", nullable: true),
                    closed_by_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    closed_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_experiments", x => x.id);
                    table.UniqueConstraint("ux_experiments_id_farm", x => new { x.id, x.farm_id });
                    table.CheckConstraint("ck_experiments_closed", "(close_id IS NULL) = (status IN (0, 1))");
                    table.CheckConstraint("ck_experiments_status", "status IN (0, 1, 2, 3)");
                    table.CheckConstraint("ck_experiments_version_no", "current_version_no >= 0");
                });

            migrationBuilder.CreateTable(
                name: "experiment_answers",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    experiment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    question_key = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    question_json = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    question_source = table.Column<short>(type: "smallint", nullable: false),
                    prompt_version = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    prompt_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    answer_text = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: false),
                    answer_mode = table.Column<short>(type: "smallint", nullable: false),
                    from_key = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    answered_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_experiment_answers", x => x.id);
                    table.ForeignKey(
                        name: "fk_experiment_answers_experiment_farm",
                        columns: x => new { x.experiment_id, x.farm_id },
                        principalSchema: "ssf",
                        principalTable: "experiments",
                        principalColumns: new[] { "id", "farm_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "experiment_log_links",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    experiment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    daily_log_id = table.Column<Guid>(type: "uuid", nullable: false),
                    feed_outcome = table.Column<short>(type: "smallint", nullable: false),
                    observation_id = table.Column<Guid>(type: "uuid", nullable: true),
                    prompt_version = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    prompt_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    model = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_experiment_log_links", x => x.id);
                    table.CheckConstraint("ck_experiment_log_links_outcome", "(feed_outcome = 0) = (observation_id IS NOT NULL) AND feed_outcome IN (0, 1)");
                    table.ForeignKey(
                        name: "fk_experiment_log_links_experiment_farm",
                        columns: x => new { x.experiment_id, x.farm_id },
                        principalSchema: "ssf",
                        principalTable: "experiments",
                        principalColumns: new[] { "id", "farm_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "experiment_observations",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    experiment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plot_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plan_item_id = table.Column<string>(type: "character varying(3)", maxLength: 3, nullable: true),
                    day_number = table.Column<int>(type: "integer", nullable: false),
                    said = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    said_mode = table.Column<short>(type: "smallint", nullable: false),
                    outcome = table.Column<short>(type: "smallint", nullable: true),
                    follow_up_json = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    recorded_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    source = table.Column<short>(type: "smallint", nullable: false),
                    daily_log_id = table.Column<Guid>(type: "uuid", nullable: true),
                    reviewed_at_record = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_experiment_observations", x => x.id);
                    table.UniqueConstraint("ux_experiment_observations_id_farm", x => new { x.id, x.farm_id });
                    table.CheckConstraint("ck_experiment_observations_day", "day_number BETWEEN 0 AND 400");
                    table.CheckConstraint("ck_experiment_observations_source", "(source = 1 AND daily_log_id IS NOT NULL AND NOT reviewed_at_record) OR (source = 0 AND daily_log_id IS NULL)");
                    table.ForeignKey(
                        name: "fk_experiment_observations_experiment_farm",
                        columns: x => new { x.experiment_id, x.farm_id },
                        principalSchema: "ssf",
                        principalTable: "experiments",
                        principalColumns: new[] { "id", "farm_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "experiment_versions",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    experiment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    version_no = table.Column<int>(type: "integer", nullable: false),
                    kind = table.Column<short>(type: "smallint", nullable: false),
                    protocol_schema = table.Column<int>(type: "integer", nullable: false),
                    protocol_json = table.Column<string>(type: "jsonb", nullable: false),
                    start_date = table.Column<DateOnly>(type: "date", nullable: true),
                    change_note = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    said_text = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: true),
                    prompt_version = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    prompt_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    model = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    created_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_experiment_versions", x => x.id);
                    table.CheckConstraint("ck_experiment_versions_kind", "kind IN (0, 1, 2)");
                    table.CheckConstraint("ck_experiment_versions_no", "version_no >= 1");
                    table.ForeignKey(
                        name: "fk_experiment_versions_experiment_farm",
                        columns: x => new { x.experiment_id, x.farm_id },
                        principalSchema: "ssf",
                        principalTable: "experiments",
                        principalColumns: new[] { "id", "farm_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "experiment_observation_readings",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    observation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    experiment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    measurements_json = table.Column<string>(type: "character varying(8000)", maxLength: 8000, nullable: false),
                    measurement_count = table.Column<int>(type: "integer", nullable: false),
                    seen = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    sathi_line = table.Column<string>(type: "character varying(400)", maxLength: 400, nullable: true),
                    follow_up_json = table.Column<string>(type: "character varying(8000)", maxLength: 8000, nullable: true),
                    prompt_version = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    prompt_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    model = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_experiment_observation_readings", x => x.id);
                    table.CheckConstraint("ck_experiment_observation_readings_count", "measurement_count BETWEEN 0 AND 8");
                    table.ForeignKey(
                        name: "fk_experiment_observation_readings_observation_farm",
                        columns: x => new { x.observation_id, x.farm_id },
                        principalSchema: "ssf",
                        principalTable: "experiment_observations",
                        principalColumns: new[] { "id", "farm_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "experiment_observation_reviews",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    observation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    experiment_id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    decision = table.Column<short>(type: "smallint", nullable: false),
                    outcome = table.Column<short>(type: "smallint", nullable: true),
                    by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_experiment_observation_reviews", x => x.id);
                    table.CheckConstraint("ck_experiment_observation_reviews_decision", "decision IN (0, 1)");
                    table.ForeignKey(
                        name: "fk_experiment_observation_reviews_observation_farm",
                        columns: x => new { x.observation_id, x.farm_id },
                        principalSchema: "ssf",
                        principalTable: "experiment_observations",
                        principalColumns: new[] { "id", "farm_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_experiment_answers_experiment_id_farm_id",
                schema: "ssf",
                table: "experiment_answers",
                columns: new[] { "experiment_id", "farm_id" });

            migrationBuilder.CreateIndex(
                name: "ix_experiment_answers_experiment_key",
                schema: "ssf",
                table: "experiment_answers",
                columns: new[] { "experiment_id", "question_key" });

            migrationBuilder.CreateIndex(
                name: "ix_experiment_answers_farm",
                schema: "ssf",
                table: "experiment_answers",
                column: "farm_id");

            migrationBuilder.CreateIndex(
                name: "IX_experiment_log_links_experiment_id_farm_id",
                schema: "ssf",
                table: "experiment_log_links",
                columns: new[] { "experiment_id", "farm_id" });

            migrationBuilder.CreateIndex(
                name: "ix_experiment_log_links_farm",
                schema: "ssf",
                table: "experiment_log_links",
                column: "farm_id");

            migrationBuilder.CreateIndex(
                name: "ux_experiment_log_links_experiment_log",
                schema: "ssf",
                table: "experiment_log_links",
                columns: new[] { "experiment_id", "daily_log_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_experiment_observation_readings_farm",
                schema: "ssf",
                table: "experiment_observation_readings",
                column: "farm_id");

            migrationBuilder.CreateIndex(
                name: "IX_experiment_observation_readings_observation_id_farm_id",
                schema: "ssf",
                table: "experiment_observation_readings",
                columns: new[] { "observation_id", "farm_id" });

            migrationBuilder.CreateIndex(
                name: "ux_experiment_observation_readings_observation",
                schema: "ssf",
                table: "experiment_observation_readings",
                column: "observation_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_experiment_observation_reviews_farm",
                schema: "ssf",
                table: "experiment_observation_reviews",
                column: "farm_id");

            migrationBuilder.CreateIndex(
                name: "ix_experiment_observation_reviews_observation_at",
                schema: "ssf",
                table: "experiment_observation_reviews",
                columns: new[] { "observation_id", "at_utc" });

            migrationBuilder.CreateIndex(
                name: "IX_experiment_observation_reviews_observation_id_farm_id",
                schema: "ssf",
                table: "experiment_observation_reviews",
                columns: new[] { "observation_id", "farm_id" });

            migrationBuilder.CreateIndex(
                name: "IX_experiment_observations_experiment_id_farm_id",
                schema: "ssf",
                table: "experiment_observations",
                columns: new[] { "experiment_id", "farm_id" });

            migrationBuilder.CreateIndex(
                name: "ix_experiment_observations_farm",
                schema: "ssf",
                table: "experiment_observations",
                column: "farm_id");

            migrationBuilder.CreateIndex(
                name: "ix_experiment_observations_work_log",
                schema: "ssf",
                table: "experiment_observations",
                columns: new[] { "experiment_id", "daily_log_id" },
                filter: "source = 1");

            migrationBuilder.CreateIndex(
                name: "IX_experiment_versions_experiment_id_farm_id",
                schema: "ssf",
                table: "experiment_versions",
                columns: new[] { "experiment_id", "farm_id" });

            migrationBuilder.CreateIndex(
                name: "ix_experiment_versions_farm",
                schema: "ssf",
                table: "experiment_versions",
                column: "farm_id");

            migrationBuilder.CreateIndex(
                name: "ux_experiment_versions_experiment_no",
                schema: "ssf",
                table: "experiment_versions",
                columns: new[] { "experiment_id", "version_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_experiments_farm_plot_status",
                schema: "ssf",
                table: "experiments",
                columns: new[] { "farm_id", "plot_id", "status" });

            migrationBuilder.Sql(PlaceFunctionsSql);
            migrationBuilder.Sql(EnableRlsSql);
            foreach (var table in Tables)
            {
                migrationBuilder.Sql(PolicySql(table));
            }

            migrationBuilder.Sql(GrantsSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // E8: never silently erases a farmer's experiments or an owner's switch. Raises (and so changes nothing) while any exists.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropTable(
                name: "experiment_answers",
                schema: "ssf");

            migrationBuilder.DropTable(
                name: "experiment_log_links",
                schema: "ssf");

            migrationBuilder.DropTable(
                name: "experiment_observation_readings",
                schema: "ssf");

            migrationBuilder.DropTable(
                name: "experiment_observation_reviews",
                schema: "ssf");

            migrationBuilder.DropTable(
                name: "experiment_versions",
                schema: "ssf");

            migrationBuilder.DropTable(
                name: "experiment_observations",
                schema: "ssf");

            migrationBuilder.DropTable(
                name: "experiments",
                schema: "ssf");

            migrationBuilder.DropColumn(
                name: "may_start_experiments",
                schema: "ssf",
                table: "farm_memberships");

            migrationBuilder.Sql("DROP FUNCTION IF EXISTS ssf.enforce_experiment_log_link_place();");
            migrationBuilder.Sql("DROP FUNCTION IF EXISTS ssf.enforce_experiment_place();");
        }
    }
}
