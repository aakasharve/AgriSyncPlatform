// spec: plr-d10 test app register S5 (founder D-206, rate-list estimate with owner confirmation), slice 7 "typed rate meaning"
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// register S5 - what a rate line is FOR: <c>ssf.farm_rates.purpose</c> (<c>labour_day_any</c> | <c>labour_day_men</c> |
    /// <c>labour_day_women</c> | <c>diesel_litre</c>), so an estimate never matches the line's free text (P4).
    ///
    /// <para><b>Behaviour, classified by behaviour (doctrine E8).</b> ADDITIVE. One NULLABLE column: no default, no backfill, no
    /// constraint, no index, no policy or grant change. <c>ssf.farm_rates</c>'s row-security policies name <c>farm_id</c> only, and
    /// the app role keeps exactly SELECT and INSERT (append-only by privilege, <c>AddFarmRates</c>): the table-level GRANT covers a
    /// new column and the table-level REVOKE of UPDATE / DELETE / TRUNCATE stays. Every row written before this migration reads
    /// NULL, which is exactly true: nobody ever said what the line was for, and guessing it from the item name would be a
    /// fabricated statement (P4). The currently deployed binary never names the column, so it runs unchanged against the migrated
    /// schema (P11).</para>
    ///
    /// <para><b>Down() REFUSES while any row states a purpose</b> (<see cref="DownRefusalSql"/>): dropping the column would silently
    /// destroy what the owner said each line is for, with no backup anywhere in this system. With every row empty the rollback is
    /// genuinely lossless: it drops the one column and nothing else.</para>
    /// </summary>
    public partial class AddFarmRatePurpose : Migration
    {
        /// <summary>Down()'s refusal (E8). Row security is switched off for the count so a runner subject to it cannot see no row where there is one.</summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_stated bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_stated
    FROM ssf.farm_rates
    WHERE purpose IS NOT NULL;
    IF v_stated > 0 THEN
        RAISE EXCEPTION 'Down refused: % ssf.farm_rates row(s) state what the rate is for, and dropping the column would delete that permanently. Decide what happens to those statements first (a founder decision). Nothing changed.', v_stated;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "purpose",
                schema: "ssf",
                table: "farm_rates",
                type: "character varying(32)",
                maxLength: 32,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // E8: never silently destroys what the owner said. Raises (and so changes nothing) while any row states a purpose.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropColumn(
                name: "purpose",
                schema: "ssf",
                table: "farm_rates");
        }
    }
}
