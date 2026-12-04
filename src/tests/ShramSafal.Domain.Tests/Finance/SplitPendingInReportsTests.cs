// spec: D-39 / D-205; doctrine P4, P5 - a report never looks empty or complete over a bill whose split counts nowhere
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using QuestPDF.Fluent;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.RecordPrivacy;
using ShramSafal.Infrastructure.Reports;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// The period's only cost is a split bill that was corrected after it was split. Its old shares count nowhere (right), so the report has no
/// row - and must say the split is pending, never "No costs recorded".
/// </summary>
public sealed class SplitPendingInReportsTests
{
    private static readonly DateOnly From = new(2026, 12, 1);
    private static readonly DateOnly To = new(2026, 12, 31);

    private static async Task<(World World, CostEntry Entry)> SplitSpray()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        (await w.Allocate(entry, "custom", (World.PlotA, 2500m), (World.PlotB, 500m))).IsSuccess.Should().BeTrue();
        return (w, entry);
    }

    private static Task<ExportLedgers> Export(World w, Guid reader) =>
        new PdfReportExportService(w.Repo, w.Clock).LedgersForAsync(World.Farm, From, To, reader);

    private static Farm TheFarm() => Farm.Create(new FarmId(World.Farm), "शेत", new UserId(World.Owner), World.Start);

    [Fact]
    public async Task A_month_whose_only_cost_is_a_corrected_split_bill_says_the_split_is_pending()
    {
        var (w, entry) = await SplitSpray();
        await w.Correct(entry, 2800m);

        var export = await Export(w, World.Owner);

        export.Shown.Should().BeEmpty("shares of 3,000 are not shares of 2,800");
        var pending = export.Pending.Should().ContainSingle().Subject;
        pending.CostEntryId.Should().Be(entry.Id);
        pending.Amount.Should().Be(2800m, "what the bill says now, never the old sum or a share");
        pending.LedgerDate.Should().Be(World.Day);

        var monthly = new MonthlyCostReport(TheFarm(), From, To, export.Shown, export.RuleNote, export.Pending);
        monthly.EmptyLine.Should().BeNull("a month with a bill waiting to be split has recorded costs");
        monthly.PendingLines.Should().ContainSingle().Which.Should().Contain("2,800.00").And.Contain("changed after it was split")
            .And.NotContain("2,500");
        var daily = new DailySummaryReport(TheFarm(), World.Day, export.Shown, export.RuleNote, export.Pending);
        daily.EmptyLine.Should().BeNull();
        daily.PendingLines.Should().ContainSingle();
        var verification = new VerificationReport(TheFarm(), From, To, export.Shown, export.RuleNote, export.Pending);
        verification.EmptyLine.Should().BeNull();
        verification.PendingLines.Should().ContainSingle();

        QuestPDF.Settings.License = QuestPDF.Infrastructure.LicenseType.Community;
        monthly.GeneratePdf().Should().NotBeEmpty("the pending part composes");
        daily.GeneratePdf().Should().NotBeEmpty();
        verification.GeneratePdf().Should().NotBeEmpty();
    }

    [Fact]
    public async Task A_split_that_counts_leaves_nothing_pending()
    {
        var (w, _) = await SplitSpray();

        var export = await Export(w, World.Owner);

        export.Shown.Should().ContainSingle();
        export.Pending.Should().BeEmpty();
    }

    [Fact]
    public async Task A_split_bill_set_to_nothing_waits_for_no_split()
    {
        var (w, entry) = await SplitSpray();
        w.SetToNothing(entry);

        var export = await Export(w, World.Owner);

        export.Pending.Should().BeEmpty();
        new MonthlyCostReport(TheFarm(), From, To, export.Shown, export.RuleNote, export.Pending)
            .EmptyLine.Should().Be("No costs recorded for this month.");
    }

    [Fact]
    public async Task A_seat_on_chosen_plots_is_told_its_share_waits_without_the_bills_amount_and_another_plot_is_told_nothing()
    {
        var (w, entry) = await SplitSpray();
        await w.Correct(entry, 2800m);
        w.SeatOnChosenPlots(World.Other, World.PlotA);

        var onA = await Export(w, World.Other);
        onA.Pending.Should().ContainSingle().Which.Amount.Should().BeNull("the whole bill is on no plot of his");
        new MonthlyCostReport(TheFarm(), From, To, onA.Shown, onA.RuleNote, onA.Pending)
            .PendingLines.Should().ContainSingle().Which.Should().NotContain("2,800").And.NotContain("INR");

        w.SeatOnChosenPlots(World.Other, World.PlotC);
        var onC = await Export(w, World.Other);
        onC.Pending.Should().BeEmpty();
        onC.RuleNote.Should().BeNull();
    }

    [Fact]
    public async Task A_pending_bill_kept_from_the_reader_by_its_audience_is_not_named_and_the_report_says_something_is_left_out()
    {
        var (w, entry) = await SplitSpray();
        await w.Correct(entry, 2800m);
        w.Repo.Access[World.Other] = new FarmAccess(
            AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, FarmPermission.SeeMoney);
        w.Repo.Restricted.Add(new RestrictedRecord(
            RecordKinds.CostEntry, entry.Id, World.Farm, RecordAudience.OnlyMe, World.Owner, World.Start, null, World.Day, null, null, [], []));

        var export = await Export(w, World.Other);

        export.Pending.Should().BeEmpty();
        export.RuleNote.Should().Be(ExportVisibility.RuleNotCountedEn);
    }
}
