using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace User.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1). <c>public.pilot_codes</c>: the invitation codes of the
    /// pilot, kept as the HMAC-SHA256 of the normalized code (never the code). Purely additive (a new table); no existing table is touched.
    /// <para><b>Grants.</b> The app role gets SELECT and UPDATE and nothing else: the sign-in routes read a code and move it from Issued to
    /// Redeemed; a code is NEVER inserted by the running API (the <c>--issue-pilot-codes</c> command does that on the owner connection) and never deleted
    /// or truncated. The REVOKE is explicit because new tables can carry default privileges in some environments. The block is role-guarded so a
    /// clean test or CI database without <c>agrisync_app</c> migrates unchanged.</para>
    /// <para><b>Down()</b> REFUSES while any code exists (an issued code is a promise made to a farmer, and a redeemed one names an account: a rollback must not
    /// silently lose either; the deploy rollback plan relies on the snapshot); on an empty table it drops the table and nothing else.</para>
    /// </summary>
    public partial class AddPilotCodes : Migration
    {
        internal const string SecuritySql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        GRANT SELECT, UPDATE ON public.pilot_codes TO agrisync_app;
        REVOKE INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.pilot_codes FROM agrisync_app;
    END IF;
END $$;
";

        internal const string DownGuardSql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.pilot_codes) THEN
        RAISE EXCEPTION 'AddPilotCodes Down(): % pilot code(s) exist; a rollback would lose codes already given to farmers, and who redeemed which. Restore from the pre-migration snapshot instead.',
            (SELECT count(*) FROM public.pilot_codes);
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "pilot_codes",
                schema: "public",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code_hash = table.Column<string>(type: "text", nullable: false),
                    batch_label = table.Column<string>(type: "text", nullable: false),
                    created_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    status = table.Column<short>(type: "smallint", nullable: false),
                    redeemed_by_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    redeemed_at_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pilot_codes", x => x.id);
                    table.CheckConstraint("ck_pilot_codes_batch_label", "char_length(batch_label) BETWEEN 1 AND 64");
                    table.CheckConstraint("ck_pilot_codes_code_hash", "code_hash ~ '^[0-9a-f]{64}$'");
                    table.CheckConstraint("ck_pilot_codes_redeemed", "(status = 1 AND redeemed_by_user_id IS NOT NULL AND redeemed_at_utc IS NOT NULL) OR (status IN (0, 2) AND redeemed_by_user_id IS NULL AND redeemed_at_utc IS NULL)");
                    table.CheckConstraint("ck_pilot_codes_status", "status IN (0, 1, 2)");
                });

            migrationBuilder.CreateIndex(
                name: "ix_pilot_codes_batch_label",
                schema: "public",
                table: "pilot_codes",
                column: "batch_label");

            migrationBuilder.CreateIndex(
                name: "ux_pilot_codes_code_hash",
                schema: "public",
                table: "pilot_codes",
                column: "code_hash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_pilot_codes_redeemed_by_user_id",
                schema: "public",
                table: "pilot_codes",
                column: "redeemed_by_user_id",
                unique: true,
                filter: "redeemed_by_user_id IS NOT NULL");

            migrationBuilder.Sql(SecuritySql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(DownGuardSql);

            migrationBuilder.DropTable(
                name: "pilot_codes",
                schema: "public");
        }
    }
}
