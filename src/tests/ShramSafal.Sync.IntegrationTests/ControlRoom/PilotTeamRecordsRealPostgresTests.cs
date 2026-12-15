// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14, read lists)
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Data.Common;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Analytics;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.ControlRoom;

/// <summary>
/// The Team records page's read lists on a scratch database, read through the production reader and handler as the application role
/// (doctrine E3: the test opens with <see cref="AdminCountingRealPostgresHarness.GuardAsync"/>). What is proved: every list comes back
/// newest entry first with the row it replaces and the later row that replaces it; the money list holds 205 rows and answers the newest
/// 200 with the total 205; a redacted research event carries no words and an erased profile no answers; every row says who entered
/// it (the caller is "you", a removed person keeps their name, a user no team row names is not named); the people list is the active
/// people only, id, name and "is you"; every statement the reader sends is a read, as <c>agrisync_app</c>, and no farm row is read, so
/// no cross-farm audit row is written. The pilot farms for the farm pickers (decision A of 15 Dec) are the overview's pilot farms only:
/// a farm left out as a test account's is not among them, nor a farm whose owner never joined with a code. Made-up GUIDs and words only.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotTeamRecordsRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly DateTime T0 = new(2026, 12, 14, 4, 30, 0, DateTimeKind.Utc);
    private static readonly Guid Staff = Id("5a01");
    private static readonly Guid FarmA = Id("fa01");
    private static readonly Guid FarmB = Id("fb01");
    private static readonly Guid Sunita = Id("9e01");
    private static readonly Guid Ravi = Id("9e02");
    private static readonly Guid Left = Id("9e03");
    private static readonly Guid LeftUser = Id("5a03");
    private static readonly Guid Stranger = Id("5a99");
    private static readonly Guid FounderUser = Id("f0a1");

    // The pilot farm pickers' farms: one pilot farm, one test account's farm (left out), one farm whose owner never joined with a code.
    private static readonly Guid PilotFarm = Id("fc01");
    private static readonly Guid PilotOwner = Id("0c01");
    private static readonly Guid TestAccountFarm = Id("fc02");
    private static readonly Guid TestAccount = Id("7e57");
    private static readonly Guid PlainFarm = Id("fc03");
    private static readonly Guid PlainOwner = Id("0c03");

    private static readonly Guid E1 = Id("e001"), E2 = Id("e002"), E3 = Id("e003");
    private static readonly Guid A1 = Id("a001"), A2 = Id("a002"), A3 = Id("a003");
    private static readonly Guid C1 = Id("c001"), C2 = Id("c002");
    private static readonly Guid F1 = Id("f001"), F2 = Id("f002"), F3 = Id("f003");
    private static readonly Guid V1 = Id("d001"), V2 = Id("d002");
    private static readonly Guid G1 = Id("b001"), G2 = Id("b002");

    private static readonly string[] Lists =
    [
        "pilot_research_events", "pilot_actions", "pilot_monthly_costs", "pilot_farm_profiles", "pilot_voice_checks", "pilot_changes",
        "control_room_people",
    ];

    protected override string ScratchPrefix => "ssf_t14_lists";

    protected override async Task SeedAsync(NpgsqlConnection db)
    {
        // Sunita's row is the signed-in caller's own (user_id = Staff): the people list says so as "is you". The person who left the
        // team keeps their name on the rows they entered.
        foreach (var (id, name, active, added, user) in new[]
                 {
                     (Sunita, "Example: Sunita", true, T0.AddDays(-2), (Guid?)Staff), (Ravi, "Example: Ravi", true, T0.AddDays(-1), null),
                     (Left, "Example: Left the team", false, T0.AddDays(-3), LeftUser),
                 })
        {
            await ExecAsync(db, """
                INSERT INTO ssf.control_room_people
                    (id, phone_e164, display_name, starting_role, is_active, user_id, added_by_user_id, added_at_utc, changed_at_utc)
                VALUES (@id, @phone, @name, 'field_operator', @active, @user, @staff, @added, @added);
                """,
                ("id", id), ("phone", "+9198000014" + id.ToString("N")[^2..]), ("name", name), ("active", active), ("user", user),
                ("staff", Staff), ("added", added));
        }

        // The founder (T14, the CTO's decision of 15 Dec): the Owner seat of the active Platform organisation, with no person row.
        await ExecAsync(db, """
            INSERT INTO ssf.organizations (id, name, type, created_at_utc, is_active) VALUES (@org, 'Example: Platform', 0, NOW(), true);
            INSERT INTO ssf.organization_memberships (id, organization_id, user_id, role, added_by_user_id, joined_at_utc, is_active)
            VALUES (@seat, @org, @founder, 0, @founder, NOW(), true);
            """,
            ("org", Id("0e01")), ("seat", Id("0e02")), ("founder", FounderUser));

        const string Event = """
            INSERT INTO ssf.pilot_research_events (id, farm_id, event_date, kind, about_use, part, reason, helped, what_happened,
                                                   words_erased_at_utc, entered_by_user_id, entered_at_utc, replaces_event_id)
            VALUES (@id, @farm, DATE '2026-12-14', 'call', false, 'none', 'not_established', 'not_seen', @words, @erased, @staff, @at,
                    @replaces);
            """;
        await ExecAsync(db, Event, ("id", E1), ("farm", FarmA), ("words", "Example: called."), ("erased", null), ("staff", Staff), ("at", T0),
            ("replaces", null));
        await ExecAsync(db, Event, ("id", E2), ("farm", FarmA), ("words", "Example: called again."), ("erased", null), ("staff", Staff),
            ("at", T0.AddHours(1)), ("replaces", E1));
        await ExecAsync(db, Event, ("id", E3), ("farm", FarmB), ("words", null), ("erased", T0.AddDays(1)), ("staff", LeftUser),
            ("at", T0.AddMinutes(30)), ("replaces", null));

        const string Action = """
            INSERT INTO ssf.pilot_actions (id, item_key, farm_id, owner_person_id, due_date, status, resolution, entered_by_user_id,
                                           entered_at_utc, replaces_action_id)
            VALUES (@id, @key, @farm, @person, DATE '2026-12-15', @status, @words, @staff, @at, @replaces);
            """;
        await ExecAsync(db, Action, ("id", A1), ("key", "visit/" + FarmA.ToString("D")), ("farm", FarmA), ("person", Sunita),
            ("status", "open"), ("words", null), ("staff", Staff), ("at", T0), ("replaces", null));
        await ExecAsync(db, Action, ("id", A2), ("key", "visit/" + FarmA.ToString("D")), ("farm", FarmA), ("person", Sunita),
            ("status", "done"), ("words", "Example: visited."), ("staff", Staff), ("at", T0.AddHours(2)), ("replaces", A1));
        await ExecAsync(db, Action, ("id", A3), ("key", "visit/" + FarmB.ToString("D")), ("farm", FarmB), ("person", Ravi),
            ("status", "open"), ("words", null), ("staff", Stranger), ("at", T0.AddHours(1)), ("replaces", null));

        // 203 older costs first, then a cost and its correction: 205 rows, more than the cap of 200.
        await ExecAsync(db, """
            INSERT INTO ssf.pilot_monthly_costs (id, month, kind, rupees, one_off_research, entered_by_user_id, entered_at_utc)
            SELECT gen_random_uuid(), DATE '2026-11-01', 'visits_and_travel', g, false, @staff, @at - make_interval(mins => g)
            FROM generate_series(1, 203) AS g;
            """,
            ("staff", Staff), ("at", T0.AddDays(-1)));
        const string Cost = """
            INSERT INTO ssf.pilot_monthly_costs (id, month, kind, rupees, one_off_research, note, entered_by_user_id, entered_at_utc,
                                                 replaces_cost_id)
            VALUES (@id, DATE '2026-12-01', 'technology', @rupees, false, 'Example: phone data packs.', @staff, @at, @replaces);
            """;
        await ExecAsync(db, Cost, ("id", C1), ("rupees", 4200L), ("staff", Staff), ("at", T0), ("replaces", null));
        await ExecAsync(db, Cost, ("id", C2), ("rupees", 4800L), ("staff", Staff), ("at", T0.AddDays(1)), ("replaces", C1));

        const string Profile = """
            INSERT INTO ssf.pilot_farm_profiles (id, farm_id, recorded_on, farmer_said_yes, main_crop_and_stage, why_they_tried_it,
                                                 answers_erased_at_utc, entered_by_user_id, entered_at_utc, replaces_profile_id)
            VALUES (@id, @farm, DATE '2026-12-14', true, @crop, @why, @erased, @staff, @at, @replaces);
            """;
        await ExecAsync(db, Profile, ("id", F1), ("farm", FarmA), ("crop", "Example: grapes"), ("why", "Example: his brother uses it."),
            ("erased", null), ("staff", Staff), ("at", T0), ("replaces", null));
        await ExecAsync(db, Profile, ("id", F2), ("farm", FarmA), ("crop", "Example: grapes, flowering"), ("why", "Example: his brother uses it."),
            ("erased", null), ("staff", Staff), ("at", T0.AddHours(3)), ("replaces", F1));
        await ExecAsync(db, Profile, ("id", F3), ("farm", FarmB), ("crop", null), ("why", null), ("erased", T0.AddDays(2)), ("staff", Staff),
            ("at", T0.AddHours(1)), ("replaces", null));

        const string Check = """
            INSERT INTO ssf.pilot_voice_checks (id, checked_on, recording_from, recording_label, speech_model, speech_model_version,
                                                understanding_model, understanding_model_version, prompt_version, what_was_said,
                                                what_the_app_got, plot, workers, amount, money, kind_of_miss, wait_seconds, cost_units,
                                                entered_by_user_id, entered_at_utc, replaces_check_id)
            VALUES (@id, DATE '2026-12-13', 'team_test', 'Example: team test 1', 'Example: speech model', 'Example: v4',
                    'Example: sorting model', 'Example: 2026-12', 'server-config', 'Example: two workers weeded plot 2.',
                    'Example: two workers, weeding, plot 2.', @plot, 'right', 'not_said', 'not_said', @miss, 4.5, 0.01, @staff, @at,
                    @replaces);
            """;
        await ExecAsync(db, Check, ("id", V1), ("plot", "wrong"), ("miss", "heard_wrong"), ("staff", Staff), ("at", T0), ("replaces", null));
        await ExecAsync(db, Check, ("id", V2), ("plot", "right"), ("miss", null), ("staff", Staff), ("at", T0.AddMinutes(30)), ("replaces", V1));

        const string Change = """
            INSERT INTO ssf.pilot_changes (id, source, app_version, version_code, flags, prompt_version, part_affected, hoped_to_improve,
                                           what_we_saw, entered_by_user_id, entered_at_utc, replaces_change_id)
            VALUES (@id, 'typed', 'Example: 1.0.18', 18, NULL, 'Example: prompt 1', 'voice_diary', 'Example: what we hoped.', @saw,
                    @staff, @at, @replaces);
            """;
        await ExecAsync(db, Change, ("id", G1), ("saw", null), ("staff", Staff), ("at", T0), ("replaces", null));
        await ExecAsync(db, Change, ("id", G2), ("saw", "Example: fewer voice retries."), ("staff", Staff), ("at", T0.AddDays(3)), ("replaces", G1));

        // The pilot farms: the pilot owner and the test account both redeemed a pilot code; the plain farm's owner never did.
        foreach (var (farm, owner) in new[] { (PilotFarm, PilotOwner), (TestAccountFarm, TestAccount), (PlainFarm, PlainOwner) })
        {
            await SeedFarmAsync(db, farm, "Example: farm", owner, Id("ac" + farm.ToString("N")[^2..]), T0.AddDays(-20));
            await SeedMembershipAsync(db, farm, owner, Id("ac" + farm.ToString("N")[^2..]), "PrimaryOwner");
        }

        foreach (var (code, owner) in new[] { (Id("c0d1"), PilotOwner), (Id("c0d2"), TestAccount) })
        {
            await ExecAsync(db, """
                INSERT INTO public.pilot_codes (id, code_hash, batch_label, created_at_utc, status, redeemed_by_user_id, redeemed_at_utc)
                VALUES (@id, @hash, 'pilot-2026-12-01', @created, 1, @user, @redeemed);
                """,
                ("id", code), ("hash", code.ToString("N") + code.ToString("N")), ("created", T0.AddDays(-21)), ("user", owner),
                ("redeemed", T0.AddDays(-19)));
        }
    }

    [SkippableFact]
    public async Task App_role_reads_every_list_newest_first_with_reads_only()
    {
        await GuardAsync();

        var witness = new SqlWitness();
        var provider = BuildProvider(configure: services => services.ConfigureDbContext<ShramSafalDbContext>(o => o.AddInterceptors(witness)));
        var auditBefore = await AllCrossFarmAuditRowsAsync();
        var team = new GetPilotTeamRecordsQuery(Staff, IsPlatformSeat: true);

        await using (var scope = AdminScope(provider))
        {
            var handler = new GetPilotTeamRecordsHandler(scope.ServiceProvider.GetRequiredService<IPilotTeamRecordsReader>(),
                scope.ServiceProvider.GetRequiredService<IControlRoomStore>(), NoControlRoomAccounts.Instance);

            var events = (await handler.ResearchEventsAsync(team)).Value!;
            events.Items.Select(i => (i.Record.EventId, i.ReplacesId, i.ReplacedById)).Should().Equal(
                [(E2, E1, null), (E3, null, null), (E1, null, E2)], "newest entry first; the corrected row stays, replaced by its correction");
            events.Items.Select(i => (i.EnteredByName, i.EnteredByYou)).Should().Equal(
                [("Example: Sunita", true), ("Example: Left the team", false), ("Example: Sunita", true)],
                "the caller's own rows are \"you\"; a person who left the team keeps their name");
            var redacted = events.Items.Single(i => i.Record.EventId == E3).Record;
            (redacted.WordsErased, redacted.WhatHappened, redacted.FollowUp).Should().Be((true, (string?)null, (string?)null));

            var actions = (await handler.ActionsAsync(team)).Value!;
            actions.Items.Select(i => (i.Record.ActionId, i.ReplacesId, i.ReplacedById)).Should().Equal(
                [(A2, A1, null), (A3, null, null), (A1, null, A2)]);
            actions.Items.Select(i => (i.EnteredByName, i.EnteredByYou)).Should().Equal(
                [("Example: Sunita", true), ((string?)null, false), ("Example: Sunita", true)], "a user no team row names is not named");

            var costs = (await handler.CostsAsync(team)).Value!;
            (costs.Total, costs.Cap, costs.Shown).Should().Be((205, 200, 200), "the newest 200 of 205, and the answer says so");
            costs.Items.Take(2).Select(i => (i.Record.CostId, i.ReplacesId, i.ReplacedById)).Should().Equal([(C2, C1, null), (C1, null, C2)]);
            costs.Items.Skip(2).Select(i => i.Record.Rupees).Should().Equal(Enumerable.Range(1, 198).Select(g => (long)g),
                "then the older rows, newest first; the five oldest are left out");

            var profiles = (await handler.ProfilesAsync(team)).Value!;
            profiles.Items.Select(i => (i.Record.ProfileId, i.ReplacesId, i.ReplacedById)).Should().Equal(
                [(F2, F1, null), (F3, null, null), (F1, null, F2)]);
            var erased = profiles.Items.Single(i => i.Record.ProfileId == F3).Record;
            (erased.AnswersErased, erased.MainCropAndStage, erased.WhyTheyTriedIt, erased.FarmId).Should().Be(
                (true, (string?)null, (string?)null, FarmB));

            var checks = (await handler.VoiceChecksAsync(team)).Value!;
            checks.Items.Select(i => (i.Record.CheckId, i.ReplacesId, i.ReplacedById)).Should().Equal([(V2, V1, null), (V1, null, V2)]);

            var changes = (await handler.ChangesAsync(team)).Value!;
            changes.Items.Select(i => (i.Record.ChangeId, i.ReplacesId, i.ReplacedById)).Should().Equal([(G2, G1, null), (G1, null, G2)]);

            var people = (await handler.PeopleAsync(team)).Value!.People;
            people.Should().Equal(
                new PilotTeamPersonDto(null, "Founder", IsYou: false, IsFounder: true),
                new PilotTeamPersonDto(Sunita, "Example: Sunita", IsYou: true), new PilotTeamPersonDto(Ravi, "Example: Ravi", IsYou: false));
            (await handler.PeopleAsync(team with { ActorId = FounderUser })).Value!.People.Should().ContainSingle(p => p.IsYou && p.IsFounder,
                "the founder's own entry is \"you\" to the founder (named \"Founder\" here: the scratch database holds no accounts)");
        }

        var seen = witness.Take();
        foreach (var (sql, user) in seen)
        {
            Output.WriteLine($"[EVIDENCE] as {user}: {Regex.Replace(sql, @"\s+", " ")}");
        }

        seen.Should().NotBeEmpty("the witness saw the reads (not a vacuous pass)");
        seen.Should().OnlyContain(s => s.User == "agrisync_app", "every list is read on the request's own app-role context");
        seen.Should().NotContain(s => Regex.IsMatch(s.Sql, @"\b(INSERT|UPDATE|DELETE|TRUNCATE|MERGE|COPY|ALTER|CREATE|DROP|GRANT)\b",
            RegexOptions.IgnoreCase), "the lists are reads only");
        foreach (var table in Lists)
        {
            seen.Should().Contain(s => s.Sql.Contains($"ssf.{table}", StringComparison.Ordinal), $"{table} is read");
        }

        seen.Should().NotContain(s => Regex.IsMatch(s.Sql, @"\bssf\.farms\b"), "farm ids only: no farm row is read");
        (await AllCrossFarmAuditRowsAsync()).Should().Be(auditBefore, "no cross-farm read, so no audit row");
    }

    [SkippableFact]
    public async Task Pilot_farms_for_the_pickers_are_the_overviews_pilot_farms_only()
    {
        await GuardAsync();

        var provider = BuildProvider(new[] { TestAccount });
        var auditBefore = await AllCrossFarmAuditRowsAsync();
        PilotTeamFarmsDto farms;
        await using (var scope = AdminScope(provider))
        {
            var sp = scope.ServiceProvider;
            var handler = new GetPilotTeamFarmsHandler(
                new GetPilotCohortHandler(sp.GetRequiredService<IPilotRowsReader>(), sp.GetRequiredService<PilotExclusions>()));
            var result = await handler.HandleAsync(new GetPilotTeamRecordsQuery(Staff, IsPlatformSeat: true));
            result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Description);
            farms = result.Value!;
        }

        farms.NotMeasuredReason.Should().BeNull();
        farms.Farms!.Select(f => f.FarmId).Should().Equal([PilotFarm],
            "the test account's farm is left out as the overview leaves it out; a farm whose owner never joined with a code is no pilot farm");
        (await CrossFarmAuditRowsAsync(Staff)).Should().Be(1, "the overview's one audited cross-farm read, naming the reader");
        (await AllCrossFarmAuditRowsAsync()).Should().Be(auditBefore + 1);
    }

    /// <summary>A made-up id of this class (never the harness's <c>G</c> range).</summary>
    private static Guid Id(string tail) => Guid.Parse($"7e14a000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    /// <summary>Every statement the scoped context sends, with the role it runs as.</summary>
    private sealed class SqlWitness : DbCommandInterceptor
    {
        private readonly ConcurrentQueue<(string Sql, string User)> _seen = new();

        public List<(string Sql, string User)> Take()
        {
            var all = new List<(string, string)>();
            while (_seen.TryDequeue(out var one))
            {
                all.Add(one);
            }

            return all;
        }

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            await NoteAsync(command, cancellationToken);
            return result;
        }

        public override async ValueTask<InterceptionResult<object>> ScalarExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<object> result, CancellationToken cancellationToken = default)
        {
            await NoteAsync(command, cancellationToken);
            return result;
        }

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            await NoteAsync(command, cancellationToken);
            return result;
        }

        public override InterceptionResult<DbDataReader> ReaderExecuting(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result)
        {
            NoteAsync(command, CancellationToken.None).GetAwaiter().GetResult();
            return result;
        }

        public override InterceptionResult<object> ScalarExecuting(
            DbCommand command, CommandEventData eventData, InterceptionResult<object> result)
        {
            NoteAsync(command, CancellationToken.None).GetAwaiter().GetResult();
            return result;
        }

        public override InterceptionResult<int> NonQueryExecuting(
            DbCommand command, CommandEventData eventData, InterceptionResult<int> result)
        {
            NoteAsync(command, CancellationToken.None).GetAwaiter().GetResult();
            return result;
        }

        private async Task NoteAsync(DbCommand command, CancellationToken ct)
        {
            await using var probe = command.Connection!.CreateCommand();
            probe.Transaction = command.Transaction;
            probe.CommandText = "SELECT current_user::text";
            var user = (string)(await probe.ExecuteScalarAsync(ct))!;
            _seen.Enqueue((command.CommandText, user));
        }
    }
}
