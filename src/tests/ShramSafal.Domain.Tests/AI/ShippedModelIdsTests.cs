// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder's order 23 Nov 2026: Saaras v4; 28 Nov 2026: the sorting model
// moved to Gemini; 7 Dec 2026: gpt-6-luna is connected and ready to switch on - docs/ai/MODEL-SELECTION.md).
//
// A model id is a perishable fact, and it lives in four appsettings files as well as in the code defaults. This test keeps
// the shipped files and the code defaults saying the same thing, so one cannot be changed and the other forgotten.
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.AI.Fis;
using ShramSafal.Infrastructure.Integrations.Gemini;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using ShramSafal.Infrastructure.Integrations.Sarvam;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class ShippedModelIdsTests
{
    private static string BootstrapperDirectory()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "AgriSync.sln")))
        {
            dir = dir.Parent;
        }

        Assert.NotNull(dir);
        return Path.Combine(dir!.FullName, "AgriSync.Bootstrapper");
    }

    public static IEnumerable<object[]> SettingsFiles() =>
    [
        ["appsettings.json"],
        ["appsettings.Production.json"],
        ["appsettings.Development.example.json"],
        ["appsettings.Development.json"],
    ];

    [Theory]
    [MemberData(nameof(SettingsFiles))]
    public void ShippedSettings_NameSaarasV4_ForRestAndStreaming(string file)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(BootstrapperDirectory(), file)));
        var sarvam = doc.RootElement.GetProperty("Sarvam");

        Assert.Equal("saaras:v4", sarvam.GetProperty("SttModel").GetString());
        Assert.Equal("saaras:v4", sarvam.GetProperty("StreamingSttModel").GetString());
    }

    [Theory]
    [MemberData(nameof(SettingsFiles))]
    public void ShippedSettings_NameTheGemini35FlashLiteSorter_WithinItsOutputLimits_AndThinkingOff(string file)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(BootstrapperDirectory(), file)));
        var gemini = doc.RootElement.GetProperty("Gemini");

        Assert.Equal(GeminiOptions.DefaultStructurerModelId, gemini.GetProperty("StructurerModelId").GetString());
        Assert.Equal("gemini-3.5-flash-lite", GeminiOptions.DefaultStructurerModelId);

        // The sorting call stays inside the model's 65,536 output tokens, with thinking off, and its own shorter deadline.
        var maxOutput = gemini.GetProperty("StructurerMaxOutputTokens").GetInt32();
        Assert.InRange(maxOutput, 1, GeminiOptions.StructurerMaxOutputTokensCeiling);
        Assert.Equal(0, gemini.GetProperty("StructurerThinkingBudget").GetInt32());
        // gemini-3.5-flash-lite refuses a budget of 0 (HTTP 400): the level is what is sent, for sorting and for bill photos.
        Assert.Equal("minimal", gemini.GetProperty("StructurerThinkingLevel").GetString());
        Assert.Equal("minimal", gemini.GetProperty("OcrThinkingLevel").GetString());
        // 28 Nov 2026 (CTO scope add): the enforced response schema for the sorting call is on in every shipped file.
        Assert.True(gemini.GetProperty("StructurerResponseSchema").GetBoolean());
        Assert.InRange(gemini.GetProperty("StructurerTimeoutSeconds").GetInt32(), 1, gemini.GetProperty("TimeoutSeconds").GetInt32());

        // A pointer beside the model id, so nobody changes it without the decision record.
        Assert.Contains("docs/ai/MODEL-SELECTION.md", gemini.GetProperty("_note_StructurerModelId").GetString(), StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(SettingsFiles))]
    public void ShippedSettings_GiveGeminiOnlyThePhotosOpenAiCannotRead_NeverSortingOrSathi(string file)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(BootstrapperDirectory(), file)));
        var structurer = doc.RootElement.GetProperty("Ai").GetProperty("Structurer");

        // 14 Dec 2026, founder: "we are going forward with OpenAI and Sarvam": sorting and प्रयोग साथी have no Gemini.
        // 2 Jan 2027, founder: "keep Gemini as an OCR fallback ... for the OCR only": photos, after OpenAI.
        Assert.Equal("OpenAI", structurer.GetProperty("Provider").GetString());
        Assert.Equal("Sarvam", structurer.GetProperty("Fallback").GetString());
        var documents = doc.RootElement.GetProperty("Ai").GetProperty("Documents");
        Assert.Equal("OpenAI", documents.GetProperty("Provider").GetString());
        Assert.Equal("Gemini", documents.GetProperty("Fallback").GetString());
        var sathi = doc.RootElement.GetProperty("Ai").GetProperty("Sathi");
        Assert.Equal("OpenAI", sathi.GetProperty("Provider").GetString());
        Assert.Equal("None", sathi.GetProperty("Fallback").GetString());

        // Speech-to-text is not part of this choice: it stays Sarvam Saaras v4.
        Assert.Equal("saaras:v4", doc.RootElement.GetProperty("Sarvam").GetProperty("SttModel").GetString());
    }

    [Theory]
    [MemberData(nameof(SettingsFiles))]
    public void ShippedSettings_BindToTheStructurerOptions_UnderTheSectionTheCodeReads(string file)
    {
        var configuration = new ConfigurationBuilder()
            .AddJsonFile(Path.Combine(BootstrapperDirectory(), file), optional: false)
            .Build();

        var options = new VoiceStructurerOptions();
        configuration.GetSection(VoiceStructurerOptions.SectionName).Bind(options);

        Assert.Equal("Ai:Structurer", VoiceStructurerOptions.SectionName);
        Assert.Equal(AiProviderType.OpenAI, options.ResolveProvider("Sarvam", AiProviderType.Sarvam)); // the setting beats the database row
        Assert.Equal(new[] { AiProviderType.Sarvam }, options.ResolveFallbacks(AiProviderType.OpenAI));

        var documents = new DocumentReaderOptions();
        configuration.GetSection(DocumentReaderOptions.SectionName).Bind(documents);
        Assert.Equal(new[] { AiProviderType.OpenAI, AiProviderType.Gemini }, documents.ResolveReaders());

        var sathi = new FisSathiOptions();
        configuration.GetSection(FisSathiOptions.SectionName).Bind(sathi);
        Assert.Equal(new[] { AiProviderType.OpenAI }, sathi.ResolveAnswerers());
    }

    [Theory]
    [MemberData(nameof(SettingsFiles))]
    public void ShippedSettings_CarryLunaReadyToSwitchOn_WithNoKeyInGit(string file)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(BootstrapperDirectory(), file)));
        var openAi = doc.RootElement.GetProperty("OpenAI");

        Assert.Equal("gpt-6-luna", OpenAiOptions.DefaultStructurerModelId);
        Assert.Equal(OpenAiOptions.DefaultStructurerModelId, openAi.GetProperty("StructurerModelId").GetString());
        Assert.Equal("none", openAi.GetProperty("ReasoningEffort").GetString());
        Assert.True(openAi.GetProperty("AddNoWorkRule").GetBoolean());
        Assert.Contains("docs/ai/MODEL-SELECTION.md", openAi.GetProperty("_note_StructurerModelId").GetString(), StringComparison.Ordinal);
        // the key comes from the server's environment, never from a file in git
        Assert.Equal(string.Empty, openAi.GetProperty("ApiKey").GetString());
    }

    /// <summary>The farmer's privacy notice names every company that receives his words. OpenAI cannot ship as sorter or reader before it does.</summary>
    [Theory]
    [MemberData(nameof(SettingsFiles))]
    public void OpenAi_IsShippedOnlyIfThePrivacyNoticeNamesIt(string file)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(BootstrapperDirectory(), file)));
        var ai = doc.RootElement.GetProperty("Ai");
        var used = new[] { "Structurer", "Documents" }
            .Where(section => ai.TryGetProperty(section, out _))
            .SelectMany(section => new[] { "Provider", "Fallback" }.Select(name => ai.GetProperty(section).GetProperty(name).GetString()!))
            .Any(value => value.Contains("OpenAI", StringComparison.OrdinalIgnoreCase));
        var legal = Path.Combine(Directory.GetParent(BootstrapperDirectory())!.FullName, "clients", "mobile-web", "public", "legal");
        var named = new[] { "privacy_en.md", "privacy_mr.md" }
            .All(notice => File.ReadAllText(Path.Combine(legal, notice)).Contains("OpenAI", StringComparison.Ordinal));

        Assert.True(!used || named, $"{file} sorts with OpenAI, but the privacy notice does not name OpenAI.");

        // The photo backup, the same rule: the line that names Google says it gets the bill photos.
        var geminiReadsPhotos = ai.GetProperty("Documents").GetProperty("Fallback").GetString()!.Contains("Gemini", StringComparison.OrdinalIgnoreCase);
        var photoWords = new Dictionary<string, string> { ["privacy_en.md"] = "bill and sale-slip photos", ["privacy_mr.md"] = "बिलाचे व पट्टीचे फोटो" };
        var googleLineNamesPhotos = photoWords.All(notice => File.ReadAllLines(Path.Combine(legal, notice.Key))
            .Any(line => line.Contains("Google (Gemini API)", StringComparison.Ordinal) && line.Contains(notice.Value, StringComparison.Ordinal)));
        Assert.True(!geminiReadsPhotos || googleLineNamesPhotos, $"{file} gives Gemini photos, but the privacy notice does not say so.");
    }

    [Fact]
    public void TheDecisionRecord_Exists_AndStatesTheRuleForChangingAModel()
    {
        var repoRoot = Directory.GetParent(BootstrapperDirectory())!.Parent!.FullName;
        var record = File.ReadAllText(Path.Combine(repoRoot, "docs", "ai", "MODEL-SELECTION.md"));

        Assert.Contains("gemini-3.5-flash-lite", record, StringComparison.Ordinal);
        Assert.Contains("gpt-6-luna", record, StringComparison.Ordinal);
        Assert.Contains(
            "before any change of model for any AI step, re-run the side-by-side test on the golden set and update this file",
            record,
            StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void CodeDefaults_AndShippedSettings_AgreeOnTheSarvamModels()
    {
        var defaults = new SarvamOptions();

        Assert.Equal("saaras:v4", defaults.SttModel);
        Assert.Equal("saaras:v4", defaults.StreamingSttModel);
    }
}
