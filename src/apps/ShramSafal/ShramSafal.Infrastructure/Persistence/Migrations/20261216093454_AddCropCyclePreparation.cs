using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2) - a crop season may begin with land
    /// preparation before day 1. Two nullable columns on <c>ssf.crop_cycles</c> and one CHECK: <c>preparation_started_on</c> (when set it IS
    /// the season's <c>start_date</c>, which never moves) and <c>day_one_on</c> (the crop's day 1, told with it or later, never before it).
    /// Additive only: the currently deployed binary never names these columns and <c>start_date</c> stays NOT NULL, so it runs unchanged
    /// against the migrated schema (E8, P11). Nothing is backfilled, so every existing season stays an ordinary one whose day 1 is its
    /// start_date (P4).
    ///
    /// <para><b>Down() REFUSES while any season carries a preparation day</b> (<see cref="DownRefusalSql"/>): dropping the columns would
    /// silently turn a तयारी season into one whose day 1 is its preparation day (a wrong day count on every record) and erase the day 1
    /// the farmer told. Pilot data must never be erased. With no such season the rollback is lossless.</para>
    /// </summary>
    public partial class AddCropCyclePreparation : Migration
    {
        /// <summary>Down()'s refusal. Row security is switched off for the count so a runner subject to it cannot see no row where there is one.</summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_prepared bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_prepared
    FROM ssf.crop_cycles
    WHERE preparation_started_on IS NOT NULL OR day_one_on IS NOT NULL;
    IF v_prepared > 0 THEN
        RAISE EXCEPTION 'Down refused: % ssf.crop_cycles row(s) began with land preparation, and dropping the columns would move their day 1 to the preparation day and delete the day 1 the farmer told permanently. Decide what happens to those seasons first (a founder decision). Nothing changed.', v_prepared;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(
                name: "day_one_on",
                schema: "ssf",
                table: "crop_cycles",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "preparation_started_on",
                schema: "ssf",
                table: "crop_cycles",
                type: "date",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_crop_cycles_preparation",
                schema: "ssf",
                table: "crop_cycles",
                sql: "(preparation_started_on IS NULL AND day_one_on IS NULL) OR (preparation_started_on = start_date AND (day_one_on IS NULL OR day_one_on >= preparation_started_on))");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Never silently changes a farmer's day count: raises (and so changes nothing) while any season began with preparation.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropCheckConstraint(
                name: "ck_crop_cycles_preparation",
                schema: "ssf",
                table: "crop_cycles");

            migrationBuilder.DropColumn(
                name: "day_one_on",
                schema: "ssf",
                table: "crop_cycles");

            migrationBuilder.DropColumn(
                name: "preparation_started_on",
                schema: "ssf",
                table: "crop_cycles");
        }
    }
}
