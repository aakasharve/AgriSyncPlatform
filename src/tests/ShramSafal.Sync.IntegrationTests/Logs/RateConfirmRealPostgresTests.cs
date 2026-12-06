// spec: plr-d10 test app register S5 slice 4 (founder D-206: "an estimate is only shown; money counts only after a person with owner
// authority confirms it; saving is never blocked; every owner edit stays visible").
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Api;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Sync.PullSyncChanges;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Logs;

/// <summary>
/// <b>The owner confirms a rate-list estimate (S5, D-206)</b> on the real <c>/sync/push</c> → Postgres → <c>/sync/pull</c> path, as
/// the non-superuser <c>agrisync_app</c> role (E3: each fact first proves the role is neither superuser nor BYPASSRLS). A confirm is a
/// <c>revise_log_content</c> that only ADDS an <c>activityExpenses</c> line carrying a <c>rateConfirmed</c> mark.
///
/// <list type="bullet">
///   <item>A — a money reviewer who neither made the record nor may edit it (a मुकादम without हजेरी, holding ReviewMoney) confirms:
///   exactly ONE money entry, under the line's derived id, stamped manual, flagged for review, with its audit row; his machine row is
///   untouched; a replay (fresh request id, the same document) makes no second entry;</item>
///   <item>B — the record's maker WITHOUT ReviewMoney sending a marked line is refused whole with <c>ShramSafal.RateConfirm.Conflict</c>
///   and nothing is saved;</item>
///   <item>C — the owner who SPOKE the record, after 24 hours: his other change is still refused (<c>LogEditWindow.Conflict</c>), a
///   confirm together with another change is refused, and the confirm alone is accepted;</item>
///   <item>D — a rate line of another farm, and a version the list does not hold, are refused with
///   <c>ShramSafal.RateConfirmMark.InvalidCommand</c>, nothing saved;</item>
///   <item>E — a seat without see money pulls the record WITHOUT the mark (and without its amounts); the owner pulls it with them;</item>
///   <item>F — with the farm's money switch off the revision lands and the money does not (<c>notAllowed</c>);</item>
///   <item>G — "nothing wider": the reviewer's confirm together with another change is refused as before (<c>ShramSafal.Forbidden</c>).</item>
///   <item>Review fix round: H the maker never receives the mark, his change/removal of the marked line is refused, his other edit
///   keeps it; I the same work confirmed twice; J ReviewMoney without see wages; K pulls without the mark; L extra keys on a new line;
///   M a chosen-plots reviewer not covering the record; N another farm's log; O a labour row of another log; P labour happy path and
///   its day-wage hiding; Q per-acre happy path; R estimate mismatch; S a version not in effect / a retired line.</item>
/// </list>
///
/// <para>Each fact builds its OWN scratch database (full migration chain) and drops it on dispose. Fail-loud: no reachable Postgres is a
/// FAILURE. NOT RUN by the S5 server builder: written for the CTO's database gate.</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class RateConfirmRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output) : IAsyncLifetime
{
    private const string AppRoleUser = TestRoleCredentials.AppRoleUser;
    private static string AppRolePassword => TestRoleCredentials.AppRolePassword;

    private const string NotAllowedCode = "ShramSafal.RateConfirm.Conflict";
    private const string OrphanCode = "ShramSafal.RateConfirmOrphan.Conflict";
    private const string InvalidMarkCode = "ShramSafal.RateConfirmMark.InvalidCommand";
    private const string WindowClosed = "ShramSafal.LogEditWindow.Conflict";
    private const string Forbidden = "ShramSafal.Forbidden";
    private const string PlotScopeForbidden = "ShramSafal.PlotScope.Forbidden";
    private const string DailyLogNotFoundCode = "ShramSafal.DailyLogNotFound";

    private static readonly Guid FarmA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a1");
    private static readonly Guid OwnerA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a2");
    private static readonly Guid AccountA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a3");
    private static readonly Guid PlotA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a4");
    private static readonly Guid CycleA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a5");

    /// <summary>The speaker: a मुकादम with हजेरी, recording his own talks. Holds no ReviewMoney, no see money.</summary>
    private static readonly Guid SpeakerA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a6");

    /// <summary>A मुकादम WITHOUT हजेरी (so rule 3 refuses him any edit) who holds see money, see wages and ReviewMoney.</summary>
    private static readonly Guid ReviewerA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a7");

    /// <summary>Review fix round (m8): a मुकादम holding see money and ReviewMoney but NOT see wages (reads no Work rate).</summary>
    private static readonly Guid ReviewerNoWagesA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a8");

    /// <summary>A मुकादम on CHOSEN plots ({Plot A2} only) holding see money, see wages and ReviewMoney: does not cover Plot A.</summary>
    private static readonly Guid ChosenReviewerA = Guid.Parse("b5c50000-0000-4000-8000-0000000000a9");

    /// <summary>A मुकादम on CHOSEN plots ({Plot A}) holding see money, see wages and ReviewMoney: covers the record, day wages ruled out (D-70).</summary>
    private static readonly Guid ChosenSeerA = Guid.Parse("b5c50000-0000-4000-8000-0000000000aa");

    private static readonly Guid PlotA2 = Guid.Parse("b5c50000-0000-4000-8000-0000000000ab");

    private static readonly Guid FarmB = Guid.Parse("b5c50000-0000-4000-8000-0000000000b1");
    private static readonly Guid OwnerB = Guid.Parse("b5c50000-0000-4000-8000-0000000000b2");
    private static readonly Guid AccountB = Guid.Parse("b5c50000-0000-4000-8000-0000000000b3");
    private static readonly Guid PlotB = Guid.Parse("b5c50000-0000-4000-8000-0000000000b4");
    private static readonly Guid CycleB = Guid.Parse("b5c50000-0000-4000-8000-0000000000b5");

    private static readonly Guid TractorRate = Guid.Parse("b5c50000-0000-4000-8000-0000000000c1");
    private static readonly Guid FarmBRate = Guid.Parse("b5c50000-0000-4000-8000-0000000000c2");
    private static readonly Guid DayRate = Guid.Parse("b5c50000-0000-4000-8000-0000000000c3");
    private static readonly Guid SprayAcreRate = Guid.Parse("b5c50000-0000-4000-8000-0000000000c4");

    private const decimal RatePerHour = 913.57m; // chosen so it cannot occur by accident in a JSON body
    private const decimal Confirmed = 1827.14m; // 2 h x 913.57
    private const string ConfirmLine = "e-rate-m-1";

    private const decimal RatePerDay = 351.27m; // a labour day rate
    private const decimal LabourConfirmed = 2810.16m; // 8 people x 1 day x 351.27
    private const string LabourLine = "e-rate-crew";
    private const decimal RatePerAcre = 1234.56m;

    private static readonly string LogDay = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-1).ToString("yyyy-MM-dd");
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private string _adminConn = string.Empty;
    private string _superuserConn = string.Empty;
    private string _appConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private ServiceProvider? _rootProvider;

    private SwitchablePolicy Policy { get; } = new();

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();

        _scratchDbName = $"ssf_s5_confirm_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(_adminConn))
        {
            await admin.OpenAsync();
            await ExecAsync(admin, $"CREATE DATABASE \"{_scratchDbName}\"");
        }

        _superuserConn = new NpgsqlConnectionStringBuilder(_adminConn) { Database = _scratchDbName }.ConnectionString;
        _appConn = new NpgsqlConnectionStringBuilder(_superuserConn)
        {
            Username = AppRoleUser,
            Password = AppRolePassword,
        }.ConnectionString;

        await IntegrationMigrationChain.ApplyAsync(_superuserConn);

        await using (var raw = new NpgsqlConnection(_superuserConn))
        {
            await raw.OpenAsync();
            await ExecAsync(raw, $"""
                GRANT USAGE ON SCHEMA public, analytics TO {AppRoleUser};
                GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, analytics TO {AppRoleUser};
                GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public, analytics TO {AppRoleUser};
                """);
            await ExecAsync(raw, """
                INSERT INTO ssf.farms ("Id", name, owner_user_id, owner_account_id, created_at_utc, modified_at_utc, weather_radius_km, geo_validation_status)
                VALUES (@farmA, 'S5 Farm A', @ownerA, @accountA, NOW(), NOW(), 3.0, 'Unchecked'),
                       (@farmB, 'S5 Farm B', @ownerB, @accountB, NOW(), NOW(), 3.0, 'Unchecked');
                INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status)
                VALUES (gen_random_uuid(), @farmA, @ownerA, 'PrimaryOwner', NOW(), NOW(), @accountA, 3),
                       (gen_random_uuid(), @farmA, @reviewerA, 'Mukadam', NOW(), NOW(), @accountA, 3),
                       (gen_random_uuid(), @farmA, @noWagesA, 'Mukadam', NOW(), NOW(), @accountA, 3),
                       (gen_random_uuid(), @farmA, @chosenReviewerA, 'Mukadam', NOW(), NOW(), @accountA, 3),
                       (gen_random_uuid(), @farmA, @chosenSeerA, 'Mukadam', NOW(), NOW(), @accountA, 3),
                       (gen_random_uuid(), @farmB, @ownerB, 'PrimaryOwner', NOW(), NOW(), @accountB, 3);
                INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status, can_manage_labour_records)
                VALUES (gen_random_uuid(), @farmA, @speakerA, 'Mukadam', NOW(), NOW(), @accountA, 3, TRUE);
                INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
                VALUES (@plotA, @farmA, 'Plot A', 1.0, NOW(), NOW()),
                       (@plotA2, @farmA, 'Plot A2', 1.0, NOW(), NOW()),
                       (@plotB, @farmB, 'Plot B', 1.0, NOW(), NOW());
                INSERT INTO ssf.crop_cycles ("Id", farm_id, plot_id, crop_name, stage, start_date, created_at_utc, modified_at_utc)
                VALUES (@cycleA, @farmA, @plotA, 'Grapes', 'Vegetative', DATE '2026-01-01', NOW(), NOW()),
                       (@cycleB, @farmB, @plotB, 'Grapes', 'Vegetative', DATE '2026-01-01', NOW(), NOW());
                """,
                ("farmA", FarmA), ("ownerA", OwnerA), ("accountA", AccountA), ("speakerA", SpeakerA), ("reviewerA", ReviewerA),
                ("noWagesA", ReviewerNoWagesA), ("chosenReviewerA", ChosenReviewerA), ("chosenSeerA", ChosenSeerA), ("plotA2", PlotA2),
                ("plotA", PlotA), ("cycleA", CycleA), ("farmB", FarmB), ("ownerB", OwnerB), ("accountB", AccountB), ("plotB", PlotB),
                ("cycleB", CycleB));

            // lane 2b (P11) - the seats as they stand on an UPGRADED farm.
            await UpgradedSeats.CarryAsync(raw, FarmA);
        }

        // The reviewer's authorities, set as the owner's permission card sets them.
        await using (var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseNpgsql(_superuserConn, npgsql => npgsql.MigrationsHistoryTable("__ef_migrations", "ssf")).Options))
        {
            async Task<FarmMembership> SeatAsync(Guid user) =>
                await db.FarmMemberships.SingleAsync(m => m.FarmId == new FarmId(FarmA) && m.UserId == new UserId(user));
            static Dictionary<FarmAuthority, DateTime?> Holding(params FarmAuthority[] authorities) =>
                authorities.ToDictionary(a => a, _ => (DateTime?)null);

            (await SeatAsync(ReviewerA)).SetAuthorities(
                Holding(FarmAuthority.SeeMoney, FarmAuthority.SeeWages, FarmAuthority.ReviewMoney), DateTime.UtcNow);
            (await SeatAsync(ReviewerNoWagesA)).SetAuthorities(
                Holding(FarmAuthority.SeeMoney, FarmAuthority.ReviewMoney), DateTime.UtcNow);
            var chosenReviewer = await SeatAsync(ChosenReviewerA);
            chosenReviewer.SetAuthorities(
                Holding(FarmAuthority.SeeMoney, FarmAuthority.SeeWages, FarmAuthority.ReviewMoney), DateTime.UtcNow);
            chosenReviewer.SetPlotScope(MembershipPlotScope.ChosenPlots, new[] { PlotA2 }, DateTime.UtcNow);
            var chosenSeer = await SeatAsync(ChosenSeerA);
            // ReviewMoney too (fact M2): so the rate rule (SeesRateMarks) is the ONLY one that refuses his confirm.
            chosenSeer.SetAuthorities(Holding(FarmAuthority.SeeMoney, FarmAuthority.SeeWages, FarmAuthority.ReviewMoney), DateTime.UtcNow);
            chosenSeer.SetPlotScope(MembershipPlotScope.ChosenPlots, new[] { PlotA }, DateTime.UtcNow);
            await db.SaveChangesAsync();
        }

        var services = new ServiceCollection();
        services.AddLogging();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ShramSafalDb"] = _appConn,
                ["ConnectionStrings:UserDb"] = _appConn,
                ["ConnectionStrings:ShramSafalDb_Migration"] = _superuserConn,
            }!)
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddShramSafalApi(config);
        services.AddScoped<IIdGenerator, GuidIdGenerator>();
        services.AddScoped<IClock, SystemClock>();
        services.AddSingleton<IEntitlementPolicy>(Policy);
        services.AddSingleton<IAnalyticsWriter, NoopAnalyticsWriter>();

        _rootProvider = services.BuildServiceProvider();
    }

    public async Task DisposeAsync()
    {
        if (_rootProvider is not null)
        {
            await _rootProvider.DisposeAsync();
        }

        if (string.IsNullOrEmpty(_scratchDbName) || string.IsNullOrEmpty(_adminConn))
        {
            return;
        }

        try
        {
            await using var admin = new NpgsqlConnection(_adminConn);
            await admin.OpenAsync();
            await ExecAsync(admin,
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = @db AND pid <> pg_backend_pid()",
                ("db", _scratchDbName));
            await ExecAsync(admin, $"DROP DATABASE IF EXISTS \"{_scratchDbName}\"");
        }
        catch (Exception ex)
        {
            output.WriteLine($"[TEARDOWN] scratch database {_scratchDbName} was not dropped: {ex.GetType().Name}");
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // A. A money reviewer confirms: one manual money entry; a replay makes none more.
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_a_money_reviewer_confirms_and_exactly_one_manual_money_entry_is_made_and_a_replay_makes_none()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-a-create");
        var moneyId = MoneyEntryIdentity.ForRecordLine(logId, MoneyEntryIdentity.ActivityExpense, ConfirmLine);

        var confirm = await PushAsync(ReviewerA, "revise_log_content", "req-s5-a-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId)));
        output.WriteLine($"[EVIDENCE] reviewer's confirm -> {confirm.Status} {confirm.ErrorCode}");
        confirm.Status.Should().Be("applied", "{0}: {1}", confirm.ErrorCode, confirm.ErrorMessage);
        NotFollowed(confirm).Should().BeEmpty();

        var money = await ReadMoneyAsync(moneyId);
        money.Amount.Should().Be(Confirmed);
        money.Source.Should().Be("manual", "a confirmed estimate is a person's manual statement; no new provenance value");
        money.Flagged.Should().BeTrue("money an edit makes is flagged exactly as a first save of it would be");
        money.CreatedBy.Should().Be(ReviewerA);
        money.Category.Should().Be("machinery_rent");
        (await CountAsync("SELECT COUNT(*) FROM ssf.audit_events WHERE entity_id = @id AND action = 'Created'", moneyId)).Should().Be(1);
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmA)).Should().Be(1, "exactly one money entry");

        // What he SAID is untouched: the machine row states no rent, no fuel.
        var stored = await StoredDocumentAsync(logId);
        var machine = stored["machinery"]![0]!.AsObject();
        machine.ContainsKey("rentalCost").Should().BeFalse();
        machine.ContainsKey("fuelCost").Should().BeFalse();
        stored["activityExpenses"]!.AsArray().Should().ContainSingle(l => (string)l!["id"]! == ConfirmLine);

        // A replay of the same confirm (another request id, the same document, the old base): no second money entry, no new version.
        var version = await ScalarIntAsync("SELECT content_version FROM ssf.daily_logs WHERE \"Id\" = @id", logId);
        var replay = await PushAsync(ReviewerA, "revise_log_content", "req-s5-a-replay", RevisePayload(logId, 1, stored));
        output.WriteLine($"[EVIDENCE] replay -> {replay.Status} {replay.ErrorCode}");
        replay.Status.Should().Be("applied", "{0}: {1}", replay.ErrorCode, replay.ErrorMessage);
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmA)).Should().Be(1, "a replay makes no second entry");
        (await ScalarIntAsync("SELECT content_version FROM ssf.daily_logs WHERE \"Id\" = @id", logId)).Should().Be(version);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // B. The record's maker without ReviewMoney: refused whole, nothing saved.
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task B_the_records_maker_without_ReviewMoney_is_refused_whole_and_nothing_is_saved()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-b-create");
        var before = await SnapshotAsync(logId);

        var refused = await PushAsync(SpeakerA, "revise_log_content", "req-s5-b-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId)));
        output.WriteLine($"[EVIDENCE] maker's confirm without ReviewMoney -> {refused.Status} {refused.ErrorCode} | {refused.ErrorMessage}");
        refused.Status.Should().Be("failed");
        refused.ErrorCode.Should().Be(NotAllowedCode);

        (await SnapshotAsync(logId)).Should().Be(before, "refused whole: no version, no content row, no money, no audit row");
    }

    // ─────────────────────────────────────────────────────────────────────────
    // C. The owner who spoke the record, after 24 hours.
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task C_after_24_hours_the_owner_speakers_confirm_is_accepted_and_his_other_change_alone_or_with_it_is_refused()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(OwnerA, "req-s5-c-create");
        await StoredHoursAgoAsync(logId, 25);
        var before = await SnapshotAsync(logId);

        // His other change after 24 h: still refused.
        var other = await StoredDocumentAsync(logId);
        other["machinery"]![0]!["hoursUsed"] = 3;
        var otherAlone = await PushAsync(OwnerA, "revise_log_content", "req-s5-c-other", RevisePayload(logId, 1, other));
        otherAlone.ErrorCode.Should().Be(WindowClosed);

        // A confirm together with another change: refused as that change is.
        var both = await WithConfirmAsync(logId);
        both["machinery"]![0]!["hoursUsed"] = 3;
        var together = await PushAsync(OwnerA, "revise_log_content", "req-s5-c-both", RevisePayload(logId, 1, both));
        together.ErrorCode.Should().Be(WindowClosed);
        (await SnapshotAsync(logId)).Should().Be(before, "both refusals wrote nothing");

        // The confirm alone: accepted, its money made.
        var confirm = await PushAsync(OwnerA, "revise_log_content", "req-s5-c-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId)));
        output.WriteLine($"[EVIDENCE] owner-speaker's confirm after 25 h -> {confirm.Status} {confirm.ErrorCode}");
        confirm.Status.Should().Be("applied", "{0}: {1}", confirm.ErrorCode, confirm.ErrorMessage);
        (await ReadMoneyAsync(MoneyEntryIdentity.ForRecordLine(logId, MoneyEntryIdentity.ActivityExpense, ConfirmLine))).Amount.Should().Be(Confirmed);
        var stored = await StoredDocumentAsync(logId);
        ((int)stored["machinery"]![0]!["hoursUsed"]!).Should().Be(2, "nothing but the new line changed");
    }

    // ─────────────────────────────────────────────────────────────────────────
    // D. A rate line of another farm, or a version the list does not hold.
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task D_a_rate_line_of_another_farm_or_an_unknown_version_is_refused_and_nothing_is_saved()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var farmB = await PushAsync(OwnerB, "set_farm_rate", "req-s5-d-rate-b", RatePayload(FarmBRate, FarmB, RatePerHour));
        farmB.Status.Should().Be("applied", "{0}: {1}", farmB.ErrorCode, farmB.ErrorMessage);
        var logId = await SaveTalkAsync(OwnerA, "req-s5-d-create");
        var before = await SnapshotAsync(logId);

        var foreign = await PushAsync(OwnerA, "revise_log_content", "req-s5-d-foreign",
            RevisePayload(logId, 1, await WithConfirmAsync(logId, rateLine: FarmBRate)));
        output.WriteLine($"[EVIDENCE] another farm's rate line -> {foreign.Status} {foreign.ErrorCode}");
        foreign.ErrorCode.Should().Be(InvalidMarkCode);

        var unknown = await PushAsync(OwnerA, "revise_log_content", "req-s5-d-unknown",
            RevisePayload(logId, 1, await WithConfirmAsync(logId, rateVersion: 7)));
        output.WriteLine($"[EVIDENCE] an unknown version -> {unknown.Status} {unknown.ErrorCode}");
        unknown.ErrorCode.Should().Be(InvalidMarkCode);

        var wrongAmount = await PushAsync(OwnerA, "revise_log_content", "req-s5-d-amount",
            RevisePayload(logId, 1, await WithConfirmAsync(logId, rateAmount: 999m)));
        wrongAmount.ErrorCode.Should().Be(InvalidMarkCode, "the mark must state the rate the version states");

        (await SnapshotAsync(logId)).Should().Be(before);
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmB)).Should().Be(0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // E. A seat without see money pulls the record without the mark.
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task E_a_seat_without_see_money_pulls_the_record_without_the_mark_and_the_owner_with_it()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(OwnerA, "req-s5-e-create");
        (await PushAsync(OwnerA, "revise_log_content", "req-s5-e-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId))))
            .Status.Should().Be("applied");

        var owner = JsonSerializer.Serialize((await PullDailyLogAsync(OwnerA, logId)).Content!.Document);
        owner.Should().Contain("rateConfirmed").And.Contain("913.57");

        var speaker = await PullDailyLogAsync(SpeakerA, logId);
        var document = JsonSerializer.Serialize(speaker.Content!.Document);
        output.WriteLine($"[EVIDENCE] the seat without see money was sent: {document}");
        document.Should().NotContain("rateConfirmed", "the mark is money (MoneyKeys)");
        document.Should().NotContain("913.57").And.NotContain("1827.14");
        document.Should().Contain(ConfirmLine, "the line itself is not money; only its amounts and the mark are");
    }

    // ─────────────────────────────────────────────────────────────────────────
    // F. Money switch off: the revision lands, the money does not.
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task F_with_the_money_switch_off_the_confirm_lands_and_its_money_does_not()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(OwnerA, "req-s5-f-create");

        Policy.DenyEditFinance = true;
        var confirm = await PushAsync(OwnerA, "revise_log_content", "req-s5-f-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId)));
        Policy.DenyEditFinance = false;

        confirm.Status.Should().Be("applied", "{0}: {1}", confirm.ErrorCode, confirm.ErrorMessage);
        NotFollowed(confirm).Should().Equal($"activity-expense:{ConfirmLine}:notAllowed");
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmA)).Should().Be(0);
        (await ScalarIntAsync("SELECT content_version FROM ssf.daily_logs WHERE \"Id\" = @id", logId)).Should().Be(2, "the revision itself landed");
        (await StoredDocumentAsync(logId))["activityExpenses"]!.AsArray()
            .Should().ContainSingle(l => (string)l!["id"]! == ConfirmLine && l!["rateConfirmed"] != null);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // G. Nothing wider: the reviewer may confirm, never change anything else.
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task G_the_reviewers_confirm_together_with_another_change_is_refused_as_before()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-g-create");
        var before = await SnapshotAsync(logId);

        var both = await WithConfirmAsync(logId);
        both["fullTranscript"] = "दुसरंच काहीतरी";
        var refused = await PushAsync(ReviewerA, "revise_log_content", "req-s5-g-both", RevisePayload(logId, 1, both));
        output.WriteLine($"[EVIDENCE] reviewer's confirm + other change -> {refused.Status} {refused.ErrorCode}");
        refused.ErrorCode.Should().Be(Forbidden, "the exemption covers a confirm-only revision and nothing wider");
        (await SnapshotAsync(logId)).Should().Be(before);
    }

    // ═════════════════════════════════════════════════════════════════════════
    // Review fix round (M1-M4, m5-m8).
    // ═════════════════════════════════════════════════════════════════════════

    [Fact]
    public async Task H_the_maker_never_receives_the_mark_his_deliberate_edit_of_the_confirmed_line_is_refused_and_his_copy_without_it_or_other_edit_keeps_it()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-h-create");
        (await PushAsync(ReviewerA, "revise_log_content", "req-s5-h-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId))))
            .Status.Should().Be("applied");

        // M2: the maker (no see wages, reads no Work rate) gets his record whole EXCEPT the mark.
        var his = DocumentOf(await PullDailyLogAsync(SpeakerA, logId));
        output.WriteLine($"[EVIDENCE] the maker was sent: {his.ToJsonString()}");
        his.ToJsonString().Should().NotContain("rateConfirmed").And.NotContain("913.57");
        ((decimal)ExpenseLine(his, ConfirmLine)["totalAmount"]!).Should().Be(Confirmed, "a machine confirm's amount follows see money / his own record");
        var before = await SnapshotAsync(logId);

        // M1: his copy with the marked line's amount changed: refused whole.
        var amount = his.DeepClone().AsObject();
        ExpenseLine(amount, ConfirmLine)["totalAmount"] = 1000;
        var amountChanged = await PushAsync(SpeakerA, "revise_log_content", "req-s5-h-amount", RevisePayload(logId, 2, amount));
        output.WriteLine($"[EVIDENCE] maker changes the marked line's amount -> {amountChanged.Status} {amountChanged.ErrorCode}");
        amountChanged.ErrorCode.Should().Be(NotAllowedCode);

        (await SnapshotAsync(logId)).Should().Be(before, "the refusal wrote nothing");

        // Review round 2 (D-206): his copy WITHOUT the marked line (his phone replaced the list) is no decision about the confirm:
        // the save goes through and the confirmed line is kept exactly as stored.
        var removed = his.DeepClone().AsObject();
        var lines = removed["activityExpenses"]!.AsArray();
        lines.Remove(lines.Single(l => (string)l!["id"]! == ConfirmLine));
        var lineMissing = await PushAsync(SpeakerA, "revise_log_content", "req-s5-h-remove", RevisePayload(logId, 2, removed));
        output.WriteLine($"[EVIDENCE] maker's copy without the marked line -> {lineMissing.Status} {lineMissing.ErrorCode}");
        lineMissing.Status.Should().Be("applied", "{0}: {1}", lineMissing.ErrorCode, lineMissing.ErrorMessage);
        lineMissing.ErrorCode.Should().BeNullOrEmpty();
        ((decimal)ExpenseLine(await StoredDocumentAsync(logId), ConfirmLine)["rateConfirmed"]!["rateAmount"]!).Should().Be(RatePerHour);
        (await ScalarIntAsync("SELECT content_version FROM ssf.daily_logs WHERE \"Id\" = @id", logId)).Should().Be(2, "nothing moved");

        // His other edit on the copy he was sent (no mark in it): it lands, and the stored mark is kept, not taken as removed.
        var other = his.DeepClone().AsObject();
        other["machinery"]![0]!["hoursUsed"] = 3;
        var otherEdit = await PushAsync(SpeakerA, "revise_log_content", "req-s5-h-other", RevisePayload(logId, 2, other));
        otherEdit.Status.Should().Be("applied", "{0}: {1}", otherEdit.ErrorCode, otherEdit.ErrorMessage);
        var stored = ExpenseLine(await StoredDocumentAsync(logId), ConfirmLine);
        ((decimal)stored["rateConfirmed"]!["rateAmount"]!).Should().Be(RatePerHour, "the mark kept from him is carried back");
        ((decimal)stored["totalAmount"]!).Should().Be(Confirmed);
    }

    [Fact]
    public async Task I_the_same_work_confirmed_by_two_phones_or_twice_in_one_revision_is_refused()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-i-create");
        (await PushAsync(ReviewerA, "revise_log_content", "req-s5-i-first", RevisePayload(logId, 1, await WithConfirmAsync(logId))))
            .Status.Should().Be("applied");
        var before = await SnapshotAsync(logId);

        // The owner's phone confirms the same machine line under ANOTHER line id.
        var second = await PushAsync(OwnerA, "revise_log_content", "req-s5-i-second",
            RevisePayload(logId, 2, await StoredPlusAsync(logId, TractorLine("e-rate-m-1-phone-2"))));
        output.WriteLine($"[EVIDENCE] a second phone confirms the same work -> {second.Status} {second.ErrorCode}");
        second.ErrorCode.Should().Be(InvalidMarkCode);
        (await SnapshotAsync(logId)).Should().Be(before);
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmA)).Should().Be(1);

        // Twice in one revision.
        var otherLog = await SaveTalkAsync(SpeakerA, "req-s5-i-create-2");
        var otherBefore = await SnapshotAsync(otherLog);
        var twice = await PushAsync(OwnerA, "revise_log_content", "req-s5-i-twice",
            RevisePayload(otherLog, 1, await StoredPlusAsync(otherLog, TractorLine("e-a"), TractorLine("e-b"))));
        twice.ErrorCode.Should().Be(InvalidMarkCode);
        (await SnapshotAsync(otherLog)).Should().Be(otherBefore);
    }

    [Fact]
    public async Task J_a_ReviewMoney_seat_without_see_wages_may_not_confirm_a_Work_rate()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-j-create");
        var before = await SnapshotAsync(logId);

        var refused = await PushAsync(ReviewerNoWagesA, "revise_log_content", "req-s5-j-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId)));
        output.WriteLine($"[EVIDENCE] ReviewMoney without see wages confirms a Work rate -> {refused.Status} {refused.ErrorCode}");
        refused.ErrorCode.Should().Be(NotAllowedCode);
        (await SnapshotAsync(logId)).Should().Be(before);
    }

    [Fact]
    public async Task K_a_see_money_seat_without_see_wages_and_a_chosen_plots_seat_pull_the_record_without_the_mark()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(OwnerA, "req-s5-k-create");
        (await PushAsync(OwnerA, "revise_log_content", "req-s5-k-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId))))
            .Status.Should().Be("applied");

        DocumentOf(await PullDailyLogAsync(ReviewerA, logId)).ToJsonString().Should().Contain("rateConfirmed", "a seat that reads Work rates");

        foreach (var (seat, name) in new[] { (ReviewerNoWagesA, "see money without see wages"), (ChosenSeerA, "chosen plots covering the record") })
        {
            var document = DocumentOf(await PullDailyLogAsync(seat, logId));
            output.WriteLine($"[EVIDENCE] {name} was sent: {document.ToJsonString()}");
            document.ToJsonString().Should().NotContain("rateConfirmed", name).And.NotContain("913.57", name);
            ((decimal)ExpenseLine(document, ConfirmLine)["totalAmount"]!).Should().Be(Confirmed, $"{name}: a machine confirm's amount follows see money");
        }
    }

    [Fact]
    public async Task L_a_new_line_with_extra_or_word_keys_is_not_a_confirm_and_the_edit_rule_refuses_it()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-l-create");
        var before = await SnapshotAsync(logId);

        foreach (var (key, value) in new (string, JsonNode)[] { ("vendor", JsonValue.Create("दुकान")!), ("description", JsonValue.Create("त्याचे शब्द")!) })
        {
            var line = TractorLine(ConfirmLine);
            line[key] = value;
            var refused = await PushAsync(ReviewerA, "revise_log_content", $"req-s5-l-{key}", RevisePayload(logId, 1, await StoredPlusAsync(logId, line)));
            output.WriteLine($"[EVIDENCE] a confirm line with '{key}' -> {refused.Status} {refused.ErrorCode}");
            refused.ErrorCode.Should().Be(Forbidden, $"a line with '{key}' is not confirm-only, so the reviewer is asked the old edit rule");
        }

        (await SnapshotAsync(logId)).Should().Be(before);
    }

    [Fact]
    public async Task M_a_chosen_plots_reviewer_who_does_not_cover_the_record_may_not_confirm()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-m-create");
        var before = await SnapshotAsync(logId);

        var refused = await PushAsync(ChosenReviewerA, "revise_log_content", "req-s5-m-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId)));
        output.WriteLine($"[EVIDENCE] a chosen-plots reviewer not covering Plot A -> {refused.Status} {refused.ErrorCode}");
        // The existing plot-scope check refuses a seat that does not cover the record BEFORE any rate rule is asked (DB gate, round 2).
        refused.ErrorCode.Should().Be(PlotScopeForbidden);
        (await SnapshotAsync(logId)).Should().Be(before);
    }

    [Fact]
    public async Task M2_a_chosen_plots_reviewer_who_covers_the_record_is_refused_by_the_rate_rule_alone()
    {
        // ChosenSeerA covers Plot A (the plot-scope check passes) and holds ReviewMoney, see money and see wages: the ONLY rule that
        // refuses him is SeesRateMarks (chosen plots + see wages = day wages ruled out, D-70), so the answer is the rate rule's code.
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-m2-create");
        var before = await SnapshotAsync(logId);

        var refused = await PushAsync(ChosenSeerA, "revise_log_content", "req-s5-m2-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId)));
        output.WriteLine($"[EVIDENCE] a chosen-plots reviewer covering Plot A -> {refused.Status} {refused.ErrorCode}");
        refused.ErrorCode.Should().Be(NotAllowedCode);
        (await SnapshotAsync(logId)).Should().Be(before, "record unchanged");
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmA)).Should().Be(0, "no cost entry written");
    }

    [Fact]
    public async Task N_a_confirm_on_a_log_of_another_farm_is_refused()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        var rateB = await PushAsync(OwnerB, "set_farm_rate", "req-s5-n-rate-b", RatePayload(FarmBRate, FarmB, RatePerHour));
        rateB.Status.Should().Be("applied", "{0}: {1}", rateB.ErrorCode, rateB.ErrorMessage);
        var logB = await SaveTalkAsync(OwnerB, "req-s5-n-create", onFarmB: true);
        var before = await SnapshotAsync(logB);

        var refused = await PushAsync(ReviewerA, "revise_log_content", "req-s5-n-confirm",
            RevisePayload(logB, 1, await WithConfirmAsync(logB, rateLine: FarmBRate)));
        output.WriteLine($"[EVIDENCE] farm A's reviewer confirms on farm B's log -> {refused.Status} {refused.ErrorCode}");
        // A record outside the caller's farms does not even reveal that it exists: not found is the wanted answer (E4).
        refused.ErrorCode.Should().Be(DailyLogNotFoundCode);
        (await SnapshotAsync(logB)).Should().Be(before);
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmB)).Should().Be(0);
    }

    [Fact]
    public async Task O_a_labour_forLineId_of_another_log_or_not_a_labour_row_is_refused()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetRateAsync(DayRate, RatePerDay, "PerDay");
        var crewHere = Guid.NewGuid();
        var crewThere = Guid.NewGuid();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-o-create", crewId: crewHere);
        await SaveTalkAsync(SpeakerA, "req-s5-o-create-other", crewId: crewThere);
        var before = await SnapshotAsync(logId);

        foreach (var (forLineId, why) in new[]
                 {
                     (crewThere.ToString(), "a labour row of ANOTHER log"),
                     (Guid.NewGuid().ToString(), "no labour row at all"),
                     ("m-1", "not a labour row id"),
                 })
        {
            var refused = await PushAsync(OwnerA, "revise_log_content", $"req-s5-o-{Guid.NewGuid():N}",
                RevisePayload(logId, 1, await StoredPlusAsync(logId, LabourLineFor(crewHere, forLineId))));
            output.WriteLine($"[EVIDENCE] labour confirm naming {why} -> {refused.Status} {refused.ErrorCode}");
            refused.ErrorCode.Should().Be(InvalidMarkCode, why);
        }

        (await SnapshotAsync(logId)).Should().Be(before);
    }

    [Fact]
    public async Task P_a_labour_confirm_lands_as_a_day_wage_entry_and_its_amount_follows_the_day_wage_rule()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetRateAsync(DayRate, RatePerDay, "PerDay");
        var crew = Guid.NewGuid();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-p-create", crewId: crew);

        var confirm = await PushAsync(ReviewerA, "revise_log_content", "req-s5-p-confirm",
            RevisePayload(logId, 1, await StoredPlusAsync(logId, LabourLineFor(crew))));
        output.WriteLine($"[EVIDENCE] labour confirm -> {confirm.Status} {confirm.ErrorCode}");
        confirm.Status.Should().Be("applied", "{0}: {1}", confirm.ErrorCode, confirm.ErrorMessage);
        var money = await ReadMoneyAsync(MoneyEntryIdentity.ForRecordLine(logId, MoneyEntryIdentity.ActivityExpense, LabourLine));
        money.Amount.Should().Be(LabourConfirmed);
        money.Category.Should().Be("labour_misc", "the day-wage money's category, so the day-wage rule hides it too");
        money.Source.Should().Be("manual");

        // The owner and the reviewer: the line with its amount and mark.
        var owner = ExpenseLine(DocumentOf(await PullDailyLogAsync(OwnerA, logId)), LabourLine);
        ((decimal)owner["totalAmount"]!).Should().Be(LabourConfirmed);
        owner["rateConfirmed"].Should().NotBeNull();

        // See money without see wages: the amount (the crew-total rule), never the mark.
        var noWages = ExpenseLine(DocumentOf(await PullDailyLogAsync(ReviewerNoWagesA, logId)), LabourLine);
        ((decimal)noWages["totalAmount"]!).Should().Be(LabourConfirmed);
        noWages.ContainsKey("rateConfirmed").Should().BeFalse();

        // Chosen plots + see wages (D-70): neither the amount nor the mark; the line itself stays.
        var chosen = DocumentOf(await PullDailyLogAsync(ChosenSeerA, logId));
        output.WriteLine($"[EVIDENCE] the chosen-plots seat was sent: {chosen.ToJsonString()}");
        var chosenLine = ExpenseLine(chosen, LabourLine);
        chosenLine.ContainsKey("totalAmount").Should().BeFalse("a labour confirm's amount is a day wage total, ruled out for this seat");
        chosenLine.ContainsKey("rateConfirmed").Should().BeFalse();
        chosen.ToJsonString().Should().NotContain("2810.16").And.NotContain("351.27");

        // The maker (no see money): neither.
        var maker = ExpenseLine(DocumentOf(await PullDailyLogAsync(SpeakerA, logId)), LabourLine);
        maker.ContainsKey("totalAmount").Should().BeFalse("the maker is asked the same day-wage rule: the amount is the reviewer's");
        maker.ContainsKey("rateConfirmed").Should().BeFalse();
    }

    [Fact]
    public async Task Q_a_per_acre_confirm_lands()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetRateAsync(SprayAcreRate, RatePerAcre, "PerAcre");
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-q-create");
        var line = ConfirmedLineOf("e-rate-acre", "Machinery", RatePerAcre, "machinery", "m-1", SprayAcreRate, 1, "PerAcre",
            1.0m, "plotArea", RatePerAcre, RatePerAcre);

        var confirm = await PushAsync(ReviewerA, "revise_log_content", "req-s5-q-confirm", RevisePayload(logId, 1, await StoredPlusAsync(logId, line)));
        output.WriteLine($"[EVIDENCE] per-acre confirm -> {confirm.Status} {confirm.ErrorCode}");
        confirm.Status.Should().Be("applied", "{0}: {1}", confirm.ErrorCode, confirm.ErrorMessage);
        var money = await ReadMoneyAsync(MoneyEntryIdentity.ForRecordLine(logId, MoneyEntryIdentity.ActivityExpense, "e-rate-acre"));
        money.Amount.Should().Be(RatePerAcre);
        money.Category.Should().Be("machinery_rent");
    }

    [Fact]
    public async Task R_an_estimate_that_is_not_rate_times_quantity_times_people_is_refused()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-r-create");
        var before = await SnapshotAsync(logId);

        // 913.57 x 2 = 1827.14; an estimate of 1829.00 is 1.86 away (the limit is 1.00).
        var refused = await PushAsync(ReviewerA, "revise_log_content", "req-s5-r-confirm",
            RevisePayload(logId, 1, await StoredPlusAsync(logId, TractorLine(ConfirmLine, total: 1829.00m, estimate: 1829.00m))));
        output.WriteLine($"[EVIDENCE] an estimate 1.86 off -> {refused.Status} {refused.ErrorCode}");
        refused.ErrorCode.Should().Be(InvalidMarkCode);
        (await SnapshotAsync(logId)).Should().Be(before);

        // Within a rupee (rounded to the rupee): accepted.
        var rounded = await PushAsync(ReviewerA, "revise_log_content", "req-s5-r-rounded",
            RevisePayload(logId, 1, await StoredPlusAsync(logId, TractorLine(ConfirmLine, total: 1827m, estimate: 1827m))));
        rounded.Status.Should().Be("applied", "{0}: {1}", rounded.ErrorCode, rounded.ErrorMessage);
    }

    [Fact]
    public async Task S_a_version_not_in_effect_on_the_records_day_or_of_a_retired_line_is_refused()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync(); // v1, from 2026-01-01
        var later = DateOnly.Parse(LogDay).AddDays(10).ToString("yyyy-MM-dd");
        await SetRateAsync(TractorRate, 999.99m, "PerHour", effectiveFrom: later); // v2, not yet in effect on the record's day
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-s-create");
        var before = await SnapshotAsync(logId);

        var notYet = await PushAsync(ReviewerA, "revise_log_content", "req-s5-s-v2",
            RevisePayload(logId, 1, await StoredPlusAsync(logId, TractorLine(ConfirmLine, 1999.98m, 1999.98m, rateVersion: 2, rateAmount: 999.99m))));
        output.WriteLine($"[EVIDENCE] a version not yet in effect on the record's day -> {notYet.Status} {notYet.ErrorCode}");
        notYet.ErrorCode.Should().Be(InvalidMarkCode);
        (await SnapshotAsync(logId)).Should().Be(before);

        // The line retired (v3): neither the version that was in effect nor the stop may be confirmed.
        await SetRateAsync(TractorRate, 999.99m, "PerHour", effectiveFrom: later, change: "retire");
        foreach (var (version, amount) in new[] { (1, RatePerHour), (3, 999.99m) })
        {
            var total = amount * 2;
            var retired = await PushAsync(ReviewerA, "revise_log_content", $"req-s5-s-retired-{version}",
                RevisePayload(logId, 1, await StoredPlusAsync(logId, TractorLine(ConfirmLine, total, total, rateVersion: version, rateAmount: amount))));
            output.WriteLine($"[EVIDENCE] retired line, version {version} -> {retired.Status} {retired.ErrorCode}");
            retired.ErrorCode.Should().Be(InvalidMarkCode, $"version {version} of a retired line");
        }

        (await SnapshotAsync(logId)).Should().Be(before);
    }

    // ═════════════════════════════════════════════════════════════════════════
    // Review round 2 (item 1, D-206) and lane E review B005.
    // ═════════════════════════════════════════════════════════════════════════

    [Fact]
    public async Task T_the_makers_voice_correction_that_replaces_the_expense_list_is_saved_and_the_confirm_stays()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-t-create");
        (await PushAsync(ReviewerA, "revise_log_content", "req-s5-t-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId))))
            .Status.Should().Be("applied");

        // He speaks about expenses again: his phone replaces the WHOLE list with the freshly parsed items (old phones too, P11).
        var his = DocumentOf(await PullDailyLogAsync(SpeakerA, logId));
        his["activityExpenses"] = new JsonArray(new JsonObject { ["id"] = "e-voice-1", ["category"] = "Other", ["reason"] = "खत", ["totalAmount"] = 412.33m });
        var saved = await PushAsync(SpeakerA, "revise_log_content", "req-s5-t-voice", RevisePayload(logId, 2, his));
        output.WriteLine($"[EVIDENCE] maker's voice correction without the confirm -> {saved.Status} {saved.ErrorCode}");
        saved.Status.Should().Be("applied", "saving is never blocked (D-206): {0}: {1}", saved.ErrorCode, saved.ErrorMessage);
        saved.ErrorCode.Should().BeNullOrEmpty();

        var stored = await StoredDocumentAsync(logId);
        ((decimal)ExpenseLine(stored, "e-voice-1")["totalAmount"]!).Should().Be(412.33m, "his new line landed");
        var confirm = ExpenseLine(stored, ConfirmLine);
        ((decimal)confirm["totalAmount"]!).Should().Be(Confirmed, "the confirm is kept exactly as stored");
        ((decimal)confirm["rateConfirmed"]!["rateAmount"]!).Should().Be(RatePerHour);
        (await ReadMoneyAsync(MoneyEntryIdentity.ForRecordLine(logId, MoneyEntryIdentity.ActivityExpense, ConfirmLine))).Amount.Should().Be(Confirmed);
    }

    [Fact]
    public async Task W_a_seat_that_may_change_marks_may_remove_a_confirmed_line()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(OwnerA, "req-s5-w-create");
        (await PushAsync(OwnerA, "revise_log_content", "req-s5-w-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId))))
            .Status.Should().Be("applied");

        var removed = await StoredDocumentAsync(logId);
        var lines = removed["activityExpenses"]!.AsArray();
        lines.Remove(lines.Single(l => (string)l!["id"]! == ConfirmLine));
        var removal = await PushAsync(OwnerA, "revise_log_content", "req-s5-w-remove", RevisePayload(logId, 2, removed));
        output.WriteLine($"[EVIDENCE] the owner removes the confirmed line -> {removal.Status} {removal.ErrorCode}");
        removal.Status.Should().Be("applied", "{0}: {1}", removal.ErrorCode, removal.ErrorMessage);
        (await StoredDocumentAsync(logId)).ToJsonString().Should().NotContain(ConfirmLine, "his own decision, as before");
    }

    [Fact]
    public async Task X_a_confirm_only_revision_leaves_a_verified_day_verified_while_an_ordinary_or_mixed_edit_reopens_it()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-x-create");
        await VerifyAsync(logId, "req-s5-x-verify");
        (await LatestStatusAsync(logId)).Should().Be("Verified");

        // (1) The confirm alone: the day stays Verified (no re-open event, so no job-card hook either).
        var events = await CountAsync("SELECT COUNT(*) FROM ssf.verification_events WHERE daily_log_id = @id", logId);
        (await PushAsync(ReviewerA, "revise_log_content", "req-s5-x-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId))))
            .Status.Should().Be("applied");
        (await LatestStatusAsync(logId)).Should().Be("Verified", "a confirm adds cost information only (B005)");
        (await CountAsync("SELECT COUNT(*) FROM ssf.verification_events WHERE daily_log_id = @id", logId)).Should().Be(events);

        // (2) An ordinary expense edit on the Verified day still re-opens it.
        var ordinary = await StoredPlusAsync(logId, new JsonObject { ["id"] = "e-x-2", ["category"] = "Other", ["reason"] = "खत", ["totalAmount"] = 300 });
        (await PushAsync(OwnerA, "revise_log_content", "req-s5-x-ordinary", RevisePayload(logId, 2, ordinary))).Status.Should().Be("applied");
        (await LatestStatusAsync(logId)).Should().NotBe("Verified", "an ordinary expense edit is a material change");

        // (3) A confirm mixed with another change is judged as an ordinary change.
        var mixedLog = await SaveTalkAsync(SpeakerA, "req-s5-x-create-2");
        await VerifyAsync(mixedLog, "req-s5-x-verify-2");
        var mixed = await WithConfirmAsync(mixedLog);
        mixed["fullTranscript"] = "ट्रॅक्टर दोन तास चालवला, खत टाकले";
        (await PushAsync(OwnerA, "revise_log_content", "req-s5-x-mixed", RevisePayload(mixedLog, 1, mixed))).Status.Should().Be("applied");
        (await LatestStatusAsync(mixedLog)).Should().NotBe("Verified");
    }

    [Fact]
    public async Task Y_a_verified_day_whose_new_version_leaves_out_a_bucket_next_to_a_confirm_is_reopened_like_any_material_edit()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(OwnerA, "req-s5-y-create");

        // The owner adds an input with its cost (version 2): ordinary money on the record.
        var withInput = await StoredDocumentAsync(logId);
        withInput["inputs"] = new JsonArray(new JsonObject
        {
            ["id"] = "in-1",
            ["productName"] = "युरिया",
            ["quantity"] = 1,
            ["unit"] = "bag",
            ["cost"] = 1351.17m,
            ["numbers"] = new JsonObject { ["cost"] = new JsonObject { ["certainty"] = "reported", ["spokenText"] = "खर्च सांगितला" } },
        });
        (await PushAsync(OwnerA, "revise_log_content", "req-s5-y-input", RevisePayload(logId, 1, withInput))).Status.Should().Be("applied");
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmA)).Should().Be(1, "the input's cost made one money entry");
        await VerifyAsync(logId, "req-s5-y-verify");
        (await LatestStatusAsync(logId)).Should().Be("Verified");

        // The current version WITHOUT "inputs", plus one well-formed confirmed line.
        var document = await StoredPlusAsync(logId, TractorLine(ConfirmLine));
        document.Remove("inputs");
        var revised = await PushAsync(OwnerA, "revise_log_content", "req-s5-y-drop-inputs", RevisePayload(logId, 2, document));
        output.WriteLine($"[EVIDENCE] confirm + inputs left out on a Verified day -> {revised.Status} {revised.ErrorCode}");
        revised.Status.Should().Be("applied", "{0}: {1}", revised.ErrorCode, revised.ErrorMessage);

        (await LatestStatusAsync(logId)).Should().NotBe("Verified", "the inputs are gone from the stored version: a material change (defect 1)");
        (await StoredDocumentAsync(logId)).ContainsKey("inputs").Should().BeFalse();
        // The normal EditMoney path: money of a line the record no longer states is corrected to 0 (EditMoneyPlan), never deleted.
        (await CountAsync("""
            SELECT COUNT(*) FROM ssf.finance_corrections fc JOIN ssf.cost_entries c ON c."Id" = fc.cost_entry_id
            WHERE c.farm_id = @id AND fc.corrected_amount = 0
            """, FarmA)).Should().Be(1, "the input's money is corrected to zero by the ordinary path");
        (await ReadMoneyAsync(MoneyEntryIdentity.ForRecordLine(logId, MoneyEntryIdentity.ActivityExpense, ConfirmLine))).Amount.Should().Be(Confirmed);
    }

    [Fact]
    public async Task Z_an_orphaned_confirm_blocks_a_second_machine_confirm_until_the_mark_changer_removes_it_in_the_same_revision()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();
        await SetTractorRateAsync();
        var logId = await SaveTalkAsync(SpeakerA, "req-s5-z-create");
        (await PushAsync(ReviewerA, "revise_log_content", "req-s5-z-confirm", RevisePayload(logId, 1, await WithConfirmAsync(logId))))
            .Status.Should().Be("applied"); // version 2: m-1 confirmed at 2 h
        var firstMoney = MoneyEntryIdentity.ForRecordLine(logId, MoneyEntryIdentity.ActivityExpense, ConfirmLine);

        // The maker (not a mark changer) says "3 hours": his phone replaces the machinery list, m-1 becomes m-9. Saved, confirm kept (as T).
        var his = DocumentOf(await PullDailyLogAsync(SpeakerA, logId));
        his["machinery"] = new JsonArray(new JsonObject { ["id"] = "m-9", ["type"] = "tractor", ["ownership"] = "rented", ["hoursUsed"] = 3 });
        var voice = await PushAsync(SpeakerA, "revise_log_content", "req-s5-z-voice", RevisePayload(logId, 2, his));
        voice.Status.Should().Be("applied", "{0}: {1}", voice.ErrorCode, voice.ErrorMessage);
        ((string)ExpenseLine(await StoredDocumentAsync(logId), ConfirmLine)["rateConfirmed"]!["forLineId"]!).Should().Be("m-1", "kept as stored: an orphan now");
        var before = await SnapshotAsync(logId);

        // The owner confirms the NEW machine line: refused while the orphan stands.
        const decimal three = 2740.71m; // 3 h x 913.57
        JsonObject NewLine() => ConfirmedLineOf("e-rate-m-9", "Machinery", three, "machinery", "m-9", TractorRate, 1, "PerHour", 3m, "saidHours", RatePerHour, three);
        var refused = await PushAsync(OwnerA, "revise_log_content", "req-s5-z-second", RevisePayload(logId, 3, await StoredPlusAsync(logId, NewLine())));
        output.WriteLine($"[EVIDENCE] a second confirm while the first is orphaned -> {refused.Status} {refused.ErrorCode} | {refused.ErrorMessage}");
        refused.ErrorCode.Should().Be(OrphanCode);
        (await SnapshotAsync(logId)).Should().Be(before, "record unchanged");
        (await CountAsync("SELECT COUNT(*) FROM ssf.cost_entries WHERE farm_id = @id", FarmA)).Should().Be(1, "still exactly the first confirm");

        // The owner (a mark changer) removes the orphaned confirmed line and confirms m-9 in ONE revision: applied.
        var both = await StoredPlusAsync(logId, NewLine());
        var lines = both["activityExpenses"]!.AsArray();
        lines.Remove(lines.Single(l => (string)l!["id"]! == ConfirmLine));
        var replaced = await PushAsync(OwnerA, "revise_log_content", "req-s5-z-replace", RevisePayload(logId, 3, both));
        output.WriteLine($"[EVIDENCE] remove the orphan + confirm m-9 -> {replaced.Status} {replaced.ErrorCode}");
        replaced.Status.Should().Be("applied", "{0}: {1}", replaced.ErrorCode, replaced.ErrorMessage);

        (await ReadMoneyAsync(MoneyEntryIdentity.ForRecordLine(logId, MoneyEntryIdentity.ActivityExpense, "e-rate-m-9"))).Amount.Should().Be(three);
        // The removed confirm's money is corrected to 0 by the normal EditMoney path (kept, never deleted): one tractor job counts once.
        (await CountAsync("SELECT COUNT(*) FROM ssf.finance_corrections WHERE cost_entry_id = @id AND corrected_amount = 0", firstMoney))
            .Should().Be(1);
        (await StoredDocumentAsync(logId))["activityExpenses"]!.AsArray().Count(l => l!["rateConfirmed"] is not null)
            .Should().Be(1, "exactly one confirm for the tractor");
    }

    private async Task VerifyAsync(Guid logId, string requestId)
    {
        var verified = await PushAsync(OwnerA, "verify_log", requestId, new Dictionary<string, object?> { ["dailyLogId"] = logId, ["status"] = "Verified" });
        verified.Status.Should().Be("applied", "{0}: {1}", verified.ErrorCode, verified.ErrorMessage);
    }

    private async Task<string> LatestStatusAsync(Guid logId) => (string)(await ScalarAsync(
        "SELECT status FROM ssf.verification_events WHERE daily_log_id = @id ORDER BY occurred_at_utc DESC LIMIT 1", logId))!;

    // ─────────────────────────────────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────────────────────────────────

    private async Task SetTractorRateAsync()
    {
        var set = await PushAsync(OwnerA, "set_farm_rate", $"req-s5-rate-{Guid.NewGuid():N}", RatePayload(TractorRate, FarmA, RatePerHour));
        set.Status.Should().Be("applied", "{0}: {1}", set.ErrorCode, set.ErrorMessage);
    }

    private static Dictionary<string, object?> RatePayload(
        Guid line, Guid farm, decimal amount, string basis = "PerHour", string effectiveFrom = "2026-01-01", string change = "set") => new()
        {
            ["farmRateId"] = Guid.NewGuid(),
            ["rateLineId"] = line,
            ["farmId"] = farm,
            ["change"] = change,
            ["kind"] = "Work",
            ["itemName"] = "ट्रॅक्टर",
            ["basis"] = basis,
            ["amount"] = amount,
            ["currencyCode"] = "INR",
            ["effectiveFrom"] = effectiveFrom,
            ["changedAtUtc"] = DateTime.UtcNow.ToString("O"),
        };

    /// <summary>The owner sets (or retires) a Work rate line of farm A.</summary>
    private async Task SetRateAsync(Guid line, decimal amount, string basis, string effectiveFrom = "2026-01-01", string change = "set")
    {
        var set = await PushAsync(OwnerA, "set_farm_rate", $"req-s5-rate-{Guid.NewGuid():N}", RatePayload(line, FarmA, amount, basis, effectiveFrom, change));
        set.Status.Should().Be("applied", "{0}: {1}", set.ErrorCode, set.ErrorMessage);
    }

    /// <summary>One confirmed expense line in the phone's shape (plan section 5).</summary>
    private static JsonObject ConfirmedLineOf(
        string id, string category, decimal total, string forBucket, string forLineId, Guid rateLine, int rateVersion, string basis,
        decimal quantity, string quantityFrom, decimal rateAmount, decimal estimate, int? people = null)
    {
        var mark = new JsonObject
        {
            ["forBucket"] = forBucket,
            ["forLineId"] = forLineId,
            ["rateLineId"] = rateLine.ToString(),
            ["rateVersion"] = rateVersion,
            ["basis"] = basis,
            ["quantity"] = quantity,
            ["quantityFrom"] = quantityFrom,
            ["rateAmount"] = rateAmount,
            ["estimate"] = estimate,
        };
        if (people is { } p)
        {
            mark["people"] = p;
        }

        return new JsonObject
        {
            ["id"] = id,
            ["category"] = category,
            ["reason"] = "दरपत्रकातून",
            ["totalAmount"] = total,
            ["provenance"] = "confirmed",
            ["rateConfirmed"] = mark,
        };
    }

    /// <summary>The machine confirm of <see cref="WithConfirmAsync"/> under another line id (a second phone).</summary>
    private static JsonObject TractorLine(string id, decimal total = Confirmed, decimal estimate = Confirmed, int rateVersion = 1, decimal rateAmount = RatePerHour) =>
        ConfirmedLineOf(id, "Machinery", total, "machinery", "m-1", TractorRate, rateVersion, "PerHour", 2m, "saidHours", rateAmount, estimate);

    /// <summary>A labour confirm for <paramref name="crewId"/>: 8 people x 1 day x <see cref="RatePerDay"/>.</summary>
    private static JsonObject LabourLineFor(Guid crewId, string forLineId = "") =>
        ConfirmedLineOf(LabourLine, "Labour", LabourConfirmed, "labour", forLineId.Length > 0 ? forLineId : crewId.ToString(), DayRate, 1,
            "PerDay", 1m, "oneDay", RatePerDay, LabourConfirmed, people: 8);

    /// <summary>The stored document plus <paramref name="lines"/>.</summary>
    private async Task<JsonObject> StoredPlusAsync(Guid logId, params JsonObject[] lines)
    {
        var document = await StoredDocumentAsync(logId);
        if (document["activityExpenses"] is not JsonArray expenses)
        {
            expenses = [];
            document["activityExpenses"] = expenses;
        }

        foreach (var line in lines)
        {
            expenses.Add(line);
        }

        return document;
    }

    private static JsonObject DocumentOf(DailyLogDto log) => JsonNode.Parse(JsonSerializer.Serialize(log.Content!.Document))!.AsObject();

    private static JsonObject ExpenseLine(JsonObject document, string id) =>
        document["activityExpenses"]!.AsArray().Single(l => (string)l!["id"]! == id)!.AsObject();

    /// <summary>A talk saved straight from what he told Sathi: a tractor that ran two hours, no amount said.</summary>
    private async Task<Guid> SaveTalkAsync(Guid speaker, string requestId, Guid? crewId = null, bool onFarmB = false)
    {
        var logId = Guid.NewGuid();
        var payload = new Dictionary<string, object?>
        {
            ["dailyLogId"] = logId,
            ["farmId"] = onFarmB ? FarmB : FarmA,
            ["plotId"] = onFarmB ? PlotB : PlotA,
            ["cropCycleId"] = onFarmB ? CycleB : CycleA,
            ["operatorUserId"] = speaker,
            ["logDate"] = LogDay,
            ["autoSavedFromVoice"] = true,
            ["content"] = new
            {
                schema = 1,
                capturedAtUtc = DateTime.UtcNow.ToString("O"),
                fullTranscript = "ट्रॅक्टर दोन तास चालवला",
                machinery = new object[]
                {
                    new { id = "m-1", type = "tractor", ownership = "rented", hoursUsed = 2, sourceText = "ट्रॅक्टर दोन तास" },
                },
            },
        };
        if (crewId is { } crew)
        {
            // A hired crew of 8 for the day, no wage said (the estimate's case).
            payload["labour"] = new object[] { new { labourAssignmentId = crew, engagementType = "hired_daily", workerCount = 8 } };
        }

        var created = await PushAsync(speaker, "create_daily_log", requestId, payload);
        created.Status.Should().Be("applied", "create_daily_log error='{0}: {1}'", created.ErrorCode, created.ErrorMessage);
        return logId;
    }

    /// <summary>The stored document exactly as it stands, plus one confirmed expense line (the phone's confirm).</summary>
    private async Task<JsonObject> WithConfirmAsync(
        Guid logId, Guid? rateLine = null, int rateVersion = 1, decimal rateAmount = RatePerHour)
    {
        var document = await StoredDocumentAsync(logId);
        if (document["activityExpenses"] is not JsonArray lines)
        {
            lines = [];
            document["activityExpenses"] = lines;
        }

        lines.Add(new JsonObject
        {
            ["id"] = ConfirmLine,
            ["category"] = "Machinery",
            ["reason"] = "tractor — दरपत्रकातून",
            ["totalAmount"] = Confirmed,
            ["provenance"] = "confirmed",
            ["rateConfirmed"] = new JsonObject
            {
                ["forBucket"] = "machinery",
                ["forLineId"] = "m-1",
                ["rateLineId"] = (rateLine ?? TractorRate).ToString(),
                ["rateVersion"] = rateVersion,
                ["basis"] = "PerHour",
                ["quantity"] = 2,
                ["quantityFrom"] = "saidHours",
                ["rateAmount"] = rateAmount,
                ["estimate"] = Confirmed,
            },
        });
        return document;
    }

    private async Task<JsonObject> StoredDocumentAsync(Guid logId)
    {
        var text = (string)(await ScalarAsync(
            "SELECT document::text FROM ssf.daily_log_contents WHERE daily_log_id = @id ORDER BY content_version DESC LIMIT 1", logId))!;
        return JsonNode.Parse(text)!.AsObject();
    }

    private static Dictionary<string, object?> RevisePayload(Guid dailyLogId, int baseVersion, JsonObject content) => new()
    {
        ["dailyLogId"] = dailyLogId,
        ["baseVersion"] = baseVersion,
        ["content"] = JsonSerializer.SerializeToElement(content),
        ["reason"] = "दरपत्रकातून पक्का",
        ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
    };

    private sealed record Snapshot(int ContentVersion, long ContentRows, long Money, long LogAudits, long MoneyAudits);

    private async Task<Snapshot> SnapshotAsync(Guid logId)
    {
        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = """
            SELECT l.content_version,
                   (SELECT COUNT(*) FROM ssf.daily_log_contents c WHERE c.daily_log_id = l."Id"),
                   (SELECT COUNT(*) FROM ssf.cost_entries m WHERE m.farm_id = l.farm_id),
                   (SELECT COUNT(*) FROM ssf.audit_events e WHERE e.entity_id = l."Id"),
                   (SELECT COUNT(*) FROM ssf.audit_events e WHERE e.entity_type = 'CostEntry')
            FROM ssf.daily_logs l WHERE l."Id" = @id
            """;
        cmd.Parameters.AddWithValue("id", logId);
        await using var r = await cmd.ExecuteReaderAsync();
        (await r.ReadAsync()).Should().BeTrue();
        return new Snapshot(r.GetInt32(0), r.GetInt64(1), r.GetInt64(2), r.GetInt64(3), r.GetInt64(4));
    }

    private sealed record MoneyRow(decimal Amount, string Source, bool Flagged, Guid CreatedBy, string Category);

    private async Task<MoneyRow> ReadMoneyAsync(Guid costEntryId)
    {
        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT amount, source, is_flagged, created_by_user_id, category_id FROM ssf.cost_entries WHERE \"Id\" = @id";
        cmd.Parameters.AddWithValue("id", costEntryId);
        await using var r = await cmd.ExecuteReaderAsync();
        (await r.ReadAsync()).Should().BeTrue($"the money entry {costEntryId} must exist");
        return new MoneyRow(r.GetDecimal(0), r.GetString(1), r.GetBoolean(2), r.GetGuid(3), r.GetString(4));
    }

    /// <summary>The server first stored this talk <paramref name="hours"/> ago (the window hangs on this column alone).</summary>
    private Task StoredHoursAgoAsync(Guid logId, int hours) => ExecOnSuperuserAsync(
        "UPDATE ssf.daily_logs SET created_at_utc = created_at_utc - make_interval(hours => @h) WHERE \"Id\" = @id",
        ("h", hours), ("id", logId));

    private static JsonElement AnswerOf(SyncMutationResultDto result) => JsonSerializer.SerializeToElement(result.Data, Web);

    /// <summary>"kind:lineId:reason" for every line whose money did not follow, as the answer says it.</summary>
    private static string[] NotFollowed(SyncMutationResultDto result) =>
        AnswerOf(result).GetProperty("moneyNotFollowed").EnumerateArray()
            .Select(e => $"{e.GetProperty("kind").GetString()}:{e.GetProperty("lineId").GetString()}:{e.GetProperty("reason").GetString()}")
            .ToArray();

    private async Task<SyncMutationResultDto> PushAsync(
        Guid actor, string mutationType, string clientRequestId, Dictionary<string, object?> payload)
    {
        await using var scope = _rootProvider!.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        sp.GetRequiredService<TenantContext>().ElevateToAdminCrossTenant();

        var command = new PushSyncBatchCommand(
            DeviceId: $"device-s5-{actor:N}",
            AuthenticatedUserId: actor,
            ActorRole: actor == OwnerA || actor == OwnerB ? "PrimaryOwner" : "Mukadam",
            Mutations: new[]
            {
                new PushSyncMutationCommand(clientRequestId, mutationType, JsonSerializer.SerializeToElement(payload)),
            },
            AppVersion: "1.0.18");

        var push = await sp.GetRequiredService<PushSyncBatchHandler>().HandleAsync(command);
        push.IsSuccess.Should().BeTrue("the push must succeed: {0}", push.Error?.ToString() ?? "-");
        var result = Assert.Single(push.Value!.Results);
        output.WriteLine($"[PUSH] {actor} {mutationType} {clientRequestId} -> {result.Status} {result.ErrorCode}");
        return result;
    }

    private async Task<DailyLogDto> PullDailyLogAsync(Guid user, Guid dailyLogId)
    {
        await using var scope = _rootProvider!.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        sp.GetRequiredService<TenantContext>().SetUserScoped(user);
        var result = await sp.GetRequiredService<PullSyncChangesHandler>()
            .HandleAsync(new PullSyncChangesQuery(DateTime.UnixEpoch, user));
        result.IsSuccess.Should().BeTrue("the pull must succeed: {0}", result.Error?.ToString() ?? "-");
        return result.Value!.DailyLogs.Should().ContainSingle(l => l.Id == dailyLogId, "the log must come back down").Subject;
    }

    private async Task AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync()
    {
        await using var app = new NpgsqlConnection(_appConn);
        await app.OpenAsync();
        await using var cmd = app.CreateCommand();
        cmd.CommandText =
            "SELECT current_user, (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user), current_database()";
        await using var reader = await cmd.ExecuteReaderAsync();
        (await reader.ReadAsync()).Should().BeTrue();
        reader.GetString(0).Should().Be(AppRoleUser);
        reader.GetBoolean(1).Should().BeFalse("an RLS proof run as a superuser or BYPASSRLS role proves nothing (E3)");
        reader.GetString(2).Should().Be(_scratchDbName);
    }

    private async Task ExecOnSuperuserAsync(string sql, params (string Name, object Value)[] args)
    {
        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        await ExecAsync(db, sql, args);
    }

    private async Task<int> ScalarIntAsync(string sql, Guid id) => Convert.ToInt32(await ScalarAsync(sql, id));

    private async Task<long> CountAsync(string sql, Guid id) => Convert.ToInt64(await ScalarAsync(sql, id));

    private async Task<object?> ScalarAsync(string sql, Guid id)
    {
        await using var db = new NpgsqlConnection(_superuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("id", id);
        return await cmd.ExecuteScalarAsync();
    }

    private static async Task ExecAsync(NpgsqlConnection db, string sql, params (string Name, object Value)[] args)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        await cmd.ExecuteNonQueryAsync();
    }

    /// <summary>Allows everything, except money writes while <see cref="DenyEditFinance"/> is set (records stay allowed).</summary>
    private sealed class SwitchablePolicy : IEntitlementPolicy
    {
        public bool DenyEditFinance { get; set; }

        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(DenyEditFinance && feature == PaidFeature.EditFinance
                ? new EntitlementDecision(false, EntitlementReason.SubscriptionExpired, null)
                : new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoopAnalyticsWriter : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }
}
