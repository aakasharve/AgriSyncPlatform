// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T22; release gate item 7)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Finance.AddCostEntry;
using ShramSafal.Domain.Finance;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T22, test only). Proven on the existing code, without changing it:
/// <list type="number">
/// <item>A possible double money entry (<see cref="AddCostEntryHandler"/> with <see cref="DuplicateDetector"/>) is saved and flagged:
/// the answer says "possible duplicate", the new entry is kept as entered and flagged for review, the earlier one is kept and not
/// changed, and nothing is corrected.</item>
/// <item>A wrong amount corrected through the correction door keeps the amount as made and every correction, in order.</item>
/// <item>A flagged entry stays as it is through later entries: nothing deletes it or corrects it by itself (the write paths that
/// could are pinned in <c>AgriSync.ArchitectureTests.FinancialCorrectnessWritePathTests</c>; storage in
/// <c>FinancialCorrectnessRealPostgresTests</c>).</item>
/// </list>
/// </summary>
public sealed class FinancialCorrectnessProofTests
{
    [Fact]
    public async Task A_possible_double_entry_is_saved_and_flagged_and_both_entries_stay_unchanged()
    {
        var w = Farm();
        var first = await Add(w, 900m);
        first.IsPotentialDuplicate.Should().BeFalse("nothing came before it");
        var firstEntry = w.Repo.Entries.Single();
        var firstAsSaved = Snapshot(firstEntry);

        var second = await Add(w, 900m);

        second.IsPotentialDuplicate.Should().BeTrue("the same kind, plot and amount within the window is a possible double entry");
        w.Repo.Entries.Should().HaveCount(2, "both entries are kept: a possible double entry is a warning, never a refusal");
        var secondEntry = w.Repo.Entries.Single(e => e.Id == second.Entry.Id);
        secondEntry.Amount.Should().Be(900m, "saved as entered");
        secondEntry.IsFlagged.Should().BeTrue("saved and flagged for the person who reviews money");
        secondEntry.FlagReason.Should().Be(CostEntry.EveryBillReviewReason);
        secondEntry.IsCorrected.Should().BeFalse("never corrected by itself");
        Snapshot(firstEntry).Should().Be(firstAsSaved, "the earlier entry is not changed by the one that may repeat it");
        firstEntry.IsFlagged.Should().BeTrue("it was flagged when it was saved, and stays flagged");
        w.Repo.Corrections.Should().BeEmpty("nothing is corrected");
        w.Repo.Audit.Select(a => (a.EntityId, a.Action)).Should().Equal(
            [(firstEntry.Id, "Created"), (secondEntry.Id, "Created")], "two entries made, nothing else written");
    }

    [Fact]
    public async Task A_wrong_amount_corrected_keeps_the_original_and_its_history()
    {
        var w = Farm();
        await Add(w, 900m);
        var entry = w.Repo.Entries.Single();

        await w.Correct(entry, 700m);
        var firstCorrection = w.Repo.Corrections.Single();
        var firstAsSaved = (firstCorrection.OriginalAmount, firstCorrection.CorrectedAmount, firstCorrection.Reason,
            firstCorrection.CorrectedByUserId, firstCorrection.CorrectedAtUtc, firstCorrection.ModifiedAtUtc);

        await w.Correct(entry, 750m);

        entry.Amount.Should().Be(900m, "the amount as it was made is kept");
        entry.IsCorrected.Should().BeTrue();
        w.Repo.Entries.Should().ContainSingle("a correction is a new row, never a new or a removed entry");
        w.Repo.Corrections.Select(c => (c.CostEntryId, c.OriginalAmount, c.CorrectedAmount, c.CorrectedByUserId.Value)).Should().Equal(
            [(entry.Id, 900m, 700m, World.Owner), (entry.Id, 900m, 750m, World.Owner)], "every correction is kept, in order, with who");
        w.Repo.Corrections[0].CorrectedAtUtc.Should().BeBefore(w.Repo.Corrections[1].CorrectedAtUtc, "and when");
        (firstCorrection.OriginalAmount, firstCorrection.CorrectedAmount, firstCorrection.Reason, firstCorrection.CorrectedByUserId,
            firstCorrection.CorrectedAtUtc, firstCorrection.ModifiedAtUtc)
            .Should().Be(firstAsSaved, "a later correction does not rewrite an earlier one");
        w.Repo.Audit.Where(a => a.EntityId == entry.Id).Select(a => a.Action).Should().Equal("Created", "Corrected", "Corrected");

        var summary = await w.FarmSummary();
        summary.GrandTotal.Should().Be(750m, "the latest correction is what counts; the original stays beside it");
    }

    [Fact]
    public async Task A_flagged_entry_is_never_deleted_or_corrected_by_later_entries()
    {
        var w = Farm();
        await Add(w, 900m);
        var flagged = w.Repo.Entries.Single();
        flagged.IsFlagged.Should().BeTrue();
        var asSaved = Snapshot(flagged);

        // Its repeat, a different amount, and the repeat again: each is saved beside it.
        (await Add(w, 900m)).IsPotentialDuplicate.Should().BeTrue();
        (await Add(w, 450m)).IsPotentialDuplicate.Should().BeFalse();
        (await Add(w, 900m)).IsPotentialDuplicate.Should().BeTrue();

        w.Repo.Entries.Should().HaveCount(4).And.Contain(flagged, "the flagged entry is never removed");
        Snapshot(flagged).Should().Be(asSaved, "and never changed or corrected by anything that came after it");
        w.Repo.Entries.Should().OnlyContain(e => e.IsFlagged && !e.IsCorrected, "every bill is flagged; none is corrected by itself");
        w.Repo.Corrections.Should().BeEmpty("only a person's own correction makes a correction row");
    }

    private sealed record EntryState(
        decimal Amount, string CategoryId, string Description, DateOnly EntryDate, Guid? PlotId, bool IsFlagged, string? FlagReason,
        bool IsCorrected, int ContentVersion, DateTime CreatedAtUtc, DateTime ModifiedAtUtc, string Audience);

    private static EntryState Snapshot(CostEntry e) => new(
        e.Amount, e.CategoryId, e.Description, e.EntryDate, e.PlotId, e.IsFlagged, e.FlagReason, e.IsCorrected, e.ContentVersion,
        e.CreatedAtUtc, e.ModifiedAtUtc, e.Audience.ToString());

    private static World Farm()
    {
        var w = new World();
        w.Repo.FarmRow = Domain.Farms.Farm.Create(new FarmId(World.Farm), "शेत", new UserId(World.Owner), World.Start);
        return w;
    }

    private static async Task<AddCostEntryResultDto> Add(World w, decimal amount)
    {
        w.Clock.Tick();
        var added = await new AddCostEntryHandler(
                Quiet.Over<IShramSafalRepository>(w.Repo), new Ids(), w.Clock, new AllowAll(), w.Events, Quiet.Of<IAiJobRepository>())
            .HandleAsync(new AddCostEntryCommand(
                FarmId: World.Farm, PlotId: null, CropCycleId: null, CategoryId: "other", Description: "बिल",
                Amount: amount, CurrencyCode: "INR", EntryDate: World.Day, CreatedByUserId: World.Owner,
                CostEntryId: Guid.NewGuid(), ActorRole: "primaryowner"));
        added.IsSuccess.Should().BeTrue(added.IsFailure ? added.Error.Code : "");
        return added.Value!;
    }

    private sealed class Ids : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default) =>
            Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }
}
