// spec: plr-d10 (test app register G21; founder D-20) - a lab test's "sample sent" step: who recorded it and when.
// Additive: two nullable columns on ssf.test_instances. No row is rewritten or filled in (an older test has no such
// step and keeps none); no grant and no policy changes (the table's forced row-level policy and table grants cover
// new columns).
using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddTestSampleSent : Migration
    {
        // Fails closed under forced row-level security: with row_security off a runner that cannot see every row gets
        // an error instead of a count of zero.
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_rows bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_rows FROM ssf.test_instances WHERE sent_at_utc IS NOT NULL OR sent_by_user_id IS NOT NULL;
    IF v_rows > 0 THEN
        RAISE EXCEPTION 'Down refused: % test(s) have sample sent recorded, and rolling back would destroy who recorded it and when. Remove those deliberately (a founder decision) before rolling this migration back. Nothing changed.', v_rows;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "sent_at_utc",
                schema: "ssf",
                table: "test_instances",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "sent_by_user_id",
                schema: "ssf",
                table: "test_instances",
                type: "uuid",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // E8: never silently erases a recorded step. Raises (and so changes nothing) while any exists.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropColumn(
                name: "sent_at_utc",
                schema: "ssf",
                table: "test_instances");

            migrationBuilder.DropColumn(
                name: "sent_by_user_id",
                schema: "ssf",
                table: "test_instances");
        }
    }
}
