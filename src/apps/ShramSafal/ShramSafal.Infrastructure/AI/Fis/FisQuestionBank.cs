using System.Text.Json;
using ShramSafal.Application.Ports;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; CTO call 8: one fixed bank, read by the server and the phone)

/// <summary>
/// The fixed question bank (<c>sync-contract/schemas/fis-question-bank.json</c>, embedded as <see cref="ResourceName"/>): the questions asked when
/// प्रयोग साथी is not available. An unknown type reads as <c>general</c>.
/// </summary>
internal sealed class FisQuestionBank
{
    public const string ResourceName = "ShramSafal.Infrastructure.Fis.fis-question-bank.json";
    public const string General = "general";

    public static readonly IReadOnlyList<string> Types = ["nutrition", "irrigation", "machinery", "soil", "pest", "labour", "general"];

    // Labels of the seven types. nutrition, irrigation and machinery follow the prototype (v3-data.js); the rest are PROPOSED.
    private static readonly IReadOnlyDictionary<string, (string Mr, string En)> Labels = new Dictionary<string, (string, string)>(StringComparer.Ordinal)
    {
        ["nutrition"] = ("पीक पोषण", "Crop nutrition"),
        ["irrigation"] = ("पाणी व्यवस्थापन", "Irrigation management"),
        ["machinery"] = ("यंत्र", "Machinery innovation"),
        ["soil"] = ("माती", "Soil"), // PROPOSED
        ["pest"] = ("कीड व रोग", "Pest and disease"), // PROPOSED
        ["labour"] = ("मजूर व काम", "Labour and work"), // PROPOSED
        ["general"] = ("शेतीतील प्रयोग", "Farm experiment"), // PROPOSED
    };

    private readonly IReadOnlyDictionary<string, IReadOnlyList<FisQuestion>> _byType;

    public FisQuestionBank()
    {
        var assembly = typeof(FisQuestionBank).Assembly;
        using var stream = assembly.GetManifestResourceStream(ResourceName)
            ?? throw new InvalidOperationException($"FIS question bank '{ResourceName}' is missing from embedded resources.");
        using var document = JsonDocument.Parse(stream);
        var types = document.RootElement.GetProperty("types");
        var byType = new Dictionary<string, IReadOnlyList<FisQuestion>>(StringComparer.Ordinal);
        foreach (var type in types.EnumerateObject())
        {
            byType[type.Name] = type.Value.EnumerateArray().Select(Read).ToArray();
        }

        if (!byType.ContainsKey(General))
        {
            throw new InvalidOperationException("FIS question bank has no 'general' type.");
        }

        _byType = byType;
    }

    public static bool IsType(string? type) => type is not null && Labels.ContainsKey(type);

    public static string Normalise(string? type) => IsType(type) ? type! : General;

    public IReadOnlyList<FisQuestion> For(string? type) => _byType.TryGetValue(Normalise(type), out var list) ? list : _byType[General];

    public static (string Label, string En) LabelOf(string? type, string language)
    {
        var labels = Labels[Normalise(type)];
        return (language == "en" ? labels.En : labels.Mr, labels.En);
    }

    private static FisQuestion Read(JsonElement q) => new(
        q.GetProperty("key").GetString()!,
        q.GetProperty("group").GetString()!,
        q.GetProperty("text").GetString()!,
        q.GetProperty("hint").GetString() ?? string.Empty,
        q.GetProperty("why").GetString() ?? string.Empty,
        q.GetProperty("purpose").GetString() ?? string.Empty,
        Strings(q.GetProperty("chips")),
        Strings(q.GetProperty("noComparison")),
        q.GetProperty("fills").EnumerateArray()
            .Select(f => new FisFill(f.GetProperty("key").GetString()!, Strings(f.GetProperty("cues"))))
            .ToArray());

    private static IReadOnlyList<string> Strings(JsonElement array) =>
        array.EnumerateArray().Select(e => e.GetString()).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s!).ToArray();
}
