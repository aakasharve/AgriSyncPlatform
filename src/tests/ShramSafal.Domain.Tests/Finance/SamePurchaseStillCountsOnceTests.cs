// spec: plr-d10 register G37; D-18 / G2; doctrine P3, P4, P7 - "the same purchase": a repeat set to nothing is not offered again,
// and the edit that removes the other entry's line without making new money does not set that one to nothing too
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Finance.AddCostEntry;
using ShramSafal.Application.UseCases.Finance.CorrectCostEntry;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Dfes;
using Xunit;

using World = ShramSafal.Domain.Tests.Finance.SplitDoorWorld;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// "The same purchase": one of two entries stops counting, and the other (the survivor) is where the spend is counted. So (a) the
/// marked repeat, while it stands at nothing, is never offered as a repeat again, and (b) while the survivor's line is gone, an edit
/// that makes no new money on the record leaves the survivor alone. Every other entry and edit does what it always did.
/// </summary>
public sealed class SamePurchaseStillCountsOnceTests
{
    private const string NoLine = "{\"schema\":1,\"inputs\":[]}";

    private static async Task Mark(World w, CostEntry repeat, CostEntry kept)
    {
        w.Clock.Tick();
        var marked = await new CorrectCostEntryHandler(w.Repo, new Ids(), w.Clock, new AllowAll(), w.Events).HandleAsync(
            new CorrectCostEntryCommand(repeat.Id, 0m, "INR", "तीच खरेदी", World.Owner, DuplicateOfCostEntryId: kept.Id));
        marked.IsSuccess.Should().BeTrue(marked.IsFailure ? marked.Error.Code : "");
    }

    /// <summary>A record whose one priced line made the entry kept, and a typed bill marked as the same purchase.</summary>
    private static async Task<(World World, DailyLog Log, CostEntry Kept, CostEntry Repeat)> RecordAndItsRepeat()
    {
        var w = new World();
        var (log, kept) = w.SharedSpray(900m, World.PlotA, World.PlotB);
        var repeat = w.FarmBill(900m);
        await Mark(w, repeat, kept);
        return (w, log, kept, repeat);
    }

    /// <summary>As above, with a urea line of 200 and its money beside the sulphur.</summary>
    private static async Task<(DailyLog Log, CostEntry Sulphur, CostEntry Urea, string UreaLine)> RecordOfTwoLinesWhoseSprayIsKept(World w)
    {
        var ureaLine = NewId();
        var log = DailyLog.CreateForMultiPlot(
            Guid.NewGuid(), new FarmId(World.Farm), [World.PlotA, World.PlotB], new UserId(World.Owner), World.Day, null, null, World.Start);
        var sulphur = w.RecordMoney(log, 900m, "},{\"id\":\"" + ureaLine + "\",\"productName\":\"युरिया\",\"cost\":200");
        var urea = CostEntry.Create(
            MoneyEntryIdentity.ForRecordLine(log.Id, MoneyEntryIdentity.Input, ureaLine), new FarmId(World.Farm), null, null,
            "other", "युरिया", 200m, "INR", World.Day, new UserId(World.Owner), null, World.Start);
        w.Repo.Entries.Add(urea);
        await Mark(w, w.FarmBill(900m), sulphur);
        return (log, sulphur, urea, ureaLine);
    }

    private static EditMoney Door(World w) =>
        new(Quiet.Over<IShramSafalRepository>(w.Repo), new Ids(), new AllowAll(), NullLogger.Instance);

    private static async Task<(EditMoney.Staged Staged, ReviseLogContentResultDto Answer)> Edit(World w, DailyLog log, string document)
    {
        w.Clock.Tick();
        var stamp = new ContentAuditStamp(World.Owner, "primaryowner", null, "test", "test", "sha256:test");
        var door = Door(w);
        var staged = await door.StageAsync(log, document, stamp, w.Clock.UtcNow, default);
        return (staged, await door.FinishAsync(log, staged, stamp, w.Clock.UtcNow, default));
    }

