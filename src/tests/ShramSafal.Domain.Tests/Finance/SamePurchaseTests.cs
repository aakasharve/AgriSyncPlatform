// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (D-18 / G2); doctrine P3, P4, P7 - "the same purchase": one of two entries stops counting
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Finance.CorrectCostEntry;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.RecordPrivacy;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// Two entries, one purchase. The one marked a repeat is corrected to nothing (nothing is deleted, the audit names the other), and only
/// while the other still counts: whatever order the answers arrive in, one of the two always counts.
/// </summary>
public sealed class SamePurchaseTests
{
    private const string Invalid = "ShramSafal.InvalidCommand";
    private const string NotFound = "ShramSafal.CostEntryNotFound";
    private const string NotCounted = "ShramSafal.DuplicateOfNotCounted.InvalidCommand";

    private static Task<Result<FinanceCorrectionDto>> Mark(
        World w, CostEntry repeat, Guid? of, decimal amount = 0m, Guid? sender = null)
    {
        w.Clock.Tick();
        return new CorrectCostEntryHandler(w.Repo, new Ids(), w.Clock, new AllowAll(), w.Events).HandleAsync(
            new CorrectCostEntryCommand(repeat.Id, amount, "INR", "तीच खरेदी", sender ?? World.Owner, DuplicateOfCostEntryId: of));
    }

    private static (World World, CostEntry Repeat, CostEntry Kept) Twice()
    {
        var w = new World();
        return (w, w.FarmBill(900m), w.FarmBill(900m));
    }

    private static void NothingChanged(World w)
    {
        w.Repo.Corrections.Should().BeEmpty();
        w.Repo.Audit.Should().BeEmpty();
    }

    [Fact]
    public async Task The_repeat_stops_counting_the_other_counts_on_and_the_trail_names_it()
    {
        var (w, repeat, kept) = Twice();

        var marked = await Mark(w, repeat, kept.Id);

        marked.IsSuccess.Should().BeTrue(marked.IsFailure ? marked.Error.Code : "");
        marked.Value!.CorrectedAmount.Should().Be(0m);
        marked.Value.OriginalAmount.Should().Be(900m);
        marked.Value.Reason.Should().Be("तीच खरेदी");
        w.Repo.Entries.Should().HaveCount(2, "nothing is deleted");
        w.Repo.Corrections.Should().ContainSingle().Which.CostEntryId.Should().Be(repeat.Id);
        var audit = w.Repo.Audit.Should().ContainSingle().Subject;
        audit.EntityId.Should().Be(repeat.Id);
        audit.Action.Should().Be("Corrected");
        audit.Payload.Should().Contain("duplicateOfCostEntryId").And.Contain(kept.Id.ToString("D"));

        var total = await w.FarmSummary();
        total.GrandTotal.Should().Be(900m);
        total.Items.Sum(i => i.EntriesCount).Should().Be(1, "the repeat is in no total and in no count");
    }

    [Fact]
    public async Task The_two_can_never_both_be_marked()
    {
        var (w, repeat, kept) = Twice();
        (await Mark(w, repeat, kept.Id)).IsSuccess.Should().BeTrue();

        var back = await Mark(w, kept, repeat.Id);

        back.Error.Code.Should().Be(NotCounted);
        back.Error.Description.Should().Contain("Nothing was changed");
        w.Repo.Corrections.Should().ContainSingle();
        (await w.FarmSummary()).GrandTotal.Should().Be(900m);
    }

    [Fact]
    public async Task An_entry_corrected_to_nothing_cannot_be_the_one_kept()
    {
        var (w, repeat, kept) = Twice();
        w.SetToNothing(kept);
        var held = w.Repo.Corrections.Count;

        (await Mark(w, repeat, kept.Id)).Error.Code.Should().Be(NotCounted);

        w.Repo.Corrections.Should().HaveCount(held);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(900)]
    [InlineData(-1)]
    public async Task With_the_other_named_only_nothing_is_a_valid_amount(int amount)
    {
        var (w, repeat, kept) = Twice();

        (await Mark(w, repeat, kept.Id, amount)).Error.Code.Should().Be(Invalid);

        NothingChanged(w);
    }

    [Fact]
    public async Task An_entry_is_never_the_repeat_of_itself_or_of_no_entry()
    {
        var (w, repeat, _) = Twice();

        (await Mark(w, repeat, repeat.Id)).Error.Code.Should().Be(Invalid);
        (await Mark(w, repeat, Guid.Empty)).Error.Code.Should().Be(Invalid);

        NothingChanged(w);
    }

    [Fact]
    public async Task Without_the_other_named_nothing_is_refused_exactly_as_before()
    {
        var (w, repeat, _) = Twice();

        (await Mark(w, repeat, of: null)).Error.Code.Should().Be("ShramSafal.InvalidAmount");

        NothingChanged(w);
    }

    [Fact]
    public async Task An_entry_that_is_not_there_or_is_another_farms_cannot_be_the_one_kept()
    {
        var (w, repeat, _) = Twice();
        var elsewhere = CostEntry.Create(
            Guid.NewGuid(), new FarmId(Guid.NewGuid()), null, null, "other", "x", 900m, "INR", World.Day, new UserId(World.Owner), null,
            World.Start);
        w.Repo.Entries.Add(elsewhere);

        (await Mark(w, repeat, Guid.NewGuid())).Error.Code.Should().Be(NotFound);
        (await Mark(w, repeat, elsewhere.Id)).Error.Code.Should().Be(NotFound);

        NothingChanged(w);
    }

    [Fact]
    public async Task An_entry_the_sender_cannot_see_by_its_place_cannot_be_the_one_kept()
    {
        var w = new World();
        var hisPlots = w.FarmBill(900m);
        hisPlots.FollowRecord(World.PlotA, null, World.Day, World.Start);
        var wholeFarm = w.FarmBill(900m);
        w.Repo.Access[World.Other] = new FarmAccess(
            AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, FarmPermission.SeeMoney | FarmPermission.ReviewMoney,
            PlotScope: MembershipPlotScope.ChosenPlots, ScopePlotIds: [World.PlotA]);

        var result = await Mark(w, hisPlots, wholeFarm.Id, sender: World.Other);

        result.Error.Code.Should().Be(NotFound, "a bill his pull never sends him is not there");
        NothingChanged(w);
    }

    [Fact]
    public async Task An_entry_its_audience_keeps_from_the_sender_cannot_be_the_one_kept()
    {
        var (w, repeat, kept) = Twice();
        kept.SetAudience(RecordAudience.OnlyMe, World.Start.AddMinutes(1));
        w.Repo.Access[World.Other] = new FarmAccess(
            AppRole.SecondaryOwner, MembershipStatus.Active, IsRegistrant: false, FarmPermission.SeeMoney | FarmPermission.ReviewMoney);

        var result = await Mark(w, repeat, kept.Id, sender: World.Other);

        result.Error.Code.Should().Be(NotFound);
        NothingChanged(w);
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
