// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A3 - the farm's stated acres)
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.UseCases.Farms.StatedArea;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Tests.Work.Handlers;
using Xunit;

namespace ShramSafal.Domain.Tests.Farms;

/// <summary>
/// The acres an owner STATES about his farm ("माझी शेती इतके एकर आहे"). It is the owner's own statement, stored beside the mapped and the
/// government areas and never replacing, rounding or correcting them (doctrine P1: a number the farmer said is kept as he said it; nothing is derived
/// from it). Only the farm's owners (PrimaryOwner, SecondaryOwner) read or write it, and only on THEIR farm (E4: both directions).
/// </summary>
public sealed class FarmStatedAreaTests
{
    private static readonly Guid PrimaryId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid SecondaryId = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid WorkerId = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid MukadamId = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly Guid StrangerId = Guid.Parse("55555555-5555-5555-5555-555555555555");
    private static readonly Guid OtherPrimaryId = Guid.Parse("66666666-6666-6666-6666-666666666666");
    private static readonly Guid FarmA = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid FarmB = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly DateTime Created = new(2026, 12, 1, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Now = new(2026, 12, 10, 9, 30, 0, DateTimeKind.Utc);

    private sealed class Clock(DateTime now) : IClock
    {
        public DateTime UtcNow { get; } = now;
    }

    /// <summary>Two farms: A (primary + secondary owner, a mukadam, a worker) and B (its own primary owner).</summary>
    private sealed class Repo : StubShramSafalRepository
    {
        public Dictionary<Guid, Farm> Farms { get; } = new()
        {
            [FarmA] = Farm.Create(FarmA, "Patil Farm", PrimaryId, Created),
            [FarmB] = Farm.Create(FarmB, "Pawar Farm", OtherPrimaryId, Created),
        };

        public Dictionary<(Guid Farm, Guid User), AppRole> Seats { get; } = new()
        {
            [(FarmA, PrimaryId)] = AppRole.PrimaryOwner,
            [(FarmA, SecondaryId)] = AppRole.SecondaryOwner,
            [(FarmA, MukadamId)] = AppRole.Mukadam,
            [(FarmA, WorkerId)] = AppRole.Worker,
            [(FarmB, OtherPrimaryId)] = AppRole.PrimaryOwner,
        };

        public List<AuditEvent> Audit { get; } = [];
        public int Saves { get; private set; }

        public override Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult(Farms.GetValueOrDefault(farmId));

        public override Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(Seats.TryGetValue((farmId, userId), out var role) ? (AppRole?)role : null);

        public override Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default)
        {
            Audit.Add(auditEvent);
            return Task.CompletedTask;
        }

        public override Task SaveChangesAsync(CancellationToken ct = default)
        {
            Saves++;
            return Task.CompletedTask;
        }
    }

    private static SetFarmStatedAreaHandler Setter(Repo repo) => new(repo, new Clock(Now));

    private static GetFarmStatedAreaHandler Getter(Repo repo) => new(repo);

    // ── the entity ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void A_new_farm_states_no_area_and_the_other_areas_are_untouched_when_one_is_stated()
    {
        var farm = Farm.Create(FarmA, "Patil Farm", PrimaryId, Created);
        Assert.Null(farm.StatedAreaAcres);
        Assert.Null(farm.StatedAreaSetAtUtc);

        farm.SetStatedArea(12.5m, Now);

        Assert.Equal(12.5m, farm.StatedAreaAcres);
        Assert.Equal(Now, farm.StatedAreaSetAtUtc);
        Assert.Equal(Now, farm.ModifiedAtUtc);
        Assert.Null(farm.TotalMappedAreaAcres);
        Assert.Null(farm.TotalGovtAreaAcres);
    }

    [Theory]
    [InlineData("0.0001")]
    [InlineData("1")]
    [InlineData("2.5")]
    [InlineData("100000")]
    public void The_entity_accepts_a_positive_area_up_to_one_lakh_acres(string acres)
    {
        var farm = Farm.Create(FarmA, "Patil Farm", PrimaryId, Created);

        farm.SetStatedArea(decimal.Parse(acres, System.Globalization.CultureInfo.InvariantCulture), Now);

        Assert.Equal(decimal.Parse(acres, System.Globalization.CultureInfo.InvariantCulture), farm.StatedAreaAcres);
    }

