// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T23; release gate item 7)
using System.Reflection;
using System.Text.RegularExpressions;
using FluentAssertions;
using ShramSafal.Domain.Logs;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T23, test only). A record's confirmation history
/// (<c>ssf.verification_events</c>: each confirm, dispute and correction, with who and when) is only ever added to by the app:
/// <list type="bullet">
/// <item>the record adds events and never removes, replaces or reorders one;</item>
/// <item>an event's fields have no setter, and the one thing written after it is made (the confirmation evidence) is written by the
/// record on the event it has just added, before it is first saved;</item>
/// <item>no app code updates an event, by EF or by SQL; events are deleted (directly, or with their record by cascade) only by the
/// demo farm's start-up seeder (its clear refuses in production), its one-shot re-seed command (seed-minted rows only) and the
/// test-fixture reset (refused in production, off unless switched on, allow-listed test owners' farms only).</item>
/// </list>
/// The behaviour and the measured grant are in <c>ShramSafal.Domain.Tests.Logs.ConfirmationHistoryProofTests</c> and
/// <c>ShramSafal.Sync.IntegrationTests.Logs.ConfirmationHistoryRealPostgresTests</c>.
/// </summary>
public sealed class ConfirmationHistoryWritePathTests
{
    private const string DailyLogFile = "apps/ShramSafal/ShramSafal.Domain/Logs/DailyLog.cs";
    private const string EventFile = "apps/ShramSafal/ShramSafal.Domain/Logs/VerificationEvent.cs";

    [Fact]
    public void A_record_only_adds_to_its_confirmation_history()
    {
        var text = AppSourceScan.Files.Single(f => f.Path == DailyLogFile).Text;
        Regex.Matches(text, @"_verificationEvents\s*\.\s*Add\s*\(").Should().NotBeEmpty("the record adds its events");
        Regex.Matches(text, @"_verificationEvents\s*(\.\s*(Remove\w*|Clear|Insert\w*|Sort|Reverse)\s*\(|\[[^\]]*\]\s*=[^=])")
            .Should().BeEmpty("the history is never removed from, cleared, inserted into, reordered or written over");
        Regex.Matches(text, @"_verificationEvents\s*=[^=]").Should().ContainSingle("only the field's own declaration assigns it");
        typeof(DailyLog).GetField("_verificationEvents", BindingFlags.NonPublic | BindingFlags.Instance)!.IsInitOnly
            .Should().BeTrue("the list itself is never replaced");

        AppSourceScan.FilesMatching(new Regex(@"\bVerificationEvents\s*\.\s*(Remove\w*|Clear|Insert\w*)\s*\("))
            .Should().BeEmpty("no code removes an event through the record or the context");
    }

    [Fact]
    public void An_event_is_never_rewritten()
    {
        foreach (var property in typeof(VerificationEvent).GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            var setter = property.SetMethod;
            (setter is null || setter.IsPrivate).Should().BeTrue($"{property.Name} is set only when the event is made");
        }

        typeof(VerificationEvent).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => !m.IsSpecialName)
            .Should().BeEmpty("an event has no public method that changes it");

        AppSourceScan.FilesMatching(new Regex(@"\bRecordConfirmationEvidence\s*\("))
            .Should().BeEquivalentTo([DailyLogFile, EventFile], "the evidence is written only by the record, on the event it has just added");
        AppSourceScan.FilesMatching(new Regex(@"\.\s*StampOwnerConfirmation\s*\("))
            .Should().BeEquivalentTo(
                ["apps/ShramSafal/ShramSafal.Application/UseCases/Logs/VerifyLog/VerifyLogHandler.cs"],
                "the owner's confirmation is stamped only by the verify door, on the event it has just made, before it is saved");
    }

    [Fact]
    public void No_app_code_updates_a_confirmation_event_and_only_demo_and_test_resets_delete_one()
    {
        const string demoSeeder = "AgriSync.Bootstrapper/Infrastructure/PurveshDemoSeeder.cs";
        const string demoReseed = "AgriSync.Bootstrapper/Infrastructure/PurveshDemoSeeder.Reseed.cs";
        const string testFixtures = "AgriSync.Bootstrapper/Infrastructure/TestFixtureService.cs";

        AppSourceScan.FilesWithStatement(new Regex(@"\bVerificationEvents\b"), new Regex(@"\bExecuteUpdate(Async)?\s*\("))
            .Should().BeEmpty("no bulk update of events");
        AppSourceScan.FilesMatching(new Regex(@"\bUPDATE\s+(ssf\.)?""?verification_events\b", RegexOptions.IgnoreCase))
            .Should().BeEmpty("no SQL updates an event");

        AppSourceScan.FilesWithStatement(new Regex(@"\bVerificationEvents\b"), new Regex(@"\bExecuteDelete(Async)?\s*\("))
            .Should().BeEquivalentTo([testFixtures], "only the test-fixture reset deletes events directly");
        AppSourceScan.FilesMatching(new Regex(@"\b(DELETE\s+FROM|TRUNCATE(\s+TABLE)?)\s+(ssf\.)?""?verification_events\b", RegexOptions.IgnoreCase))
            .Should().BeEmpty("no SQL deletes an event");

        // A record's events go with it (cascade).
        AppSourceScan.FilesMatching(new Regex(@"\bDailyLogs\s*\.\s*Remove(Range)?\s*\("))
            .Should().BeEquivalentTo([demoSeeder, demoReseed], "only the demo farm's seeder and re-seed remove a record");
        AppSourceScan.FilesWithStatement(new Regex(@"\bDailyLogs\b"), new Regex(@"\bExecuteDelete(Async)?\s*\("))
            .Should().BeEquivalentTo([testFixtures], "only the test-fixture reset bulk-deletes records");
        AppSourceScan.FilesMatching(new Regex(@"\b(DELETE\s+FROM|TRUNCATE(\s+TABLE)?)\s+(ssf\.)?""?daily_logs\b", RegexOptions.IgnoreCase))
            .Should().BeEmpty("no SQL deletes a record");

        var files = AppSourceScan.Files.ToDictionary(f => f.Path, f => f.Text);
        files[demoSeeder].Should().Contain("RefuseInProduction(nameof(ClearPurveshDemoAsync))", "the demo seeder's clear refuses in production");
        files[demoReseed].Should().Contain("AssertDeletionManifestAndSaveAsync", "the re-seed deletes only what its manifest names");
        files[testFixtures].Should().Contain("if (env.IsProduction())", "the test-fixture reset refuses in production");
    }
}
