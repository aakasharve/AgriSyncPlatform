using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14; the CTO's decision of 15
    /// Dec: the founder can Take). A Today item's owner is EITHER a team person OR the founder. The founder holds the Platform Owner
    /// seat and never has a <c>ssf.control_room_people</c> row (adding the founder as a person is refused, <c>AlreadyFounder</c>),
    /// so an item the founder owns names no person: <c>owner_person_id</c> becomes nullable and <c>owner_is_founder</c> says the
    /// founder owns it. No made-up person id stands in for the founder.
    ///
    /// <para><b>Behaviour: ADDITIVE.</b> On <c>ssf.pilot_actions</c> only: <c>owner_person_id</c> drops NOT NULL; one new column,
    /// <c>owner_is_founder boolean NOT NULL DEFAULT false</c> (every existing row is a person's, so every existing row reads false
    /// and keeps its person); one CHECK, <c>ck_pilot_actions_one_owner_kind</c>: <c>(owner_person_id IS NULL) = owner_is_founder</c>,
    /// so a row names exactly one kind of owner, never both and never neither. Every existing row already passes it. The binary
    /// deployed before this release never names the new column and always writes a person, which still passes.</para>
    ///
    /// <para><b>Grants unchanged.</b> No grant, policy or other table is touched: the app role keeps SELECT and INSERT on the whole
    /// table (table-level grants cover the new column), the append-only guard of <c>20261214091913_AddPilotActions</c> still holds,
    /// and the table stays on <c>AppendOnlyLedgerGrantsRealPostgresTests</c>' ledger list.</para>
    ///
    /// <para><b>Down()</b> raises while any row says the founder owns it (taking that away would leave a row with no owner, and
    /// pilot data is never erased); otherwise it drops the CHECK and the column and restores NOT NULL on <c>owner_person_id</c>
    /// (with no founder row and the CHECK in force until then, no row has a null person).</para>
    /// </summary>
    public partial class AddPilotActionFounderOwner : Migration
    {
        /// <summary>The exact SQL <see cref="Down"/> runs before it changes anything; tests execute this same text.</summary>
        internal const string DownGuardSql = @"
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM ssf.pilot_actions WHERE owner_is_founder) THEN
        RAISE EXCEPTION 'ssf.pilot_actions holds rows the founder owns; Down() would leave them with no owner, and pilot data is never erased. Decide what happens to them first (a founder decision). Nothing changed.';
    END IF;
END $$;
";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<Guid>(
                name: "owner_person_id",
                schema: "ssf",
                table: "pilot_actions",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AddColumn<bool>(
                name: "owner_is_founder",
                schema: "ssf",
                table: "pilot_actions",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddCheckConstraint(
                name: "ck_pilot_actions_one_owner_kind",
                schema: "ssf",
                table: "pilot_actions",
                sql: "(owner_person_id IS NULL) = owner_is_founder");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(DownGuardSql);

            migrationBuilder.DropCheckConstraint(
                name: "ck_pilot_actions_one_owner_kind",
                schema: "ssf",
                table: "pilot_actions");

            migrationBuilder.DropColumn(
                name: "owner_is_founder",
                schema: "ssf",
                table: "pilot_actions");

            // No default: with no founder row left, every row already names its person, so NOT NULL needs no filler value.
            migrationBuilder.AlterColumn<Guid>(
                name: "owner_person_id",
                schema: "ssf",
                table: "pilot_actions",
                type: "uuid",
                nullable: false,
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);
        }
    }
}
