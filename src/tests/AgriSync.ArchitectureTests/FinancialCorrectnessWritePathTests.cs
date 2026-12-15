// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T22; release gate item 7)
using System.Text.RegularExpressions;
using FluentAssertions;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T22, test only). Every write to the money tables (<c>ssf.cost_entries</c> and
/// its corrections, <c>ssf.finance_corrections</c>) that could delete an entry, rewrite what it says or correct it, pinned to the
/// files that hold it today, so a new one fails here and is looked at:
/// <list type="bullet">
/// <item>Deletes: only the demo farm's start-up seeder (its clear refuses in production), the demo farm's one-shot re-seed command
/// (an operator's command: it deletes only the rows the seeder minted, checked against its deletion manifest) and the test-fixture
/// reset (refused in production, off unless switched on, bounded to the allow-listed test owners' farms).</item>
/// <item>Raw updates: only the erasure worker, which changes who made a row and its words, never an amount or a flag.</item>
/// <item>Corrections: only a person's correction (the correction door), a person's edit of a record's priced line, and the demo seeder.</item>
/// <item>The flag: read only to say a bill needs review; nothing acts on it.</item>
/// </list>
/// The behaviour (a possible double entry is saved and flagged, both stay; a correction keeps the original) is proven in
/// <c>ShramSafal.Domain.Tests.Finance.FinancialCorrectnessProofTests</c> and, on the real database as the app role, in
/// <c>ShramSafal.Sync.IntegrationTests.Finance.FinancialCorrectnessRealPostgresTests</c>.
/// </summary>
public sealed class FinancialCorrectnessWritePathTests
{
    private const string DemoSeeder = "AgriSync.Bootstrapper/Infrastructure/PurveshDemoSeeder.cs";
    private const string DemoReseed = "AgriSync.Bootstrapper/Infrastructure/PurveshDemoSeeder.Reseed.cs";
    private const string TestFixtures = "AgriSync.Bootstrapper/Infrastructure/TestFixtureService.cs";
    private const string Erasure = "apps/ShramSafal/ShramSafal.Infrastructure/Privacy/ErasureWorker.cs";
    private const string CorrectionDoor = "apps/ShramSafal/ShramSafal.Application/UseCases/Finance/CorrectCostEntry/CorrectCostEntryHandler.cs";
    private const string RecordEdit = "apps/ShramSafal/ShramSafal.Application/UseCases/Logs/ReviseLogContent/EditMoney.cs";

    private static readonly string[] AmountsAndFlags =
        ["amount", "original_amount", "corrected_amount", "is_flagged", "flag_reason", "is_corrected", "currency_code"];

    [Fact]
    public void Money_entries_and_their_corrections_are_deleted_only_by_the_demo_seeder_and_the_test_fixture_reset()
    {
        var removed = AppSourceScan.FilesMatching(new Regex(@"\b(CostEntries|FinanceCorrections)\s*\.\s*Remove(Range)?\s*\("));
        var bulk = AppSourceScan.FilesWithStatement(
            new Regex(@"\b(CostEntries|FinanceCorrections)\b"), new Regex(@"\bExecuteDelete(Async)?\s*\("));
        var sql = AppSourceScan.FilesMatching(new Regex(
            @"\b(DELETE\s+FROM|TRUNCATE(\s+TABLE)?)\s+(ssf\.)?""?(cost_entries|finance_corrections)\b", RegexOptions.IgnoreCase));

        removed.Should().BeEquivalentTo([DemoSeeder, DemoReseed], "only the demo seeder removes a money row");
        bulk.Should().BeEquivalentTo([TestFixtures], "only the test-fixture reset bulk-deletes money rows");
        sql.Should().BeEmpty("no SQL deletes a money row");

        Text(DemoSeeder).Should().Contain("RefuseInProduction(nameof(ClearPurveshDemoAsync))", "the demo seeder's clear refuses in production");
        Text(DemoReseed).Should().Contain("AssertDeletionManifestAndSaveAsync", "the re-seed deletes only what its manifest names");
        Text(TestFixtures).Should().Contain("if (env.IsProduction())", "the test-fixture reset refuses in production");
    }

    [Fact]
    public void Raw_updates_of_money_rows_change_who_and_words_only()
    {
        var updates = AppSourceScan.Matches(new Regex(
            @"UPDATE\s+ssf\.(?<table>cost_entries|finance_corrections)\s+SET\s+(?<set>[\s\S]*?)\s+WHERE", RegexOptions.IgnoreCase));
        updates.Select(u => u.Path).Distinct().Should().BeEquivalentTo([Erasure], "only the erasure worker updates money rows by SQL");
        updates.Should().HaveCount(2, "one scrub of each table");

        foreach (var (_, match) in updates)
        {
            var columns = Regex.Matches(match.Groups["set"].Value, @"(?<col>[a-z_]+)\s*=").Select(m => m.Groups["col"].Value).ToList();
            columns.Should().NotBeEmpty();
            columns.Should().NotIntersectWith(AmountsAndFlags, $"the erasure scrub of {match.Groups["table"].Value} changes no amount or flag");
        }

        AppSourceScan.FilesWithStatement(new Regex(@"\b(CostEntries|FinanceCorrections)\b"), new Regex(@"\bExecuteUpdate(Async)?\s*\("))
            .Should().BeEmpty("no bulk update of money rows");
    }

    [Fact]
    public void Money_is_corrected_only_by_a_persons_correction_or_record_edit()
    {
        AppSourceScan.FilesMatching(new Regex(@"\.MarkCorrected\s*\("))
            .Should().BeEquivalentTo([CorrectionDoor, RecordEdit, DemoSeeder], "who may mark an entry corrected");
        AppSourceScan.FilesMatching(new Regex(@"\bFinanceCorrection\s*\.\s*(Create|NoLongerSpent)\s*\("))
            .Should().BeEquivalentTo([CorrectionDoor, RecordEdit, DemoSeeder], "who may make a correction row");
    }

    private static string Text(string path) => AppSourceScan.Files.Single(f => f.Path == path).Text;

    [Fact]
    public void The_flag_is_read_only_to_say_a_bill_needs_review()
    {
        AppSourceScan.FilesMatching(new Regex(@"\bIsFlagged\b")).Should().BeEquivalentTo(
            [
                "apps/ShramSafal/ShramSafal.Domain/Finance/CostEntry.cs",
                "apps/ShramSafal/ShramSafal.Domain/Finance/CostEntryApproval.cs",
                "apps/ShramSafal/ShramSafal.Infrastructure/Persistence/Configurations/CostEntryConfiguration.cs",
            ],
            "the entry itself, the needs-review rule of a bill and the column map: nothing deletes or corrects by the flag");
    }
}
