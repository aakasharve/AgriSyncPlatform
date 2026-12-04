// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - with several plots picked the phone sends no PlotId: every picked plot is
// in the parse context (farmContext.selection[].selectedPlotIds), and each is checked as a single PlotId is.
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class PickedPlotsParseTests
{
    private static readonly DateTime Now = new(2026, 12, 4, 9, 0, 0, DateTimeKind.Utc);

    private sealed record Rigged(ParseWorld World, VsRig Rig, string Mine, string AlsoMine, string Theirs);

    private static Rigged Farms()
    {
        var rig = VsRig.Create();
        var world = ParseWorld.Create(rig);
        var mine = Guid.NewGuid();
        var alsoMine = Guid.NewGuid();
        var theirs = Guid.NewGuid();
        world.Repository.AddPlot(Plot.Create(mine, new FarmId(world.FarmId), "द्राक्ष 1", 1m, Now));
        world.Repository.AddPlot(Plot.Create(alsoMine, new FarmId(world.FarmId), "द्राक्ष 2", 1m, Now));
        world.Repository.AddPlot(Plot.Create(theirs, new FarmId(Guid.NewGuid()), "दुसऱ्याचा प्लॉट", 1m, Now));
        return new Rigged(world, rig, mine.ToString(), alsoMine.ToString(), theirs.ToString());
    }

    /// <summary>The context as the phone builds it: one selection entry per picked crop, each with its picked plot ids.</summary>
    private static string Context(params string[][] pickedPerCrop) => JsonSerializer.Serialize(new
    {
        availableCrops = Array.Empty<object>(),
        profile = new { motors = Array.Empty<object>(), waterResources = Array.Empty<object>(), machineries = Array.Empty<object>() },
        farmContext = new
        {
            selection = pickedPerCrop.Select((ids, i) => new
            {
                cropId = $"crop-{i}",
                cropName = "द्राक्ष",
                selectedPlotIds = ids,
                selectedPlotNames = ids.Select(_ => "प्लॉट").ToArray(),
            }),
        },
        focusCategory = (string?)null,
        vocabDb = (object?)null,
    });

    private static void AssertNoAiCall(VsRig rig)
    {
        Assert.Equal(0, rig.Transcriber!.Calls);
        Assert.Equal(0, rig.Sarvam.VoiceCalls);
        Assert.Equal(0, rig.Gemini.VoiceCalls);
        Assert.Equal(0, rig.Blob.PutCalls);
    }

    [Fact]
    public async Task Several_picked_plots_of_this_farm_are_parsed()
    {
        var farms = Farms();

        var result = await farms.World.Handler.HandleAsync(farms.World.AudioCommand(Context([farms.Mine, farms.AlsoMine])));

        Assert.True(result.IsSuccess, result.IsSuccess ? null : result.Error.Description);
    }

    [Fact]
    public async Task A_picked_plot_of_another_farm_is_refused_before_anything_is_sent_to_a_model()
    {
        var farms = Farms();

        var result = await farms.World.Handler.HandleAsync(farms.World.AudioCommand(Context([farms.Mine, farms.Theirs])));

        Assert.False(result.IsSuccess);
        Assert.Equal(ShramSafalErrors.PlotNotFound, result.Error);
        AssertNoAiCall(farms.Rig);
    }

    [Fact]
    public async Task A_picked_plot_under_a_second_crop_is_checked_too()
    {
        var farms = Farms();

        var result = await farms.World.Handler.HandleAsync(farms.World.AudioCommand(Context([farms.Mine], [farms.Theirs])));

        Assert.False(result.IsSuccess);
        Assert.Equal(ShramSafalErrors.PlotNotFound, result.Error);
    }

    // Review B006: a plot made on the phone and not yet on the server used to parse. Refusing it fails the clip for good, so
    // an id the server cannot see is ignored, as before. Only a plot it CAN see on another farm is refused.
    [Fact]
    public async Task A_picked_plot_that_is_not_on_the_server_yet_does_not_stop_the_parse()
    {
        var farms = Farms();

        var result = await farms.World.Handler.HandleAsync(farms.World.AudioCommand(Context([farms.Mine, Guid.NewGuid().ToString()])));

        Assert.True(result.IsSuccess, result.IsSuccess ? null : result.Error.Description);
    }

    [Fact]
    public async Task An_unknown_picked_plot_does_not_excuse_a_foreign_one_beside_it()
    {
        var farms = Farms();

        var result = await farms.World.Handler.HandleAsync(farms.World.AudioCommand(Context([Guid.NewGuid().ToString(), farms.Theirs])));

        Assert.False(result.IsSuccess);
        Assert.Equal(ShramSafalErrors.PlotNotFound, result.Error);
        AssertNoAiCall(farms.Rig);
    }

    [Fact]
    public async Task A_single_PlotId_the_server_does_not_know_is_still_refused()
    {
        var farms = Farms();
        var command = farms.World.AudioCommand() with { PlotId = Guid.NewGuid() };

        var result = await farms.World.Handler.HandleAsync(command);

        Assert.False(result.IsSuccess);
        Assert.Equal(ShramSafalErrors.PlotNotFound, result.Error);
    }

    [Fact]
    public async Task An_empty_picked_plot_id_is_an_invalid_request_like_an_empty_PlotId()
    {
        var farms = Farms();

        var result = await farms.World.Handler.HandleAsync(farms.World.AudioCommand(Context([farms.Mine, Guid.Empty.ToString()])));

        Assert.False(result.IsSuccess);
        Assert.Equal(ShramSafalErrors.InvalidCommand, result.Error);
    }

    [Fact]
    public async Task A_good_PlotId_does_not_excuse_a_foreign_plot_in_the_picked_list()
    {
        var farms = Farms();
        var command = farms.World.AudioCommand(Context([farms.Mine, farms.Theirs])) with { PlotId = Guid.Parse(farms.Mine) };

        var result = await farms.World.Handler.HandleAsync(command);

        Assert.False(result.IsSuccess);
        Assert.Equal(ShramSafalErrors.PlotNotFound, result.Error);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not json at all")]
    [InlineData("[]")]
    [InlineData("""{"availableCrops":[],"profile":{}}""")] // no farm context
    [InlineData("""{"availableCrops":[],"profile":{},"farmContext":{"selection":[]}}""")] // the plan mic: nothing picked
    [InlineData("""{"availableCrops":[],"profile":{},"farmContext":{"selection":[{"cropId":"FARM_GLOBAL","cropName":"Entire Farm","selectedPlotIds":[],"selectedPlotNames":[]}]}}""")]
    [InlineData("""{"availableCrops":[],"profile":{},"farmContext":{"selection":[{"cropId":"c","cropName":"x","selectedPlotIds":null}]}}""")]
    [InlineData("""{"availableCrops":[],"profile":{},"farmContext":{"selection":[{"cropId":"c","cropName":"x","selectedPlotIds":["FARM_GLOBAL","p_1730000000000","",null]}]}}""")] // not server plot ids
    public async Task A_context_with_nothing_to_check_is_parsed_as_before(string? contextJson)
    {
        var farms = Farms();

        var result = await farms.World.Handler.HandleAsync(farms.World.AudioCommand(contextJson));

        Assert.True(result.IsSuccess, result.IsSuccess ? null : result.Error.Description);
    }

    [Fact]
    public async Task A_context_the_parse_itself_cannot_use_refuses_nothing()
    {
        var farms = Farms();
        // No availableCrops and no profile: the parse builds its own context and never reads this selection.
        var context = $$$"""{"farmContext":{"selection":[{"cropId":"c","cropName":"x","selectedPlotIds":["{{{farms.Theirs}}}"],"selectedPlotNames":[]}]}}""";

        var result = await farms.World.Handler.HandleAsync(farms.World.AudioCommand(context));

        Assert.True(result.IsSuccess, result.IsSuccess ? null : result.Error.Description);
    }
}
