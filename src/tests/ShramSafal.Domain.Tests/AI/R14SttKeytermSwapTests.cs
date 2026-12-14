// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A2, keyterm swap: its own commit)
//
// "माती" was heard as "नाती" in the 10:08 note. Sarvam takes at most 50 keyterms, all spoken for. The weakest one, the last
// ingredient name picked by coverage, gives its slot to "माती" when it reaches fewer than 5 library products no earlier term
// covers; otherwise the list stays. The number is measured, printed and pinned here; the merge gate re-measures it on the
// library the test server loads (the published copy) before merging.
using FluentAssertions;
using ShramSafal.Domain.Inputs;
using ShramSafal.Infrastructure.Integrations.Sarvam;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Domain.Tests.AI;

public sealed class R14SttKeytermSwapTests(ITestOutputHelper output)
{
    [Fact]
    public void Keyterm_swap_follows_the_measured_rule()
    {
        var measured = SttKeyterms.Measure(InputCatalog.Products, InputCatalog.NonMatchingWords);
        output.WriteLine(
            $"R14 A2 KEYTERM MEASURE: products={InputCatalog.Products.Count} terms={measured.Terms.Count} " +
            $"lastIngredient={measured.LastIngredient} newlyAdds={measured.LastIngredientNewProducts} swapped={measured.SoilWordSwappedIn}");

        measured.LastIngredient.Should().NotBeNull("the real library fills the ingredient slots");
        measured.Terms.Should().HaveCount(SttKeyterms.MaxTerms);
        if (measured.LastIngredientNewProducts < SttKeyterms.SwapBelowNewProducts)
        {
            measured.SoilWordSwappedIn.Should().BeTrue();
            measured.Terms[^1].Should().Be(SttKeyterms.SoilWord);
            measured.Terms.Should().NotContain(measured.LastIngredient);
        }
        else
        {
            measured.SoilWordSwappedIn.Should().BeFalse();
            measured.Terms.Should().NotContain(SttKeyterms.SoilWord);
            measured.Terms[^1].Should().Be(measured.LastIngredient);
        }

        SttKeyterms.Current.Should().Equal(measured.Terms, "the list sent is the measured list");
        SttKeyterms.Build(InputCatalog.Products, InputCatalog.NonMatchingWords).Should().Equal(measured.Terms);
    }

    [Fact]
    public void A_full_list_whose_last_name_adds_fewer_than_five_gives_that_slot_to_maati()
    {
        // 80 names, one product each: the 44th name picked reaches 1 new product.
        var products = Enumerable.Range(0, 80).Select(i => Product($"p{i}", [$"Chem{(char)('a' + i % 26)}{(char)('a' + i / 26)}x"])).ToList();

        var measured = SttKeyterms.Measure(products, []);

        measured.LastIngredientNewProducts.Should().Be(1);
        measured.Terms.Should().HaveCount(SttKeyterms.MaxTerms);
        measured.Terms[^1].Should().Be("माती");
        measured.Terms.Should().NotContain(measured.LastIngredient);
        measured.Terms.Take(SttKeyterms.PilotCrops.Count).Should().Equal(SttKeyterms.PilotCrops, "the crops keep their slots");
    }

    [Fact]
    public void A_full_list_whose_last_name_adds_five_or_more_stays_as_it_is()
    {
        // 44 names, five products each: every name, the last too, reaches 5 new products.
        var products = Enumerable.Range(0, 44)
            .SelectMany(n => Enumerable.Range(0, 5).Select(k => Product($"p{n}-{k}", [$"Chem{(char)('a' + n % 26)}{(char)('a' + n / 26)}x"])))
            .ToList();

        var measured = SttKeyterms.Measure(products, []);

        measured.LastIngredientNewProducts.Should().Be(5);
        measured.SoilWordSwappedIn.Should().BeFalse();
        measured.Terms.Should().HaveCount(SttKeyterms.MaxTerms).And.NotContain("माती");
    }

    [Fact]
    public void A_list_with_room_left_is_not_changed()
    {
        // The swap trades the weakest of 50 slots; with slots still free there is nothing to trade.
        var products = new[] { Product("p1", ["A"]), Product("p2", ["B"]) };

        var measured = SttKeyterms.Measure(products, []);

        measured.Terms.Should().HaveCount(SttKeyterms.PilotCrops.Count + 2).And.NotContain("माती");
        measured.SoilWordSwappedIn.Should().BeFalse();
    }

    /// <summary>
    /// The merge gate's re-measure on the library the test server loads: <c>R14_LIBRARY_FILE</c> names a saved copy of the
    /// published library (the body of <c>GET /shramsafal/reference/input-library</c>). Skipped otherwise.
    /// </summary>
    [SkippableFact]
    public void Measure_keyterms_from_library_file()
    {
        var path = Environment.GetEnvironmentVariable("R14_LIBRARY_FILE");
        Skip.If(string.IsNullOrWhiteSpace(path) || !File.Exists(path), "R14_LIBRARY_FILE names no file");

        var library = System.Text.Json.JsonSerializer.Deserialize<LibraryFile>(
            File.ReadAllBytes(path!), new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        var measured = SttKeyterms.Measure(library.Products, library.NonMatchingWords ?? []);

        output.WriteLine(
            $"R14 A2 KEYTERM MEASURE (file): products={library.Products.Count} terms={measured.Terms.Count} " +
            $"lastIngredient={measured.LastIngredient} newlyAdds={measured.LastIngredientNewProducts} swapped={measured.SoilWordSwappedIn}");
        output.WriteLine(string.Join(" | ", measured.Terms));
        library.Products.Should().NotBeEmpty("the file is a library");
    }

    private sealed record LibraryFile(IReadOnlyList<string>? NonMatchingWords, IReadOnlyList<CatalogProduct> Products);

    private static CatalogProduct Product(string id, string[] ingredients) =>
        new(
            id, "insecticide",
            ingredients.Select(i => new CatalogIngredient(i, null, null)).ToList(),
            null,
            [],
            [], [], [], [], null, [], [], [], []);
}
