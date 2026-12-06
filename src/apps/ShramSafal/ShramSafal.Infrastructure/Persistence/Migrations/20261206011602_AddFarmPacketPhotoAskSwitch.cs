// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G15; founder 19 Nov 2026: the product packet photo is not compulsory, and the
// OWNER chooses whether it is asked for every time)
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// register G15 - the farm's packet-photo switch: <c>ssf.farms.ask_packet_photo_every_time</c>.
    ///
    /// <para><b>Behaviour, classified by behaviour (doctrine E8).</b> ADDITIVE. One boolean column, NOT NULL with DEFAULT false: every farm, old and new, is
    /// OFF until its primary account holder turns it on. The currently deployed binary never names the column and its INSERTs get the default, so it runs
    /// unchanged against the migrated schema (P11). No policy, grant, index or other column changes: the column rides the row security and the grants
    /// <c>ssf.farms</c> already has.</para>
    ///
    /// <para><b>Down() REFUSES while any farm has the switch on</b> (<see cref="DownRefusalSql"/>): dropping the column would silently take back a choice an
    /// owner made for his farm. With every farm off it drops the column and nothing else.</para>
    /// </summary>
    public partial class AddFarmPacketPhotoAskSwitch : Migration
    {
        /// <summary>Down()'s refusal (E8). Row security is switched off for the count so a runner subject to it cannot see no farm where there is one.</summary>
        internal const string DownRefusalSql = @"
DO $$
DECLARE
    v_on bigint;
BEGIN
    SET LOCAL row_security = off;
    SELECT count(*) INTO v_on FROM ssf.farms WHERE ask_packet_photo_every_time;
    IF v_on > 0 THEN
        RAISE EXCEPTION 'Down refused: % farm(s) have the packet photo switch turned on by their owner, and rolling back would take that choice back. Turn it off deliberately (a founder decision) before rolling this migration back. Nothing changed.', v_on;
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "ask_packet_photo_every_time",
                schema: "ssf",
                table: "farms",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // E8: never silently takes back a choice an owner made. Raises (and so changes nothing) while any farm has the switch on.
            migrationBuilder.Sql(DownRefusalSql);

            migrationBuilder.DropColumn(
                name: "ask_packet_photo_every_time",
                schema: "ssf",
                table: "farms");
        }
    }
}
