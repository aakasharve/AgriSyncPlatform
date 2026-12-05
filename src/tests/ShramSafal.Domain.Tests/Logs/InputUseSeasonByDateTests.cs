// spec: facts-card-input-truth-2026-11-19 (test app register G42; doctrine P4, P10) - a one-plot input use takes the crop season
// that covered ITS day, by the rule of the per-plot rows, whenever it is worked out again
using FluentAssertions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.ReferenceData.GetScheduleTemplates;
using ShramSafal.Domain.Inputs;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Finance;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class InputUseSeasonByDateTests
{
    private static readonly Guid A = PlotEntryWorld.PlotA;
    private static readonly DateOnly UsedOn = new(2026, 8, 10);

    [Fact]
    public async Task A_rebuild_after_a_new_season_keeps_the_older_uses_crop_day_and_stage()
    {
        var world = new PlotEntryWorld();
        var cane = world.Cycle(A, "ऊस", new DateOnly(2026, 1, 1), end: new DateOnly(2026, 9, 30));
        var caneTemplate = world.Follows(cane, new DateOnly(2026, 1, 15), "वाढ");
        var grape = world.Cycle(A, "द्राक्ष", new DateOnly(2026, 10, 1));
        world.Follows(grape, new DateOnly(2026, 10, 5), "फुटवे");

        var fact = await Rebuilt(world, world.Seasons, UsedOn);

        fact.CropName.Should().Be("ऊस", "the season that covered the day he used it");
        fact.DayZeroDate.Should().Be(new DateOnly(2026, 1, 15));
        fact.DayOfSeason.Should().Be(UsedOn.DayNumber - new DateOnly(2026, 1, 15).DayNumber);
        fact.StageName.Should().Be("वाढ");
        fact.ScheduleTemplateId.Should().Be(caneTemplate);
        fact.DayZeroSource.Should().Be("schedule");
    }

    [Fact]
    public async Task A_use_no_season_covered_takes_nothing_from_a_later_one()
    {
        var world = new PlotEntryWorld();
        var grape = world.Cycle(A, "द्राक्ष", new DateOnly(2026, 10, 1));
        world.Follows(grape, new DateOnly(2026, 10, 5), "फुटवे");

        var fact = await Rebuilt(world, world.Seasons, UsedOn);

        fact.CropName.Should().BeNull("unknown, never the plot's current crop");
        fact.DayZeroDate.Should().BeNull();
        fact.DayOfSeason.Should().BeNull();
        fact.StageName.Should().BeNull();
        fact.ScheduleTemplateId.Should().BeNull();
    }

    [Fact]
    public async Task A_use_dated_before_day_zero_has_its_crop_and_no_day_or_stage()
    {
        var world = new PlotEntryWorld();
        var cane = world.Cycle(A, "ऊस", new DateOnly(2026, 1, 1));
        world.Follows(cane, new DateOnly(2026, 9, 1), "वाढ");

        var fact = await Rebuilt(world, world.Seasons, UsedOn);

        fact.CropName.Should().Be("ऊस");
        fact.DayOfSeason.Should().BeNull();
        fact.StageName.Should().BeNull();
    }

    // The real season reader and schedule engine: the older season, the schedule it followed then, and a new season after it.
    [Fact]
    public async Task Over_the_real_schedule_engine_a_later_season_takes_nothing_from_an_older_use_and_both_derivations_agree()
    {
        var world = new PlotEntryWorld();
        var old = world.Cycle(A, "द्राक्ष", new DateOnly(2026, 1, 1), end: new DateOnly(2026, 9, 30));
        world.Takes(old, world.Library("जुनी अवस्था"), new DateOnly(2026, 7, 20), dayZero: new DateOnly(2026, 8, 1));
        var next = world.Cycle(A, "द्राक्ष", new DateOnly(2026, 10, 1));
        world.Takes(next, world.Library("नवी अवस्था"), new DateOnly(2026, 10, 2), dayZero: new DateOnly(2026, 10, 2));
        var requirement = new ScheduleRequirement(
            world.Repo, Quiet.Of<ISubscriptionReader>(), new GetScheduleTemplatesHandler(world.Repo),
            world.Clock, Quiet.Of<IOwnScheduleStore>(), Options.Create(new PilotOptions()));

        var fact = await Rebuilt(world, new PlotSeasonReader(requirement), UsedOn);

        fact.CropName.Should().Be("द्राक्ष");
        fact.DayZeroDate.Should().Be(new DateOnly(2026, 8, 1));
        fact.DayOfSeason.Should().Be(9);
        fact.StageName.Should().Be("जुनी अवस्था");
    }

    private static async Task<InputUseFact> Rebuilt(PlotEntryWorld world, IPlotSeasonsByDate seasons, DateOnly day)
    {
        var uses = new OneUse(new UsedInput(
            PlotEntryWorld.FarmId, A, "A", Guid.NewGuid(), Guid.NewGuid(), PlotEntryWorld.Owner, day, Guid.NewGuid(), 0, "सल्फर",
            null, null, 2m, "kg", null, null, null, null, null, null));

        (await new InputUseDerivation(uses, world.Repo, seasons, new PlotEntryWorld.RandomIds(), world.Clock)
            .RebuildFarmAsync(PlotEntryWorld.FarmId)).Should().Be(1);

        return uses.Facts.Should().ContainSingle().Subject;
    }

    private sealed class OneUse(UsedInput use) : IInputUseStore
    {
        public List<InputUseFact> Facts { get; } = [];

        public Task<IReadOnlyList<UsedInput>> ReadCurrentUsesAsync(
            Guid farmId, Guid? sourceDailyLogId, DateOnly? from, DateOnly? to, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<UsedInput>>([use]);

        public Task ReplaceAsync(
            Guid farmId, IReadOnlyCollection<Guid> inputItemIds, IReadOnlyList<InputUseFact> facts,
            IReadOnlyList<InputUseIngredient> ingredients, CancellationToken ct = default)
        {
            Facts.AddRange(facts);
            return Task.CompletedTask;
        }

        public Task<IReadOnlyList<InputUseLedgerRow>> ReadLedgerAsync(Guid farmId, DateOnly from, DateOnly to, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<InputUseLedgerRow>>([]);
    }
}
