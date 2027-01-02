using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// spec: r18-build-plan-2026-12-31 (founder faults F1 and F6 option B) - three nullable columns on <c>ssf.farm_memberships</c>, the seat rights
    /// शेड्यूल बघणे (<c>sees_schedule</c>), प्रयोग बघणे (<c>sees_experiments</c>) and निरीक्षण नोंदवणे (<c>records_observations</c>). NULL = the role's
    /// default (<c>SeatRights.DefaultFor</c>: the schedule on for every seat; the two experiment rights on for every seat but a कामगार), so every
    /// existing seat reads exactly what it read before, with ONE back-fill: a let-in or waiting कामगार seat whose old प्रयोग switch
    /// (<c>may_start_experiments</c>) is on gets both experiment rights (it saw and recorded experiments through that switch). Every other seat
    /// stays NULL: an existing मुकादम gets both experiment rights by default, a कामगार with the switch off neither.
    ///
    /// <para>Additive only: the currently deployed binary never names these columns, so it runs unchanged against the migrated schema (E8, P11).
    /// <c>may_start_experiments</c> stays (the roster row still reports it); it no longer decides anything: only the owner tier starts an experiment.
    /// No new table, so no new RLS policy.</para>
    ///
    /// <para><b>The back-fill runs inside the repo's RLS-bypass bracket</b> (as <c>SplitFarmAuthorities</c>): <c>ssf.farm_memberships</c> carries
    /// FORCE ROW LEVEL SECURITY and its only policy needs a farm id the migration session never sets, so a runner that cannot bypass row security
    /// lifts FORCE for this one statement, counts what should change and what was left, and puts FORCE straight back; a mismatch refuses (and rolls
    /// the whole migration back).</para>
    ///
    /// <para><b>Down()</b> drops the three columns. The old switch was never changed by Up, so a rollback gives every कामगार back exactly the
    /// experiments he read before; choices the owner made since on the ticks page are lost (the older binary cannot express them).</para>
    /// </summary>
    public partial class AddSeatRights : Migration
    {
        /// <summary>The back-fill <see cref="Up"/> runs (without its terminating semicolon): a कामगार seat with the old प्रयोग switch on.</summary>
        public const string CarryOldExperimentSwitchUpdate = """
            UPDATE ssf.farm_memberships AS m
            SET
                sees_experiments = true,
                records_observations = true
            WHERE m.role = 'Worker'
              AND m.may_start_experiments
              AND m.status IN (1, 2, 3, 4)
            """;

        /// <summary>What <see cref="Up"/> runs after adding the columns: <see cref="CarryOldExperimentSwitchUpdate"/> in the RLS-bypass bracket, then a post-check.</summary>
        public const string CarryOldExperimentSwitchSql = $$"""
            DO $carry$
            DECLARE
                can_bypass_rls boolean;
                v_eligible bigint;
                v_carried bigint;
                v_left bigint;
            BEGIN
                SELECT rolsuper OR rolbypassrls INTO can_bypass_rls FROM pg_roles WHERE rolname = current_user;
                IF NOT COALESCE(can_bypass_rls, false) THEN
                    ALTER TABLE ssf.farm_memberships NO FORCE ROW LEVEL SECURITY;
                END IF;

                SELECT count(*) INTO v_eligible
                  FROM ssf.farm_memberships AS m
                 WHERE m.role = 'Worker' AND m.may_start_experiments AND m.status IN (1, 2, 3, 4);

                {{CarryOldExperimentSwitchUpdate}};
                GET DIAGNOSTICS v_carried = ROW_COUNT;

                SELECT count(*) INTO v_left
                  FROM ssf.farm_memberships AS m
                 WHERE m.role = 'Worker' AND m.may_start_experiments AND m.status IN (1, 2, 3, 4)
                   AND (m.sees_experiments IS DISTINCT FROM true OR m.records_observations IS DISTINCT FROM true);

                IF NOT COALESCE(can_bypass_rls, false) THEN
                    ALTER TABLE ssf.farm_memberships FORCE ROW LEVEL SECURITY;
                END IF;

                IF v_carried <> v_eligible OR v_left <> 0 THEN
                    RAISE EXCEPTION 'AddSeatRights refused: carried % of % कामगार seats with the old experiment switch on (% still not carried). Nothing changed.',
                        v_carried, v_eligible, v_left
                        USING HINT = 'A seat that should change did not (a trigger, a policy or a concurrent change). Find why before running it again.';
                END IF;
            END
            $carry$;
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "records_observations",
                schema: "ssf",
                table: "farm_memberships",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "sees_experiments",
                schema: "ssf",
                table: "farm_memberships",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "sees_schedule",
                schema: "ssf",
                table: "farm_memberships",
                type: "boolean",
                nullable: true);

            migrationBuilder.Sql(CarryOldExperimentSwitchSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "records_observations",
                schema: "ssf",
                table: "farm_memberships");

            migrationBuilder.DropColumn(
                name: "sees_experiments",
                schema: "ssf",
                table: "farm_memberships");

            migrationBuilder.DropColumn(
                name: "sees_schedule",
                schema: "ssf",
                table: "farm_memberships");
        }
    }
}
