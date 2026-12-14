// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — 11 Dec 2026: every Company MIS view failed to refresh (42501).
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AgriSync.Bootstrapper.Migrations.Analytics
{
    /// <summary>
    /// Makes the OWNER role refresh the Company MIS materialized views, and lets the app role ask it to: the
    /// <c>SECURITY DEFINER</c> function <c>mis.refresh_views()</c>, and the log it writes, <c>mis.view_refreshes</c>.
    ///
    /// <para>
    /// <b>The bug.</b> <c>MisRefreshJob</c> ran <c>REFRESH MATERIALIZED VIEW</c> itself on the app-role connection
    /// (<c>AnalyticsDb ?? UserDb</c>). In Postgres 16 refresh is owner-only, and the views belong to the role that ran
    /// these migrations (<c>--migrate-only</c>), so every view failed with <c>42501: must be owner of materialized
    /// view</c> (PC test server, 9, 10 and 11 Dec 2026). Every Company MIS number stayed frozen while being shown as
    /// current.
    /// </para>
    ///
    /// <para>
    /// <b>Why a function, not a grant.</b> Postgres 16 has no privilege that allows REFRESH; only ownership does, and
    /// owning a view also allows ALTER and DROP. So the views stay with their owner, and the owner's function does the
    /// one thing the app needs: refresh a FIXED list, in a FIXED order. The caller passes nothing, the names are
    /// constants inside the function, and the function's <c>search_path</c> is pinned to <c>mis, pg_temp</c>, so no
    /// object the caller makes can be picked up instead. The app role gets EXECUTE on the function and SELECT on the
    /// log, nothing else: no write on the log (a forged "refreshed" row would make a stale number look current) and no
    /// new right on any view.
    /// </para>
    ///
    /// <para>
    /// <b>The list is the source of truth.</b> It is the list <c>MisRefreshJob</c> kept in C# until now, in the same
    /// order: bases before the views that read them (<c>subscription_farms</c> before its two consumers,
    /// <c>wvfd_weekly</c> before <c>engagement_tier</c> and R2, <c>schedule_compliance_weekly</c> before R5), and
    /// <c>dwc_score_per_farm_week</c> LAST, because it joins five of the others. A new <c>mis</c> view needs a new
    /// migration that replaces this function with the longer list; <c>MisViewRefreshOwnerFunctionTests</c> fails until
    /// it does.
    /// </para>
    ///
    /// <para>
    /// <b>Each view.</b> CONCURRENTLY when the view is populated and has a usable unique index (readers are not
    /// blocked); otherwise a plain REFRESH — the only way to populate a view created <c>WITH NO DATA</c>. Each view runs
    /// in its own <c>BEGIN ... EXCEPTION</c> block: a failure is rolled back to that view, written with
    /// <c>ok = false</c> and its SQLSTATE and message, and the loop goes on. Every row of one call shares one
    /// <c>run_id</c>, and <c>elapsed_ms</c> is each view's cost, so a run's cost is the sum by <c>run_id</c>.
    /// <c>refreshed_at_utc</c> is when that view's refresh BEGAN, the instant its data is as of, so a reader never
    /// takes it as fresher than it is.
    /// </para>
    ///
    /// <para>
    /// <b>One transaction per call.</b> A function cannot commit part-way, so a call's refreshed views and its log rows
    /// become visible together when it returns. A plain refresh holds its exclusive lock until then; that only happens
    /// for a view that has never been populated (every listed view has a unique index).
    /// </para>
    ///
    /// <para>
    /// <b>Down</b> drops the function and the log table: they hold no user data. No view is touched either way.
    /// </para>
    /// </summary>
    public partial class AddMisViewRefreshFunction : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(@"
CREATE TABLE mis.view_refreshes (
    run_id           uuid        NOT NULL,
    view_name        text        NOT NULL,
    refreshed_at_utc timestamptz NOT NULL,
    ok               boolean     NOT NULL,
    elapsed_ms       integer     NOT NULL,
    error_text       text        NULL,
    CONSTRAINT pk_mis_view_refreshes PRIMARY KEY (run_id, view_name),
    CONSTRAINT ck_mis_view_refreshes_elapsed CHECK (elapsed_ms >= 0),
    CONSTRAINT ck_mis_view_refreshes_error_iff_failed CHECK (ok = (error_text IS NULL))
);

CREATE INDEX ix_mis_view_refreshes_view_time ON mis.view_refreshes (view_name, refreshed_at_utc DESC);

COMMENT ON TABLE mis.view_refreshes IS
    'One row per mis materialized view per call of mis.refresh_views(). Written only by that function (owner role); the app role may read it.';

CREATE FUNCTION mis.refresh_views()
RETURNS TABLE (
    view_name        text,
    ok               boolean,
    error_text       text,
    elapsed_ms       integer,
    run_id           uuid,
    refreshed_at_utc timestamptz,
    -- true: REFRESH ... CONCURRENTLY was used; false: a plain (blocking) REFRESH.
    concurrent_refresh boolean
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = mis, pg_temp
AS $fn$
DECLARE
    -- FIXED list, FIXED order: bases first, dwc_score_per_farm_week LAST. See the migration summary.
    c_views CONSTANT text[] := ARRAY[
        'wvfd_weekly',
        'log_verify_lag',
        'correction_rate',
        'voice_log_share',
        'schedule_compliance_weekly',
        'schedule_unscheduled_ratio',
        'gemini_cost_per_farm',
        'farmer_suffering_watchlist',
        'alert_r9_api_error_spike',
        'alert_r10_voice_degraded',
        'admin_scope_health',
        'subscription_farms',
        'silent_churn_watchlist',
        'zero_engagement_farms',
        'engagement_tier',
        'activation_funnel',
        'd30_retention_paying',
        'schedule_migration_rate',
        'api_health_24h',
        'alert_r1_smooth_decay',
        'alert_r2_wau_vs_wvfd',
        'alert_r3_rubber_stamp',
        'alert_r4_voice_decay',
        'alert_r5_compliance_plateau',
        'alert_r6_flash_churn',
        'alert_r7_correction_rising',
        'alert_r8_referral_quality',
        'action_simplicity_p50_per_farm',
        'repeat_curve_per_farm',
        'gaming_signals_per_farm',
        'dwc_score_per_farm_week'
    ];
    v_run_id     uuid := pg_catalog.gen_random_uuid();
    v_view       text;
    v_oid        oid;
    v_populated  boolean;
    v_unique     boolean;
    v_concurrent boolean;
    v_started    timestamptz;
    v_ok         boolean;
    v_error      text;
    v_elapsed    integer;
BEGIN
    FOREACH v_view IN ARRAY c_views LOOP
        v_started    := pg_catalog.clock_timestamp();
        v_ok         := true;
        v_error      := NULL;
        v_concurrent := false;

        BEGIN
            SELECT c.oid, c.relispopulated
              INTO v_oid, v_populated
              FROM pg_catalog.pg_class c
              JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'mis'
               AND c.relname = v_view
               AND c.relkind = 'm';

            IF NOT FOUND THEN
                RAISE EXCEPTION 'materialized view mis.% does not exist', v_view
                    USING ERRCODE = 'undefined_table';
            END IF;

            -- REFRESH ... CONCURRENTLY needs a unique, valid, immediate, non-partial index on plain columns.
            SELECT EXISTS (
                SELECT 1
                  FROM pg_catalog.pg_index i
                 WHERE i.indrelid = v_oid
                   AND i.indisunique
                   AND i.indisvalid
                   AND i.indimmediate
                   AND i.indpred IS NULL
                   AND i.indexprs IS NULL)
              INTO v_unique;

            v_concurrent := v_populated AND v_unique;

            IF v_concurrent THEN
                EXECUTE pg_catalog.format('REFRESH MATERIALIZED VIEW CONCURRENTLY mis.%I', v_view);
            ELSE
                EXECUTE pg_catalog.format('REFRESH MATERIALIZED VIEW mis.%I', v_view);
            END IF;
        EXCEPTION WHEN OTHERS THEN
            v_ok    := false;
            v_error := SQLSTATE || ': ' || SQLERRM;
        END;

        v_elapsed := GREATEST(
            0,
            pg_catalog.round(EXTRACT(EPOCH FROM (pg_catalog.clock_timestamp() - v_started)) * 1000)::integer);

        INSERT INTO mis.view_refreshes (run_id, view_name, refreshed_at_utc, ok, elapsed_ms, error_text)
        VALUES (v_run_id, 'mis.' || v_view, v_started, v_ok, v_elapsed, v_error);

        view_name        := 'mis.' || v_view;
        ok               := v_ok;
        error_text       := v_error;
        elapsed_ms       := v_elapsed;
        run_id           := v_run_id;
        refreshed_at_utc := v_started;
        concurrent_refresh := v_concurrent;
        RETURN NEXT;
    END LOOP;
END
$fn$;

COMMENT ON FUNCTION mis.refresh_views() IS
    'Refreshes the fixed list of mis materialized views as the owner role, one row per view in mis.view_refreshes. The app role may only EXECUTE it.';

REVOKE ALL ON FUNCTION mis.refresh_views() FROM PUBLIC;
REVOKE ALL ON TABLE mis.view_refreshes FROM PUBLIC;

DO $$
BEGIN
    -- Harnesses that build the schema without BootstrapDbRoles have no app role.
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE NOTICE 'agrisync_app does not exist; mis.refresh_views() grants not applicable here.';
        RETURN;
    END IF;

    -- Already held since 20260817150453_WvfdWeekBoundaryToIst; repeated because calling a function in mis needs it.
    GRANT USAGE ON SCHEMA mis TO agrisync_app;
    GRANT EXECUTE ON FUNCTION mis.refresh_views() TO agrisync_app;
    GRANT SELECT ON TABLE mis.view_refreshes TO agrisync_app;
END $$;
");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Neither holds user data; no view is touched.
            migrationBuilder.Sql(@"
DROP FUNCTION IF EXISTS mis.refresh_views();
DROP TABLE IF EXISTS mis.view_refreshes;
");
        }
    }
}
