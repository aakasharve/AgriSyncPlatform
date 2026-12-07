// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: the model evaluation golden rule).
//
// Part of the model evaluation tooling, not a product test. It writes, for every case of an evaluation corpus, the EXACT
// sorting prompt the running app would send (AiPromptBuilder with that case's farm context and recording date), so every
// candidate model is examined with the prompt the pilot actually runs. It does nothing unless both environment variables
// are set, so the normal test run is unaffected:
//
//   EVAL_CASES      a JSON-lines file: {"id", "transcript", "date": "yyyy-MM-dd", "selected": ["plot name", ...]}
//   EVAL_PROMPT_OUT the file to write: {"id", "system", "user"} per line
//
// The farm is the fixed fictional test farm of the corpus (G:\Schedule Maker\Testing vlogs\01-FARM-PROFILE.md): no real
// farmer, no database, no network.
using System.Globalization;
using System.Text;
using System.Text.Json;
using ShramSafal.Application.Ports.External;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class EvaluationPromptExportTests
{
    [Fact]
    public void Export_the_live_sorting_prompt_for_every_evaluation_case()
    {
        var casesPath = Environment.GetEnvironmentVariable("EVAL_CASES");
        var outPath = Environment.GetEnvironmentVariable("EVAL_PROMPT_OUT");
        if (string.IsNullOrWhiteSpace(casesPath) || string.IsNullOrWhiteSpace(outPath))
        {
            return; // not an evaluation run
        }

        var builder = new AiPromptBuilder();
        var written = 0;
        using var writer = new StreamWriter(outPath, append: false, new UTF8Encoding(false));
        foreach (var line in File.ReadLines(casesPath, Encoding.UTF8))
        {
            if (string.IsNullOrWhiteSpace(line))
            {
                continue;
            }

            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            var context = EvaluationFarm.ContextFor(root);

            writer.WriteLine(JsonSerializer.Serialize(new
            {
                id = root.GetProperty("id").GetString(),
                system = builder.BuildVoiceParsingPrompt(context),
                user = root.GetProperty("transcript").GetString(),
            }));
            written++;
        }

        Assert.True(written > 0);
    }
}

/// <summary>The fixed fictional test farm of the corpus, shared by the prompt export and the in-app run.</summary>
internal static class EvaluationFarm
{
    // Crop -> plot names, as spoken on the test farm.
    private static readonly (string Crop, string[] Plots)[] Farm =
    [
        ("Grape", ["माणिक चमन", "सुपर सोनाका"]),
        ("Pomegranate", ["डाळिंब 1", "डाळिंब 2"]),
        ("Banana", ["केळी"]),
        ("Guava", ["पेरू"]),
        ("Maize", ["मका"]),
        ("Bajra", ["बाजरी"]),
        ("Wheat", ["गहू"]),
    ];

    /// <summary>The same note with no farm details: the model gets the words and the date, nothing about the farm.</summary>
    public static VoiceParseContext WordsOnly(VoiceParseContext context) =>
        new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), new FarmContextInfo([]), null, null)
        {
            CapturedAtUtc = context.CapturedAtUtc,
        }.WithoutNulls();

    /// <summary>One case line {"date": "yyyy-MM-dd", "selected": ["plot name"]} as the context the app would build.</summary>
    public static VoiceParseContext ContextFor(JsonElement root)
    {
        var crops = Farm
            .Select((c, i) => new CropInfo(
                $"crop-{i}",
                c.Crop,
                c.Plots.Select((p, j) => new PlotInfo($"plot-{i}-{j}", p, null, null)).ToList()))
            .ToList();
        var profile = new FarmerProfileInfo(
            [new MotorInfo("motor-1", "विहीर मोटर", 7.5m, "water-1"), new MotorInfo("motor-2", "बोअर मोटर", 5m, "water-2")],
            [new WaterResourceInfo("water-1", "विहीर"), new WaterResourceInfo("water-2", "बोअरवेल"), new WaterResourceInfo("water-3", "शेततळं")],
            [],
            null);
        var selected = root.TryGetProperty("selected", out var s) && s.ValueKind == JsonValueKind.Array
            ? s.EnumerateArray().Select(e => e.GetString()!).ToList()
            : [];
        var selection = crops
            .Select(c => new SelectedCropContext(
                c.Id,
                c.Name,
                c.Plots.Where(p => selected.Contains(p.Name)).Select(p => p.Id).ToList(),
                c.Plots.Where(p => selected.Contains(p.Name)).Select(p => p.Name).ToList()))
            .Where(c => c.SelectedPlotIds.Count > 0)
            .ToList();
        var date = DateOnly.ParseExact(root.GetProperty("date").GetString()!, "yyyy-MM-dd", CultureInfo.InvariantCulture);
        return new VoiceParseContext(crops, profile, new FarmContextInfo(selection), null, null)
        {
            CapturedAtUtc = date.ToDateTime(new TimeOnly(12, 30), DateTimeKind.Utc),
        }.WithoutNulls();
    }
}
