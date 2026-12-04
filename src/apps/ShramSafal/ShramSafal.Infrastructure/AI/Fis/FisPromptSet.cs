using System.Text;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A1)

/// <summary>One प्रयोग साथी prompt: its name, version (fis-&lt;name&gt;-v&lt;N&gt;), text and the 64-char content hash stamped on every Sathi row.</summary>
public sealed record FisPrompt(string Name, string Version, string Text, string ContentHash);

/// <summary>
/// The four प्रयोग साथी prompts, loaded from the embedded <c>AI/Prompts/fis/*.v1.md</c> resources the same way
/// <see cref="AiPromptTemplateRegistry"/> loads its modules. Kept apart from the work-log sorting prompt, which FIS never touches.
/// </summary>
public sealed class FisPromptSet
{
    private const string ResourceRoot = "AI.Prompts.fis";

    /// <summary>The hard rules every FIS prompt carries verbatim (Global Constraints). A prompt missing one fails its test.</summary>
    public static readonly IReadOnlyList<string> HardRules =
    [
        "Never praise the farmer, the idea or the result.",
        "Never predict success or say what the result will be.",
        "Never invent a number: every number you write must appear in the words given to you.",
        "Never invent a reference, study, author, year, book or website.",
        "Never suggest a dose, a recipe, a mixture or a spray.",
        "Never call anything proven, confirmed or guaranteed.",
        "Measurements come only from the words given to you; anything else is seen but not measured, or unknown.",
        "Answer only in the requested language: LANGUAGE mr means Marathi only, LANGUAGE en means English only.",
        "Never use emoji. Never write the word AI; the helper is called साथी.",
        "Return one JSON object only, with exactly the keys shown below and no other keys.",
    ];

    public FisPromptSet()
    {
        Questions = Load("questions", "v1");
        Draft = Load("draft", "v1");
        Observation = Load("observation", "v1");
        LogFeed = Load("logfeed", "v1");
    }

    public FisPrompt Questions { get; }

    public FisPrompt Draft { get; }

    public FisPrompt Observation { get; }

    public FisPrompt LogFeed { get; }

    private static FisPrompt Load(string name, string version)
    {
        var assembly = typeof(FisPromptSet).Assembly;
        var suffix = $"{ResourceRoot}.{name}.{version}.md";
        var resourceName = assembly.GetManifestResourceNames().FirstOrDefault(n => n.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
            ?? throw new InvalidOperationException($"FIS prompt '{name}.{version}.md' is missing from embedded resources.");
        using var stream = assembly.GetManifestResourceStream(resourceName)
            ?? throw new InvalidOperationException($"FIS prompt '{name}.{version}.md' could not be opened.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var text = reader.ReadToEnd().Replace("\r\n", "\n").Trim();
        return new FisPrompt(name, $"fis-{name}-{version}", text, AiPromptLineage.ComputeFullContentHash(text));
    }
}