    /// <summary>The edit's money, and its document stored as the record's next version.</summary>
    private static async Task<ReviseLogContentResultDto> Revise(World w, DailyLog log, string document)
    {
        var (_, answer) = await Edit(w, log, document);
        log.NoteContentChanged();
        w.Repo.Contents.Add(DailyLogContent.Create(
            Guid.NewGuid(), log, 1, document, DailyLogContent.OriginRevision, log.ContentVersion - 1, log.OperatorUserId, w.Clock.UtcNow,
            null, null));
        return answer;
    }

    private static string Line(World w) => w.Repo.Contents.Single().DocumentJson;

    private static string With(World w, string find, string put)
    {
        var edited = Line(w).Replace(find, put, StringComparison.Ordinal);
        edited.Should().NotBe(Line(w));
        return edited;
    }

    private static string IdOfTheLine(World w)
    {
        using var document = System.Text.Json.JsonDocument.Parse(Line(w));
        return document.RootElement.GetProperty("inputs")[0].GetProperty("id").GetString()!;
    }

    private static string NewId() => Guid.NewGuid().ToString("D");

    private static string Row(string id, string name, int cost) =>
        "{\"id\":\"" + id + "\",\"productName\":\"" + name + "\",\"cost\":" + cost.ToString(System.Globalization.CultureInfo.InvariantCulture) + "}";

    private static string Inputs(params string[] rows) => "{\"schema\":1,\"inputs\":[" + string.Join(",", rows) + "]}";

    // ── The one edit rule: the survivor's line is removed and the edit makes no new money ──

    [Fact]
    public async Task An_edit_that_only_removes_the_survivors_line_keeps_the_survivor()
    {
        var (w, log, kept, repeat) = await RecordAndItsRepeat();

        var (staged, answer) = await Edit(w, log, NoLine);

        staged.Corrected.Should().BeEmpty("the repeat counts nothing, so this entry is the spend");
        w.Repo.Corrections.Should().ContainSingle().Which.CostEntryId.Should().Be(repeat.Id);
        var said = answer.MoneyNotFollowed.Should().ContainSingle().Subject;
        said.CostEntryId.Should().Be(kept.Id);
        said.Reason.Should().Be("oldMoneyKept");
        var trail = w.Repo.Audit.Single(a => a.Action == EditMoney.FollowedAction);
        trail.ActorUserId.Value.Should().Be(World.Owner);
        trail.Payload.Should().Contain(kept.Id.ToString("D")).And.Contain("oldMoneyKept");
        var total = await w.FarmSummary();
        total.GrandTotal.Should().Be(900m, "one real spend counts exactly once");
        total.Items.Sum(i => i.EntriesCount).Should().Be(1);
    }

    [Fact]
    public async Task New_money_held_back_beside_tied_money_is_not_new_money_made_so_the_survivor_is_kept()
    {
        var w = new World();
        var (log, sulphur, urea, _) = await RecordOfTwoLinesWhoseSprayIsKept(w);
        await w.Correct(urea, 220m); // the money book's: tied
        var diesel = NewId();

        var answer = await Revise(
            w, log, "{\"schema\":1,\"inputs\":[],\"activityExpenses\":[{\"id\":\"" + diesel + "\",\"reason\":\"डिझेल\",\"totalAmount\":150}]}");

        answer.MoneyChanged.Should().BeEmpty();
        answer.MoneyNotFollowed.Select(m => (m.CostEntryId, m.Reason)).Should().BeEquivalentTo(
        [
            (sulphur.Id, "oldMoneyKept"), (urea.Id, "moneyBook"),
            (MoneyEntryIdentity.ForRecordLine(log.Id, MoneyEntryIdentity.ActivityExpense, diesel), "oldMoneyKept"),
        ]);
        (await w.FarmSummary()).GrandTotal.Should().Be(1120m, "900 of sulphur as kept and 220 of urea as booked");
    }

    // ── Every other edit does what it always did ──

