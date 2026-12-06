// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G59; founder D-204; doctrine P1, P3, P4, P7) - when "which
// plot" is answered, what was made while the record named no plot takes the record's place: its lines' money and its reminders.
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.MoveDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed partial class BindLedgerToSavedContentTests
{
    private static readonly Guid OtherPlot = Guid.Parse("b1d00000-0000-0000-0000-000000000007");
    private static readonly Guid OtherCycle = Guid.Parse("b1d00000-0000-0000-0000-000000000008");
    private static readonly Guid Helper = Guid.Parse("b1d00000-0000-0000-0000-000000000009");
    // A property: the record's id is a field of another part of this class, so a field here could be set before it.
    private static Guid SulphurMoney => MoneyEntryIdentity.ForRecordLine(LogGuid, MoneyEntryIdentity.Input, "in-1");

    [Fact]
    public async Task His_answer_gives_the_money_and_the_reminders_made_while_waiting_the_records_plot()
    {
        var repo = await OpenRecordWithMoneyAsync();
        var spoken = (await repo.GetPlannedWorkBySourceLogAsync(FarmGuid, LogGuid)).Single();
        (spoken.Scope, spoken.SourcePlotId).Should().Be((PlannedWorkScope.Unspecified, (Guid?)null), "nothing names a plot while it waits");
        var leftover = Waiting(repo, PlannedWorkSource.LogLeftover, "उरलेली फवारणी", assignee: null);
        var handedOut = Waiting(repo, PlannedWorkSource.VoiceLog, "पाणी देणे", assignee: Helper);

        var result = await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: OpenSpray(answered: true), Reason: null, ActorUserId: Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var money = repo.Money.Should().ContainSingle("the answer makes no new money").Subject;
        (money.PlotId, money.CropCycleId, money.Amount, money.EntryDate)
            .Should().Be(((Guid?)PlotGuid, (Guid?)CropCycleGuid, 500m, WorkDay));
        repo.Corrections.Should().BeEmpty("placing money corrects nothing");
        result.Value!.MoneyChanged.Should().ContainSingle().Which.PlotId.Should().Be(PlotGuid);
        (spoken.Scope, spoken.SourcePlotId).Should().Be((PlannedWorkScope.Unspecified, (Guid?)PlotGuid), "as a decided record makes it");
        (leftover.Scope, leftover.SourcePlotId).Should().Be((PlannedWorkScope.Plot, (Guid?)PlotGuid));
        leftover.LivePlots.Select(p => p.PlotId).Should().Equal(PlotGuid);
        handedOut.SourcePlotId.Should().BeNull("a task handed to someone keeps the place it was handed out with");
        var trail = repo.AuditEvents.Should().ContainSingle(a => a.EntityId == LogGuid && a.Action == "RecordPlaceAnswered").Subject;
        trail.ActorUserId.Value.Should().Be(Owner);
        trail.Payload.Should().Contain(SulphurMoney.ToString()).And.Contain(spoken.Id.ToString()).And.Contain(leftover.Id.ToString())
            .And.NotContain(handedOut.Id.ToString());
    }

    [Fact]
    public async Task An_edit_that_answers_nothing_places_nothing()
    {
        var repo = await OpenRecordWithMoneyAsync();

        var result = await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: OpenSpray(answered: false).Replace("Sulphur", "Sulfur"), Reason: null, ActorUserId: Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        repo.Money.Single().PlotId.Should().BeNull();
        (await repo.GetPlannedWorkBySourceLogAsync(FarmGuid, LogGuid)).Single().SourcePlotId.Should().BeNull();
        repo.AuditEvents.Should().NotContain(a => a.Action == "RecordPlaceAnswered");
    }

    [Fact]
    public async Task A_move_that_answers_places_the_reminder_on_the_new_plot_never_on_the_one_it_was_only_kept_on()
    {
        var repo = await OpenRecordWithMoneyAsync();
        repo.AddPlot(Plot.Create(OtherPlot, FarmGuid, "द्राक्ष 2", 1.0m, Now.AddDays(-300)));
        repo.AddCropCycle(CropCycle.Create(
            OtherCycle, new FarmId(FarmGuid), OtherPlot, "Grapes", "Vegetative", new DateOnly(2026, 1, 1), null, Now.AddDays(-300)));

        var moved = await new MoveDailyLogHandler(
                repo, new Ids(), new FixedClock(Now.AddHours(1)), new AllowAll(), NullLogger<MoveDailyLogHandler>.Instance)
            .HandleAsync(new MoveDailyLogCommand(
                LogGuid, 1, [OtherPlot], WholeFarm: false, NewLogDate: null, Reason: null, RevisedAtUtc: Now.AddHours(1), ActorUserId: Owner));

        moved.IsSuccess.Should().BeTrue(moved.IsFailure ? moved.Error.Description : "");
        repo.Money.Single().PlotId.Should().Be(OtherPlot);
        var spoken = (await repo.GetPlannedWorkBySourceLogAsync(FarmGuid, LogGuid)).Single();
        spoken.SourcePlotId.Should().Be(OtherPlot);
        spoken.LivePlots.Should().BeEmpty("the plot id on the item was only where the record was kept");
    }

    [Fact]
    public async Task His_answer_for_a_record_over_two_plots_gives_the_reminder_both_as_one_task()
    {
        var repo = SeededRepo();
        repo.AddPlot(Plot.Create(OtherPlot, FarmGuid, "द्राक्ष 2", 1.0m, Now.AddDays(-300)));
        var log = DailyLog.CreateForMultiPlot(
            LogGuid, new FarmId(FarmGuid), [PlotGuid, OtherPlot], new UserId(Owner), WorkDay, null, null, Now);
        repo.AddLog(log);
        string Content(bool answered) =>
            "{\"schema\":1,\"fullTranscript\":\"उद्या पाणी देणे\",\"plannedTasks\":[{\"id\":\"p-1\",\"title\":\"पाणी देणे\","
            + "\"status\":\"pending\",\"sourceType\":\"ai_extracted\",\"placeKind\":\"allWord\",\"placeAnchor\":[\"" + PlotGuid
            + "\",\"" + OtherPlot + "\"]" + (answered ? ",\"placeAnswered\":true" : "") + "}]}";
        await repo.AddDailyLogContentAsync(DailyLogContent.Create(
            Guid.NewGuid(), log, 1, Content(false), DailyLogContent.OriginCreate, null, log.OperatorUserId, Now, null, null));
        using (var first = JsonDocument.Parse(Content(false)))
        {
            await SpokenReminders.StageFromContentAsync(
                repo, log, first.RootElement, isRevision: false, Now,
                new ContentAuditStamp(Owner, "PrimaryOwner", "cmd-1", "test", "device", "ip"), CancellationToken.None);
        }

        var spoken = (await repo.GetPlannedWorkBySourceLogAsync(FarmGuid, LogGuid)).Single();
        spoken.LivePlots.Should().BeEmpty();

        var result = await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: Content(true), Reason: null, ActorUserId: Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        spoken.Scope.Should().Be(PlannedWorkScope.MultiPlot);
        spoken.LivePlots.Select(p => p.PlotId).Should().BeEquivalentTo([PlotGuid, OtherPlot]);
        spoken.SourcePlotId.Should().BeNull("a record over several plots has no one plot to be the source");
    }

    private static string OpenSpray(bool answered)
    {
        var mark = "\"placeKind\":\"otherPlace\",\"placeAnchor\":[\"" + PlotGuid + "\"]" + (answered ? ",\"placeAnswered\":true" : "");
        return "{\"schema\":1,\"fullTranscript\":\"वरच्या रानात सल्फर, उद्या पाणी देणे\","
            + "\"inputs\":[{\"id\":\"in-1\",\"productName\":\"Sulphur\",\"cost\":500," + mark + "}],"
            + "\"plannedTasks\":[{\"id\":\"p-1\",\"title\":\"पाणी देणे\",\"dueHint\":\"उद्या\",\"status\":\"pending\","
            + "\"sourceType\":\"ai_extracted\",\"plotId\":\"" + PlotGuid + "\"," + mark + "}]}";
    }

    /// <summary>A record kept on one plot whose "which plot" is open, with the money the phone made from its line: no plot.</summary>
    private static async Task<InMemoryShramSafalRepository> OpenRecordWithMoneyAsync()
    {
        var repo = SeededRepo();
        var created = await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(OpenSpray(answered: false), sourceAiJobId: null));
        created.IsSuccess.Should().BeTrue(created.IsFailure ? created.Error.Code : "");
        repo.Money.Add(CostEntry.Create(
            SulphurMoney, new FarmId(FarmGuid), null, null, "other", "Sulphur", 500m, "INR", WorkDay, new UserId(Owner),
            location: null, createdAtUtc: Now, provenance: Provenance.Manual("1.0.18"), sourceAiJobId: null,
            direction: MoneyDirection.Expense));
        return repo;
    }

    private static PlannedWork Waiting(InMemoryShramSafalRepository repo, PlannedWorkSource source, string title, Guid? assignee)
    {
        var task = PlannedWork.Create(
            Guid.NewGuid(), new FarmId(FarmGuid),
            new PlannedWorkDetails(
                title, PlannedWorkScope.Unspecified, [], PlannedDate: null, LooseWhen: null, PlannedTime: null, AssigneeUserId: assignee,
                CrewText: null, ExpectedHeadcount: null, QuantityText: null, PayMode: null, Note: null),
            source, source == PlannedWorkSource.LogLeftover ? PlannedWorkSourceKind.Leftover : PlannedWorkSourceKind.Spoken,
            recordedOn: WorkDay, createdByUserId: Owner, Now, sourceDailyLogId: LogGuid);
        repo.SeedTask(task);
        return task;
    }
}
