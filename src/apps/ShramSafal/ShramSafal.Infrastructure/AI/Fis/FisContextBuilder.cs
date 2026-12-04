using System.Globalization;
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Experiments;
using ShramSafal.Domain.Experiments;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; CTO call 6, D-209a)

/// <summary>
/// What प्रयोग साथी is told about the plot. <see cref="KnownAsync"/>: the facts the app already holds (plot, area, crop, stage, variety, water method),
/// as labelled lines the farmer sees and the normaliser reads back (a question about a known fact is dropped). <see cref="RunningAsync"/>: the plot's
/// running experiments for the one-experiment-per-idea match, loaded by the server (the phone never sends them).
/// </summary>
public sealed class FisContextBuilder(IShramSafalRepository repository, IFarmSetupStore farmSetup, IExperimentStore experiments, IClock clock)
{
    public const int MaxKnown = 6;
    public const int MaxRunning = 6;

    public const string TopicCrop = "crop";
    public const string TopicVariety = "variety";
    public const string TopicArea = "area";
    public const string TopicWater = "water";

    private static readonly IReadOnlyDictionary<string, string> TopicByLabel = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["पीक"] = TopicCrop,
        ["Crop"] = TopicCrop,
        ["जात"] = TopicVariety,
        ["Variety"] = TopicVariety,
        ["क्षेत्र"] = TopicArea,
        ["Area"] = TopicArea,
        ["पाणी"] = TopicWater,
        ["Water"] = TopicWater,
    };

    private static readonly IReadOnlyDictionary<string, (string Mr, string En)> WaterWords = new Dictionary<string, (string, string)>(StringComparer.Ordinal)
    {
        ["drip"] = ("ठिबक", "drip"),
        ["flood"] = ("पाट", "flood"),
        ["sprinkler"] = ("तुषार", "sprinkler"),
        ["none"] = ("नाही", "none"),
    };

    public static string? TopicOfLabel(string label) => TopicByLabel.TryGetValue(label, out var topic) ? topic : null;

    /// <summary>The known facts of the plot as "label: value" lines (at most <see cref="MaxKnown"/>, each at most 120 characters).</summary>
    public async Task<IReadOnlyList<string>> KnownAsync(
        Guid farmId, Guid plotId, Guid? cropCycleId, string? varietyHint, string language, CancellationToken ct = default)
    {
        var en = language == "en";
        var lines = new List<string>();
        void Add(string mr, string english, string? value)
        {
            if (!string.IsNullOrWhiteSpace(value))
            {
                lines.Add(FisNormaliser.Cap($"{(en ? english : mr)}: {value.Trim()}", 120));
            }
        }

        // Only facts of the named plot of this farm: his own other farm's plot, or another plot's season, is never described.
        var plot = await repository.GetPlotByIdAsync(plotId, ct) is { } found && found.FarmId.Value == farmId ? found : null;
        if (plot is not null)
        {
            Add("प्लॉट", "Plot", plot.Name);
            if (plot.AreaInAcres > 0)
            {
                Add("क्षेत्र", "Area", $"{plot.AreaInAcres.ToString("0.##", CultureInfo.InvariantCulture)} {(en ? "acres" : "एकर")}");
            }
        }

        if (cropCycleId is { } cycleId && await repository.GetCropCycleByIdAsync(cycleId, ct) is { } cycle && cycle.FarmId.Value == farmId &&
            cycle.PlotId == plotId)
        {
            Add("पीक", "Crop", cycle.CropName);
            if (!ShramSafal.Domain.Crops.CropCycle.IsUnstatedStage(cycle.Stage))
            {
                Add("टप्पा", "Stage", cycle.Stage);
            }
        }

        Add("जात", "Variety", varietyHint);

        if (plot is not null && await farmSetup.GetPlotWaterAsync(plotId, ct) is { } water && WaterWords.TryGetValue(water.Method, out var words))
        {
            Add("पाणी", "Water", en ? words.En : words.Mr);
        }

        return lines.Take(MaxKnown).ToArray();
    }

    /// <summary>
    /// The Running experiments of the plot that <paramref name="readerUserId"/> may read (<see cref="ExperimentReadRule.MayReadHeader"/>), at most
    /// <see cref="MaxRunning"/>, newest first, as the match reads them. A reader with no standing on the farm gets none.
    /// </summary>
    public async Task<IReadOnlyList<FisRunningExperiment>> RunningAsync(Guid farmId, Guid plotId, Guid readerUserId, CancellationToken ct = default)
    {
        var access = await repository.GetFarmAccessForUserAsync(farmId, readerUserId, ct);
        if (FarmReadScope.Of(farmId, access, clock.UtcNow) is not { } scope)
        {
            return [];
        }

        var running = await experiments.GetRunningOnPlotAsync(farmId, plotId, ct);
        return running
            .Where(e => e.FarmId.Value == farmId && e.PlotId == plotId && e.Status == ExperimentStatus.Running && ExperimentReadRule.MayReadHeader(scope, e))
            .OrderByDescending(e => e.CreatedAtUtc)
            .Take(MaxRunning)
            .Select(Describe)
            .ToArray();
    }

    /// <summary>Title, change and expectation of one experiment: from its latest version's protocol, with his idea as the change.</summary>
    internal static FisRunningExperiment Describe(Experiment e)
    {
        string? title = null, expectation = null;
        var latest = e.Versions.OrderByDescending(v => v.VersionNo).FirstOrDefault();
        if (latest is not null)
        {
            try
            {
                using var doc = JsonDocument.Parse(latest.ProtocolJson);
                var root = doc.RootElement;
                title = root.TryGetProperty("title", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
                if (root.TryGetProperty("objectives", out var o) && o.ValueKind == JsonValueKind.Array)
                {
                    expectation = o.EnumerateArray()
                        .Select(x => x.ValueKind == JsonValueKind.Object && x.TryGetProperty("text", out var tx) ? tx.GetString() : null)
                        .FirstOrDefault(s => !string.IsNullOrWhiteSpace(s));
                }

                if (expectation is null && root.TryGetProperty("protocol", out var p) && p.ValueKind == JsonValueKind.Object &&
                    p.TryGetProperty("h1", out var h1) && h1.ValueKind == JsonValueKind.String)
                {
                    expectation = h1.GetString();
                }
            }
            catch (JsonException)
            {
                // A protocol that does not parse still has his idea as its change.
            }
        }

        return new FisRunningExperiment(
            e.Id,
            FisNormaliser.Cap(string.IsNullOrWhiteSpace(title) ? e.IdeaText : title, 120),
            FisNormaliser.Cap(e.IdeaText, 300),
            FisNormaliser.Cap(expectation, 200));
    }
}