    [Theory]
    [InlineData("सल्फर", 900)] // said again under a new id: counted once
    [InlineData("युरिया", 250)] // another thing: the removed line's money stops
    public async Task An_edit_that_removes_the_survivors_line_and_makes_new_money_is_as_before(string name, int amount)
    {
        var (w, log, kept, _) = await RecordAndItsRepeat();

        var answer = await Revise(w, log, Inputs(Row(NewId(), name, amount)));

        answer.MoneyNotFollowed.Should().BeEmpty();
        answer.MoneyCorrections.Should().ContainSingle().Which.CostEntryId.Should().Be(kept.Id);
        (await w.FarmSummary()).GrandTotal.Should().Be(amount);
    }

    [Fact]
    public async Task An_edit_that_removes_the_survivors_line_and_prices_a_removed_line_again_is_as_before()
    {
        var w = new World();
        var (log, _, _, ureaLine) = await RecordOfTwoLinesWhoseSprayIsKept(w);
        await Revise(w, log, Inputs(Row(IdOfTheLine(w), "सल्फर", 900))); // the urea line goes, and its money stops

        var answer = await Revise(w, log, Inputs(Row(ureaLine, "युरिया", 200)));

        answer.MoneyNotFollowed.Should().BeEmpty();
        (await w.FarmSummary()).GrandTotal.Should().Be(200m, "money that counted nothing counts again: new money all the same");
    }

    [Fact]
    public async Task An_edit_that_removes_the_survivors_line_and_raises_another_price_is_as_before()
    {
        var w = new World();
        var (log, _, _, ureaLine) = await RecordOfTwoLinesWhoseSprayIsKept(w);

        var answer = await Revise(w, log, Inputs(Row(ureaLine, "युरिया", 1100))); // both said as one line now

        answer.MoneyNotFollowed.Should().BeEmpty();
        (await w.FarmSummary()).GrandTotal.Should().Be(1100m, "the removed spend may be in the raised sum: never counted twice");
    }

    [Fact]
    public async Task A_price_taken_off_the_survivors_line_is_as_before()
    {
        var (w, log, kept, _) = await RecordAndItsRepeat();

        var (staged, answer) = await Edit(w, log, With(w, ",\"cost\":900", ""));

        answer.MoneyNotFollowed.Should().BeEmpty("the line is still there");
        staged.Corrected.Should().ContainSingle().Which.Entry.Id.Should().Be(kept.Id);
    }

    [Fact]
    public async Task A_later_edit_that_makes_no_new_money_leaves_the_survivor_alone_too()
    {
        var (w, log, kept, _) = await RecordAndItsRepeat();
        await Revise(w, log, NoLine);

        var later = await Revise(w, log, "{\"schema\":1,\"inputs\":[],\"note\":\"x\"}"); // words only

        later.MoneyCorrections.Should().BeEmpty();
        later.MoneyNotFollowed.Select(m => (m.CostEntryId, m.Reason)).Should().Equal((kept.Id, "oldMoneyKept"));
        (await w.FarmSummary()).GrandTotal.Should().Be(900m, "one real spend counts exactly once");
    }

    [Fact]
    public async Task A_later_edit_that_makes_new_money_is_as_before()
    {
        var (w, log, kept, _) = await RecordAndItsRepeat();
        await Revise(w, log, NoLine);

        var later = await Revise(w, log, Inputs(Row(NewId(), "सल्फर", 900)));

        later.MoneyNotFollowed.Should().BeEmpty();
        later.MoneyCorrections.Should().ContainSingle().Which.CostEntryId.Should().Be(kept.Id);
        (await w.FarmSummary()).GrandTotal.Should().Be(900m);
    }

