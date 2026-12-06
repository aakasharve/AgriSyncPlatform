// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G15; founder 19 Nov; doctrine E3, E5, E8, P11)
//
// The farm's "ask for the product packet photo every time" switch on a real Postgres as agrisync_app (E3 first). Off for
// every farm; turned by the farm's owner through the production handler and repository under the farm's own row scope,
// with who and when in one audit row; told to every reader of that farm on the pull only while on. Migration
// 20261206011602_AddFarmPacketPhotoAskSwitch adds one column: Down() drops only it and refuses while any farm has it on.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Application.UseCases.Farms.FarmSetup;
using ShramSafal.Application.UseCases.Farms.SetAskPacketPhoto;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Farms;

[Trait("Category", "RequiresPostgres")]
public sealed class PacketPhotoAskSwitchRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string MigrationBefore = "20261206010521_AddTestSampleSent";
    private const string Switch = "farm.packet_photo_ask.set";

    private static Dictionary<string, object?> SwitchPayload(bool ask) => new() { ["farmId"] = FarmA, ["ask"] = ask };

    [Fact]
    public async Task The_phones_change_arrives_through_the_push_door_and_only_the_owner_is_obeyed()
    {
        await AssertAppRoleIsNotVacuousAsync();

        foreach (var person in new[] { CoOwner, Mukadam, Worker })
        {
            var notHis = await PushAsync(person, Switch, $"g15-{person:N}", SwitchPayload(true));
            notHis.Status.Should().NotBe("applied");
            notHis.ErrorCode.Should().Be("ShramSafal.Forbidden");
            notHis.ErrorMessage.Should().Be("User is not allowed to modify this farm.");
        }

        var stranger = await PushAsync(OwnerB, Switch, "g15-other-owner", SwitchPayload(true));
        stranger.ErrorCode.Should().Be("ShramSafal.Forbidden");
        stranger.ErrorMessage.Should().Be("User is not a member of the target farm.");

        var nullValue = new Dictionary<string, object?> { ["farmId"] = FarmA, ["ask"] = null };
        (await PushAsync(Owner, Switch, "g15-null", nullValue)).ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
        var extra = SwitchPayload(true);
        extra["required"] = true;
        (await PushAsync(Owner, Switch, "g15-extra", extra)).ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
        (await OnAsync()).Should().Be("0");
        (await ChangesAsync()).Should().Be("0");

        var on = await PushAppliedAsync(Owner, Switch, "g15-on", SwitchPayload(true));
        JsonSerializer.Serialize(on.Data, new JsonSerializerOptions(JsonSerializerDefaults.Web)).Should().Contain("\"ask\":true");
        await PushAppliedAsync(Owner, Switch, "g15-on-again", SwitchPayload(true));
        (await OnAsync()).Should().Be("1");
        (await ChangesAsync()).Should().Be("1");
        ScopeOf((await PullAsync(Worker)).Root, FarmA).GetProperty("askPacketPhoto").GetBoolean().Should().BeTrue();

        await PushAppliedAsync(Owner, Switch, "g15-off", SwitchPayload(false));
        (await OnAsync()).Should().Be("0");
        (await ChangesAsync()).Should().Be("2");
    }

    [Fact]
    public async Task Only_the_owner_turns_it_and_every_reader_of_that_farm_is_told_only_while_it_is_on()
    {
        await AssertAppRoleIsNotVacuousAsync();
        (await OnAsync()).Should().Be("0", "every farm, old and new, is off");
        (await PullAsync(Owner)).Body.Should().NotContain("askPacketPhoto", "off is no key at all (P11)");

        foreach (var person in new[] { CoOwner, Mukadam, Worker })
        {
            var refused = await TurnAsync(person, true);
            refused.Error.Code.Should().Be("ShramSafal.Forbidden", $"{person} is not the owner");
        }

        (await OnAsync()).Should().Be("0");
        (await ChangesAsync()).Should().Be("0");

        var on = await TurnAsync(Owner, true);
        on.IsSuccess.Should().BeTrue();
        (await TurnAsync(Owner, true)).IsSuccess.Should().BeTrue("the same value again is a success");

        (await OnAsync()).Should().Be("1");
        (await ChangesAsync()).Should().Be("1", "one real change, one row");
        (await ScalarAsync($"SELECT actor_user_id::text FROM ssf.audit_events WHERE farm_id = '{FarmA}' AND action = 'AskPacketPhotoSwitchSet'"))
            .Should().Be(Owner.ToString(), "who turned it is recorded");

        foreach (var reader in new[] { Owner, CoOwner, Mukadam, Worker })
        {
            var (_, root) = await PullAsync(reader, since: DateTime.UtcNow);
            ScopeOf(root, FarmA).GetProperty("askPacketPhoto").GetBoolean().Should().BeTrue($"{reader} is told, even by a pull that is already up to date");
        }

        (await PullAsync(OwnerB)).Body.Should().NotContain("askPacketPhoto", "another farm is not asked");

        (await TurnAsync(Owner, false)).IsSuccess.Should().BeTrue();
        (await ChangesAsync()).Should().Be("2");
        (await PullAsync(Worker)).Body.Should().NotContain("askPacketPhoto");
    }

    [Fact]
    public async Task Down_drops_only_the_column_and_refuses_while_a_farm_has_it_on()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var farms = await FingerprintAsync();
        var policies = await PoliciesAsync();

        await MigrateShramSafalToAsync(MigrationBefore);

        (await ColumnsAsync()).Should().Be("0");
        (await FingerprintAsync()).Should().Be(farms, "no farm is rewritten or removed (E5)");
        (await PoliciesAsync()).Should().Be(policies);

        await MigrateShramSafalToAsync(null);

        (await ColumnsAsync()).Should().Be("1");
        (await OnAsync()).Should().Be("0");

        (await TurnAsync(Owner, true)).IsSuccess.Should().BeTrue();
        var down = async () => await MigrateShramSafalToAsync(MigrationBefore);

        (await down.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should()
            .StartWith("Down refused: 1 farm(s) have the packet photo switch turned on").And.EndWith("Nothing changed.");
        (await ColumnsAsync()).Should().Be("1");
        (await OnAsync()).Should().Be("1");
    }

    private sealed class Clock : IClock
    {
        public DateTime UtcNow => DateTime.UtcNow;
    }

    /// <summary>The production handler and repository on the app role, under farm A's own row scope.</summary>
    private async Task<Result<AskPacketPhotoResult>> TurnAsync(Guid person, bool ask)
    {
        await using var db = Db(AppConn);
        return await RlsIdentityScope.RunAsFarmAsync(
            db,
            FarmA,
            AccountA,
            actorUserId: person,
            token => new SetAskPacketPhotoHandler(new ShramSafalRepository(db), new Clock()).HandleAsync(
                new SetAskPacketPhotoCommand(FarmA, ask, new FarmSetupCaller(person, Guid.NewGuid().ToString("N"), "1.0.18", "g15-test")),
                token));
    }

    private static JsonElement ScopeOf(JsonElement root, Guid farm) =>
        root.GetProperty("accessScopes").EnumerateArray().Single(s => s.GetProperty("farmId").GetGuid() == farm);

    private Task<string> OnAsync() => ScalarAsync("SELECT count(*)::text FROM ssf.farms WHERE ask_packet_photo_every_time");

    private Task<string> ChangesAsync() => ScalarAsync(
        $"SELECT count(*)::text FROM ssf.audit_events WHERE farm_id = '{FarmA}' AND action = 'AskPacketPhotoSwitchSet'");

    private Task<string> ColumnsAsync() => ScalarAsync(
        "SELECT count(*)::text FROM information_schema.columns WHERE table_schema = 'ssf' AND table_name = 'farms' AND column_name = 'ask_packet_photo_every_time'");

    private Task<string> PoliciesAsync() => ScalarAsync(
        "SELECT count(*)::text FROM pg_policies WHERE schemaname = 'ssf' AND tablename = 'farms'");

    private Task<string> FingerprintAsync() => ScalarAsync(
        """SELECT count(*)::text || ':' || md5(coalesce(string_agg("Id"::text || name || money_private_to_holder::text, ',' ORDER BY "Id"), '')) FROM ssf.farms""");

    private async Task<string> ScalarAsync(string sql)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? string.Empty;
    }

    private static ShramSafalDbContext Db(string connection) =>
        new(new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(connection).Options);

    private async Task MigrateShramSafalToAsync(string? target)
    {
        await using var db = Db(SuperuserConn);
        if (target is null)
        {
            await db.Database.MigrateAsync();
        }
        else
        {
            await db.Database.GetService<IMigrator>().MigrateAsync(target);
        }
    }
}
