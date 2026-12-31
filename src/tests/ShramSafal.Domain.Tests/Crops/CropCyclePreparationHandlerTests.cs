// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2)
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.UseCases.CropCycles.CreateCropCycle;
using ShramSafal.Application.UseCases.CropCycles.SetCropCycleDayOne;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Tests.Analytics;
using Xunit;

namespace ShramSafal.Domain.Tests.Crops;

/// <summary>
/// R16 L5 - the two server doors of land preparation: a season created with a preparation day (and a day 1 when he knew it), and
/// "लागवड झाली? दिवस १ निवडा" recording day 1 once. A refusal writes nothing; a repeat of the same day writes nothing.
/// </summary>
public sealed class CropCyclePreparationHandlerTests
{
    // 10:00 UTC = 15:30 in India: the farm's today is 16 Dec 2026.
    private static readonly DateTime Now = new(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 12, 16);
    private static readonly Guid FarmGuid = Guid.NewGuid();
    private static readonly Guid PlotGuid = Guid.NewGuid();
    private static readonly Guid Actor = Guid.NewGuid();

    // ---- create_crop_cycle with a preparation day ---------------------------------------------------------------------

    [Fact]
    public async Task Create_keeps_the_preparation_day_as_the_season_start_and_no_day_one()
    {
        var repo = new PrepRepo();
        var prep = Today.AddDays(-4);

        var result = await CreateHandler(repo).HandleAsync(Create(prep, prep));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Description : "");
        var saved = repo.Added.Should().ContainSingle().Subject;
        saved.StartDate.Should().Be(prep);
        saved.PreparationStartedOn.Should().Be(prep);
        saved.DayOne.Should().BeNull();
        result.Value!.PreparationStartedOn.Should().Be(prep);
        result.Value.DayOneOn.Should().BeNull();
        repo.Audit.Should().ContainSingle();
    }

    [Fact]
    public async Task Create_with_both_days_keeps_day_one()
    {
        var repo = new PrepRepo();
        var prep = Today.AddDays(-22);

        var result = await CreateHandler(repo).HandleAsync(Create(prep, prep, Today.AddDays(-14)));

        result.IsSuccess.Should().BeTrue();
        result.Value!.DayOneOn.Should().Be(Today.AddDays(-14));
        repo.Added.Single().DayOne.Should().Be(Today.AddDays(-14));
    }

    [Theory]
    [InlineData(-3, -5, null)] // the preparation day is not the season's start
    [InlineData(2, 2, null)]   // a preparation day after the farm's tomorrow (R17 item 21: tomorrow itself is kept, as a record is)
    [InlineData(-4, -4, -5)]   // day 1 before the preparation
    [InlineData(-4, -4, 2)]    // day 1 after the farm's tomorrow
    public async Task Create_refuses_preparation_days_that_cannot_be_true_and_writes_nothing(int start, int prep, int? dayOne)
    {
        var repo = new PrepRepo();

        var result = await CreateHandler(repo).HandleAsync(Create(Today.AddDays(start), Today.AddDays(prep), dayOne is { } d ? Today.AddDays(d) : null));

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(ShramSafalErrors.CropCyclePreparationInvalid);
        repo.Added.Should().BeEmpty();
        repo.Audit.Should().BeEmpty();
    }

    [Fact]
    public async Task Create_refuses_a_day_one_without_a_preparation_day()
    {
        var repo = new PrepRepo();

        var result = await CreateHandler(repo).HandleAsync(Create(Today.AddDays(-3), null, Today.AddDays(-1)));

        result.Error.Should().Be(ShramSafalErrors.CropCyclePreparationInvalid);
        repo.Added.Should().BeEmpty();
    }

    [Fact]
    public async Task An_ordinary_create_is_unchanged()
    {
        var repo = new PrepRepo();

        var result = await CreateHandler(repo).HandleAsync(Create(Today.AddDays(-10), null));

        result.IsSuccess.Should().BeTrue();
        result.Value!.StartDate.Should().Be(Today.AddDays(-10));
        result.Value.PreparationStartedOn.Should().BeNull();
        result.Value.DayOneOn.Should().BeNull();
    }

    // ---- cropcycle.day_one.set ----------------------------------------------------------------------------------------

    [Fact]
    public async Task Day_one_is_recorded_once_with_an_audit_row_and_the_season_start_stays()
    {
        var prep = Today.AddDays(-5);
        var repo = new PrepRepo { Cycle = InPreparation(prep) };

        var result = await DayOneHandler(repo).HandleAsync(DayOne(Today.AddDays(-1)));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Description : "");
        result.Value!.DayOneOn.Should().Be(Today.AddDays(-1));
        result.Value.StartDate.Should().Be(prep);
        repo.Cycle!.DayOne.Should().Be(Today.AddDays(-1));
        repo.Audit.Should().ContainSingle().Which.Action.Should().Be("DayOneRecorded");
        repo.Saves.Should().Be(1);
    }

    [Fact]
    public async Task The_same_day_again_is_a_success_that_writes_nothing()
    {
        var repo = new PrepRepo { Cycle = InPreparation(Today.AddDays(-5)) };
        await DayOneHandler(repo).HandleAsync(DayOne(Today));

        var again = await DayOneHandler(repo).HandleAsync(DayOne(Today));

        again.IsSuccess.Should().BeTrue();
        repo.Audit.Should().ContainSingle();
        repo.Saves.Should().Be(1);
    }

    [Fact]
    public async Task Another_day_after_one_was_recorded_is_a_conflict()
    {
        var repo = new PrepRepo { Cycle = InPreparation(Today.AddDays(-5)) };
        await DayOneHandler(repo).HandleAsync(DayOne(Today.AddDays(-2)));

        var other = await DayOneHandler(repo).HandleAsync(DayOne(Today));

        other.Error.Should().Be(ShramSafalErrors.CropCycleDayOneAlreadyRecorded);
        repo.Cycle!.DayOneOn.Should().Be(Today.AddDays(-2));
    }

    [Fact]
    public async Task A_season_with_no_preparation_is_refused()
    {
        var repo = new PrepRepo
        {
            Cycle = CropCycle.Create(Guid.NewGuid(), new FarmId(FarmGuid), PlotGuid, "Sugarcane", "unstated", Today.AddDays(-9), null, Now),
        };

        var result = await DayOneHandler(repo).HandleAsync(DayOne(Today));

        result.Error.Should().Be(ShramSafalErrors.CropCycleNoPreparation);
        repo.Saves.Should().Be(0);
    }

    [Theory]
    [InlineData(-6)] // before the preparation day
    [InlineData(2)]  // after the farm's tomorrow (R17 item 21: tomorrow itself is kept, as a record is)
    public async Task A_day_one_that_cannot_be_true_is_refused(int offset)
    {
        var repo = new PrepRepo { Cycle = InPreparation(Today.AddDays(-5)) };

        var result = await DayOneHandler(repo).HandleAsync(DayOne(Today.AddDays(offset)));

        result.Error.Should().Be(ShramSafalErrors.CropCycleDayOneInvalid);
        repo.Cycle!.InPreparation.Should().BeTrue();
        repo.Saves.Should().Be(0);
    }

    [Fact]
    public async Task A_day_one_on_the_farms_tomorrow_is_recorded_as_a_record_dated_tomorrow_is_kept()
    {
        var repo = new PrepRepo { Cycle = InPreparation(Today.AddDays(-5)) };

        var result = await DayOneHandler(repo).HandleAsync(DayOne(Today.AddDays(1)));

        result.IsSuccess.Should().BeTrue();
        repo.Cycle!.DayOneOn.Should().Be(Today.AddDays(1));
    }

    [Theory]
    [InlineData(1, 1, null)] // a preparation day on the farm's tomorrow
    [InlineData(-4, -4, 1)]  // day 1 on the farm's tomorrow
    public async Task Create_keeps_a_preparation_season_dated_the_farms_tomorrow_as_a_record_is_kept(int start, int prep, int? dayOne)
    {
        var repo = new PrepRepo();

        var result = await CreateHandler(repo).HandleAsync(Create(Today.AddDays(start), Today.AddDays(prep), dayOne is { } d ? Today.AddDays(d) : null));

        result.IsSuccess.Should().BeTrue();
        repo.Added.Should().ContainSingle();
    }

    [Fact]
    public async Task A_season_on_another_plot_or_farm_answers_as_not_found()
    {
        var repo = new PrepRepo { Cycle = InPreparation(Today.AddDays(-5)) };

        var result = await DayOneHandler(repo).HandleAsync(DayOne(Today) with { PlotId = Guid.NewGuid() });

        result.Error.Should().Be(ShramSafalErrors.CropCycleNotFound);
    }

    [Fact]
    public async Task A_person_who_is_not_a_member_is_forbidden()
    {
        var repo = new PrepRepo { Cycle = InPreparation(Today.AddDays(-5)), Member = false };

        var result = await DayOneHandler(repo).HandleAsync(DayOne(Today));

        result.Error.Should().Be(ShramSafalErrors.Forbidden);
        repo.Cycle!.InPreparation.Should().BeTrue();
    }

    // ---- helpers ------------------------------------------------------------------------------------------------------

    private static CropCycle InPreparation(DateOnly prep) =>
        CropCycle.Create(Guid.NewGuid(), new FarmId(FarmGuid), PlotGuid, "Sugarcane", "unstated", prep, null, Now.AddDays(-1), prep);

    private static CreateCropCycleCommand Create(DateOnly start, DateOnly? prep, DateOnly? dayOne = null) =>
        new(FarmGuid, PlotGuid, "Sugarcane", CropCycle.UnstatedStage, start, null, Actor,
            CropCycleId: Guid.NewGuid(), PreparationStartedOn: prep, DayOneOn: dayOne);

    private SetCropCycleDayOneCommand DayOne(DateOnly day) => new(FarmGuid, PlotGuid, CycleIdOf(), day, Actor);

    private Guid _cycleId;
    private Guid CycleIdOf() => _cycleId;

    private CreateCropCycleHandler CreateHandler(PrepRepo repo) =>
        new(repo, new SequentialIdGenerator(), new FixedClock(Now), new AllowEntitlementPolicy());

    private SetCropCycleDayOneHandler DayOneHandler(PrepRepo repo)
    {
        _cycleId = repo.Cycle?.Id ?? Guid.NewGuid();
        return new SetCropCycleDayOneHandler(repo, new FixedClock(Now));
    }

    private sealed class PrepRepo : Work.Handlers.StubShramSafalRepository
    {
        private readonly Farm _farm = Farm.Create(new FarmId(FarmGuid), "Test farm", new UserId(Actor), Now.AddDays(-30));
        private readonly Plot _plot = Plot.Create(PlotGuid, new FarmId(FarmGuid), "S4", 1.0m, Now.AddDays(-30));

        public CropCycle? Cycle { get; set; }
        public bool Member { get; set; } = true;
        public List<CropCycle> Added { get; } = [];
        public List<AuditEvent> Audit { get; } = [];
        public int Saves { get; private set; }

        public override Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult<Farm?>(farmId == FarmGuid ? _farm : null);

        public override Task<Plot?> GetPlotByIdAsync(Guid plotId, CancellationToken ct = default) =>
            Task.FromResult<Plot?>(plotId == PlotGuid ? _plot : null);

        public override Task<bool> IsUserMemberOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(Member && farmId == FarmGuid && userId == Actor);

        public override Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult<AppRole?>(AppRole.PrimaryOwner);

        public override Task<List<CropCycle>> GetCropCyclesByPlotIdAsync(Guid plotId, CancellationToken ct = default) =>
            Task.FromResult(new List<CropCycle>());

        public override Task AddCropCycleAsync(CropCycle cropCycle, CancellationToken ct = default)
        {
            Added.Add(cropCycle);
            return Task.CompletedTask;
        }

        public override Task<CropCycle?> GetCropCycleByIdAsync(Guid cropCycleId, CancellationToken ct = default) =>
            Task.FromResult(Cycle is not null && Cycle.Id == cropCycleId ? Cycle : null);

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
}
