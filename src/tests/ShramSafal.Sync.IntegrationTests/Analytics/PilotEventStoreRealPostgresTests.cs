// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T21)
using System;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// "Events are not being recorded" read from the real system catalogue as <c>agrisync_app</c> (E3 first). The migration
/// chain makes this month's part and the next 24 (<c>20261211090000_ProvisionAnalyticsEventPartitions</c>); the second test
/// detaches this month's part as the superuser, as on the PC test stack where the 2026-12 part was missing, and the alert
/// turns on. The reader never creates a part: the count of parts is the same before and after it reads.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotEventStoreRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    protected override string ScratchPrefix => "ssf_t21_parts";

    protected override Task SeedAsync(NpgsqlConnection superuser) => Task.CompletedTask;

    [SkippableFact]
    public async Task Part_present_alert_off_as_the_app_role()
    {
        await GuardAsync();

        var now = DateTime.UtcNow;
        var parts = await ReadAsync();
        var state = PilotEventStore.State(parts, now);
        Output.WriteLine($"[EVIDENCE] parts={parts.Count} first={parts[0].Name} '{parts[0].Bound}' alertOn={state.AlertOn}");

        parts.Should().NotBeEmpty();
        parts.Should().OnlyContain(p => p.FromUtc != null && p.ToUtc != null, "every part the migrations make has two instants");
        state.AlertOn.Should().BeFalse("this month's part exists");
        state.NextMonthCovered.Should().BeTrue();
    }

    [SkippableFact]
    public async Task No_current_month_part_turns_alert_on_as_the_app_role()
    {
        await GuardAsync();

        var now = DateTime.UtcNow;
        var name = $"events_p_{now.Year:D4}_{now.Month:D2}";
        await ExecAsSuperuserAsync($"ALTER TABLE analytics.events DETACH PARTITION analytics.{name}");
        var before = await ScalarAsSuperuserAsync(
            "SELECT count(*) FROM pg_catalog.pg_inherits WHERE inhparent = 'analytics.events'::regclass");

        var parts = await ReadAsync();
        var state = PilotEventStore.State(parts, now);

        parts.Select(p => p.Name).Should().NotContain(name);
        state.AlertOn.Should().BeTrue("no part covers this month: every app event would be thrown away");
        state.NotMeasuredReason.Should().Be(PilotEventStore.EventsNotRecorded);
        PilotEventStore.EventFed(state, () => 0).Count.Should().BeNull("an event-fed box is blank, never zero");
        (await ScalarAsSuperuserAsync(
            "SELECT count(*) FROM pg_catalog.pg_inherits WHERE inhparent = 'analytics.events'::regclass"))
            .Should().Be(before, "the control room reads the catalogue only; it never creates a part");
    }

    private async Task<System.Collections.Generic.IReadOnlyList<PilotEventPart>> ReadAsync()
    {
        var provider = BuildProvider(None);
        await using var scope = AdminScope(provider);
        return await scope.ServiceProvider.GetRequiredService<IPilotEventStoreReader>().ReadPartsAsync();
    }
}
