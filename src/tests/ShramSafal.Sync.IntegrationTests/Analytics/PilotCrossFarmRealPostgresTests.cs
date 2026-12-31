// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T12)
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Data.Common;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Infrastructure.Persistence;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// T12, the cross-farm proof of the pilot reads, on a real database as <c>agrisync_app</c> (doctrine E3 first: the connecting role
/// is neither superuser nor BYPASSRLS). Both pilot pages are read the way their routes read them (the overview, then each farm's
/// page), with a witness on the scoped context that notes, for every query, which farm's row-level security scope it ran under.
/// <list type="number">
/// <item>Every query the pilot readers send that touches a farm's own rows runs under ONE farm's scope, and every farm id it names
/// is that farm's. A farm that is not a pilot farm has its seats looked at (to tell whether it is one) and nothing else.</item>
/// <item>Every table those queries touch that carries a farm id has FORCE row-level security keyed on the farm scope, or is one of
/// the team's own records about farms (research events, Today actions, starting profiles), which have no farm's scope by design;
/// the starting profiles are read by the pilot farms' ids only (the overview: A and B, never C; each page: its own farm).</item>
/// <item>Farm A's research events, Today actions, starting profile, people, days and invitations never appear in farm B's page, and
/// the reverse; the overview's Today list names each item's own farm, and A's starting profile clears A's research check only.</item>
/// <item>Adding a starting profile checks that the farm is a pilot farm through the farm page's own one-farm read: one audited open,
/// the farm's rows only under its own scope; farm C (not a pilot farm) is refused.</item>
/// </list>
/// The 403 half of T12 (a team seat without the company numbers tick is refused on both pilot pages and nothing is read) is
/// proven through the real route pipeline in <c>ControlRoom/ControlRoomDoorSessionEndToEndTests</c>. Starting profiles (T17) are
/// added here through the route's own handler.
///
/// <para>Seeded (made-up GUIDs, fake names; counted Thursday 17 Dec 12:00 India time):</para>
/// <list type="bullet">
/// <item>A (pilot, 1 Dec): owner OA, mukadam MA (farm QR), worker S (farm QR, also on B). Records: OA's on 15 Dec, S's on 16 Dec.
/// One open personal invitation. A research event about S's record, follow-up due today, taken by a team person.</item>
/// <item>B (pilot, 1 Dec): owner OB, worker S (farm QR). Record: OB's on 14 Dec. One open personal invitation. A research event
/// with a follow-up due today, not taken.</item>
/// <item>C (not a pilot farm: no code): owner OC; a record on 15 Dec and an open invitation that no pilot read may load.</item>
/// </list>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotCrossFarmRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private const string PilotBatch = "pilot-2026-12-08";

    private static readonly Guid Admin = G("ad12");
    private static readonly Guid Staff = G("5a12");
    private static readonly Guid TeamPerson = G("9e12");
    private static readonly Guid TestAccount = G("1299");
    private static readonly DateTime Now = Ist(12, 17, 12);
    private static readonly DateOnly Today = new(2026, 12, 17);

    private static readonly Guid A = G("f12a");
    private static readonly Guid OA = G("12a1");
    private static readonly Guid MA = G("12a2");
    private static readonly Guid RA1 = G("e2a1");
    private static readonly Guid RA2 = G("e2a2");
    private static readonly Guid IA = G("e3a1");
    private static readonly Guid EA = G("e4a1");
    private static readonly Guid PA = G("e5a1");

    private static readonly Guid B = G("f12b");
    private static readonly Guid OB = G("12b1");
    private static readonly Guid RB1 = G("e2b1");
    private static readonly Guid IB = G("e3b1");
    private static readonly Guid EB = G("e4b1");

    private static readonly Guid C = G("f12c");
    private static readonly Guid OC = G("12c1");
    private static readonly Guid RC1 = G("e2c1");
    private static readonly Guid IC = G("e3c1");

    /// <summary>Worker S: a seat on A and on B; records only on A.</summary>
    private static readonly Guid S = G("1255");

    /// <summary>The team's own records about farms: they carry a farm id and, by design, no farm's scope (RlsExemptionAllowlist).</summary>
    private static readonly string[] TeamRecordsAboutFarms = ["pilot_research_events", "pilot_actions", "pilot_farm_profiles"];

    /// <summary>The farmers' answers in A's and B's starting profiles (made-up words), to look for on the other farm's page.</summary>
    private const string WordsA = "Example: A wanted the mukadam's days written down.";
    private const string WordsB = "Example: B wanted to stop paying twice.";

    private Guid _profileA;
    private Guid _profileB;

    /// <summary>The tables a farm's pilot status is decided from: read for every farm, each under its own scope.</summary>
    private static readonly string[] FarmAndSeats = ["farms", "farm_memberships"];

    private static readonly Regex SsfTable = new(@"\bssf\.""?([a-z_0-9]+)""?", RegexOptions.Compiled);

    protected override string ScratchPrefix => "ssf_t12_cross";

    protected override async Task SeedAsync(NpgsqlConnection db)
    {
        await SeedFarmAsync(db, A, "Example Farm A", OA, Account(A), Ist(12, 1, 8));
        await SeedSeatAsync(db, A, OA, "PrimaryOwner", JoinedVia.PrimaryOwnerBootstrap);
        await SeedSeatAsync(db, A, MA, "Mukadam", JoinedVia.QrScan, farmInvitation: true);
        await SeedSeatAsync(db, A, S, "Worker", JoinedVia.QrScan, farmInvitation: true);
        await SeedCodeAsync(db, OA, Ist(12, 1, 10));
        await SeedRecordAsync(db, RA1, A, OA, Ist(12, 15, 18));
        await SeedCheckAsync(db, RA1, OA, Ist(12, 15, 18));
        await SeedRecordAsync(db, RA2, A, S, Ist(12, 16, 9));
        await SeedInvitationAsync(db, IA, A, OA, Ist(12, 15, 10));

        await SeedFarmAsync(db, B, "Example Farm B", OB, Account(B), Ist(12, 1, 8));
        await SeedSeatAsync(db, B, OB, "PrimaryOwner", JoinedVia.PrimaryOwnerBootstrap);
        await SeedSeatAsync(db, B, S, "Worker", JoinedVia.QrScan, farmInvitation: true);
        await SeedCodeAsync(db, OB, Ist(12, 1, 11));
        await SeedRecordAsync(db, RB1, B, OB, Ist(12, 14, 18));
        await SeedInvitationAsync(db, IB, B, OB, Ist(12, 16, 10));

        await SeedFarmAsync(db, C, "Example Farm C", OC, Account(C), Ist(12, 1, 8));
        await SeedSeatAsync(db, C, OC, "PrimaryOwner", JoinedVia.PrimaryOwnerBootstrap);
        await SeedRecordAsync(db, RC1, C, OC, Ist(12, 15, 18));
        await SeedInvitationAsync(db, IC, C, OC, Ist(12, 15, 11));

        await ExecAsync(db, """
            INSERT INTO ssf.control_room_people
                (id, phone_e164, display_name, starting_role, is_active, added_by_user_id, added_at_utc, changed_at_utc)
            VALUES (@person, '+919800001201', 'Example: Team Person', 'field_operator', true, @staff, NOW(), NOW());
            """,
            ("person", TeamPerson), ("staff", Staff));
    }

    [SkippableFact]
    public async Task Every_pilot_read_of_a_farms_rows_runs_under_that_farms_own_scope()
    {
        await GuardAsync();
        await AddTeamRecordsAsync();
        var witness = new ScopeWitness();
        var provider = BuildProvider(new[] { TestAccount },
            configure: services => services.ConfigureDbContext<ShramSafalDbContext>(o => o.AddInterceptors(witness)));
        var forced = await FarmScopedTablesAsync();
        var withFarmId = await TablesWithFarmIdAsync();
        Output.WriteLine($"[EVIDENCE] FORCE row-level security on the farm scope: {string.Join(", ", forced.Order())}");

        // The overview: every farm's row and seats are looked at (each under its own scope) to tell which are pilot farms;
        // everything else is read for the pilot farms A and B only.
        var auditBefore = await CrossFarmAuditRowsAsync(Admin);
        var overview = await OverviewAsync(provider);
        var overviewRaw = witness.Take();
        var overviewSeen = Check("overview", overviewRaw, forced, withFarmId);
        ProfileReads("overview", overviewRaw).Should().BeEquivalentTo([A, B], "the starting profiles are read for the pilot farms only; farm C's never");
        overviewSeen.Where(s => s.Tables.Overlaps(FarmAndSeats)).Select(s => s.Scope).Distinct()
            .Should().BeEquivalentTo([A, B, C], "every farm's row and seats are read, each under that farm's own scope");
        overviewSeen.Where(s => !s.Tables.IsSubsetOf(FarmAndSeats)).Select(s => s.Scope).Distinct()
            .Should().BeEquivalentTo([A, B], "records and marks are read for the pilot farms only; farm C's never");
        overviewSeen.Should().Contain(s => s.Tables.Contains("daily_logs"), "the witness saw the records read (not a vacuous pass)");
        (await CrossFarmAuditRowsAsync(Admin)).Should().Be(auditBefore + 1, "the farm keys are the one audited cross-farm open");

        overview.Today.Items.Where(i => i.Source == PilotToday.FollowUpSource).Select(i => (i.ItemKey, i.FarmId)).Should().BeEquivalentTo(
            [(PilotToday.Key(PilotToday.FollowUpSource, EA), (Guid?)A), (PilotToday.Key(PilotToday.FollowUpSource, EB), (Guid?)B)],
            "each follow-up is listed under its own farm");
        overview.Today.Items.Single(i => i.ItemKey == PilotToday.Key(PilotToday.FollowUpSource, EA)).LatestActionId.Should().Be(PA);
        overview.Today.Items.Single(i => i.ItemKey == PilotToday.Key(PilotToday.FollowUpSource, EB)).LatestActionId
            .Should().BeNull("farm A's action never attaches to farm B's item");
        overview.Today.Items.Where(i => i.Source == PilotToday.ProfileCheckSource).Select(i => (i.ItemKey, i.FarmId)).Should().Equal(
            [(PilotToday.Key(PilotToday.ProfileCheckSource, B), (Guid?)B)], "A's starting profile clears A's research check, never B's");

        // Each farm's page: every farm-scoped query runs under that farm's scope and no other.
        foreach (var (farm, other) in new[] { (A, B), (B, A) })
        {
            var before = await CrossFarmAuditRowsAsync(Admin);
            var page = await PageAsync(provider, farm);
            page.Status.Should().Be(PilotFarmPage.Pilot);
            var raw = witness.Take();
            var seen = Check($"page {Name(farm)}", raw, forced, withFarmId);
            ProfileReads($"page {Name(farm)}", raw).Should().Equal([farm], $"page {Name(farm)} reads its own starting profile rows only");
            seen.Select(s => s.Scope).Distinct().Should().Equal([farm], $"page {Name(farm)} reads only under its own farm's scope");
            seen.Should().Contain(s => s.Tables.Contains("farm_personal_invitations"), $"page {Name(farm)}: the witness saw the invitations read");
            seen.Should().NotContain(s => s.FarmIds.Contains(other) || s.FarmIds.Contains(C));
            (await CrossFarmAuditRowsAsync(Admin)).Should().Be(before + 1, "one audited open naming this farm's key");
        }

        // T17: adding a starting profile checks the farm through the farm page's own one-farm read. Farm C is not a pilot farm: refused,
        // after one audited open, with C's rows read only under C's own scope and nothing added.
        var auditForC = await CrossFarmAuditRowsAsync(Admin);
        await using (var scope = AdminScope(provider))
        {
            var refused = await ProfileHandler(scope.ServiceProvider).HandleAsync(Profile(C, "Example: not a pilot farm."));
            refused.IsSuccess.Should().BeFalse();
            refused.Error.Code.Should().Be(ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotFarmProfileHandler.FarmNotPilot);
        }

        var checkSeen = Check("profile for C", witness.Take(), forced, withFarmId);
        checkSeen.Select(s => s.Scope).Distinct().Should().Equal([C], "the check reads farm C's rows under C's own scope only");
        (await CrossFarmAuditRowsAsync(Admin)).Should().Be(auditForC + 1, "one audited open naming farm C");
        (await ScalarAsSuperuserAsync($"SELECT count(*) FROM ssf.pilot_farm_profiles WHERE farm_id = '{C:D}'")).Should().Be(0);
    }

    [SkippableFact]
    public async Task One_farms_page_never_carries_another_farms_rows()
    {
        await GuardAsync();
        await AddTeamRecordsAsync();
        var provider = BuildProvider(new[] { TestAccount });
        await using (var scope = AdminScope(provider))
        {
            var added = await ProfileHandler(scope.ServiceProvider).HandleAsync(Profile(B, WordsB));
            added.IsSuccess.Should().BeTrue(added.IsSuccess ? string.Empty : added.Error.Description);
            _profileB = added.Value!.ProfileId;
        }

        var a = await PageAsync(provider, A);
        var b = await PageAsync(provider, B);
        var jsonA = JsonSerializer.Serialize(a);
        var jsonB = JsonSerializer.Serialize(b);
        Output.WriteLine($"[EVIDENCE] page A: {jsonA.Length} chars; page B: {jsonB.Length} chars");

        foreach (var (id, what) in new[]
                 {
                     (A, "farm A"), (OA, "A's owner"), (MA, "A's mukadam"), (RA1, "A's record"), (RA2, "S's record on A"),
                     (IA, "A's invitation"), (EA, "A's research event"), (PA, "A's Today action"), (_profileA, "A's starting profile"),
                     (C, "farm C"), (OC, "C's owner"), (RC1, "C's record"), (IC, "C's invitation"),
                 })
        {
            jsonB.Should().NotContain(id.ToString("D"), $"{what} never appears on farm B's page");
        }

        jsonB.Should().NotContain(WordsA, "farm A's starting profile answers never appear on farm B's page");
        jsonA.Should().NotContain(WordsB, "farm B's starting profile answers never appear on farm A's page");
        jsonA.Should().NotContain(_profileB.ToString("D"), "B's starting profile never appears on farm A's page");

        foreach (var (id, what) in new[]
                 {
                     (B, "farm B"), (OB, "B's owner"), (RB1, "B's record"), (IB, "B's invitation"), (EB, "B's research event"),
                     (C, "farm C"), (RC1, "C's record"), (IC, "C's invitation"),
                 })
        {
            jsonA.Should().NotContain(id.ToString("D"), $"{what} never appears on farm A's page");
        }

        // People: S is on both farms but recorded only on A; each farm's open invitation is its own.
        People(b, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 2));
        People(b, PilotCollaboration.TakingPart).Should().Be(PilotLine.Counted("takingPart", 1, 2),
            "S's record on farm A is not taking part on farm B");
        People(b, PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 1));
        People(b, PilotCollaboration.Invited).Should().Be(PilotLine.Counted("invited", 2), "S by the farm's QR, and B's open invitation");
        People(b, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 1));
        People(a, PilotCollaboration.TakingPart).Should().Be(PilotLine.Counted("takingPart", 2, 3));
        People(a, PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 1));
        People(a, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 2));

        // Days: each strip marks only its own farm's days.
        Recorded(a).Should().Equal(new DateOnly(2026, 12, 15), new DateOnly(2026, 12, 16));
        Recorded(b).Should().Equal(new DateOnly(2026, 12, 14));

        // Research events and the next action are the farm's own.
        a.Events!.Items.Select(e => e.Event.EventId).Should().Equal(EA);
        b.Events!.Items.Select(e => e.Event.EventId).Should().Equal(EB);
        a.NextAction!.Item!.FarmId.Should().Be(A);
        b.NextAction!.Item!.FarmId.Should().Be(B);
        b.NextAction.Item.LatestActionId.Should().NotBe(PA, "farm A's Today action never shows as farm B's next step");
        if (a.NextAction.Item.Source == PilotToday.FollowUpSource)
        {
            a.NextAction.Item.ItemKey.Should().Be(PilotToday.Key(PilotToday.FollowUpSource, EA));
            a.NextAction.Item.LatestActionId.Should().Be(PA);
            a.NextAction.Item.OwnerPersonId.Should().Be(TeamPerson);
        }

        if (b.NextAction.Item.Source == PilotToday.FollowUpSource)
        {
            b.NextAction.Item.ItemKey.Should().Be(PilotToday.Key(PilotToday.FollowUpSource, EB));
        }
    }

    // ── the witness ─────────────────────────────────────────────────────────

    /// <summary>One query the scoped context sent: the ssf tables it names, the farm scope it ran under, the farm ids it names.</summary>
    private sealed record Seen(string Sql, string User, Guid? Scope, IReadOnlySet<string> Tables, IReadOnlySet<Guid> FarmIds);

    /// <summary>
    /// Every query on the scoped context, with the farm scope it ran under: just before the query leaves, the same connection (in
    /// the same transaction) is asked for <c>current_user</c> and <c>agrisync.farm_id</c>.
    /// </summary>
    private sealed class ScopeWitness : DbCommandInterceptor
    {
        private readonly ConcurrentQueue<(string Sql, string User, string Scope, Guid[] Guids)> _seen = new();

        public List<(string Sql, string User, string Scope, Guid[] Guids)> Take()
        {
            var all = new List<(string, string, string, Guid[])>();
            while (_seen.TryDequeue(out var one))
            {
                all.Add(one);
            }

            return all;
        }

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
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

        private async Task NoteAsync(DbCommand command, CancellationToken ct)
        {
            await using var probe = command.Connection!.CreateCommand();
            probe.Transaction = command.Transaction;
            probe.CommandText = "SELECT current_user::text, coalesce(current_setting('agrisync.farm_id', true), '')";
            await using var r = await probe.ExecuteReaderAsync(ct);
            await r.ReadAsync(ct);
            var guids = command.Parameters.Cast<DbParameter>()
                .SelectMany(p => p.Value switch
                {
                    Guid g => [g],
                    IEnumerable<Guid> many => many,
                    _ => Array.Empty<Guid>(),
                })
                .ToArray();
            _seen.Enqueue((command.CommandText, r.GetString(0), r.GetString(1), guids));
        }
    }

    /// <summary>
    /// The witness's rules for one read: the role is the app role; a query naming a table with a farm id runs under one farm's
    /// scope unless every such table is the team's own record about farms; such a table is FORCE row-level security on the farm
    /// scope; and every farm id the query names is the farm it runs under.
    /// </summary>
    private List<Seen> Check(
        string label, List<(string Sql, string User, string Scope, Guid[] Guids)> raw, IReadOnlySet<string> forced,
        IReadOnlySet<string> withFarmId)
    {
        var farms = new HashSet<Guid> { A, B, C };
        var scoped = new List<Seen>();
        foreach (var (sql, user, scope, guids) in raw)
        {
            user.Should().Be(IntegrationPostgres.AppRoleUser, $"{label}: every pilot query on the scoped context runs as the app role");
            var tables = SsfTable.Matches(sql).Select(m => m.Groups[1].Value).ToHashSet();
            // A farm's own rows: a table with a farm id, or one whose row security keys on the farm scope (a record's lines, marks).
            var farmTables = tables.Where(t => withFarmId.Contains(t) || forced.Contains(t)).Except(TeamRecordsAboutFarms).ToHashSet();
            if (farmTables.Count == 0)
            {
                continue;
            }

            foreach (var table in farmTables)
            {
                forced.Should().Contain(table, $"{label}: ssf.{table} carries a farm id, so it must have FORCE row-level security on the farm scope");
            }

            Guid.TryParse(scope, out var farm).Should().BeTrue($"{label}: a query on {string.Join(", ", farmTables)} ran with no farm scope: {sql}");
            farms.Should().Contain(farm, label);
            var named = guids.Where(farms.Contains).ToHashSet();
            named.Should().OnlyContain(g => g == farm, $"{label}: a query under farm {Name(farm)}'s scope names only that farm: {sql}");
            scoped.Add(new Seen(sql, user, farm, farmTables, named));
        }

        Output.WriteLine($"[EVIDENCE] {label}: {raw.Count} queries, {scoped.Count} on farm rows, scopes "
            + string.Join(" ", scoped.GroupBy(s => s.Scope).Select(g => $"{Name(g.Key!.Value)}={g.Count()}")));
        scoped.Should().NotBeEmpty($"{label}: the witness saw the farm reads (not a vacuous pass)");
        return scoped;
    }

    private async Task<IReadOnlySet<string>> FarmScopedTablesAsync()
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = """
            SELECT c.relname
            FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'ssf' AND c.relkind IN ('r', 'p') AND c.relrowsecurity AND c.relforcerowsecurity
              AND EXISTS (SELECT 1 FROM pg_policy p
                          WHERE p.polrelid = c.oid AND pg_get_expr(p.polqual, p.polrelid) LIKE '%agrisync.farm_id%');
            """;
        var names = new HashSet<string>(StringComparer.Ordinal);
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
        {
            names.Add(r.GetString(0));
        }

        return names;
    }

    private async Task<IReadOnlySet<string>> TablesWithFarmIdAsync()
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = """
            SELECT DISTINCT table_name FROM information_schema.columns WHERE table_schema = 'ssf' AND column_name = 'farm_id';
            """;
        var names = new HashSet<string>(StringComparer.Ordinal);
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
        {
            names.Add(r.GetString(0));
        }

        names.Add("farms");
        return names;
    }

    // ── the two pages ───────────────────────────────────────────────────────

    private async Task<PilotOverviewDto> OverviewAsync(ServiceProvider provider)
    {
        await using var scope = AdminScope(provider);
        var sp = scope.ServiceProvider;
        var handler = new GetPilotOverviewHandler(
            sp.GetRequiredService<IPilotRowsReader>(),
            sp.GetRequiredService<PilotExclusions>(),
            sp.GetRequiredService<IPilotEventStoreReader>(),
            sp.GetRequiredService<IPilotWorkRowsReader>(),
            sp.GetRequiredService<IPilotAlertRowsReader>(),
            sp.GetRequiredService<IPilotRefusedUploadsReader>(),
            sp.GetRequiredService<IPilotResearchEventStore>(),
            sp.GetRequiredService<IPilotActionStore>(),
            sp.GetRequiredService<IControlRoomStore>(),
            NoControlRoomAccounts.Instance,
            sp.GetRequiredService<IPilotMonthlyCostStore>(),
            sp.GetRequiredService<IPilotPlotsReader>(),
            sp.GetRequiredService<IPilotFarmProfileStore>(),
            sp.GetRequiredService<IPilotVoiceCheckStore>(),
            sp.GetRequiredService<IPilotChangeStore>(),
            new FixedClock(Now),
            sp.GetRequiredService<ILogger<GetPilotOverviewHandler>>());

        var result = await handler.HandleAsync(new GetPilotOverviewQuery(Admin, IsPlatformSeat: true));

        result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Description);
        return result.Value!;
    }

    private static async Task<PilotFarmDto> PageAsync(ServiceProvider provider, Guid farmId)
    {
        await using var scope = AdminScope(provider);
        var sp = scope.ServiceProvider;
        var handler = new GetPilotFarmHandler(
            sp.GetRequiredService<IPilotRowsReader>(),
            sp.GetRequiredService<PilotExclusions>(),
            sp.GetRequiredService<IPilotEventStoreReader>(),
            sp.GetRequiredService<IPilotWorkRowsReader>(),
            sp.GetRequiredService<IPilotInvitationsReader>(),
            sp.GetRequiredService<IPilotAlertRowsReader>(),
            sp.GetRequiredService<IPilotRefusedUploadsReader>(),
            sp.GetRequiredService<IPilotResearchEventStore>(),
            sp.GetRequiredService<IPilotActionStore>(),
            sp.GetRequiredService<IControlRoomStore>(),
            NoControlRoomAccounts.Instance,
            sp.GetRequiredService<IPilotFarmProfileStore>(),
            new FixedClock(Now),
            sp.GetRequiredService<ILogger<GetPilotFarmHandler>>());

        var result = await handler.HandleAsync(new GetPilotFarmQuery(Admin, IsPlatformSeat: true, farmId));

        result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Description);
        return result.Value!;
    }

    /// <summary>
    /// The team's records, through their own stores as their routes write them: a research event on each pilot farm with a
    /// follow-up due today (A's about S's record), and a team person taking farm A's follow-up.
    /// </summary>
    private async Task AddTeamRecordsAsync()
    {
        var provider = BuildProvider(new[] { TestAccount });
        await using var scope = AdminScope(provider);
        var events = scope.ServiceProvider.GetRequiredService<IPilotResearchEventStore>();
        foreach (var (id, farm, record) in new[] { (EA, A, (Guid?)RA2), (EB, B, null) })
        {
            var draft = new PilotResearchEventDraft(farm, new DateOnly(2026, 12, 16), PilotEventKind.Call, null, PilotAppPart.VoiceDiary,
                null, PilotEventReason.NotEstablished, PilotOutcome.ObservationOnly, PilotHelped.NotSeen, "Example: made-up call.",
                "Example: call again.")
            {
                RecordId = record,
                FollowUpDue = Today,
            };
            (await events.TryAddAsync(PilotResearchEvent.Record(id, draft, Ist(12, 16, 21), Staff, null), default)).Should().BeTrue();
        }

        var actions = scope.ServiceProvider.GetRequiredService<IPilotActionStore>();
        var take = PilotAction.Record(PA,
            new PilotActionDraft(PilotToday.Key(PilotToday.FollowUpSource, EA), A, TeamPerson, Today, PilotActionStatus.Open, null),
            Ist(12, 17, 9), Staff, null);
        (await actions.TryAddAsync(take, default)).Should().BeTrue();

        // T17: farm A's starting profile, through the route's own handler (its one audited one-farm check that A is a pilot farm).
        var added = await ProfileHandler(scope.ServiceProvider).HandleAsync(Profile(A, WordsA));
        added.IsSuccess.Should().BeTrue(added.IsSuccess ? string.Empty : added.Error.Description);
        _profileA = added.Value!.ProfileId;
    }

    private static ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotFarmProfileHandler ProfileHandler(IServiceProvider sp) => new(
        sp.GetRequiredService<IPilotFarmProfileStore>(),
        sp.GetRequiredService<IPilotRowsReader>(),
        sp.GetRequiredService<PilotExclusions>(),
        new FixedClock(Ist(12, 17, 10)));

    private static ShramSafal.Application.UseCases.Admin.PilotTeamRecords.AddPilotFarmProfileCommand Profile(Guid farm, string words) =>
        new(Admin, farm, new DateOnly(2026, 12, 16), true,
            PilotFarmProfileAnswers.None with { MainCropAndStage = "Example: grapes", WhyTheyTriedIt = words }, null);

    /// <summary>The farm ids every read of <c>ssf.pilot_farm_profiles</c> named (A, B or C), from the witness's raw queries.</summary>
    private static List<Guid> ProfileReads(string label, List<(string Sql, string User, string Scope, Guid[] Guids)> raw)
    {
        var reads = raw.Where(q => q.Sql.Contains("pilot_farm_profiles", StringComparison.Ordinal)).ToList();
        reads.Should().NotBeEmpty($"{label}: the witness saw the starting profiles read (not a vacuous pass)");
        var farms = new HashSet<Guid> { A, B, C };
        return reads.SelectMany(q => q.Guids.Where(farms.Contains)).Distinct().Order().ToList();
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private static PilotLine People(PilotFarmDto page, string key) => page.People!.Lines.Single(l => l.Key == key);

    private static List<DateOnly> Recorded(PilotFarmDto page) =>
        page.Days!.Strip.Where(c => c.Kind is not (PilotFarmDays.NoEntry or PilotFarmDays.NotYet)).Select(c => c.Day).ToList();

    private static string Name(Guid farm) => farm == A ? "A" : farm == B ? "B" : farm == C ? "C" : farm.ToString("D");

    private static Guid Account(Guid farm) => G("acc" + farm.ToString("N")[^4..]);

    private static Task SeedCodeAsync(NpgsqlConnection db, Guid user, DateTime redeemedAtUtc) =>
        ExecAsync(db, """
            INSERT INTO public.pilot_codes (id, code_hash, batch_label, created_at_utc, status, redeemed_by_user_id, redeemed_at_utc)
            VALUES (@id, @hash, @batch, @created, 1, @user, @redeemed);
            """,
            ("id", Guid.NewGuid()), ("hash", Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N")), ("batch", PilotBatch),
            ("created", Ist(11, 30, 8)), ("user", user), ("redeemed", redeemedAtUtc));

    private static Task SeedSeatAsync(
        NpgsqlConnection db, Guid farmId, Guid userId, string role, JoinedVia joined, bool farmInvitation = false) =>
        ExecAsync(db, """
            INSERT INTO ssf.farm_memberships
                ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status, joined_via, invitation_id)
            VALUES (@id, @farm, @user, @role, NOW(), NOW(), @account, 3, @joined, @invitation);
            """,
            ("id", Guid.NewGuid()), ("farm", farmId), ("user", userId), ("role", role), ("account", Account(farmId)),
            ("joined", (int)joined), ("invitation", farmInvitation ? Guid.NewGuid() : null));

    private static async Task SeedRecordAsync(NpgsqlConnection db, Guid id, Guid farmId, Guid operatorUserId, DateTime createdAtUtc)
    {
        var plotId = Guid.NewGuid();
        await ExecAsync(db, """
            INSERT INTO ssf.daily_logs ("Id", farm_id, plot_id, crop_cycle_id, plot_ids, scope,
                                        operator_user_id, log_date, created_at_utc,
                                        source, model_version, prompt_version, content_version)
            VALUES (@id, @fid, @plot, @cycle, ARRAY[@plot], 'Plot',
                    @op, @date, @created,
                    'manual', 'unknown', 'unknown', 1);
            """,
            ("id", id), ("fid", farmId), ("plot", plotId), ("cycle", Guid.NewGuid()),
            ("op", operatorUserId), ("date", DateOnly.FromDateTime(createdAtUtc + IstOffset)), ("created", createdAtUtc));
        await ExecAsync(db, """
            INSERT INTO ssf.log_tasks ("Id", daily_log_id, activity_type, occurred_at_utc)
            VALUES (@id, @log, 'pruning', NOW());
            """,
            ("id", Guid.NewGuid()), ("log", id));
    }

    private static Task SeedCheckAsync(NpgsqlConnection db, Guid logId, Guid by, DateTime occurredAtUtc) =>
        ExecAsync(db, """
            INSERT INTO ssf.verification_events ("Id", daily_log_id, status, reason, verified_by_user_id, occurred_at_utc)
            VALUES (@id, @log, @status, @reason, @by, @at);
            """,
            ("id", Guid.NewGuid()), ("log", logId), ("status", VerificationStatus.Confirmed.ToString()),
            ("reason", DailyLog.SelfAttestationReason), ("by", by), ("at", occurredAtUtc));

    /// <summary>One open personal invitation (made-up name and phone; seven days to answer).</summary>
    private static Task SeedInvitationAsync(NpgsqlConnection db, Guid id, Guid farmId, Guid owner, DateTime createdAtUtc) =>
        ExecAsync(db, """
            INSERT INTO ssf.farm_personal_invitations
                (id, farm_id, farm_name, invited_by_user_id, label, person_name, invited_phone_e164, plot_scope, authorities, code,
                 created_at_utc, expires_at_utc, status, waits_for_owner, worker_linked, scope_plot_ids, scope_plot_names)
            VALUES (@id, @farm, 'Example Farm', @owner, 'Worker', 'Example Person', @phone, 'OwnWork', '[]'::jsonb, @code,
                    @created, @expires, 'Waiting', false, false, '{}', '{}');
            """,
            ("id", id), ("farm", farmId), ("owner", owner), ("phone", "+91900001" + Digits(id, 4)), ("code", "1200" + Digits(id, 4)),
            ("created", createdAtUtc), ("expires", createdAtUtc.Add(PersonalInvitation.Lifetime)));

    /// <summary>The last <paramref name="n"/> hex digits of an id as decimal digits (a made-up, unique-enough number).</summary>
    private static string Digits(Guid id, int n) =>
        new(id.ToString("N")[^n..].Select(ch => char.IsDigit(ch) ? ch : (char)('0' + ((ch - 'a' + 1) % 10))).ToArray());

    private sealed class FixedClock(DateTime now) : IClock
    {
        public DateTime UtcNow => now;
    }
}
