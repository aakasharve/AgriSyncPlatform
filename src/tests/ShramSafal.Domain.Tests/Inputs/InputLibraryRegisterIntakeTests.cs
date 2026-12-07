// spec: dfes-input-truth-and-mix-check-2026-11-06 (lane LIB-REGISTER, founder 7 Dec 2026: "All 808 now")
using System.Text;
using System.Text.Json.Nodes;
using ShramSafal.Domain.Inputs;
using Xunit;

namespace ShramSafal.Domain.Tests.Inputs;

/// <summary>
/// The CIB&amp;RC register reaches a library by one of two roads, and both must end in the same library. A database migrated
/// from empty seeds <c>catalog.json</c> (the guide and the register together). A database that already holds the guide's 297
/// products (the PC test stack) loads <c>intake-cibrc-registered-2026-03-31.json</c> and publishes it. This class proves the
/// second road ends exactly where the first starts: nothing for a person to settle, and the published library equal to
/// <c>catalog.json</c> field for field, in catalogue order.
/// </summary>
public sealed class InputLibraryRegisterIntakeTests
{
    private const string Register = "cibrc-registered-2026-03-31";
    private const string IntakeFile = "intake-cibrc-registered-2026-03-31.json";

    private static JsonObject Catalog() => JsonNode.Parse(File.ReadAllText(InputReferenceFiles.Path("catalog.json")))!.AsObject();

    /// <summary><c>catalog.json</c> as it stood before the register joined: its source, its products and its serials removed.</summary>
    private static JsonObject GuideOnly()
    {
        var catalog = Catalog();
        var sources = catalog["sources"]!.AsArray();
        sources.Remove(sources.Single(s => s!["id"]!.GetValue<string>() == Register));
        var products = catalog["products"]!.AsArray();
        foreach (var product in products.ToList())
        {
            var refs = product!["sourceRefs"]!.AsArray();
            foreach (var registerRef in refs.Where(r => r!["source"]!.GetValue<string>() == Register).ToList())
            {
                refs.Remove(registerRef);
            }

            if (refs.Count == 0)
            {
                products.Remove(product);
            }
        }

        return catalog;
    }

    private static InputLibraryWorkspace GuideLibrary() =>
        InputLibraryWorkspace.FromCatalogJson(Encoding.UTF8.GetBytes(GuideOnly().ToJsonString()));

    [Fact]
    public void GuideOnly_IsTheLibraryTheTestStackHolds()
    {
        var w = GuideLibrary();

        var source = Assert.Single(w.Sources);
        Assert.Equal("agro-dosage-guide-en", source.Id);
        Assert.Equal(297, w.Products.Count);
        Assert.All(w.SourceRefs, r => Assert.Equal("agro-dosage-guide-en", r.SourceId));
    }

    [Fact]
    public void RegisterIntake_OverTheGuide_HasNothingToSettle()
    {
        var w = GuideLibrary();
        var file = JsonNode.Parse(File.ReadAllText(InputReferenceFiles.Path(IntakeFile)))!;

        var report = InputLibraryIntake.Load(w, file);

        // 193 guide products the register prints with the same ingredients, % and form; 744 it adds.
        Assert.Empty(report.Conflicts);
        Assert.Equal(193, report.MatchedToExisting);
        Assert.Equal(744, report.NewDraftProducts);
    }

    [Fact]
    public void RegisterIntake_OverTheGuide_PublishesExactlyTheSeed()
    {
        var w = GuideLibrary();
        InputLibraryIntake.Load(w, JsonNode.Parse(File.ReadAllText(InputReferenceFiles.Path(IntakeFile)))!);

        var outcome = InputLibraryIntake.Publish(w);

        Assert.True(outcome.Published);
        Assert.Equal("inputs-2.2", outcome.NewVersion);
        var served = JsonNode.Parse(w.BuildPublished().Json)!.AsObject();
        var seed = Catalog();

        Assert.True(JsonNode.DeepEquals(seed["sources"], served["sources"]), served["sources"]!.ToJsonString());
        // In catalogue order, which candidate lists depend on.
        Assert.Equal(
            seed["products"]!.AsArray().Select(p => p!["id"]!.GetValue<string>()),
            served["products"]!.AsArray().Select(p => p!["id"]!.GetValue<string>()));
        var servedById = served["products"]!.AsArray().ToDictionary(p => p!["id"]!.GetValue<string>(), p => p!);
        foreach (var product in seed["products"]!.AsArray())
        {
            var id = product!["id"]!.GetValue<string>();
            Assert.True(JsonNode.DeepEquals(product, servedById[id]), $"{id}: seed {product.ToJsonString()} served {servedById[id].ToJsonString()}");
        }

        // The version string is the only member that differs.
        seed["version"] = served["version"]!.GetValue<string>();
        Assert.True(JsonNode.DeepEquals(seed, served));
    }

    [Fact]
    public void RegisterIntake_ItsEntriesCarryOnlyTheRegistersRefs()
    {
        var file = JsonNode.Parse(File.ReadAllText(InputReferenceFiles.Path(IntakeFile)))!;

        Assert.Equal(Register, file["source"]!["id"]!.GetValue<string>());
        Assert.Equal("register", file["source"]!["kind"]!.GetValue<string>());
        Assert.Null(file["source"]!["checkedBy"]);
        var products = file["products"]!.AsArray();
        Assert.Equal(937, products.Count);
        Assert.All(products, p => Assert.All(p!["sourceRefs"]!.AsArray(), r =>
        {
            Assert.Equal(Register, r!["source"]!.GetValue<string>());
            Assert.Matches("^serial [1-9][0-9]*$", r["ref"]!.GetValue<string>());
        }));
        // Paraquat stays in the library with the guide's line only: no register serial for a product banned on 22.09.2026.
        Assert.DoesNotContain(products, p => p!["activeIngredients"]!.AsArray().Any(a => a!["en"]!.GetValue<string>().Contains("Paraquat", StringComparison.OrdinalIgnoreCase)));
    }
}
