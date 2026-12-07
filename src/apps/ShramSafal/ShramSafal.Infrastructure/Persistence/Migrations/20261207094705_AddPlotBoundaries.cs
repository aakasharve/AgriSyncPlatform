// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1)
using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - a plot's boundary measured in the field. One new table,
    /// <c>ssf.plot_boundaries</c>: the corners of one plot's edge, the area and centre the SERVER measured from them, how it
    /// was made (walked or drawn), its version, who saved it and when. At most one active row per plot.
    ///
    /// <para><b>Behaviour (doctrine E8).</b> ADDITIVE. One new table, its two indexes, one trigger function and trigger, two
    /// policies and its grants. No existing column, policy, grant, constraint or row changes, and no back-fill. The deployed
    /// binary does not name the table, so it runs unchanged against the migrated schema (P11).</para>
    ///
    /// <para><b>Row security: farm-keyed on a DIRECT column (F8), forced from birth.</b> The tenant policy on <c>farm_id</c>,
    /// and a read policy for the farm's owner or an ACTIVE member (<c>m.status = 3</c>) because, unlike
    /// <c>farm_boundaries</c>, this geometry IS read back by the sync pull, which runs under the user scope. WHICH member is
    /// sent WHICH plot is the application's rule (the same one as for the plots themselves).</para>
    ///
    /// <para><b>Grants.</b> A boundary is never deleted: <c>agrisync_app</c> keeps SELECT, INSERT and UPDATE (to archive the
    /// row it replaces) and never DELETE or TRUNCATE; the guard of <c>20261017080742_EnforceAppendOnlyLedgerGrants</c>
    /// REFUSES the migration otherwise.</para>
    ///
    /// <para><b>No foreign keys, on purpose</b> (as the farm setup tables): the demo-farm clear and the test-fixture reset
    /// delete farms and plots without knowing this table. Instead a BEFORE trigger refuses (42501) a row whose plot is not
    /// on the same farm (E4).</para>
    ///
    /// <para><b>Erasure.</b> The same treatment as <c>farm_boundaries</c> (see <c>ErasureWorker.cs</c>).</para>
    ///
    /// <para><b>Down() REFUSES</b> while any row exists: a walked edge cannot be worked out again.</para>
    /// </summary>
    public partial class AddPlotBoundaries : Migration
    {
        /// <summary>Spelled out (not templated): the architecture test RlsExemptionAllowlistTests reads these exact statements.</summary>
        internal const string SecuritySql = @"
ALTER TABLE ssf.plot_boundaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE ssf.plot_boundaries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_tenant_plot_boundaries ON ssf.plot_boundaries;
CREATE POLICY p_tenant_plot_boundaries ON ssf.plot_boundaries
  USING      (farm_id = NULLIF(current_setting('agrisync.farm_id', true), '')::uuid)
  WITH CHECK (farm_id = NULLIF(current_setting('agrisync.farm_id', true), '')::uuid);
DROP POLICY IF EXISTS p_user_select_plot_boundaries ON ssf.plot_boundaries;
CREATE POLICY p_user_select_plot_boundaries ON ssf.plot_boundaries
  FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM ssf.farms f
    WHERE f.""Id"" = plot_boundaries.farm_id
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

        /// <summary>A boundary names a plot of its own farm. The trigger reads as the writer, under his row security.</summary>
        internal const string PlaceTriggerSql = @"
CREATE OR REPLACE FUNCTION ssf.enforce_plot_boundary_place() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM ssf.plots p WHERE p.""Id"" = NEW.plot_id AND p.farm_id = NEW.farm_id) THEN
        RAISE EXCEPTION 'a plot boundary names a plot of its own farm' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$fn$;
DROP TRIGGER IF EXISTS tr_plot_boundaries_place ON ssf.plot_boundaries;
CREATE TRIGGER tr_plot_boundaries_place BEFORE INSERT OR UPDATE OF farm_id, plot_id ON ssf.plot_boundaries
  FOR EACH ROW EXECUTE FUNCTION ssf.enforce_plot_boundary_place();
";

        /// <summary>SELECT, INSERT, UPDATE for the app role; the effective-privilege guard refuses DELETE or TRUNCATE.</summary>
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
        RAISE NOTICE 'agrisync_app does not exist; plot boundary grants not applicable here.';
        RETURN;
    END IF;

    v_rel := 'ssf.plot_boundaries'::regclass;
    GRANT SELECT, INSERT, UPDATE ON ssf.plot_boundaries TO agrisync_app;
    REVOKE DELETE, TRUNCATE ON ssf.plot_boundaries FROM agrisync_app;

    -- The guard, copied from 20261017080742_EnforceAppendOnlyLedgerGrants: the EFFECTIVE privilege, not the ACL text.
    FOREACH v_priv IN ARRAY ARRAY['DELETE', 'TRUNCATE'] LOOP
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
            'ssf.plot_boundaries still allows agrisync_app what is revoked (runner %):%',
            current_user, v_failures
            USING HINT = 'A REVOKE on agrisync_app cannot remove a privilege it inherits from another role. Remove the membership or move the table to an owner agrisync_app is not a member of (a role-model decision), then re-run.';
    END IF;
END $$;
";

        /// <summary>Down()'s refusal (E8). Row security is switched off for the count so a runner subject to it cannot see an empty table where there is none.</summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_rows bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_rows FROM ssf.plot_boundaries;
    IF v_rows > 0 THEN
        RAISE EXCEPTION 'Down refused: % plot boundary row(s) exist and rolling back would destroy them. Remove them deliberately (a founder decision) before rolling this migration back. Nothing changed.', v_rows;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "plot_boundaries",
                schema: "ssf",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    farm_id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_account_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plot_id = table.Column<Guid>(type: "uuid", nullable: false),
                    points_json = table.Column<string>(type: "jsonb", nullable: false),
                    area_acres = table.Column<decimal>(type: "numeric(18,4)", precision: 18, scale: 4, nullable: false),
                    centre_lat = table.Column<double>(type: "double precision", nullable: false),
                    centre_lng = table.Column<double>(type: "double precision", nullable: false),
                    source = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false),
                    created_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    archived_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_plot_boundaries", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "ix_plot_boundaries_farm_id_created_at_utc",
                schema: "ssf",
                table: "plot_boundaries",
                columns: new[] { "farm_id", "created_at_utc" });

            migrationBuilder.CreateIndex(
                name: "ux_plot_boundaries_active_plot_id",
                schema: "ssf",
                table: "plot_boundaries",
                column: "plot_id",
                unique: true,
                filter: "is_active = TRUE");

            migrationBuilder.Sql(SecuritySql);
            migrationBuilder.Sql(PlaceTriggerSql);
            migrationBuilder.Sql(GrantsSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // E8: never silently erases a measured edge. Raises (and so changes nothing) while any row exists.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropTable(
                name: "plot_boundaries",
                schema: "ssf");

            migrationBuilder.Sql("DROP FUNCTION IF EXISTS ssf.enforce_plot_boundary_place();");
        }
    }
}
