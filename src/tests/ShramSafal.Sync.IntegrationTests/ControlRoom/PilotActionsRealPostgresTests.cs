// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15)
using System;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Migrations;
using ShramSafal.Sync.IntegrationTests.Analytics;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.ControlRoom;

/// <summary>
/// The Today items' owners and outcomes, <c>ssf.pilot_actions</c>, on a scratch database as the application role (doctrine E3: every
/// test opens with <see cref="AdminCountingRealPostgresHarness.GuardAsync"/>). What is proved: the app role reads and adds but can
/// never change, remove or empty a row; the production store and handler add one row per take, close or drop, each following the
/// item's newest row, with the owner a person of the team or the founder (T14, the CTO's decision of 15 Dec: the founder holds the
/// Platform Owner seat and has no person row, so a founder-owned row names no person); the database refuses a fork of an item's
/// history, a closed row without words, an unknown status, and a row with both kinds of owner or neither; <c>Down()</c> refuses while
/// a row exists, and the founder migration's <c>Down()</c> while a row is the founder's. Made-up GUIDs and dates only.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotActionsRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid Staff = Id("5a01");
    private static readonly Guid Person = Id("9e01");
    private static readonly Guid LeftPerson = Id("9e02");
    private static readonly Guid FounderUser = Id("f0a1");
    private static readonly Guid FarmA = Id("fa01");
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 12, 14);

    protected override string ScratchPrefix => "ssf_t15_actions";

    protected override async Task SeedAsync(NpgsqlConnection superuser)
    {
        await SeedFarmAsync(superuser, FarmA, "Example: Farm A", Id("0a01"), Id("ac0a"), Now.AddDays(-30));
        await ExecAsync(superuser, """
            INSERT INTO ssf.control_room_people
                (id, phone_e164, display_name, starting_role, is_active, added_by_user_id, added_at_utc, changed_at_utc)
            VALUES (@person, '+919800000101', 'Example: Asha', 'field_operator', true, @staff, NOW(), NOW()),
                   (@left, '+919800000102', 'Example: Ravi', 'viewer', false, @staff, NOW(), NOW());
            """,
            ("person", Person), ("left", LeftPerson), ("staff", Staff));

        // The founder: the Owner seat of the active Platform organisation (no person row).
        await ExecAsync(superuser, """
            INSERT INTO ssf.organizations (id, name, type, created_at_utc, is_active)
            VALUES (@org, 'Example: Platform', 0, NOW(), true);
            INSERT INTO ssf.organization_memberships (id, organization_id, user_id, role, added_by_user_id, joined_at_utc, is_active)
            VALUES (@seat, @org, @founder, 0, @founder, NOW(), true);
            """,
            ("org", Id("0e01")), ("seat", Id("0e02")), ("founder", FounderUser));
    }

    [SkippableFact]
    public async Task App_role_cannot_update_or_delete()
    {
        await GuardAsync();

        var id = Id("a001");
        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        await ExecAsync(app, """
            INSERT INTO ssf.pilot_actions (id, item_key, farm_id, owner_person_id, due_date, status, resolution, entered_by_user_id, entered_at_utc)
            VALUES (@id, @key, @farm, @person, DATE '2026-12-14', 'done', 'Called; he records again.', @staff, @now);
            """,
            ("id", id), ("key", "visit/" + FarmA.ToString("D")), ("farm", FarmA), ("person", Person), ("staff", Staff), ("now", Now));
        (await ScalarAsync(app, "SELECT count(*) FROM ssf.pilot_actions WHERE id = @id", ("id", id)))
            .Should().Be(1, "the app role reads and adds");

        foreach (var sql in new[]
                 {
                     "UPDATE ssf.pilot_actions SET status = 'open' WHERE id = @id",
                     "UPDATE ssf.pilot_actions SET resolution = NULL, resolution_erased_at_utc = NOW() WHERE id = @id",
                     "DELETE FROM ssf.pilot_actions WHERE id = @id",
                     "TRUNCATE ssf.pilot_actions",
                 })
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => ExecAsync(app, sql, ("id", id)));
            refused.SqlState.Should().Be(PostgresErrorCodes.InsufficientPrivilege, sql);
        }

        foreach (var (privilege, held) in new[]
                 {
                     ("SELECT", true), ("INSERT", true), ("UPDATE", false), ("DELETE", false), ("TRUNCATE", false),
                     ("REFERENCES", false), ("TRIGGER", false),
                 })
        {
            (await ScalarAsSuperuserAsync(
                    "SELECT CASE WHEN has_table_privilege('agrisync_app', 'ssf.pilot_actions', @p) THEN 1 ELSE 0 END",
                    ("p", privilege)))
                .Should().Be(held ? 1 : 0, $"agrisync_app {(held ? "holds" : "never holds")} {privilege}");
        }

        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_actions WHERE id = @id AND status = 'done' AND resolution = 'Called; he records again.'",
                ("id", id)))
            .Should().Be(1, "the row is exactly as it was added");

        // Down() refuses while a row exists, and changes nothing.
        var down = await Assert.ThrowsAsync<PostgresException>(() => ExecAsSuperuserAsync(AddPilotActions.DownGuardSql));
        down.MessageText.Should().Contain("ssf.pilot_actions still holds rows");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_actions")).Should().Be(1);
    }

    [SkippableFact]
    public async Task Take_then_close_adds_two_rows_on_one_line_with_a_team_owner()
    {
        await GuardAsync();

        var provider = BuildProvider();
        var key = PilotToday.Key(PilotToday.VisitSource, FarmA);
        var auditBefore = await CrossFarmAuditRowsAsync(Staff);
        await using (var scope = AdminScope(provider))
        {
            var handler = Handler(scope);
            var take = await handler.HandleAsync(new AddPilotActionCommand(Staff, key, FarmA, Person, Today, "open", null));
            take.IsSuccess.Should().BeTrue(take.IsSuccess ? "" : take.Error.Code);

            var done = await handler.HandleAsync(new AddPilotActionCommand(Staff, key, FarmA, Person, Today, "done", "Visited; watched him record."));
            done.IsSuccess.Should().BeTrue(done.IsSuccess ? "" : done.Error.Code);
            done.Value!.ReplacesActionId.Should().Be(take.Value!.ActionId, "closing follows the row that took it");

            (await handler.HandleAsync(new AddPilotActionCommand(Staff, key, FarmA, LeftPerson, Today, "open", null)))
                .Error.Code.Should().Be(AddPilotActionHandler.OwnerNotOnTeam, "a person who left the team cannot own an item");
            (await handler.HandleAsync(new AddPilotActionCommand(Staff, PilotToday.Key(PilotToday.VisitSource, Id("fff9")), Id("fff9"), Person, Today, "open", null)))
                .Error.Code.Should().Be(AddPilotActionHandler.FarmNotFound);

            var rows = await scope.ServiceProvider.GetRequiredService<IPilotActionStore>().ListAsync(default);
            rows.Should().HaveCount(2, "each take, close or drop is one new row; nothing is changed");
            // Both rows carry the same clock time here, so the line is read by its links, not by list order.
            rows.Single(r => r.ReplacesActionId is null).Status.Should().Be(PilotActionStatus.Open, "the first row of the line took it");
            PilotToday.Latest(rows)[key].Status.Should().Be(PilotActionStatus.Done);
        }

        (await CrossFarmAuditRowsAsync(Staff)).Should().Be(auditBefore + 3, "each farm check is one audited cross-farm read");
    }

    [SkippableFact]
    public async Task The_database_refuses_a_fork_a_close_without_words_and_an_unknown_status()
    {
        await GuardAsync();

        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        const string Insert = """
            INSERT INTO ssf.pilot_actions (id, item_key, farm_id, owner_person_id, due_date, status, resolution, entered_by_user_id,
                                           entered_at_utc, replaces_action_id)
            VALUES (@id, @key, NULL, @person, DATE '2026-12-14', @status, @words, @staff, NOW(), @replaces);
            """;
        var key = PilotToday.Key(PilotAlerts.EventsNotRecordedKey, null);
        var first = Id("a101");
        await ExecAsync(app, Insert, ("id", first), ("key", key), ("person", Person), ("status", "open"), ("words", null),
            ("staff", Staff), ("replaces", null));

        async Task<string> Refused(Guid id, string status, string? words, Guid? replaces)
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() => ExecAsync(app, Insert, ("id", id), ("key", key), ("person", Person),
                ("status", status), ("words", words), ("staff", Staff), ("replaces", replaces)));
            return ex.ConstraintName ?? ex.SqlState;
        }

        (await Refused(Id("a102"), "open", null, null)).Should().Be("ux_pilot_actions_item_first_row", "one first row per item");
        await ExecAsync(app, Insert, ("id", Id("a103")), ("key", key), ("person", Person), ("status", "dropped"),
            ("words", "Not ours to fix."), ("staff", Staff), ("replaces", first));
        (await Refused(Id("a104"), "done", "Fixed.", first)).Should().Be("ux_pilot_actions_replaces", "one follower per row");
        (await Refused(Id("a105"), "done", null, Id("a103"))).Should().Be("ck_pilot_actions_resolution", "closing says what happened");
        (await Refused(Id("a106"), "closed", "Fixed.", Id("a103"))).Should().Be("ck_pilot_actions_status");
    }

    [SkippableFact]
    public async Task The_founder_owns_an_item_with_no_person_and_every_row_has_exactly_one_kind_of_owner()
    {
        await GuardAsync();

        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        const string Insert = """
            INSERT INTO ssf.pilot_actions (id, item_key, farm_id, owner_person_id, owner_is_founder, due_date, status, resolution,
                                           entered_by_user_id, entered_at_utc)
            VALUES (@id, @key, NULL, @person, @founder, DATE '2026-12-14', 'open', NULL, @staff, NOW());
            """;
        var founderRow = Id("a201");
        await ExecAsync(app, Insert, ("id", founderRow), ("key", PilotToday.Key(PilotAlerts.EventsNotRecordedKey, null)), ("person", null),
            ("founder", true), ("staff", FounderUser));
        (await ScalarAsync(app, "SELECT count(*) FROM ssf.pilot_actions WHERE id = @id AND owner_person_id IS NULL AND owner_is_founder",
                ("id", founderRow)))
            .Should().Be(1, "the app role adds and reads a row the founder owns, with no person id");

        foreach (var (what, person, founder) in new (string, object?, bool)[] { ("both kinds", Person, true), ("neither", null, false) })
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => ExecAsync(app, Insert, ("id", Guid.NewGuid()),
                ("key", "visit/" + Guid.NewGuid().ToString("D")), ("person", person), ("founder", founder), ("staff", Staff)));
            refused.ConstraintName.Should().Be("ck_pilot_actions_one_owner_kind", what);
        }

        var personRow = Id("a202");
        await ExecAsync(app, """
            INSERT INTO ssf.pilot_actions (id, item_key, farm_id, owner_person_id, due_date, status, resolution, entered_by_user_id, entered_at_utc)
            VALUES (@id, @key, NULL, @person, DATE '2026-12-14', 'open', NULL, @staff, NOW());
            """,
            ("id", personRow), ("key", "visit/" + Id("fff1").ToString("D")), ("person", Person), ("staff", Staff));
        (await ScalarAsync(app, "SELECT count(*) FROM ssf.pilot_actions WHERE id = @id AND NOT owner_is_founder", ("id", personRow)))
            .Should().Be(1, "a row that never names the new column (the binary before this release) is a person's");

        var update = await Assert.ThrowsAsync<PostgresException>(() =>
            ExecAsync(app, "UPDATE ssf.pilot_actions SET owner_is_founder = false WHERE id = @id", ("id", founderRow)));
        update.SqlState.Should().Be(PostgresErrorCodes.InsufficientPrivilege, "grants unchanged: the new column is append-only too");

        var down = await Assert.ThrowsAsync<PostgresException>(() => ExecAsSuperuserAsync(AddPilotActionFounderOwner.DownGuardSql));
        down.MessageText.Should().Contain("rows the founder owns");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_actions WHERE owner_is_founder")).Should().Be(1, "nothing changed");
    }

    [SkippableFact]
    public async Task The_founder_takes_and_closes_as_the_founder_and_a_team_person_cannot_name_the_founder()
    {
        await GuardAsync();

        var provider = BuildProvider();
        var key = PilotToday.Key(PilotToday.VisitSource, FarmA);
        await using var scope = AdminScope(provider);
        var handler = Handler(scope);

        var refused = await handler.HandleAsync(new AddPilotActionCommand(Staff, key, FarmA, null, Today, "open", null, OwnerIsFounder: true));
        refused.Error.Code.Should().Be(AddPilotActionHandler.OwnerNotFounder, "the caller does not hold the Platform Owner seat");

        var take = await handler.HandleAsync(new AddPilotActionCommand(FounderUser, key, FarmA, null, Today, "open", null, OwnerIsFounder: true));
        take.IsSuccess.Should().BeTrue(take.IsSuccess ? "" : take.Error.Code);
        (await handler.HandleAsync(new AddPilotActionCommand(FounderUser, key, FarmA, null, Today, "open", null, OwnerIsFounder: true)))
            .Error.Code.Should().Be(AddPilotActionHandler.NoChange, "a second Take of the same item by the same owner saves nothing");
        var done = await handler.HandleAsync(new AddPilotActionCommand(FounderUser, key, FarmA, null, Today, "done", "Visited.", OwnerIsFounder: true));
        done.IsSuccess.Should().BeTrue(done.IsSuccess ? "" : done.Error.Code);

        var rows = await scope.ServiceProvider.GetRequiredService<IPilotActionStore>().ListAsync(default);
        rows.Should().HaveCount(2);
        rows.Should().OnlyContain(r => r.OwnerIsFounder && r.OwnerPersonId == null, "the founder owns the item from Take to Done");
    }

    private static AddPilotActionHandler Handler(AsyncServiceScope scope) =>
        new(
            scope.ServiceProvider.GetRequiredService<IPilotActionStore>(),
            scope.ServiceProvider.GetRequiredService<IControlRoomStore>(),
            scope.ServiceProvider.GetRequiredService<IPilotResearchEventStore>(),
            new FixedClock());

    private static async Task<long> ScalarAsync(NpgsqlConnection db, string sql, params (string Name, object Value)[] parameters)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    /// <summary>A made-up id of this class (never the harness's <c>G</c> range).</summary>
    private static Guid Id(string tail) => Guid.Parse($"7e15a000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }
}
