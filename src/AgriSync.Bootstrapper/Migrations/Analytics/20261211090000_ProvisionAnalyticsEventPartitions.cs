// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — P0 11 Dec 2026: analytics.events had no partition for the month.
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AgriSync.Bootstrapper.Migrations.Analytics
{
    /// <summary>
    /// Makes the monthly range partitions of <c>analytics.events</c> from the month this runs in through 24 months
    /// ahead (25 partitions), as the OWNER role that runs the migrations.
    ///
    /// <para>
    /// <b>The bug.</b> <c>20260419054331_AnalyticsInitial</c> makes only the month it ran in and the next one.
    /// <c>PartitionMaintenanceJob</c> was meant to make the rest, but it connects as the APP role, which has no CREATE
    /// on schema <c>analytics</c> — and <c>CREATE TABLE IF NOT EXISTS</c> fails with 42501 even for a table that
    /// exists, because Postgres checks the schema privilege first. So it ensured 0/4 every cycle, and once the month
    /// passed the last partition every insert failed with 23514, which <c>AnalyticsWriter</c> swallows: every
    /// analytics event was lost without a sound (test server, 11 Dec 2026).
    /// </para>
    ///
    /// <para>
    /// <b>Why here, and why the app role still gets no grant.</b> Partitions are made by the role that owns
    /// <c>analytics.events</c> (attaching a partition requires owning the parent), which is the role the migrations run
    /// as (<c>--migrate-only</c>). Giving the app role CREATE on the schema would let a compromised app make any table
    /// there. Every deploy runs this chain, but EF applies a migration once; the 24-month horizon is what keeps the
    /// database ahead between migrations, and the job raises a CRITICAL error if this month or next is ever missing.
    /// </para>
    ///
    /// <para>
    /// <b>Same names and bounds as before.</b> <c>events_p_YYYY_MM</c>, <c>FROM</c> the first of the month
    /// <c>TO</c> the first of the next, written as date literals exactly as <c>AnalyticsInitial</c> and
    /// <c>AnalyticsPartitionPlan</c> do, so each new partition meets the existing ones with no gap and no overlap.
    /// <c>IF NOT EXISTS</c> makes it a no-op for a month that already has its partition; the owner has CREATE, so the
    /// 42501 above cannot happen here.
    /// </para>
    ///
    /// <para>
    /// <b><c>Down()</c> is a deliberate no-op.</b> Each partition holds that month's events; dropping them would
    /// destroy data, and leaving them costs nothing: they are exactly what the job and <c>AnalyticsInitial</c> would
    /// have made anyway, and re-applying this migration skips every one that exists.
    /// </para>
    /// </summary>
    public partial class ProvisionAnalyticsEventPartitions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(@"
DO $$
DECLARE
    first_month date := date_trunc('month', now() AT TIME ZONE 'UTC')::date;
    month_start date;
    month_end   date;
BEGIN
    FOR i IN 0..24 LOOP
        month_start := (first_month + make_interval(months => i))::date;
        month_end   := (first_month + make_interval(months => i + 1))::date;
        EXECUTE format(
            'CREATE TABLE IF NOT EXISTS analytics.%I PARTITION OF analytics.events FOR VALUES FROM (%L) TO (%L);',
            to_char(month_start, '""events_p_""YYYY_MM'), month_start, month_end);
    END LOOP;
END
$$;
");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Deliberately empty: see the class summary. Partitions hold events; reverting must never drop them.
        }
    }
}
