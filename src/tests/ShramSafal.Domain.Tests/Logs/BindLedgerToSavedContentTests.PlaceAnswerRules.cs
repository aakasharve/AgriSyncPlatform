// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G59 / G66, review round 1 B001, B002, B003, B005; founder
// D-204, D-70; doctrine P3, P4, P6) - only an explicit answer places what waits, the place of a line already stored is the server's,
// a seat on chosen plots never decides it for plots it does not receive, and no answer carries a day wage to a seat without it.
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.MoveDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed partial class BindLedgerToSavedContentTests
{
    private static string Mark(bool answered, params Guid[] anchor) =>
        "\"placeKind\":\"otherPlace\",\"placeAnchor\":[" + string.Join(",", anchor.Select(id => "\"" + id + "\"")) + "]"
        + (answered ? ",\"placeAnswered\":true" : "");

    private static string Line(string id, string name, string mark = "", int? cost = null) =>
        "{\"id\":\"" + id + "\",\"productName\":\"" + name + "\"" + (cost is { } c ? ",\"cost\":" + c : "")
        + (mark.Length > 0 ? "," + mark : "") + "}";

    private static string Doc(string inputs, string more = "") => "{\"schema\":1,\"fullTranscript\":\"सल्फर\",\"inputs\":[" + inputs + "]" + more + "}";

    private static string LabourMark(bool answered) => ",\"labourPlace\":{" + Mark(answered, PlotGuid) + "}";

    private static string Spray(bool answered) => Line("in-1", "Sulphur", Mark(answered, PlotGuid), 500);

    private static string Urea(bool answered) => Line("in-2", "Urea", Mark(answered, PlotGuid));

    // ── B001 - only an explicit answer, for every place that was open, places what waits ─────────────

    [Fact]
    public async Task Removing_the_open_line_is_not_an_answer_the_edit_lands_and_places_nothing()
    {
        var (repo, crew) = await WaitingWithCrewAsync(Doc(Spray(false)));

        await Revise(repo, 1, Doc(""));

        repo.Money.Single(m => m.Id == crew).PlotId.Should().BeNull("which plot was never answered");
        repo.AuditEvents.Should().NotContain(a => a.Action == "RecordPlaceAnswered");
    }

    [Fact]
    public async Task Adding_a_line_without_a_mark_is_not_an_answer_and_places_nothing()
    {
        var (repo, crew) = await WaitingWithCrewAsync(Doc(Spray(false)));

        await Revise(repo, 1, Doc(Spray(false) + "," + Line("in-2", "Urea")));

        NothingPlaced(repo, crew);
    }

    [Fact]
    public async Task Answering_one_of_two_open_lines_places_nothing_and_answering_the_other_afterwards_places()
    {
        var (repo, crew) = await WaitingWithCrewAsync(Doc(Spray(false) + "," + Urea(false)));

        await Revise(repo, 1, Doc(Spray(true) + "," + Urea(false)));

        NothingPlaced(repo, crew);

        await Revise(repo, 2, Doc(Spray(true) + "," + Urea(true)));

        repo.Money.Select(m => m.PlotId).Should().Equal(PlotGuid, PlotGuid);
        repo.Money.Select(m => m.Amount).Should().Equal(500m, 1800m);
        repo.AuditEvents.Where(a => a.Action == "RecordPlaceAnswered").Should().ContainSingle();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task An_open_line_removed_or_replaced_beside_an_answered_one_is_not_covered_by_the_answer(bool replaced)
    {
        var (repo, crew) = await WaitingWithCrewAsync(Doc(Spray(false) + "," + Urea(false)));

        await Revise(repo, 1, Doc(Spray(true) + (replaced ? "," + Line("in-9", "Urea", Mark(true, PlotGuid)) : "")));

        NothingPlaced(repo, crew);
    }

    // ── fix round 3 (M4) - the line that waited removed: the edit lands, nothing is placed, and choosing the plot places ──

    private static MoveDailyLogCommand Choose(int baseVersion, Guid plot, Guid actor) => new(
        LogGuid, baseVersion, [plot], WholeFarm: false, NewLogDate: null, Reason: null, RevisedAtUtc: Now.AddHours(1), ActorUserId: actor);

    [Theory]
    [InlineData(false)] // the only open line
    [InlineData(true)]  // the last one still open, after the other was answered
    public async Task After_the_waiting_line_is_removed_a_move_onto_the_same_plot_places_what_waits_once(bool afterAnAnswer)
    {
        var (repo, crew) = await WaitingWithCrewAsync(Doc(Spray(false) + (afterAnAnswer ? "," + Urea(false) : "")));
        var version = 1;
        if (afterAnAnswer)
        {
            await Revise(repo, version++, Doc(Spray(true) + "," + Urea(false)));
        }

        await Revise(repo, version++, Doc(afterAnAnswer ? Spray(true) : ""));
        repo.Money.Single(m => m.Id == crew).PlotId.Should().BeNull();

        var moved = await Mover(repo).HandleAsync(Choose(version, PlotGuid, Owner));

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        repo.Money.Single(m => m.Id == crew).PlotId.Should().Be(PlotGuid);
        moved.Value!.MoneyMoved.Should().Contain(m => m.Id == crew && m.PlotId == PlotGuid);
        repo.AuditEvents.Should().ContainSingle(a => a.Action == "RecordPlaceAnswered");
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        log.ContentVersion.Should().Be(version + 1);
        repo.ContentVersions.Should().HaveCount(version, "no line is left to mark");

        var again = await Mover(repo).HandleAsync(Choose(version + 1, PlotGuid, Owner));

        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Description : "");
        log.ContentVersion.Should().Be(version + 1, "nothing waits any more");
    }

    [Theory]
    [InlineData(false)] // the same plot
    [InlineData(true)]  // the other one
    public async Task A_reminder_of_a_line_kept_waits_after_the_open_line_is_removed_and_a_choice_of_a_plot_places_it(bool another)
    {
        var plan = "{\"id\":\"p-1\",\"title\":\"पाणी देणे\",\"dueHint\":\"उद्या\",\"status\":\"pending\",\"sourceType\":\"ai_extracted\",";
        string Both(bool planAnswered, string inputs) =>
            Doc(inputs, ",\"plannedTasks\":[" + plan + Mark(planAnswered, PlotGuid) + "}]");
        var open = Line("in-1", "Sulphur", Mark(false, PlotGuid)); // no price: the reminder alone waits
        var repo = SeededRepo();
        AddOtherPlot(repo);
        var created = await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(Both(false, open), sourceAiJobId: null));
        created.IsSuccess.Should().BeTrue(created.IsFailure ? created.Error.Code : "");
        await Revise(repo, 1, Both(true, open));
        await Revise(repo, 2, Both(true, ""));
        var spoken = (await repo.GetPlannedWorkBySourceLogAsync(FarmGuid, LogGuid)).Single();
        spoken.SourcePlotId.Should().BeNull();
        var plot = another ? OtherPlot : PlotGuid;

        var moved = await Mover(repo).HandleAsync(Choose(3, plot, Owner));

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        spoken.SourcePlotId.Should().Be(plot);
    }

    [Fact]
    public async Task The_only_open_line_is_removed_when_nothing_is_left_waiting()
    {
        var repo = await SharedRecordAsync(OpenOverTwo());
        repo.Money.Add(Waiting(SulphurMoney, "other", 500m)); // the removed line's own: the edit sets it to nothing

        var result = await Send(repo, 1, Doc(""), Owner);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        repo.Corrections.Should().ContainSingle().Which.CorrectedAmount.Should().Be(0m);
    }

    [Fact]
    public async Task Choosing_the_plot_of_a_record_that_never_waited_writes_nothing()
    {
        var (repo, crew) = await WaitingWithCrewAsync(Doc(Line("in-1", "Sulphur", cost: 500)));

        var moved = await Mover(repo).HandleAsync(Choose(1, PlotGuid, Owner));

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        repo.Money.Single(m => m.Id == crew).PlotId.Should().BeNull("money with no plot for another reason is not his answer's");
        (await repo.GetDailyLogByIdAsync(LogGuid))!.ContentVersion.Should().Be(1);
    }

    [Fact]
    public async Task A_maker_narrowed_to_one_plot_may_remove_its_only_open_line_and_nothing_is_placed()
    {
        var repo = SeededRepo();
        AddOtherPlot(repo);
        var log = DailyLog.CreateForMultiPlot(
            LogGuid, new FarmId(FarmGuid), [PlotGuid, OtherPlot], new UserId(Helper), WorkDay, null, null, Now);
        repo.AddLog(log);
        await StoreAsync(repo, log, OpenOverTwo());
        repo.SeededCrews.Add(LabourAssignment.Create(
            Guid.NewGuid(), LogGuid, LabourEngagementType.Hired, maleCount: null, femaleCount: null, workerCount: 8, wagePerPerson: null,
            contractUnit: null, contractQuantity: null, totalCost: 1800m, linkedActivityId: null, createdAtUtc: Now,
            time: LabourTime.ServerAssumed()));
        repo.Money.Add(Waiting(
            MoneyEntryIdentity.ForRecordLine(LogGuid, MoneyEntryIdentity.Labour, repo.SeededCrews[0].Id.ToString("D")), "labour_misc", 1800m));
        SeatHelper(repo, PlotGuid);

        var result = await Send(repo, 1, Doc(""), Helper);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        repo.Money.Single(m => m.Id != SulphurMoney).PlotId.Should().BeNull();
        repo.AuditEvents.Should().NotContain(a => a.Action == "RecordPlaceAnswered");
    }

    [Theory]
    [InlineData(true)]  // as a phone copies the open line's mark: anchored on the plot it saw
    [InlineData(false)] // no mark at all
    public async Task A_line_added_offline_by_a_seat_since_widened_leaves_the_record_asking(bool anchored)
    {
        var repo = await SharedRecordAsync(OpenOverTwo());
        repo.Money.Add(Waiting(SulphurMoney, "other", 500m));
        SeatHelper(repo, PlotGuid, OtherPlot); // widened while the edit waited on the phone

        var result = await Send(
            repo, 1, Doc(Line("in-1", "Sulphur", Mark(false, PlotGuid)) + "," + Line("in-2", "Urea", anchored ? Mark(false, PlotGuid) : "")),
            Helper);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var stored = await StoredAsync(repo);
        OpenPlace.IsOpen((await repo.GetDailyLogByIdAsync(LogGuid))!, stored.GetRawText()).Should().BeTrue();
        stored.GetProperty("inputs")[1].GetProperty("placeAnchor").EnumerateArray().Select(v => v.GetGuid())
            .Should().BeEquivalentTo([PlotGuid, OtherPlot]);
        repo.Money.Single(m => m.Id == SulphurMoney).PlotId.Should().BeNull();
    }

    [Theory]
    [InlineData(false)] // the same day
    [InlineData(true)]  // and another day with it
    public async Task Choosing_the_plot_the_record_already_names_by_a_move_places_everything_waiting(bool anotherDay)
    {
        var repo = await OpenRecordWithMoneyAsync();

        var moved = await Mover(repo).HandleAsync(new MoveDailyLogCommand(
            LogGuid, 1, [PlotGuid], WholeFarm: false, NewLogDate: anotherDay ? WorkDay.AddDays(-1) : null, Reason: null,
            RevisedAtUtc: Now.AddHours(1), ActorUserId: Owner));

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        repo.Money.Single().PlotId.Should().Be(PlotGuid);
        moved.Value!.MoneyMoved.Should().ContainSingle().Which.PlotId.Should().Be(PlotGuid);
        (await repo.GetPlannedWorkBySourceLogAsync(FarmGuid, LogGuid)).Single().SourcePlotId.Should().Be(PlotGuid);
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        log.ContentVersion.Should().Be(2);
        var content = (await repo.GetCurrentDailyLogContentAsync(LogGuid))!;
        content.ContentVersion.Should().Be(2);
        OpenPlace.AnyWaiting(log, content.DocumentJson).Should().BeFalse("his choice is stored on the lines");
        repo.AuditEvents.Should().Contain(a => a.Action == "RecordPlaceAnswered");
    }

    [Fact]
    public async Task After_the_plot_is_chosen_by_a_move_the_typed_rows_name_it_and_asking_again_writes_nothing()
    {
        var repo = await OpenRecordWithMoneyAsync();
        repo.CapturedOperations.Where(o => o.IsCurrentVersion).Should().ContainSingle()
            .Which.PlotId.Should().BeNull("which plot is not decided");
        var mover = new MoveDailyLogHandler(
            repo, new Ids(), new FixedClock(Now.AddHours(1)), new AllowAll(), NullLogger<MoveDailyLogHandler>.Instance,
            ledgerDerivation: new LedgerDerivationService(repo));
        var command = new MoveDailyLogCommand(
            LogGuid, 1, [PlotGuid], WholeFarm: false, NewLogDate: null, Reason: null, RevisedAtUtc: Now.AddHours(1), ActorUserId: Owner);

        var moved = await mover.HandleAsync(command);
        var again = await mover.HandleAsync(command with { BaseVersion = 2 });

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        again.IsSuccess.Should().BeTrue(again.IsFailure ? again.Error.Description : "");
        repo.CapturedOperations.Where(o => o.IsCurrentVersion).Should().ContainSingle().Which.PlotId.Should().Be(PlotGuid);
        repo.ContentVersions.Should().HaveCount(2, "the second asking finds nothing waiting");
        (await repo.GetDailyLogByIdAsync(LogGuid))!.ContentVersion.Should().Be(2);
    }

    [Fact]
    public async Task A_move_onto_the_same_plots_by_a_seat_that_does_not_cover_them_all_places_nothing()
    {
        var repo = await SharedRecordAsync(OpenOverTwo());
        repo.Money.Add(Waiting(SulphurMoney, "other", 500m));
        SeatHelper(repo, PlotGuid);

        var moved = await Mover(repo).HandleAsync(new MoveDailyLogCommand(
            LogGuid, 1, [PlotGuid], WholeFarm: false, NewLogDate: null, Reason: null, RevisedAtUtc: Now.AddHours(1), ActorUserId: Helper));

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        repo.ContentVersions.Should().ContainSingle();
        repo.Money.Single().PlotId.Should().BeNull();
    }

    [Fact]
    public async Task An_open_labour_mark_nobody_answered_keeps_the_money_waiting()
    {
        var (repo, crew) = await WaitingWithCrewAsync(Doc(Spray(false), LabourMark(false)));

        // The phone sends no labourPlace: that is "unchanged", never an answer.
        await Revise(repo, 1, Doc(Spray(true)));

        NothingPlaced(repo, crew);
    }

    [Fact]
    public async Task Answering_the_lines_and_the_labour_mark_places_it()
    {
        var (repo, _) = await WaitingWithCrewAsync(Doc(Spray(false), LabourMark(false)));

        await Revise(repo, 1, Doc(Spray(true), LabourMark(true)));

        repo.Money.Select(m => m.PlotId).Should().Equal(PlotGuid, PlotGuid);
    }

    [Fact]
    public async Task After_a_partial_answer_a_move_places_what_still_waits()
    {
        var repo = await OpenRecordWithMoneyAsync();
        AddOtherPlot(repo);
        var half = OpenSpray(answered: false).Replace(
            "\"cost\":500,\"placeKind\":\"otherPlace\",\"placeAnchor\":[\"" + PlotGuid + "\"]",
            "\"cost\":500,\"placeKind\":\"otherPlace\",\"placeAnchor\":[\"" + PlotGuid + "\"],\"placeAnswered\":true",
            StringComparison.Ordinal);
        await Revise(repo, 1, half);
        repo.Money.Single().PlotId.Should().BeNull("one of its two places is still open");

        var moved = await Mover(repo).HandleAsync(new MoveDailyLogCommand(
            LogGuid, 2, [OtherPlot], WholeFarm: false, NewLogDate: null, Reason: null, RevisedAtUtc: Now.AddHours(1), ActorUserId: Owner));

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        repo.Money.Single().PlotId.Should().Be(OtherPlot);
        (await repo.GetPlannedWorkBySourceLogAsync(FarmGuid, LogGuid)).Single().SourcePlotId.Should().Be(OtherPlot);
    }

    // ── B002 - a seat on chosen plots never changes whether the place is open ───────────────────────

    private static string OpenOverTwo(string more = "") =>
        Doc(Line("in-1", "Sulphur", Mark(false, PlotGuid, OtherPlot)) + more);

    [Fact]
    public async Task A_chosen_plot_seat_cannot_decide_the_record_by_removing_its_only_open_line()
    {
        var repo = await SharedRecordAsync(OpenOverTwo());
        SeatHelper(repo, PlotGuid);

        var result = await Send(repo, 1, Doc(""), Helper);

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("ShramSafal.PlotScope.Forbidden");
        repo.ContentVersions.Should().ContainSingle("nothing was written");
    }

    [Fact]
    public async Task A_line_a_chosen_plot_seat_adds_without_a_mark_leaves_the_record_undecided()
    {
        var repo = await SharedRecordAsync(OpenOverTwo());
        SeatHelper(repo, PlotGuid);

        var result = await Send(repo, 1, Doc(Line("in-1", "Sulphur", Mark(false, PlotGuid)) + "," + Line("in-2", "Urea")), Helper);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var stored = await StoredAsync(repo);
        OpenPlace.IsOpen((await repo.GetDailyLogByIdAsync(LogGuid))!, stored.GetRawText()).Should().BeTrue();
        var added = stored.GetProperty("inputs")[1];
        added.GetProperty("placeKind").GetString().Should().Be("unclear");
        added.GetProperty("placeAnchor").EnumerateArray().Select(v => v.GetGuid()).Should().BeEquivalentTo([PlotGuid, OtherPlot]);
        added.TryGetProperty("targetPlotName", out _).Should().BeFalse("no words of a place are made up for it");
    }

    [Fact]
    public async Task A_chosen_plot_seat_cannot_make_a_decided_record_read_undecided()
    {
        var repo = await SharedRecordAsync(OpenOverTwo("," + Line("in-2", "Urea")));
        SeatHelper(repo, PlotGuid);

        var result = await Send(repo, 1, Doc(Line("in-1", "Sulphur", Mark(false, PlotGuid))), Helper);

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("ShramSafal.PlotScope.Forbidden");
    }

    [Fact]
    public async Task A_seat_that_covers_every_plot_of_the_record_edits_it_as_before()
    {
        var repo = await SharedRecordAsync(OpenOverTwo());
        SeatHelper(repo, PlotGuid, OtherPlot);

        var result = await Send(repo, 1, Doc(""), Helper);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
    }

    // ── B003 - the place of a line already stored is the server's ───────────────────────────────────

    [Fact]
    public async Task A_copy_cut_before_the_seat_was_widened_leaves_the_stored_anchor_name_and_words()
    {
        var repo = await SharedRecordAsync(Doc(Line(
            "in-1", "Sulphur", Mark(false, PlotGuid, OtherPlot) + ",\"targetPlotName\":\"गुप्तबाग\",\"placeSaid\":\"गुप्तबाग\"")));

        var result = await Send(repo, 1, Doc(Line("in-1", "Sulfur", Mark(false, PlotGuid))), Owner);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var line = (await StoredAsync(repo)).GetProperty("inputs")[0];
        line.GetProperty("productName").GetString().Should().Be("Sulfur");
        line.GetProperty("placeAnchor").GetArrayLength().Should().Be(2);
        line.GetProperty("targetPlotName").GetString().Should().Be("गुप्तबाग");
        line.GetProperty("placeSaid").GetString().Should().Be("गुप्तबाग");
    }

    [Fact]
    public async Task An_edit_made_before_an_owner_move_does_not_make_the_moved_record_undecided_again()
    {
        var repo = SeededRepo();
        AddOtherPlot(repo);
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        repo.AddLog(log);
        // As a move from two plots to this one leaves it: the anchor still names both, so it reads decided.
        await StoreAsync(repo, log, OpenOverTwo());

        var result = await Send(repo, 1, Doc(Line("in-1", "Sulfur", Mark(false, PlotGuid))), Owner);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var stored = await StoredAsync(repo);
        stored.GetProperty("inputs")[0].GetProperty("placeAnchor").GetArrayLength().Should().Be(2);
        OpenPlace.IsOpen(log, stored.GetRawText()).Should().BeFalse();
    }

    [Fact]
    public async Task A_revision_cannot_change_the_place_of_a_line_or_of_labour_already_stored_and_a_new_line_keeps_its_own()
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        repo.AddLog(log);
        await StoreAsync(repo, log, Doc(Spray(true) + "," + Line("in-2", "Urea"), LabourMark(true)));

        var result = await Send(
            repo, 1, Doc(Line("in-1", "Sulphur", cost: 500) + "," + Urea(false) + "," + Line("in-3", "Zinc", Mark(false, PlotGuid)),
                LabourMark(false)),
            Owner);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var stored = await StoredAsync(repo);
        var lines = stored.GetProperty("inputs");
        lines[0].GetProperty("placeAnswered").GetBoolean().Should().BeTrue();
        lines[0].GetProperty("placeKind").GetString().Should().Be("otherPlace");
        lines[1].TryGetProperty("placeKind", out _).Should().BeFalse("a stored line that said no place gets none from an edit");
        lines[1].TryGetProperty("placeAnchor", out _).Should().BeFalse();
        lines[2].GetProperty("placeKind").GetString().Should().Be("otherPlace", "a new line keeps its own mark");
        stored.GetProperty("labourPlace").GetProperty("placeAnswered").GetBoolean().Should().BeTrue();
    }

    // ── the plot ids of a line already stored are the server's too ──────────────────────────────────

    private static string PlanDoc(string planned, string notes = "") =>
        "{\"schema\":1,\"fullTranscript\":\"सल्फर\",\"plannedTasks\":[" + planned + "],\"observations\":[" + notes + "]}";

    /// <summary>The copy a seat on <paramref name="his"/> is sent of a record stored on <paramref name="recordPlots"/>: the real cut.</summary>
    private static string SentTo(string content, Guid[] recordPlots, params Guid[] his) =>
        PlaceMarkProjection.Document(content, new PlaceMarkProjection.Seat(recordPlots, new HashSet<Guid>(his), Maker: false));

    [Fact]
    public async Task A_narrow_copy_that_arrives_after_the_seat_was_widened_never_shortens_a_stored_lines_plot_ids()
    {
        var stored = PlanDoc(
            "{\"id\":\"pt-1\",\"title\":\"खत\",\"plotId\":\"" + OtherPlot + "\"},"
            + "{\"id\":\"pt-2\",\"title\":\"फवारणी\",\"plotId\":\"FARM_GLOBAL\",\"plotIds\":[\"" + PlotGuid + "\",\"" + OtherPlot + "\"]},"
            + "{\"id\":\"pt-3\",\"title\":\"पाणी\",\"plotId\":\"FARM_GLOBAL\",\"plotIds\":[\"" + OtherPlot + "\"]}",
            "{\"id\":\"ob-1\",\"textRaw\":\"पाने पिवळी\",\"plotId\":\"" + OtherPlot + "\","
            + "\"extractedTasks\":[{\"id\":\"t-1\",\"title\":\"बघा\",\"plotId\":\"" + OtherPlot + "\"}]}");
        var narrow = SentTo(stored, [PlotGuid, OtherPlot], PlotGuid);
        narrow.Should().NotContain(OtherPlot.ToString("D"), "this is the copy cut for the narrow seat");
        var repo = await SharedRecordAsync(stored);
        SeatHelper(repo, PlotGuid, OtherPlot); // widened while the edit waited on the phone

        var result = await Send(repo, 1, narrow.Replace("\"खत\"", "\"खत टाका\"", StringComparison.Ordinal), Helper);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var held = await StoredAsync(repo);
        var tasks = held.GetProperty("plannedTasks");
        tasks[0].GetProperty("title").GetString().Should().Be("खत टाका", "what he changed is applied");
        tasks[0].GetProperty("plotId").GetString().Should().Be(OtherPlot.ToString("D"));
        tasks[1].GetProperty("plotIds").EnumerateArray().Select(v => v.GetGuid()).Should().Equal(PlotGuid, OtherPlot);
        tasks[2].GetProperty("plotIds").EnumerateArray().Select(v => v.GetGuid()).Should().Equal(OtherPlot);
        var note = held.GetProperty("observations")[0];
        note.GetProperty("plotId").GetString().Should().Be(OtherPlot.ToString("D"));
        note.GetProperty("extractedTasks")[0].GetProperty("plotId").GetString().Should().Be(OtherPlot.ToString("D"));
    }

    [Fact]
    public async Task On_a_one_plot_record_the_records_plot_shown_in_place_of_a_hidden_one_is_not_written_over_it()
    {
        var stored = PlanDoc("{\"id\":\"pt-1\",\"title\":\"खत\",\"plotId\":\"" + OtherPlot + "\"}");
        var narrow = SentTo(stored, [PlotGuid], PlotGuid);
        narrow.Should().Contain(PlotGuid.ToString("D")).And.NotContain(OtherPlot.ToString("D"));
        var repo = SeededRepo();
        AddOtherPlot(repo);
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        repo.AddLog(log);
        await StoreAsync(repo, log, stored);
        SeatHelper(repo, PlotGuid, OtherPlot);

        var result = await Send(repo, 1, narrow.Replace("\"खत\"", "\"खत टाका\"", StringComparison.Ordinal), Helper);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        (await StoredAsync(repo)).GetProperty("plannedTasks")[0].GetProperty("plotId").GetString().Should().Be(OtherPlot.ToString("D"));
    }

    [Fact]
    public async Task No_editor_changes_or_adds_a_stored_lines_plot_ids_and_a_new_line_keeps_its_own()
    {
        var repo = await SharedRecordAsync(PlanDoc(
            "{\"id\":\"pt-1\",\"title\":\"खत\",\"plotId\":\"" + OtherPlot + "\"},{\"id\":\"pt-2\",\"title\":\"फवारणी\"}"));

        await Revise(repo, 1, PlanDoc(
            "{\"id\":\"pt-1\",\"title\":\"खत\",\"plotId\":\"" + PlotGuid + "\"},"
            + "{\"id\":\"pt-2\",\"title\":\"फवारणी\",\"plotId\":\"" + PlotGuid + "\",\"plotIds\":[\"" + PlotGuid + "\"]},"
            + "{\"id\":\"pt-4\",\"title\":\"तण\",\"plotId\":\"" + PlotGuid + "\"}"));

        var tasks = (await StoredAsync(repo)).GetProperty("plannedTasks");
        tasks[0].GetProperty("plotId").GetString().Should().Be(OtherPlot.ToString("D"));
        tasks[1].TryGetProperty("plotId", out _).Should().BeFalse();
        tasks[1].TryGetProperty("plotIds", out _).Should().BeFalse();
        tasks[2].GetProperty("plotId").GetString().Should().Be(PlotGuid.ToString("D"));
    }

    // ── a stored plot id the record has LEFT (it was moved off that plot) is stale ───────────────────

    private static string PlanLine(string id, string? plotId) =>
        "{\"id\":\"" + id + "\",\"title\":\"खत\"" + (plotId is null ? "" : ",\"plotId\":\"" + plotId + "\"") + "}";

    private static string PlanNote(Guid plot) =>
        "{\"id\":\"ob-1\",\"textRaw\":\"पाने पिवळी\",\"plotId\":\"" + plot + "\","
        + "\"extractedTasks\":[{\"id\":\"t-1\",\"title\":\"बघा\",\"plotId\":\"" + plot + "\"}]}";

    /// <summary>The owner's record saved on the first plot with <paramref name="content"/>, then moved to the other one (version 2).</summary>
    private static async Task<InMemoryShramSafalRepository> MovedRecordAsync(string content)
    {
        var repo = SeededRepo();
        AddOtherPlot(repo);
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        repo.AddLog(log);
        await StoreAsync(repo, log, content);
        var moved = await Mover(repo).HandleAsync(new MoveDailyLogCommand(
            LogGuid, 1, [OtherPlot], WholeFarm: false, NewLogDate: null, Reason: null, RevisedAtUtc: Now.AddHours(1), ActorUserId: Owner));
        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        return repo;
    }

    [Fact]
    public async Task After_a_move_a_respoken_correction_replaces_only_with_a_plot_the_record_now_has()
    {
        var repo = await MovedRecordAsync(PlanDoc(
            string.Join(",", Enumerable.Range(1, 4).Select(n => PlanLine("pt-" + n, PlotGuid.ToString("D")))), PlanNote(PlotGuid)));

        await Revise(repo, 2, PlanDoc(
            PlanLine("pt-1", OtherPlot.ToString("D")) + "," + PlanLine("pt-2", "FARM_GLOBAL") + "," + PlanLine("pt-3", null) + ","
            + PlanLine("pt-4", Guid.NewGuid().ToString("D")),
            PlanNote(OtherPlot)));

        var stored = await StoredAsync(repo);
        stored.GetProperty("plannedTasks").EnumerateArray().Select(t => t.GetProperty("plotId").GetString()).Should().Equal(
            OtherPlot.ToString("D"), PlotGuid.ToString("D"), PlotGuid.ToString("D"), PlotGuid.ToString("D"));
        var note = stored.GetProperty("observations")[0];
        note.GetProperty("plotId").GetString().Should().Be(OtherPlot.ToString("D"));
        note.GetProperty("extractedTasks")[0].GetProperty("plotId").GetString().Should().Be(OtherPlot.ToString("D"));
    }

    [Fact]
    public async Task A_chosen_plot_seat_on_the_moved_record_replaces_the_plot_it_left_with_the_one_it_was_shown()
    {
        var content = PlanDoc(PlanLine("pt-1", PlotGuid.ToString("D")));
        var narrow = SentTo(content, [OtherPlot], OtherPlot);
        narrow.Should().Contain(OtherPlot.ToString("D")).And.NotContain(PlotGuid.ToString("D"));
        var repo = await MovedRecordAsync(content);
        SeatHelper(repo, OtherPlot);

        var result = await Send(repo, 2, narrow, Helper);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        (await StoredAsync(repo)).GetProperty("plannedTasks")[0].GetProperty("plotId").GetString().Should().Be(OtherPlot.ToString("D"));
    }

    [Theory]
    [InlineData("2", "23")] // a copy narrower than the stored list: only the plot left goes, the other that stayed is not lost
    [InlineData("4", "234")]
    [InlineData("1", "123")] // it names the plot left: nothing current is said instead
    [InlineData("", "123")]
    public void A_stored_list_naming_a_plot_the_record_left_loses_only_that_plot(string sent, string held)
    {
        static Guid P(char n) => Guid.Parse("77000000-0000-4000-8000-00000000000" + n);
        static string List(string plots) => PlanDoc(
            "{\"id\":\"pt-1\"" + (plots.Length == 0 ? "" : ",\"plotIds\":[" + string.Join(",", plots.Select(n => "\"" + P(n) + "\"")) + "]") + "}");
        var log = DailyLog.CreateForMultiPlot(LogGuid, new FarmId(FarmGuid), [P('1'), P('2'), P('3')], new UserId(Owner), WorkDay, null, null, Now);
        log.MoveTo(DailyLogScope.MultiPlot, [P('2'), P('3'), P('4')], null, null, WorkDay, Now.AddHours(1));

        using var kept = JsonDocument.Parse(LogContentDocument.KeepPlaceMarks(List("123"), List(sent), log));

        kept.RootElement.GetProperty("plannedTasks")[0].GetProperty("plotIds").EnumerateArray().Select(v => v.GetGuid())
            .Should().Equal(held.Select(P));
    }

    // ── fix round 2 (R3) - what he said of a place and of who is content; only the place's state is the server's ───

    private static string PlanSaid(string title, string? place, string? who, string more = "") =>
        PlanDoc("{\"id\":\"pt-1\",\"title\":\"" + title + "\"" + (place is null ? "" : ",\"placeWords\":\"" + place + "\"")
            + (who is null ? "" : ",\"assigneeWords\":\"" + who + "\"") + more + "}");

    private static string Saying(string name) => ",\"targetPlotName\":\"" + name + "\",\"placeSaid\":\"" + name + "\"";

    [Fact]
    public async Task A_corrected_where_and_who_of_a_plan_are_saved_and_the_state_of_its_place_stays()
    {
        var repo = await SharedRecordAsync(PlanSaid("फवारणी", "G1", "रमेश", "," + Mark(false, PlotGuid, OtherPlot) + Saying("G1")));

        await Revise(repo, 1, PlanSaid("फवारणी", "G2", "सुरेश", "," + Mark(false, PlotGuid) + Saying("G2")));

        var task = (await StoredAsync(repo)).GetProperty("plannedTasks")[0];
        new[] { "placeWords", "assigneeWords", "targetPlotName", "placeSaid" }.Select(k => task.GetProperty(k).GetString())
            .Should().Equal("G2", "सुरेश", "G2", "G2");
        task.GetProperty("placeAnchor").GetArrayLength().Should().Be(2, "the anchor is the server's");
        task.TryGetProperty("placeAnswered", out _).Should().BeFalse();
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("  ")]
    public async Task Words_of_a_where_and_a_who_left_out_or_empty_keep_what_is_stored(string? sent)
    {
        var repo = await SharedRecordAsync(PlanSaid("फवारणी", "G1", "रमेश"));

        await Revise(repo, 1, PlanSaid("फवारणी करा", sent, sent));

        var task = (await StoredAsync(repo)).GetProperty("plannedTasks")[0];
        task.GetProperty("title").GetString().Should().Be("फवारणी करा");
        task.GetProperty("placeWords").GetString().Should().Be("G1");
        task.GetProperty("assigneeWords").GetString().Should().Be("रमेश");
    }

    [Fact]
    public async Task A_where_and_a_who_added_to_a_plan_that_had_none_are_saved_without_making_a_place_state()
    {
        var repo = await SharedRecordAsync(PlanSaid("फवारणी", null, null));

        await Revise(repo, 1, PlanSaid("फवारणी", "G2", "सुरेश", "," + Mark(false, PlotGuid, OtherPlot) + Saying("G2")));

        var task = (await StoredAsync(repo)).GetProperty("plannedTasks")[0];
        new[] { "placeWords", "assigneeWords", "targetPlotName", "placeSaid" }.Select(k => task.GetProperty(k).GetString())
            .Should().Equal("G2", "सुरेश", "G2", "G2");
        task.TryGetProperty("placeKind", out _).Should().BeFalse("whether its place is open is the server's");
        task.TryGetProperty("placeAnchor", out _).Should().BeFalse();
    }

    // ── B005 - the answer to "which plot" carries no day wage to a seat without the right (D-70) ────

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Neither_the_edit_answer_nor_the_move_answer_hands_a_day_wage_to_a_seat_on_chosen_plots(bool byMove)
    {
        var (repo, crew) = await WaitingWithCrewAsync(Doc(Spray(false)));
        AddOtherPlot(repo);
        SeatHelper(repo, PlotGuid, OtherPlot);

        IReadOnlyList<Guid> sent;
        IReadOnlyList<Guid> corrected = [];
        if (byMove)
        {
            var moved = await Mover(repo).HandleAsync(new MoveDailyLogCommand(
                LogGuid, 1, [OtherPlot], WholeFarm: false, NewLogDate: null, Reason: null, RevisedAtUtc: Now.AddHours(1), ActorUserId: Helper));
            moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
            sent = moved.Value!.MoneyMoved.Select(m => m.Id).ToList();
        }
        else
        {
            var answered = await Send(repo, 1, Doc(Spray(true)), Helper);
            answered.IsSuccess.Should().BeTrue(answered.IsFailure ? answered.Error.Code : "");
            sent = answered.Value!.MoneyChanged.Select(m => m.Id).ToList();
            corrected = answered.Value!.MoneyCorrections.Select(c => c.CostEntryId).ToList();
        }

        repo.Money.Single(m => m.Id == crew).PlotId.Should().Be(byMove ? OtherPlot : PlotGuid, "the money itself is placed");
        sent.Should().Contain(SulphurMoney).And.NotContain(crew);
        corrected.Should().NotContain(crew);
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────────

    /// <summary>A record kept on one plot, "which plot" open: the input's 500 and a crew's 1800 as money with no plot.</summary>
    private static async Task<(InMemoryShramSafalRepository Repo, Guid CrewMoney)> WaitingWithCrewAsync(string content)
    {
        var repo = SeededRepo();
        var created = await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(content, sourceAiJobId: null));
        created.IsSuccess.Should().BeTrue(created.IsFailure ? created.Error.Code : "");
        var crew = LabourAssignment.Create(
            Guid.NewGuid(), LogGuid, LabourEngagementType.Hired, maleCount: null, femaleCount: null, workerCount: 8, wagePerPerson: null,
            contractUnit: null, contractQuantity: null, totalCost: 1800m, linkedActivityId: null, createdAtUtc: Now,
            time: LabourTime.ServerAssumed());
        repo.SeededCrews.Add(crew);
        var crewMoney = MoneyEntryIdentity.ForRecordLine(LogGuid, MoneyEntryIdentity.Labour, crew.Id.ToString("D"));
        repo.Money.Add(Waiting(SulphurMoney, "other", 500m));
        repo.Money.Add(Waiting(crewMoney, "labour_misc", 1800m));
        return (repo, crewMoney);
    }

    private static CostEntry Waiting(Guid id, string category, decimal amount) => CostEntry.Create(
        id, new FarmId(FarmGuid), null, null, category, category, amount, "INR", WorkDay, new UserId(Owner),
        location: null, createdAtUtc: Now, provenance: Provenance.Manual("1.0.18"), sourceAiJobId: null,
        direction: MoneyDirection.Expense);

    private static void NothingPlaced(InMemoryShramSafalRepository repo, Guid crew)
    {
        repo.Money.Where(m => m.Id == crew || m.Id == SulphurMoney).Should().HaveCount(2).And.OnlyContain(m => m.PlotId == null);
        repo.AuditEvents.Should().NotContain(a => a.Action == "RecordPlaceAnswered");
    }

    private static async Task<ReviseLogContentResultDto> Revise(InMemoryShramSafalRepository repo, int baseVersion, string content)
    {
        var result = await Send(repo, baseVersion, content, Owner);
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!;
    }

    private static Task<AgriSync.BuildingBlocks.Results.Result<ReviseLogContentResultDto>> Send(
        InMemoryShramSafalRepository repo, int baseVersion, string content, Guid actor) =>
        ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: baseVersion, ContentJson: content, Reason: null, ActorUserId: actor));

    private static MoveDailyLogHandler Mover(InMemoryShramSafalRepository repo) =>
        new(repo, new Ids(), new FixedClock(Now.AddHours(1)), new AllowAll(), NullLogger<MoveDailyLogHandler>.Instance);

    private static void AddOtherPlot(InMemoryShramSafalRepository repo)
    {
        repo.AddPlot(Plot.Create(OtherPlot, FarmGuid, "द्राक्ष 2", 1.0m, Now.AddDays(-300)));
        repo.AddCropCycle(CropCycle.Create(
            OtherCycle, new FarmId(FarmGuid), OtherPlot, "Grapes", "Vegetative", new DateOnly(2026, 1, 1), null, Now.AddDays(-300)));
    }

    /// <summary>The owner's record over two plots, holding <paramref name="content"/>.</summary>
    private static async Task<InMemoryShramSafalRepository> SharedRecordAsync(string content)
    {
        var repo = SeededRepo();
        AddOtherPlot(repo);
        var log = DailyLog.CreateForMultiPlot(
            LogGuid, new FarmId(FarmGuid), [PlotGuid, OtherPlot], new UserId(Owner), WorkDay, null, null, Now);
        repo.AddLog(log);
        await StoreAsync(repo, log, content);
        return repo;
    }

    private static Task StoreAsync(InMemoryShramSafalRepository repo, DailyLog log, string content) =>
        repo.AddDailyLogContentAsync(DailyLogContent.Create(
            Guid.NewGuid(), log, 1, content, DailyLogContent.OriginCreate, null, log.OperatorUserId, Now, null, null));

    private static async Task<JsonElement> StoredAsync(InMemoryShramSafalRepository repo)
    {
        using var document = JsonDocument.Parse((await repo.GetCurrentDailyLogContentAsync(LogGuid))!.DocumentJson);
        return document.RootElement.Clone();
    }

    /// <summary>A mukadam who may change records, sees money and wages, and covers only <paramref name="plots"/>.</summary>
    private static void SeatHelper(InMemoryShramSafalRepository repo, params Guid[] plots)
    {
        repo.SetMembership(FarmGuid, Helper, AppRole.Mukadam);
        repo.SetLabourGrant(FarmGuid, Helper);
        repo.SetSeat(FarmGuid, Helper, new FarmAccess(
            AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false,
            FarmPermission.SeeMoney | FarmPermission.SeeWages | FarmPermission.ConfirmRecords, LabourGrant: true,
            PlotScope: MembershipPlotScope.ChosenPlots, ScopePlotIds: plots));
    }
}
