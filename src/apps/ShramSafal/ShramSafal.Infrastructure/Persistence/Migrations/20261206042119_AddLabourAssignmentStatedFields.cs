// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, "L6 contract hardening", server half; audit 29 Nov findings D6 and D7)
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// register S6 - five optional facts a labour row STATES beside its counts and used to lose on its first sync, because the server's row had nowhere
    /// to hold them: <c>ssf.labour_assignments.source_text</c> (his own phrase), <c>provenance_verified</c> (the mark the server's check put on the row),
    /// <c>gender</c> (the word the crew was named by), <c>rate</c> and <c>rate_basis</c> (a rate beside what it is charged PER, so a rate per acre stays a
    /// rate per acre and is never folded into <c>wage_per_person</c>).
    ///
    /// <para><b>Behaviour, classified by behaviour (doctrine E8).</b> ADDITIVE. Five NULLABLE columns: no default, no backfill, no constraint, no index, no
    /// policy or grant change (<c>ssf.labour_assignments</c>'s two row-security policies are EXISTS-joins to <c>ssf.daily_logs</c> and name no column of
    /// this table). Every row written before this migration reads NULL in all five, which is exactly true: nobody's phrase, mark, gender word or rate
    /// was ever stored, so we know of none; inventing a value would be a fabricated farmer statement (P4). The currently deployed binary never names the
    /// columns, so it runs unchanged against the migrated schema (P11).</para>
    ///
    /// <para><c>source_text</c> is HIS WORDS: personal data under the notice (P6), removed by account erasure (<c>ErasureWorker</c>, in the same step that
    /// empties <c>worker_names_json</c>) and sent only to a reader who may hear his words. It has no length cap in the column (a cap would silently cut
    /// his words); the transport bounds it.</para>
    ///
    /// <para><b>Down() REFUSES while any row states any of the five</b> (<see cref="DownRefusalSql"/>): dropping the columns would silently destroy his
    /// phrase, a provenance mark nobody can recompute and a rate nobody wrote down twice, with no backup anywhere in this system. With every row empty
    /// the rollback is genuinely lossless: it drops the five columns and nothing else.</para>
    /// </summary>
    public partial class AddLabourAssignmentStatedFields : Migration
    {
        /// <summary>Down()'s refusal (E8). Row security is switched off for the count so a runner subject to it cannot see no row where there is one.</summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_stated bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_stated
    FROM ssf.labour_assignments
    WHERE source_text IS NOT NULL
       OR provenance_verified IS NOT NULL
       OR gender IS NOT NULL
       OR rate IS NOT NULL
       OR rate_basis IS NOT NULL;
    IF v_stated > 0 THEN
        RAISE EXCEPTION 'Down refused: % ssf.labour_assignments row(s) hold his phrase, a provenance mark, a gender word or a rate, and dropping the columns would delete them permanently. Decide what happens to those statements first (a founder decision). Nothing changed.', v_stated;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "gender",
                schema: "ssf",
                table: "labour_assignments",
                type: "character varying(10)",
                maxLength: 10,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "provenance_verified",
                schema: "ssf",
                table: "labour_assignments",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "rate",
                schema: "ssf",
                table: "labour_assignments",
                type: "numeric",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "rate_basis",
                schema: "ssf",
                table: "labour_assignments",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "source_text",
                schema: "ssf",
                table: "labour_assignments",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // E8: never silently destroys what a farmer said. Raises (and so changes nothing) while any row states any of the five.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropColumn(
                name: "gender",
                schema: "ssf",
                table: "labour_assignments");

            migrationBuilder.DropColumn(
                name: "provenance_verified",
                schema: "ssf",
                table: "labour_assignments");

            migrationBuilder.DropColumn(
                name: "rate",
                schema: "ssf",
                table: "labour_assignments");

            migrationBuilder.DropColumn(
                name: "rate_basis",
                schema: "ssf",
                table: "labour_assignments");

            migrationBuilder.DropColumn(
                name: "source_text",
                schema: "ssf",
                table: "labour_assignments");
        }
    }
}
