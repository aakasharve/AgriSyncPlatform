using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// Adds the area the owner STATES for a farm: two nullable columns on <c>ssf.farms</c> and a check that keeps them together
    /// and in range. Additive only: the currently deployed binary never names these columns, so it runs unchanged against the
    /// migrated schema (P11). Nothing is backfilled, so every existing farm stays "never stated" (P4).
    ///
    /// <para><b>Down() REFUSES while any farm states an area</b> (<see cref="DownRefusalSql"/>): dropping the column would
    /// silently erase what the owner said. Pilot data must never be erased. With every farm empty the rollback is lossless.</para>
    /// </summary>
    public partial class AddFarmStatedArea : Migration
    {
        /// <summary>Down()'s refusal. Row security is switched off for the count so a runner subject to it cannot see no row where there is one.</summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_stated bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_stated
    FROM ssf.farms
    WHERE stated_area_acres IS NOT NULL;
    IF v_stated > 0 THEN
        RAISE EXCEPTION 'Down refused: % ssf.farms row(s) carry a stated area, and dropping the column would delete what the owner said permanently. Decide what happens to those statements first (a founder decision). Nothing changed.', v_stated;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "stated_area_acres",
                schema: "ssf",
                table: "farms",
                type: "numeric(18,4)",
                precision: 18,
                scale: 4,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "stated_area_set_at_utc",
                schema: "ssf",
                table: "farms",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_farms_stated_area",
                schema: "ssf",
                table: "farms",
                sql: "(stated_area_acres IS NULL AND stated_area_set_at_utc IS NULL) OR (stated_area_acres > 0 AND stated_area_acres <= 100000 AND stated_area_set_at_utc IS NOT NULL)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Never silently destroys what the owner said: raises (and so changes nothing) while any farm states an area.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropCheckConstraint(
                name: "ck_farms_stated_area",
                schema: "ssf",
                table: "farms");

            migrationBuilder.DropColumn(
                name: "stated_area_acres",
                schema: "ssf",
                table: "farms");

            migrationBuilder.DropColumn(
                name: "stated_area_set_at_utc",
                schema: "ssf",
                table: "farms");
        }
    }
}
