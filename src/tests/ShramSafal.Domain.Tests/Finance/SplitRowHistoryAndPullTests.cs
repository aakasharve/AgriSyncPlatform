// spec: D-39 / D-205; doctrine P3, P7 - a split row's history, how a re-split reaches the database, and what the pull says of it
using System.Reflection;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Infrastructure.Persistence;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

public sealed class SplitRowHistoryAndPullTests
{
    private static DayLedgerAllocation Line(Guid plot, decimal amount, DateTime at) =>
        DayLedgerAllocation.Create(Guid.NewGuid(), plot, amount, "INR", at);

    private static DayLedger Ledger(params DayLedgerAllocation[] lines) => DayLedger.Create(
        Guid.NewGuid(), new FarmId(World.Farm), Guid.NewGuid(), World.Day, "custom", new UserId(World.Owner), lines, World.Start);

    [Fact]
    public void A_row_never_split_again_says_all_its_lines_whatever_their_own_stamps()
    {
        // The demo farm's rows carry one stamp per line, a minute apart.
        var ledger = Ledger(Line(World.PlotA, 600m, World.Start), Line(World.PlotB, 400m, World.Start.AddMinutes(1)));

        ledger.CurrentAllocations().Should().HaveCount(2);
        ledger.StandsFor(1000m).Should().BeTrue();
        ledger.StandsFor(999.99m).Should().BeFalse();
        ledger.StandsFor(0m).Should().BeFalse();
    }

    [Fact]
    public async Task A_row_holding_no_share_line_is_passed_through_as_before()
    {
        // The domain cannot make one; the database fixtures seed them. It states no share that could be wrong.
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        var row = DayLedger.Create(
            Guid.NewGuid(), new FarmId(World.Farm), entry.Id, World.Day, "equal", new UserId(World.Owner),
            [Line(World.PlotA, 3000m, World.Start)], World.Start);
        ((List<DayLedgerAllocation>)typeof(DayLedger)
            .GetField("_allocations", BindingFlags.Instance | BindingFlags.NonPublic)!
            .GetValue(row)!).Clear();

        (await StandingSplits.OfAsync(w.Repo, [row])).Should().ContainSingle();
    }

    [Fact]
    public void A_new_split_is_stamped_later_than_the_last_one_in_whole_microseconds()
    {
        var ledger = Ledger(Line(World.PlotA, 1000m, World.Start));

        // A clock that has not moved, or has gone back.
        var stamp = ledger.NextSplitStamp(World.Start.AddSeconds(-5));
        stamp.Should().BeAfter(ledger.ModifiedAtUtc);
        ledger.NextSplitStamp(World.Start.AddSeconds(1).AddTicks(7)).Should().Be(World.Start.AddSeconds(1));

        ledger.SplitAgain("custom", [Line(World.PlotB, 800m, stamp)], World.Day, stamp);

        ledger.CurrentAllocations().Should().ContainSingle().Which.PlotId.Should().Be(World.PlotB);
        ledger.Allocations.Should().HaveCount(2);
        ledger.ToDto().Allocations.Should().ContainSingle();
        ledger.ToDtoOfEveryLine().Allocations.Should().HaveCount(2);
    }

    [Fact]
    public async Task A_new_split_of_a_row_read_from_the_database_adds_its_lines_and_leaves_the_old_ones()
    {
        // NO DATABASE: only what the change tracker would write is asked.
        await using var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseNpgsql("Host=127.0.0.1;Port=1;Database=offline;Username=offline;Password=offline;Timeout=1")
            .Options);
        var old = Line(World.PlotA, 1000m, World.Start);
        var ledger = Ledger(old);
        db.Attach(ledger);

        var stamp = ledger.NextSplitStamp(World.Start.AddMinutes(1));
        var added = Line(World.PlotB, 800m, stamp);
        ledger.SplitAgain("equal", [added], World.Day, stamp);
        db.ChangeTracker.DetectChanges();

        db.Entry(ledger).State.Should().Be(EntityState.Modified);
        var lines = db.ChangeTracker.Entries<DayLedgerAllocation>().ToDictionary(e => e.Entity.Id, e => e.State);
        lines[added.Id].Should().Be(EntityState.Added);
        lines[old.Id].Should().Be(EntityState.Unchanged);
    }

    // What the pull says of a split is asked of the REAL pull handler (SplitPullDoor), from the cursor the phone would send back.
    [Fact]
    public async Task A_corrected_bill_brings_its_split_again_and_it_says_no_lines()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        await w.Allocate(entry, "equal");
        var held = await SplitPullDoor.Pull(w, World.Owner);
        await w.Correct(entry, 2800m);

        var sent = await SplitPullDoor.Pull(w, World.Owner, SplitPullDoor.AsThePhoneKeepsIt(held.NextCursorUtc));

        var row = sent.DayLedgers.Should().ContainSingle().Subject;
        row.SourceCostEntryId.Should().Be(entry.Id);
        row.Allocations.Should().BeEmpty("the phone that holds the old shares is told there are none now");
    }

    [Fact]
    public async Task A_bill_split_again_travels_with_its_new_lines_only()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        await w.Allocate(entry, "equal");
        await w.Correct(entry, 2800m);
        await w.Allocate(entry, "custom", (World.PlotA, 1400m), (World.PlotB, 1400m));

        var sent = await SplitPullDoor.Pull(w, World.Owner);

        sent.DayLedgers.Should().ContainSingle().Which.Allocations.Select(a => a.AllocatedAmount).Should().Equal(1400m, 1400m);
    }

    [Fact]
    public async Task A_chosen_plots_seat_whose_share_is_gone_is_sent_the_row_again_with_nothing_of_anothers()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        await w.Allocate(entry, "equal");
        w.SeatOnChosenPlots(World.Other, World.PlotA);
        var held = await SplitPullDoor.Pull(w, World.Other);
        held.DayLedgers.Should().ContainSingle().Which.Allocations.Should().ContainSingle().Which.PlotId.Should().Be(World.PlotA);
        await w.Correct(entry, 2800m);
        await w.Allocate(entry, "custom", (World.PlotB, 2800m));

        var sent = await SplitPullDoor.Pull(w, World.Other, SplitPullDoor.AsThePhoneKeepsIt(held.NextCursorUtc));

        sent.DayLedgers.Should().ContainSingle().Which.Allocations.Should().BeEmpty("his share is gone; plot B's line is not his");
    }

    [Fact]
    public async Task A_corrected_bill_brings_no_split_to_a_seat_that_sees_no_money()
    {
        var w = new World();
        var (_, entry) = w.SharedSpray(3000m, World.PlotA, World.PlotB);
        await w.Allocate(entry, "equal");
        await w.Correct(entry, 2800m);
        w.Repo.Access[World.Other] = new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, FarmPermission.None);

        (await SplitPullDoor.Pull(w, World.Other)).DayLedgers.Should().BeEmpty();
    }
}
