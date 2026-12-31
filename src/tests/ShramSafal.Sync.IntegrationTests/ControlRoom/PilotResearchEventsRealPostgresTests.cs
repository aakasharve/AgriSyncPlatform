// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3)
using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Sync.IntegrationTests.Analytics;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.ControlRoom;

/// <summary>
/// The team's research events ledger <c>ssf.pilot_research_events</c> on a scratch database, as the application role (doctrine E3:
/// every test opens with <see cref="AdminCountingRealPostgresHarness.GuardAsync"/>). What is proved: the app role reads and adds
/// but can never change, remove or empty a row; the production store and handler keep one row per event, refuse a record that is
/// not on the farm, and let a row be corrected once (the unique index answers a race); the database refuses a row the domain would;
/// the founder's redaction removes the words of one event's whole correction chain on the privileged path, with its audit row,
/// and nothing else. Made-up GUIDs and dates only.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotResearchEventsRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid Staff = Id("5a01");
    private static readonly Guid Founder = Id("5a02");
    private static readonly Guid OwnerA = Id("0a01");
    private static readonly Guid OwnerB = Id("0b01");
    private static readonly Guid FarmA = Id("fa01");
    private static readonly Guid FarmB = Id("fb01");
    private static readonly Guid LogA = Id("1a01");
    private static readonly DateTime Now = new(2026, 12, 11, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 12, 11);

    protected override string ScratchPrefix => "ssf_t3_research";

    protected override async Task SeedAsync(NpgsqlConnection superuser)
    {
        await SeedFarmAsync(superuser, FarmA, "Example: Farm A", OwnerA, Id("ac0a"), Now.AddDays(-30));
        await SeedFarmAsync(superuser, FarmB, "Example: Farm B", OwnerB, Id("ac0b"), Now.AddDays(-30));
        var plot = Id("b1a1");
        await ExecAsync(superuser, """
            INSERT INTO ssf.daily_logs ("Id", farm_id, plot_id, crop_cycle_id, plot_ids, scope, operator_user_id, log_date, created_at_utc,
                                        source, model_version, prompt_version)
            VALUES (@id, @farm, @plot, @cycle, ARRAY[@plot], 'Plot', @owner, DATE '2026-12-10', @created, 'manual', 'unknown', 'unknown');
            """,
            ("id", LogA), ("farm", FarmA), ("plot", plot), ("cycle", Id("c1a1")), ("owner", OwnerA), ("created", Now.AddDays(-1)));
    }

    [SkippableFact]
    public async Task App_role_cannot_update_or_delete()
    {
        await GuardAsync();

        var id = Id("e001");
        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        await ExecAsync(app, """
            INSERT INTO ssf.pilot_research_events (id, farm_id, event_date, kind, about_use, part, reason, helped, what_happened,
                                                   entered_by_user_id, entered_at_utc)
            VALUES (@id, @farm, DATE '2026-12-11', 'call', false, 'none', 'not_established', 'not_seen', 'Called.', @staff, @now);
            """,
            ("id", id), ("farm", FarmA), ("staff", Staff), ("now", Now));
        (await ScalarAsync(app, "SELECT count(*) FROM ssf.pilot_research_events WHERE id = @id", ("id", id)))
            .Should().Be(1, "the app role reads and adds");

        foreach (var sql in new[]
                 {
                     "UPDATE ssf.pilot_research_events SET what_happened = 'Changed.' WHERE id = @id",
                     "UPDATE ssf.pilot_research_events SET what_happened = NULL, words_erased_at_utc = NOW() WHERE id = @id",
                     "DELETE FROM ssf.pilot_research_events WHERE id = @id",
                     "TRUNCATE ssf.pilot_research_events",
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
                    "SELECT CASE WHEN has_table_privilege('agrisync_app', 'ssf.pilot_research_events', @p) THEN 1 ELSE 0 END",
                    ("p", privilege)))
                .Should().Be(held ? 1 : 0, $"agrisync_app {(held ? "holds" : "never holds")} {privilege}");
        }

        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_research_events WHERE id = @id AND what_happened = 'Called.' AND words_erased_at_utc IS NULL",
                ("id", id)))
            .Should().Be(1, "the row is exactly as it was added");
    }

    [SkippableFact]
    public async Task The_store_keeps_one_row_per_event_and_a_correction_is_a_new_row()
    {
        await GuardAsync();

        var provider = BuildProvider();
        var auditBefore = await CrossFarmAuditRowsAsync(Staff);
        Guid first;
        await using (var scope = AdminScope(provider))
        {
            var handler = Handler(scope);
            var demo = await handler.HandleAsync(Command(FarmA, "demo", "Showed the voice diary on his last spray.") with
            {
                RecordId = LogA,
                InteractionAtUtc = Now.AddHours(-1),
                PersonRole = "family",
                PersonUserId = Id("50a1"),
                Evidence = "observed",
                UsedForDecision = true,
                FollowUpOwnerUserId = Staff,
                FollowUpDue = Today.AddDays(2),
                Outcome = "observation_only",
            });
            demo.IsSuccess.Should().BeTrue(demo.IsSuccess ? "" : demo.Error.Code);
            first = demo.Value!.EventId;

            (await handler.HandleAsync(Command(FarmB, "visit", "Wrong farm.") with { RecordId = LogA }))
                .Error.Code.Should().Be("pilot.record_not_on_farm");
            (await handler.HandleAsync(Command(Id("fff9"), "visit", "No such farm.")))
                .Error.Code.Should().Be("pilot.farm_not_found");
        }

        (await CrossFarmAuditRowsAsync(Staff)).Should().Be(auditBefore + 3, "each farm check is one audited cross-farm read");

        await using (var db = new NpgsqlConnection(SuperuserConn))
        {
            await db.OpenAsync();
            await using var cmd = db.CreateCommand();
            cmd.CommandText = """
                SELECT kind, record_id, person_role, person_user_id, evidence, used_for_decision, replaced_notebook_memory_or_calls, outcome,
                       follow_up_owner_user_id, follow_up_due, interaction_at_utc, about_use, trigger, assistance, entered_by_user_id
                FROM ssf.pilot_research_events WHERE id = @id
                """;
            cmd.Parameters.AddWithValue("id", first);
            await using var r = await cmd.ExecuteReaderAsync();
            (await r.ReadAsync()).Should().BeTrue();
            r.GetString(0).Should().Be("demo");
            r.GetGuid(1).Should().Be(LogA, "the demo names the one record it was about (practice is per record, never the day)");
            r.GetString(2).Should().Be("family");
            r.GetGuid(3).Should().Be(Id("50a1"));
            r.GetString(4).Should().Be("observed");
            r.GetBoolean(5).Should().BeTrue();
            r.IsDBNull(6).Should().BeTrue("not assessed stays not assessed");
            r.GetString(7).Should().Be("observation_only");
            r.GetGuid(8).Should().Be(Staff);
            r.GetFieldValue<DateOnly>(9).Should().Be(Today.AddDays(2));
            r.GetFieldValue<DateTime>(10).Should().Be(Now.AddHours(-1));
            r.GetBoolean(11).Should().BeFalse();
            r.IsDBNull(12).Should().BeTrue();
            r.IsDBNull(13).Should().BeTrue();
            r.GetGuid(14).Should().Be(Staff);
        }

        Guid fix;
        await using (var scope = AdminScope(provider))
        {
            var handler = Handler(scope);
            var corrected = await handler.HandleAsync(Command(FarmA, "visit", "It was a visit.") with { ReplacesEventId = first });
            corrected.IsSuccess.Should().BeTrue(corrected.IsSuccess ? "" : corrected.Error.Code);
            fix = corrected.Value!.EventId;

            (await handler.HandleAsync(Command(FarmA, "call", "A second correction.") with { ReplacesEventId = first }))
                .Error.Code.Should().Be("pilot.already_replaced");
        }

        // The race the handler's read cannot see: the unique index answers it, and the store says "not added".
        await using (var scope = AdminScope(provider))
        {
            var store = scope.ServiceProvider.GetRequiredService<IPilotResearchEventStore>();
            var racer = PilotResearchEvent.Record(
                Id("e0ff"),
                new PilotResearchEventDraft(FarmA, Today, PilotEventKind.Call, null, PilotAppPart.None, null,
                    PilotEventReason.NotEstablished, null, PilotHelped.NotSeen, "Raced.", null),
                Now, Staff, first);
            (await store.TryAddAsync(racer, CancellationToken.None)).Should().BeFalse();

            var listed = await store.ListForFarmsAsync([FarmA], Today.AddDays(-7), CancellationToken.None);
            listed.Should().HaveCount(2);
            listed.Should().ContainSingle(e => e.Id == first && e.Kind == PilotEventKind.Demo && e.ReplacesEventId == null);
            listed.Should().ContainSingle(e => e.Id == fix && e.Kind == PilotEventKind.Visit && e.ReplacesEventId == first);
        }

        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_research_events")).Should().Be(2, "nothing refused was written");
    }

    [SkippableFact]
    public async Task The_database_refuses_what_the_domain_refuses()
    {
        await GuardAsync();

        const string Insert = """
            INSERT INTO ssf.pilot_research_events (id, farm_id, event_date, kind, about_use, work_day, trigger, assistance, part, reason, helped,
                                                   what_happened, person_role, person_user_id, follow_up_due, entered_by_user_id, entered_at_utc)
            VALUES (gen_random_uuid(), @farm, DATE '2026-12-11', @kind, @about, @workDay, @trigger, @assistance, 'none', 'not_established',
                    'not_seen', @words, @role, @person, @due, @staff, @now);
            """;
        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();

        async Task<string?> Try(string kind = "visit", bool about = false, DateOnly? workDay = null, string? trigger = null,
            string? assistance = null, string? words = "Words.", string? role = null, Guid? person = null, DateOnly? due = null)
        {
            try
            {
                await ExecAsync(app, Insert, ("farm", FarmA), ("kind", kind), ("about", about), ("workDay", workDay), ("trigger", trigger),
                    ("assistance", assistance), ("words", words), ("role", role), ("person", person), ("due", due), ("staff", Staff), ("now", Now));
                return null;
            }
            catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.CheckViolation)
            {
                return ex.ConstraintName;
            }
        }

        (await Try(kind: "demo", about: true, workDay: Today, trigger: "they_did", assistance: "alone"))
            .Should().Be("ck_pilot_research_events_about_use", "a demo is never a use");
        (await Try(about: true, workDay: Today, trigger: "they_did", assistance: "someone_else"))
            .Should().Be("ck_pilot_research_events_assistance");
        (await Try(about: false, trigger: "they_did")).Should().Be("ck_pilot_research_events_about_use");
        (await Try(person: Id("50a2"))).Should().Be("ck_pilot_research_events_person", "a person named needs a role");
        (await Try(role: "boss")).Should().Be("ck_pilot_research_events_person_role");
        (await Try(due: Today.AddDays(-1))).Should().Be("ck_pilot_research_events_follow_up_due");
        (await Try(words: null)).Should().Be("ck_pilot_research_events_words", "words are missing only once erased");
        (await Try(about: true, workDay: Today, trigger: "dont_know", assistance: "team_completed", role: "mukadam", person: Id("50a3")))
            .Should().BeNull("the same row with every rule kept is accepted");

        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_research_events")).Should().Be(1);
    }

    [SkippableFact]
    public async Task Redaction_blanks_the_words_of_one_chain_on_the_audited_path()
    {
        await GuardAsync();

        var provider = BuildProvider();
        Guid first, fix, other;
        await using (var scope = AdminScope(provider))
        {
            var handler = Handler(scope);
            first = (await handler.HandleAsync(Command(FarmA, "call", "Example: his son's phone number was wrong.") with
            {
                FollowUp = "Call the son again.",
            })).Value!.EventId;
            fix = (await handler.HandleAsync(Command(FarmA, "visit", "Visit about the son's phone.") with { ReplacesEventId = first }))
                .Value!.EventId;
            other = (await handler.HandleAsync(Command(FarmB, "visit", "Another farm's event."))).Value!.EventId;
        }

        var auditBefore = await CrossFarmAuditRowsAsync(Founder);
        int? changed;
        await using (var scope = AdminScope(provider))
        {
            var redact = new RedactPilotResearchEventHandler(
                scope.ServiceProvider.GetRequiredService<IPilotResearchEventStore>(), new FixedClock());
            var result = await redact.HandleAsync(new RedactPilotResearchEventCommand(Founder, first));
            result.IsSuccess.Should().BeTrue();
            changed = result.Value!.RowsRedacted;

            (await redact.HandleAsync(new RedactPilotResearchEventCommand(Founder, Id("e0ee"))))
                .Error.Code.Should().Be("pilot.event_not_found");
            (await redact.HandleAsync(new RedactPilotResearchEventCommand(Founder, fix)))
                .Value!.RowsRedacted.Should().Be(0, "a second redaction finds no words left");
        }

        changed.Should().Be(2, "the redacted event and its correction hold the same words");
        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_research_events WHERE id = ANY(@ids) AND what_happened IS NULL AND follow_up IS NULL AND words_erased_at_utc = @now AND kind IN ('call','visit')",
                ("ids", new[] { first, fix }), ("now", Now)))
            .Should().Be(2, "the words are gone, every answer stays");
        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_research_events WHERE id = @id AND what_happened = 'Another farm''s event.' AND words_erased_at_utc IS NULL",
                ("id", other)))
            .Should().Be(1, "another event keeps its words");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_research_events")).Should().Be(3, "no row is removed");

        (await CrossFarmAuditRowsAsync(Founder)).Should().Be(auditBefore + 3, "each redaction opens the audited factory once");
        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.audit_events WHERE entity_type = 'admin_cross_tenant' AND actor_user_id = @actor AND payload::text LIKE @reason",
                ("actor", Founder), ("reason", $"%PilotResearchEventStore.redact-words:{first:D}%")))
            .Should().Be(1, "the audit row names the founder and the event redacted");
    }

    private static AddPilotResearchEventCommand Command(Guid farm, string kind, string words) =>
        new(Staff, farm, Today, kind, false, null, null, null, null, null, "voice_diary", 10, null, null, null, words, null, null);

    private static AddPilotResearchEventHandler Handler(AsyncServiceScope scope) =>
        new(scope.ServiceProvider.GetRequiredService<IPilotResearchEventStore>(), new FixedClock());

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
    private static Guid Id(string tail) => Guid.Parse($"7e3a0000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }
}
