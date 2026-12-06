using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    // spec: plr-d10 (test app register G69; doctrine E5, E8) - ADDITIVE: one index on ssf.audit_events (farm_id, action), so
    // "this farm's rows of this action", asked at every money entry, no longer walks all the farm's history. No row is written,
    // rewritten or deleted; no grant and no row-level-security policy changes (an index shows nobody anything). Down() drops
    // the index only. Not CONCURRENTLY (migrations run in a transaction): writes to the table wait while it is built.
    /// <inheritdoc />
    public partial class AddAuditEventsFarmActionIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "ix_audit_events_farm_id_action",
                schema: "ssf",
                table: "audit_events",
                columns: new[] { "farm_id", "action" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_audit_events_farm_id_action",
                schema: "ssf",
                table: "audit_events");
        }
    }
}