    [Theory]
    [InlineData("0")]
    [InlineData("-1")]
    [InlineData("-0.0001")]
    [InlineData("100000.0001")]
    [InlineData("100001")]
    [InlineData("79228162514264337593543950335")]
    [InlineData("0.00004")]
    public void The_entity_refuses_zero_negative_and_over_one_lakh_and_changes_nothing(string acres)
    {
        var farm = Farm.Create(FarmA, "Patil Farm", PrimaryId, Created);
        farm.SetStatedArea(3m, Created);

        Assert.Throws<ArgumentOutOfRangeException>(() =>
            farm.SetStatedArea(decimal.Parse(acres, System.Globalization.CultureInfo.InvariantCulture), Now));

        Assert.Equal(3m, farm.StatedAreaAcres);
        Assert.Equal(Created, farm.StatedAreaSetAtUtc);
    }

    [Fact]
    public void The_entity_keeps_four_decimals_so_what_is_read_back_is_exactly_what_is_stored()
    {
        var farm = Farm.Create(FarmA, "Patil Farm", PrimaryId, Created);

        farm.SetStatedArea(2.123456m, Now);

        Assert.Equal(2.1235m, farm.StatedAreaAcres);
    }

    [Fact]
    public void An_owner_may_restate_the_area_and_the_time_moves_with_it()
    {
        var farm = Farm.Create(FarmA, "Patil Farm", PrimaryId, Created);
        farm.SetStatedArea(3m, Created);

        farm.SetStatedArea(4m, Now);

        Assert.Equal(4m, farm.StatedAreaAcres);
        Assert.Equal(Now, farm.StatedAreaSetAtUtc);
    }