    [Fact]
    public async Task A_survivor_set_to_nothing_by_an_edit_that_made_money_stays_so_and_nothing_more_is_said()
    {
        var (w, log, _, _) = await RecordAndItsRepeat();
        var again = Row(NewId(), "सल्फर", 900);
        await Revise(w, log, Inputs(again));

        var later = await Revise(w, log, "{\"schema\":1,\"inputs\":[" + again + "],\"note\":\"x\"}");

        later.MoneyChanged.Should().BeEmpty();
        later.MoneyCorrections.Should().BeEmpty();
        later.MoneyNotFollowed.Should().BeEmpty();
        (await w.FarmSummary()).GrandTotal.Should().Be(900m, "the money of the line said again, and nothing beside it");
    }

    [Fact]
    public async Task A_new_price_of_the_kept_line_still_follows()
    {
        var (w, log, kept, _) = await RecordAndItsRepeat();

        var (staged, _) = await Edit(w, log, With(w, "\"cost\":900", "\"cost\":1000"));

        staged.Corrected.Should().ContainSingle().Which.Entry.Id.Should().Be(kept.Id);
        (await w.FarmSummary()).GrandTotal.Should().Be(1000m);
    }

    [Fact]
    public async Task Once_the_repeat_counts_again_the_removed_line_stops_counting_as_before()
    {
        var (w, log, kept, repeat) = await RecordAndItsRepeat();
        await w.Correct(repeat, 900m);

        var (staged, _) = await Edit(w, log, NoLine);

        staged.Corrected.Should().ContainSingle().Which.Entry.Id.Should().Be(kept.Id);
        (await w.FarmSummary()).GrandTotal.Should().Be(900m, "the repeat counts now, so the spend is still counted once");
    }

    [Fact]
    public async Task A_repeat_that_names_some_other_entry_holds_nothing_here()
    {
        var w = new World();
        var (log, own) = w.SharedSpray(900m, World.PlotA, World.PlotB);
        var kept = w.FarmBill(500m);
        await Mark(w, w.FarmBill(500m), kept);

        var (staged, _) = await Edit(w, log, NoLine);

        staged.Corrected.Should().ContainSingle().Which.Entry.Id.Should().Be(own.Id);
        (await w.FarmSummary()).GrandTotal.Should().Be(500m);
    }

    // ── A marked repeat standing at nothing is not offered again; every other entry is compared by what it was made with ──

    [Fact]
    public async Task A_marked_repeat_standing_at_nothing_is_not_offered_while_the_entry_kept_still_is()
    {
        var w = Farm();
        var kept = w.FarmBill(850m);
        await Mark(w, w.FarmBill(900m), kept);

        (await Add(w, 900m)).IsPotentialDuplicate.Should().BeFalse("the only entry made with 900 is the repeat, and it counts nothing");
        (await Add(w, 850m)).IsPotentialDuplicate.Should().BeTrue("the entry kept is offered as ever");
    }

    [Fact]
    public async Task A_bill_repriced_with_no_mark_is_still_compared_by_what_it_was_made_with()
    {
        var w = Farm();
        await w.Correct(w.FarmBill(900m), 1200m);

        (await Add(w, 1200m)).IsPotentialDuplicate.Should().BeFalse("no bill was made with 1200");
        (await Add(w, 900m)).IsPotentialDuplicate.Should().BeTrue();
    }

    [Fact]
    public async Task Money_set_to_nothing_by_a_removed_line_with_no_mark_is_offered_as_before()
    {
        var w = Farm();
        var (log, own) = w.SharedSpray(900m, World.PlotA, World.PlotB);
        var (staged, _) = await Edit(w, log, NoLine);
        staged.Corrected.Should().ContainSingle().Which.Entry.Id.Should().Be(own.Id);

        (await Add(w, 900m)).IsPotentialDuplicate.Should().BeTrue();
    }

    [Theory]
    [InlineData(900)]
    [InlineData(500)]
    public async Task A_repeat_corrected_again_afterwards_is_compared_as_before(int correctedTo)
    {
        var w = Farm();
        var repeat = w.FarmBill(900m);
        await Mark(w, repeat, w.FarmBill(850m));
        await w.Correct(repeat, correctedTo); // the mark is no longer its latest correction

        (await Add(w, 900m)).IsPotentialDuplicate.Should().BeTrue();
    }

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
