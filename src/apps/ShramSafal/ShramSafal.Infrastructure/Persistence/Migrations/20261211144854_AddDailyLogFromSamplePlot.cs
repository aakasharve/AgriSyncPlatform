using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T5; final audit 3, correction 2).
    /// Adds <c>ssf.daily_logs.from_sample_plot</c>: what the phone said about a record and the phone-only sample plots
    /// (<c>features/plots/samplePlots.ts</c>). <c>true</c> = spoken or typed on a sample plot, which the phone moved to the whole
    /// farm; the pilot counts that ONE record as practice, never as real work. <c>false</c> = the phone said it was not.
    /// <c>NULL</c> = not said.
    ///
    /// <para><b>Behaviour: ADDITIVE.</b> One nullable boolean column with no default and no back-fill, nothing else: no policy, no
    /// grant, no index, no other column, no data. Every existing row stays NULL ("not said", never a guessed "no", doctrine P4). The
    /// binary deployed before this release never names the column and its INSERTs leave it NULL, so it runs unchanged against the
    /// migrated schema (P11, E8). The column rides the row security and the grants <c>ssf.daily_logs</c> already has.</para>
    ///
    /// <para><b>Down() REFUSES while any record says it</b> (<see cref="DownRefusalSql"/>): dropping the column would silently turn
    /// the practice records phones marked back into real work in every pilot count. With no row saying it, it drops the column and
    /// nothing else.</para>
    /// </summary>
    public partial class AddDailyLogFromSamplePlot : Migration
    {
        /// <summary>
        /// Down()'s refusal (E8). Row security is switched off for the count so a runner subject to it cannot see no record where
        /// there is one.
        /// </summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_said bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_said FROM ssf.daily_logs WHERE from_sample_plot IS NOT NULL;
    IF v_said > 0 THEN
        RAISE EXCEPTION 'Down refused: % ssf.daily_logs row(s) say whether they were made on a sample plot, and rolling back would turn practice records back into real work in the pilot counts. Restore from the pre-migration snapshot instead (a founder decision). Nothing changed.', v_said;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "from_sample_plot",
                schema: "ssf",
                table: "daily_logs",
                type: "boolean",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // E8: never silently turns practice back into real work. Raises (and so changes nothing) while any record says it.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropColumn(
                name: "from_sample_plot",
                schema: "ssf",
                table: "daily_logs");
        }
    }
}