    // ── the door: who may write ──────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("primary")]
    [InlineData("secondary")]
    public async Task A_primary_or_secondary_owner_states_the_area_with_one_audit_row_and_one_save(string who)
    {
        var repo = new Repo();
        var actor = who == "primary" ? PrimaryId : SecondaryId;

        var result = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, actor, 7.25m, "1.0.18", "device-9", "sha256:abc"));

        Assert.True(result.IsSuccess);
        Assert.Equal(7.25m, repo.Farms[FarmA].StatedAreaAcres);
        Assert.Equal(Now, repo.Farms[FarmA].StatedAreaSetAtUtc);
        Assert.Equal(1, repo.Saves);
        var audit = Assert.Single(repo.Audit);
        Assert.Equal("Farm", audit.EntityType);
        Assert.Equal(SetFarmStatedAreaHandler.AreaSetAction, audit.Action);
        Assert.Equal(new UserId(actor), audit.ActorUserId);
        var payload = JsonDocument.Parse(audit.Payload).RootElement;
        Assert.Equal(JsonValueKind.Null, payload.GetProperty("old").ValueKind);
        Assert.Equal(7.25m, payload.GetProperty("new").GetDecimal());
        Assert.Null(repo.Farms[FarmB].StatedAreaAcres);
    }

    [Fact]
    public async Task Restating_records_the_old_value_in_the_audit_row()
    {
        var repo = new Repo();
        await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, PrimaryId, 3m));

        await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, SecondaryId, 5m));

        Assert.Equal(2, repo.Audit.Count);
        var payload = JsonDocument.Parse(repo.Audit.Last().Payload).RootElement;
        Assert.Equal(3m, payload.GetProperty("old").GetDecimal());
        Assert.Equal(5m, payload.GetProperty("new").GetDecimal());
    }

    [Theory]
    [InlineData("mukadam")]
    [InlineData("worker")]
    [InlineData("stranger")]
    [InlineData("other-farms-owner")]
    public async Task Nobody_else_may_state_the_area_and_nothing_is_written(string who)
    {
        var repo = new Repo();
        var actor = who switch { "mukadam" => MukadamId, "worker" => WorkerId, "stranger" => StrangerId, _ => OtherPrimaryId };

        var result = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, actor, 7m));

        Assert.True(result.IsFailure);
        Assert.Equal(ShramSafalErrors.Forbidden.Code, result.Error.Code);
        Assert.Null(repo.Farms[FarmA].StatedAreaAcres);
        Assert.Equal(0, repo.Saves);
        Assert.Empty(repo.Audit);
    }

    [Fact]
    public async Task E4_each_owner_reaches_only_his_own_farm_in_both_directions()
    {
        var repo = new Repo();

        var aOnB = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmB, PrimaryId, 9m));
        var bOnA = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, OtherPrimaryId, 9m));
        var aOnA = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, PrimaryId, 2m));
        var bOnB = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmB, OtherPrimaryId, 4m));

        Assert.Equal(ShramSafalErrors.Forbidden.Code, aOnB.Error.Code);
        Assert.Equal(ShramSafalErrors.Forbidden.Code, bOnA.Error.Code);
        Assert.True(aOnA.IsSuccess);
        Assert.True(bOnB.IsSuccess);
        Assert.Equal(2m, repo.Farms[FarmA].StatedAreaAcres);
        Assert.Equal(4m, repo.Farms[FarmB].StatedAreaAcres);
    }

    [Fact]
    public async Task A_missing_farm_is_not_found_and_an_empty_ask_is_invalid()
    {
        var repo = new Repo();

        var noFarm = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(Guid.NewGuid(), PrimaryId, 3m));
        var noFarmId = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(Guid.Empty, PrimaryId, 3m));
        var noActor = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, Guid.Empty, 3m));

        Assert.Equal(ShramSafalErrors.FarmNotFound.Code, noFarm.Error.Code);
        Assert.Equal(ShramSafalErrors.InvalidCommand.Code, noFarmId.Error.Code);
        Assert.Equal(ShramSafalErrors.InvalidCommand.Code, noActor.Error.Code);
        Assert.Equal(0, repo.Saves);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("0")]
    [InlineData("-3")]
    [InlineData("100001")]
    [InlineData("0.00004")]
    public async Task An_acres_value_outside_the_rule_is_refused_with_its_own_error_and_nothing_is_written(string? acres)
    {
        var repo = new Repo();
        decimal? value = acres is null ? null : decimal.Parse(acres, System.Globalization.CultureInfo.InvariantCulture);

        var result = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, PrimaryId, value));

        Assert.True(result.IsFailure);
        Assert.Equal(ShramSafalErrors.StatedAreaInvalid.Code, result.Error.Code);
        Assert.Null(repo.Farms[FarmA].StatedAreaAcres);
        Assert.Equal(0, repo.Saves);
    }

    [Fact]
    public async Task A_non_owner_is_refused_before_the_value_is_looked_at_so_the_door_does_not_leak_the_rule()
    {
        var repo = new Repo();

        var result = await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, WorkerId, -5m));

        Assert.Equal(ShramSafalErrors.Forbidden.Code, result.Error.Code);
    }

    // ── the read ─────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_read_says_null_until_something_is_stated_then_the_value_and_when()
    {
        var repo = new Repo();

        var before = await Getter(repo).HandleAsync(new GetFarmStatedAreaQuery(FarmA, PrimaryId));
        Assert.True(before.IsSuccess);
        Assert.Null(before.Value.Acres);
        Assert.Null(before.Value.SetAtUtc);

        await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, PrimaryId, 6.5m));

        var after = await Getter(repo).HandleAsync(new GetFarmStatedAreaQuery(FarmA, SecondaryId));
        Assert.True(after.IsSuccess);
        Assert.Equal(6.5m, after.Value.Acres);
        Assert.Equal(Now, after.Value.SetAtUtc);
    }

    [Theory]
    [InlineData("mukadam")]
    [InlineData("worker")]
    [InlineData("stranger")]
    [InlineData("other-farms-owner")]
    public async Task Only_the_farms_owners_may_read_it_and_the_refusal_is_the_same_for_every_other_person(string who)
    {
        var repo = new Repo();
        await Setter(repo).HandleAsync(new SetFarmStatedAreaCommand(FarmA, PrimaryId, 6.5m));
        var actor = who switch { "mukadam" => MukadamId, "worker" => WorkerId, "stranger" => StrangerId, _ => OtherPrimaryId };

        var result = await Getter(repo).HandleAsync(new GetFarmStatedAreaQuery(FarmA, actor));

        Assert.True(result.IsFailure);
        Assert.Equal(ShramSafalErrors.Forbidden.Code, result.Error.Code);
    }

    [Fact]
    public async Task The_read_of_a_missing_farm_is_not_found()
    {
        var result = await Getter(new Repo()).HandleAsync(new GetFarmStatedAreaQuery(Guid.NewGuid(), PrimaryId));

        Assert.Equal(ShramSafalErrors.FarmNotFound.Code, result.Error.Code);
    }
}
