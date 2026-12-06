// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, "L6 contract hardening", server half; audit 29 Nov findings D6 and D7)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Api;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Labour;
using ShramSafal.Application.UseCases.Sync.PullSyncChanges;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Labour;

/// <summary>
/// <b>Register S6 (audit 29 Nov, findings D6 and D7) - what a labour row states beside its counts must survive its first sync.</b> The phone's own
/// row holds his phrase for it (<c>sourceText</c>), the mark the server's check put on it (<c>provenanceVerified</c>), the gender word, and a rate beside
/// what it is charged per (<c>rate</c> + <c>rateBasis</c>); the server's row had nowhere to put any of it, and the first pull replaced the phone's row
/// with the server's. This is the proof through the PRODUCTION <see cref="PushSyncBatchHandler"/> and <see cref="PullSyncChangesHandler"/> as the
/// non-superuser <c>agrisync_app</c> role under FORCE-RLS, on a scratch database built from the whole migration chain (so it also proves the migration
/// <c>AddLabourAssignmentStatedFields</c> applies and the five columns are what the entity maps).
///
/// <para><b>What it pins.</b> (1) the five facts are stored exactly as stated and come back on the owner's pull; (2) a rate stated per acre sits in
/// <c>rate</c>/<c>rate_basis</c> and never in <c>wage_per_person</c> (D7), while a stated <c>wagePerPerson</c> stays the wage; (3) an old phone that
/// sends none of the keys stores NULL in all five and its pulled row carries none of the five keys (P11); (4) a reader who may not hear his words gets
/// the row WITHOUT his phrase but with the gender word, and a reader who may not see wages gets neither the rate nor its basis and is told a wage was
/// withheld; (5) a wrong-kind or over-long value is refused whole, with the pinned sentence, and writes neither the log nor its labour.</para>
///
/// <para><b>NOT RUN by the S6 builder</b> - written for the CTO's database gate. Tagged <c>RequiresPostgres</c>; every fact creates its OWN scratch
/// <c>ssf_labour_stated_*</c> database and drops it on dispose; if Postgres is unreachable it throws (a fact reports FAILED, never a silent pass).</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class LabourStatedFactsRoundTripRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : IAsyncLifetime
{
    private const string AppRoleUser = TestRoleCredentials.AppRoleUser;
    private static string AppRolePassword => TestRoleCredentials.AppRolePassword;

    private static readonly Guid FarmId = Guid.Parse("0d000000-0000-0000-0000-000000000001");
    private static readonly Guid OwnerUserId = Guid.Parse("0d000000-0000-0000-0000-000000000002");
    private static readonly Guid OwnerAccountId = Guid.Parse("0d000000-0000-0000-0000-000000000003");
    private static readonly Guid PlotId = Guid.Parse("0d000000-0000-0000-0000-000000000004");
    private static readonly Guid CropCycleId = Guid.Parse("0d000000-0000-0000-0000-000000000005");
    private static readonly Guid ListenerUserId = Guid.Parse("0d000000-0000-0000-0000-000000000006");
    private static readonly Guid ConfirmerUserId = Guid.Parse("0d000000-0000-0000-0000-000000000007");

    private const string Phrase = "चार बायका, प्रति वेल पाच रुपये";

    // Fix round 1 (finding 1): the amount is said in NUMBER WORDS with no rupee marker - no regex can tell "पाच" here from a count.
    private const string PhraseWithAmountInNumberWords = "चार बायका, प्रति वेल पाच";

    private string _adminConn = string.Empty;
    private string _superuserConn = string.Empty;
    private string _appConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private ServiceProvider? _rootProvider;

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();

        _scratchDbName = $"ssf_labour_stated_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(_adminConn))
        {
            await admin.OpenAsync();
            await using var create = admin.CreateCommand();
            create.CommandText = $"CREATE DATABASE \"{_scratchDbName}\"";
            await create.ExecuteNonQueryAsync();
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
            await GrantNonSsfSchemasToAppRoleAsync(raw);
            await ExecAsync(raw, """
                INSERT INTO ssf.farms ("Id", name, owner_user_id, owner_account_id, created_at_utc, modified_at_utc, weather_radius_km, geo_validation_status)
                VALUES (@farm, 'Labour Stated Farm', @owner, @account, NOW(), NOW(), 3.0, 'Unchecked');
                INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status)
                VALUES (@membership, @farm, @owner, 'PrimaryOwner', NOW(), NOW(), @account, 3);
                INSERT INTO public.users ("Id", phone, display_name, password_hash, credential_created_at_utc, created_at_utc, is_active, auth_mode, preferred_language)
                VALUES (@listener, '9300000331', 'ऐकणारा', 'x', NOW(), NOW(), TRUE, 0, 'mr');
                INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status, permissions, can_manage_labour_records)
                VALUES (gen_random_uuid(), @farm, @listener, 'Mukadam', NOW() - INTERVAL '30 days', NOW(), @account, 3, NULL, FALSE);
                -- fix round 1 (finding 1): a seat that MAY HEAR his words (ConfirmRecords = 128) and sees money (SeeMoney = 1) but holds NO see-wages (2).
                INSERT INTO public.users ("Id", phone, display_name, password_hash, credential_created_at_utc, created_at_utc, is_active, auth_mode, preferred_language)
                VALUES (@confirmer, '9300000332', 'मंजूर करणारा', 'x', NOW(), NOW(), TRUE, 0, 'mr');
                INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status, permissions, can_manage_labour_records)
                VALUES (gen_random_uuid(), @farm, @confirmer, 'Mukadam', NOW() - INTERVAL '30 days', NOW(), @account, 3, 129, FALSE);
                INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
                VALUES (@plot, @farm, 'Plot A', 1.0, NOW(), NOW());
                INSERT INTO ssf.crop_cycles ("Id", farm_id, plot_id, crop_name, stage, start_date, created_at_utc, modified_at_utc)
                VALUES (@cycle, @farm, @plot, 'Grapes', 'Vegetative', DATE '2026-01-01', NOW(), NOW());
                """,
                ("farm", FarmId), ("owner", OwnerUserId), ("account", OwnerAccountId), ("listener", ListenerUserId), ("confirmer", ConfirmerUserId),
                ("membership", Guid.NewGuid()), ("plot", PlotId), ("cycle", CropCycleId));
        }

        var services = new ServiceCollection();
        services.AddLogging();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ShramSafalDb"] = _appConn,
                ["ConnectionStrings:UserDb"] = _appConn,
            }!)
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddShramSafalApi(config);
        services.AddScoped<IIdGenerator, GuidIdGenerator>();
        services.AddScoped<IClock, SystemClock>();
        services.AddSingleton<IEntitlementPolicy, AllowAllEntitlementPolicy>();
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
        catch
        {
            // Best-effort teardown; a leaked scratch DB is harmless.
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 1. THE ROUND TRIP - the five facts are stored as stated and come back; a rate is never the wage.
    // ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_five_facts_a_labour_row_states_are_stored_as_stated_and_come_back_on_the_pull_and_a_rate_never_becomes_the_wage()
    {
        await AssertSuiteRunsAsNonSuperuserOnItsOwnScratchDatabaseAsync();

        var dailyLogId = Guid.NewGuid();
        var stated = Guid.NewGuid();      // all five: per-vine rate, his phrase, a failed check mark, a gender word
        var wageAndAcre = Guid.NewGuid(); // a stated wage AND a separate rate per acre
        var oldPhone = Guid.NewGuid();    // none of the five keys at all
        var unknownWords = Guid.NewGuid(); // a gender / basis word the server does not model
        var perPersonDay = Guid.NewGuid(); // fix round 1: a rate said per person per day, with NO wagePerPerson: the push path must store it as the wage too
        var numberWords = Guid.NewGuid();  // fix round 1: an amount in his phrase as number words, no rupee marker, beside a stated rate

        var push = await RunSyncPushAsync("req-stated-round-trip", dailyLogId, new object[]
        {
            LabourItem(stated, workerCount: 4, extra: new()
            {
                ["sourceText"] = Phrase, ["provenanceVerified"] = false, ["gender"] = "Female", ["rate"] = 5, ["rateBasis"] = "per_vine",
            }),
            LabourItem(wageAndAcre, workerCount: 3, extra: new()
            {
                ["wagePerPerson"] = 400, ["rate"] = 1500, ["rateBasis"] = "per_acre",
            }),
            LabourItem(oldPhone, workerCount: 2, extra: new() { ["wagePerPerson"] = 350 }),
            LabourItem(unknownWords, workerCount: 1, extra: new() { ["gender"] = "woman", ["rate"] = 400, ["rateBasis"] = "daily" }),
            LabourItem(perPersonDay, workerCount: 2, extra: new() { ["rate"] = 450, ["rateBasis"] = "per_person_day" }),
            LabourItem(numberWords, workerCount: 4, extra: new()
            {
                ["sourceText"] = PhraseWithAmountInNumberWords, ["rate"] = 5, ["rateBasis"] = "per_vine",
            }),
        });

        push.IsSuccess.Should().BeTrue("the push must succeed: {0}", push.Error?.ToString() ?? "-");
        var result = Assert.Single(push.Value!.Results);
        result.Status.Should().Be("applied", "error='{0}: {1}'", result.ErrorCode, result.ErrorMessage);

        // ── Stored, read straight off the rows as the superuser ───────────────
        var stored = await ReadStoredAsync(dailyLogId);
        stored.Should().HaveCount(6);

        stored[stated].SourceText.Should().Be(Phrase);
        stored[stated].Verified.Should().BeFalse("a failed check is stored as false, not as 'not stated'");
        stored[stated].Gender.Should().Be("female");
        stored[stated].Rate.Should().Be(5m);
        stored[stated].RateBasis.Should().Be("per_vine");
        stored[stated].Wage.Should().BeNull("five rupees per vine is not five rupees per person");
        stored[stated].Total.Should().BeNull("no total was said: rate x count is never stored (no-multiply)");
        stored[stated].Count.Should().Be(4);

        stored[wageAndAcre].Wage.Should().Be(400m, "a stated wage stays the wage");
        stored[wageAndAcre].Rate.Should().Be(1500m);
        stored[wageAndAcre].RateBasis.Should().Be("per_acre");

        stored[oldPhone].Wage.Should().Be(350m);
        stored[oldPhone].SourceText.Should().BeNull();
        stored[oldPhone].Verified.Should().BeNull();
        stored[oldPhone].Gender.Should().BeNull();
        stored[oldPhone].Rate.Should().BeNull();
        stored[oldPhone].RateBasis.Should().BeNull();

        stored[unknownWords].Gender.Should().BeNull("a word the server does not model is left blank, never stored wrong");
        stored[unknownWords].RateBasis.Should().Be("other", "a basis WAS stated and could not be read: stored as 'other', never lost as blank (blank reads as a day wage)");
        stored[unknownWords].Rate.Should().Be(400m, "the number he said is kept");
        stored[unknownWords].Wage.Should().BeNull("a rate with an unread basis is never a per-person wage");

        // Fix round 1 (finding 3): the push path applies the same rule as the voice path - a rate said per person per day IS the wage.
        stored[perPersonDay].Wage.Should().Be(450m, "it used to store NULL on the push path while the voice path stored the wage");
        stored[perPersonDay].Rate.Should().Be(450m);
        stored[perPersonDay].RateBasis.Should().Be("per_person_day");

        // ── The owner's pull (primary owner: hears his words, sees the money) ─
        var owner = (await PullDailyLogAsync(dailyLogId, OwnerUserId)).Labour!.ToDictionary(e => e.LabourAssignmentId);
        owner[stated].SourceText.Should().Be(Phrase);
        owner[stated].ProvenanceVerified.Should().BeFalse();
        owner[stated].Gender.Should().Be("female");
        owner[stated].Rate.Should().Be(5m);
        owner[stated].RateBasis.Should().Be("per_vine");
        owner[stated].WagePerPerson.Should().BeNull();
        owner[wageAndAcre].WagePerPerson.Should().Be(400m);
        owner[wageAndAcre].Rate.Should().Be(1500m);

        // ── P11: the old phone's row is the bytes it was - none of the five keys are written ───
        var oldJson = JsonSerializer.Serialize(owner[oldPhone], new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var keys = JsonDocument.Parse(oldJson).RootElement.EnumerateObject().Select(p => p.Name).ToList();
        keys.Should().NotContain(["sourceText", "provenanceVerified", "gender", "rate", "rateBasis"]);

        // ── A listener (a seat that is not the speaker, not the primary owner, holds no confirm-records and sees no money) ──
        var listener = (await PullDailyLogAsync(dailyLogId, ListenerUserId)).Labour!.ToDictionary(e => e.LabourAssignmentId);
        listener[stated].SourceText.Should().BeNull("his phrase is his words: a reader who may not hear them is not sent them");
        listener[stated].Gender.Should().Be("female", "a gender word is not his words and not money");
        listener[stated].ProvenanceVerified.Should().BeFalse();
        listener[stated].Rate.Should().BeNull("a rate is a wage: a reader who may not see wages gets no rate");
        listener[stated].RateBasis.Should().BeNull("and not its basis either, so no half of the statement is left lying about");
        listener[stated].WageWithheld.Should().BeTrue("a stated amount withheld by rule says so");

        // ── Fix round 1 (finding 1): a seat that MAY HEAR his words (confirm records + see money) but holds no see-wages ──
        // His phrase for a row that states money can hold the amount as number words, with no rupee marker (a regex cannot tell
        // "पाच" from a count). The row's own stated rate gives it away, so the phrase goes whole - and so does every other phrase of
        // a record that states money (as the content's words do).
        var confirmer = (await PullDailyLogAsync(dailyLogId, ConfirmerUserId)).Labour!.ToDictionary(e => e.LabourAssignmentId);
        confirmer[numberWords].SourceText.Should().BeNull("the row states a rate and he may not see wages: his phrase may hold the amount");
        confirmer[numberWords].Rate.Should().BeNull();
        confirmer[numberWords].RateBasis.Should().BeNull();
        confirmer[numberWords].WageWithheld.Should().BeTrue();
        confirmer[stated].SourceText.Should().BeNull("a phrase that names money itself goes whole too");
        confirmer[stated].Gender.Should().Be("female", "a gender word is not his words and not money");

        // ... while the primary owner (sees money and wages) and the speaker keep every phrase whole.
        owner[numberWords].SourceText.Should().Be(PhraseWithAmountInNumberWords);
        owner[numberWords].Rate.Should().Be(5m);

        output.WriteLine("[EVIDENCE] === labour stated facts round trip (real Npgsql, agrisync_app) ===");
        output.WriteLine($"[EVIDENCE] stated: stored phrase='{stored[stated].SourceText}' mark={stored[stated].Verified} gender={stored[stated].Gender} rate={stored[stated].Rate} basis={stored[stated].RateBasis} wage={stored[stated].Wage?.ToString() ?? "NULL"}");
        output.WriteLine($"[EVIDENCE] listener sees phrase={(listener[stated].SourceText is null ? "withheld" : "SENT")} rate={(listener[stated].Rate is null ? "withheld" : "SENT")}");
    }

    [Fact]
    public async Task A_seat_that_may_hear_his_words_but_not_see_wages_keeps_the_phrase_of_a_record_that_states_no_money_at_all()
    {
        await AssertSuiteRunsAsNonSuperuserOnItsOwnScratchDatabaseAsync();

        var dailyLogId = Guid.NewGuid();
        var plain = Guid.NewGuid();
        var push = await RunSyncPushAsync("req-stated-no-money", dailyLogId, new object[]
        {
            LabourItem(plain, workerCount: 4, extra: new() { ["sourceText"] = "चार बायका, खुरपणी", ["gender"] = "female" }),
        });
        Assert.Single(push.Value!.Results).Status.Should().Be("applied");

        var confirmer = (await PullDailyLogAsync(dailyLogId, ConfirmerUserId)).Labour!.ToDictionary(e => e.LabourAssignmentId);

        confirmer[plain].SourceText.Should().Be("चार बायका, खुरपणी", "nothing on the row or the record states money, so his words reach a seat that may hear them");
        confirmer[plain].Gender.Should().Be("female");
        confirmer[plain].WageWithheld.Should().BeNull("no amount was stated, so none is 'withheld'");
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 2. THE REFUSALS - a wrong kind or an over-long phrase is refused whole, in the pinned words, and writes nothing.
    // ─────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("rate", "five", "create_daily_log labour[].rate must be a number.")]
    [InlineData("provenanceVerified", "yes", "create_daily_log labour[].provenanceVerified must be a boolean.")]
    [InlineData("gender", 3, "create_daily_log labour[].gender must be a string.")]
    [InlineData("rateBasis", 7, "create_daily_log labour[].rateBasis must be a string.")]
    [InlineData("sourceText", 5, "create_daily_log labour[].sourceText must be a string of at most 2000 characters.")]
    public async Task A_wrong_kind_is_refused_whole_with_the_pinned_sentence_and_writes_neither_the_log_nor_its_labour(
        string key, object value, string sentence)
    {
        var dailyLogId = Guid.NewGuid();

        var push = await RunSyncPushAsync($"req-stated-refused-{key}", dailyLogId, new object[]
        {
            LabourItem(Guid.NewGuid(), workerCount: 4, extra: new() { [key] = value }),
        });

        push.IsSuccess.Should().BeTrue("the batch itself succeeds; the one mutation is refused");
        var result = Assert.Single(push.Value!.Results);
        result.Status.Should().Be("failed");
        result.ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
        result.ErrorMessage.Should().Be(sentence);

        (await CountAsync("SELECT COUNT(*) FROM ssf.daily_logs WHERE \"Id\" = @id", dailyLogId)).Should().Be(0, "a refused row is refused WHOLE");
        (await CountAsync("SELECT COUNT(*) FROM ssf.labour_assignments WHERE daily_log_id = @id", dailyLogId)).Should().Be(0);
    }

    [Fact]
    public async Task A_phrase_over_the_cap_is_refused_whole_never_cut_short_and_one_at_the_cap_is_kept_whole()
    {
        var atCap = new string('अ', LabourAssignmentFactory.MaxSourceTextLength);
        var overCap = atCap + "अ";

        var refusedLog = Guid.NewGuid();
        var refused = await RunSyncPushAsync("req-stated-over-cap", refusedLog, new object[]
        {
            LabourItem(Guid.NewGuid(), workerCount: 4, extra: new() { ["sourceText"] = overCap }),
        });
        Assert.Single(refused.Value!.Results).Status.Should().Be("failed");
        (await CountAsync("SELECT COUNT(*) FROM ssf.labour_assignments WHERE daily_log_id = @id", refusedLog)).Should().Be(0);

        var keptLog = Guid.NewGuid();
        var rowId = Guid.NewGuid();
        var kept = await RunSyncPushAsync("req-stated-at-cap", keptLog, new object[]
        {
            LabourItem(rowId, workerCount: 4, extra: new() { ["sourceText"] = atCap }),
        });
        Assert.Single(kept.Value!.Results).Status.Should().Be("applied");
        (await ReadStoredAsync(keptLog))[rowId].SourceText.Should().Be(atCap, "his words at the cap are stored whole, character for character");
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Harness - /sync/push admin-elevated, /sync/pull user-scoped (ADR 0019), as LabourWorkerNamesSyncRealPostgresTests drives them.
    // ─────────────────────────────────────────────────────────────────────────

    private sealed record StoredRow(
        string? SourceText, bool? Verified, string? Gender, decimal? Rate, string? RateBasis, decimal? Wage, decimal? Total, int? Count);

    private async Task<Dictionary<Guid, StoredRow>> ReadStoredAsync(Guid dailyLogId)
    {
        await using var read = new NpgsqlConnection(_superuserConn);
        await read.OpenAsync();
        var stored = new Dictionary<Guid, StoredRow>();
        await using var cmd = read.CreateCommand();
        cmd.CommandText = """
            SELECT "Id", source_text, provenance_verified, gender, rate, rate_basis, wage_per_person, total_cost, worker_count
            FROM ssf.labour_assignments WHERE daily_log_id = @log
            """;
        cmd.Parameters.AddWithValue("log", dailyLogId);
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            stored[reader.GetGuid(0)] = new StoredRow(
                reader.IsDBNull(1) ? null : reader.GetString(1),
                reader.IsDBNull(2) ? null : reader.GetBoolean(2),
                reader.IsDBNull(3) ? null : reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetDecimal(4),
                reader.IsDBNull(5) ? null : reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetDecimal(6),
                reader.IsDBNull(7) ? null : reader.GetDecimal(7),
                reader.IsDBNull(8) ? null : reader.GetInt32(8));
        }

        return stored;
    }

    private async Task<long> CountAsync(string sql, Guid id)
    {
        await using var read = new NpgsqlConnection(_superuserConn);
        await read.OpenAsync();
        return Convert.ToInt64(await ScalarAsync(read, sql, ("id", id)));
    }

    private static Dictionary<string, object?> LabourItem(Guid id, int? workerCount, Dictionary<string, object?> extra)
    {
        var item = new Dictionary<string, object?>
        {
            ["labourAssignmentId"] = id,
            ["engagementType"] = "hired_daily",
            ["workerCount"] = workerCount,
            ["task"] = "छाटणी",
        };
        foreach (var (key, value) in extra)
        {
            item[key] = value;
        }

        return item;
    }

    private async Task<AgriSync.BuildingBlocks.Results.Result<SyncPushResponseDto>> RunSyncPushAsync(
        string clientRequestId, Guid dailyLogId, object[] labour)
    {
        await using var scope = _rootProvider!.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        sp.GetRequiredService<TenantContext>().ElevateToAdminCrossTenant();

        var payload = new Dictionary<string, object?>
        {
            ["dailyLogId"] = dailyLogId,
            ["farmId"] = FarmId,
            ["plotId"] = PlotId,
            ["cropCycleId"] = CropCycleId,
            ["operatorUserId"] = OwnerUserId,
            ["logDate"] = "2026-10-16",
            ["labour"] = labour,
        };

        var command = new PushSyncBatchCommand(
            DeviceId: "device-labour-stated",
            AuthenticatedUserId: OwnerUserId,
            ActorRole: "owner",
            Mutations: new[]
            {
                new PushSyncMutationCommand(clientRequestId, "create_daily_log", JsonSerializer.SerializeToElement(payload)),
            },
            AppVersion: "1.0.18");

        return await sp.GetRequiredService<PushSyncBatchHandler>().HandleAsync(command);
    }

    private async Task<DailyLogDto> PullDailyLogAsync(Guid dailyLogId, Guid readerUserId)
    {
        await using var scope = _rootProvider!.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        sp.GetRequiredService<TenantContext>().SetUserScoped(readerUserId);

        var result = await sp.GetRequiredService<PullSyncChangesHandler>()
            .HandleAsync(new PullSyncChangesQuery(DateTime.UnixEpoch, readerUserId));

        result.IsSuccess.Should().BeTrue("the pull must succeed: {0}", result.Error?.ToString() ?? "-");
        return result.Value!.DailyLogs.Should().ContainSingle(l => l.Id == dailyLogId).Subject;
    }

    private async Task AssertSuiteRunsAsNonSuperuserOnItsOwnScratchDatabaseAsync()
    {
        await using var app = new NpgsqlConnection(_appConn);
        await app.OpenAsync();
        var role = Convert.ToString(await ScalarAsync(app, "SELECT current_user"));
        var canBypass = Convert.ToBoolean(await ScalarAsync(app,
            "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user"));
        var database = Convert.ToString(await ScalarAsync(app, "SELECT current_database()"));

        role.Should().Be(AppRoleUser);
        canBypass.Should().BeFalse("FORCE-RLS must genuinely apply to every write and read in this suite");
        database.Should().Be(_scratchDbName, "the suite must run against its OWN scratch database");

        output.WriteLine($"[PROVISIONING] role={role} superuser_or_bypassrls={canBypass} database={database}");
    }

    private static Task GrantNonSsfSchemasToAppRoleAsync(NpgsqlConnection db)
        => ExecAsync(db, $"""
            GRANT USAGE ON SCHEMA public, analytics TO {AppRoleUser};
            GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, analytics TO {AppRoleUser};
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public, analytics TO {AppRoleUser};
            """);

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

    private static async Task<object?> ScalarAsync(NpgsqlConnection db, string sql, params (string Name, object Value)[] args)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        return await cmd.ExecuteScalarAsync();
    }

    private sealed class AllowAllEntitlementPolicy : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoopAnalyticsWriter : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }
}
