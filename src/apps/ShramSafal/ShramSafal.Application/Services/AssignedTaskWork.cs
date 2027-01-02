using System.Text.Json;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Planning.PlannedWork;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.RecordPrivacy;

namespace ShramSafal.Application.Services;

/// <summary>What a task opened for one record: the task, and the kinds of work the person is otherwise limited from.</summary>
public sealed record AssignedTaskOpening(Guid PlannedWorkId, IReadOnlyList<string> Kinds);

/// <summary>
/// A revision of a record that stands on a task: <see cref="Refusal"/> null = allowed; <see cref="Opening"/> = a kind this
/// revision opens that the record had not opened before (null = nothing new).
/// </summary>
public sealed record AssignedTaskRevision(Error? Refusal, AssignedTaskOpening? Opening);

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9; founder 27 Nov "kinds of work he may record"; D-24;
/// doctrine P1, P3, P4, P9, P11, E4) — a person limited to some kinds of work must still be able to record that he did the work
/// ANOTHER person handed to him. The ONE place that opens a kind for that. A task lets the work be recorded, nothing more.
/// <list type="bullet">
/// <item><b>Asked only after a refusal</b> at create. Every record <see cref="WorkKindGate"/> accepts today is accepted exactly as
/// today, and every check failing here leaves today's refusal.</item>
/// <item><b>The server checks the task itself</b> (the phone only names it): it is on this record's farm, open, and stands on the
/// sender; the record's plots are plots of it that are neither done nor dropped (<see cref="PlannedWork.CoversOpenPlace"/>); and
/// every line of an opened kind is the task's work (<see cref="AssignedTaskKinds"/>) in every source the record's rows are derived
/// from. The record must carry its own content document; the हजेरी door never opens anything.</item>
/// <item><b>Who handed it over</b> is read from the task's own history (<see cref="HandingToAsync"/>): another person who may give
/// him work and may himself record that kind. Whatever the person did to the task himself from then on to who holds it, what
/// the work is or where, shows nothing; a change of only the day or the note leaves it.</item>
/// <item><b>One record per plot</b>, and none dated before the farm's day on which the task was given to him. A record that is
/// gone frees the task. A reopen by someone who could give it to him hands it over afresh: records tied to it before then no
/// longer count and gain no plot through it, and a new one is dated no earlier than the reopen. A record tied before a reopen
/// keeps the date floor it was opened under. Two phones sending at the same moment are not serialised here.</item>
/// <item><b>Never money.</b> The money door opens nothing here; it asks here only to refuse. A priced line a task let in may
/// have no money: it holds nothing else back (<see cref="LinesLeftWithoutMoneyAsync"/>), and money sent under its id is taken
/// only while it says what the record says now (<see cref="RefuseOutOfDateLineMoneyAsync"/>).</item>
/// <item><b>Later changes</b> of such a record by the person the task was given to, while he is limited from a kind: each new or
/// changed line of that kind is asked the same questions and may not add or change an amount (<see cref="ForRevisionAsync"/>);
/// an untouched line stays and a line may be removed. His move stays inside the task's place (<see cref="RefuseMoveAsync"/>).
/// Every other editor is asked nothing here.</item>
/// <item><b>The link is the record's own history</b>: an append-only audit row on the record (<see cref="OpenedAction"/>), written
/// by the server in the same save as the record. No phone can write it.</item>
/// </list>
/// </summary>
public static class AssignedTaskWork
{
    /// <summary>The audit action on a record some of whose kinds of work a task opened.</summary>
    public const string OpenedAction = "WorkKindsOpenedForTask";

    private const string OwnerMessageDecidedAction = "ScheduleOwnerMessageDecided";

    // In the create's opening row: the money ids of the priced lines the task let in. A money id cannot be traced back to its record otherwise.
    private const string UnpaidLineMoneyKey = "unpaidLineMoneyIds";

    private static readonly JsonSerializerOptions DraftOptions = new(JsonSerializerDefaults.Web);

    // The steps of a task's history that put it in a person's hands.
    private static readonly HashSet<string> HandingSteps = new(StringComparer.Ordinal)
    {
        "PlannedWorkCreated",
        "PlannedWorkReassigned",
        "PlannedWorkPlannedFromOwnSchedule",
        $"PlannedWork{SpokenReminders.CreatedFromVoiceStep}",
        $"PlannedWork{LogLeftovers.CreatedFromLeftoverStep}",
    };

    private const string ReopenedStep = "PlannedWorkReopened";

    // The task's fields, by the names its history uses, that say who holds it, what the work is (the title says its kind) and where.
    private static readonly HashSet<string> WhoWhatAndWhere = new(StringComparer.Ordinal) { "assigneeUserId", "title", "scope", "plotIds" };

    // The steps that change neither what the work is, nor who holds it, nor where. Every other step counts as a change of it,
    // a step added later included, unless its row names the fields it changed and names none of those.
    private static readonly HashSet<string> StepsThatLeaveTheWork = new(StringComparer.Ordinal)
    {
        "PlannedWorkSeen",
        "PlannedWorkAccepted",
        "PlannedWorkCancelled",
        "PlannedWorkCompleted",
        ReopenedStep,
        "PlannedWorkFollowedSchedule",
        $"PlannedWork{SpokenReminders.RedatedFromVoiceStep}",
        // spec: r18-build-plan-2026-12-31 (F9) - the server's mark from his note, and his taking it back: neither hands anything to anyone.
        ShramSafal.Application.UseCases.Planning.PlannedWork.HandedTaskFromNote.ClosedAction,
        ShramSafal.Application.UseCases.Planning.PlannedWork.HandedTaskFromNote.UndoneAction,
    };

    /// <summary>
    /// A create the limit refuses (<paramref name="refused"/>): the decision with the task's kinds opened, or
    /// <paramref name="refused"/> itself with no opening. The late-arrival window still decides every kind the task does not open.
    /// </summary>
    public static async Task<(WorkKindDecision Decision, AssignedTaskOpening? Opening)> ForCreateAsync(
        IShramSafalRepository repository,
        CreateDailyLogCommand command,
        FarmAccess limited,
        IReadOnlyCollection<string> kinds,
        WorkKindDecision refused,
        DateTime nowUtc,
        DateTime? capturedAtUtc,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(limited);
        ArgumentNullException.ThrowIfNull(kinds);
        ArgumentNullException.ThrowIfNull(refused);
        if (command.CompletesPlannedTaskId is not { } taskId || taskId == Guid.Empty
            || command.CaptureScope == DailyLogCaptureScope.Labour
            || string.IsNullOrWhiteSpace(command.ContentJson))
        {
            return (refused, null);
        }

        var task = await repository.GetPlannedWorkByIdAsync(taskId, ct);
        IReadOnlyCollection<Guid> recordPlots = command.Scope switch
        {
            DailyLogScope.Farm => [],
            DailyLogScope.MultiPlot => command.PlotIds ?? [],
            _ => command.PlotId is { } one ? [one] : [],
        };
        if (task is null
            || (Guid)task.FarmId != command.FarmId // E4: another farm's task opens nothing
            || !task.IsOpenAssignmentTo(command.OperatorUserId)
            || !task.CoversOpenPlace(command.Scope, recordPlots))
        {
            return (refused, null);
        }

        // Both sources the record's rows can be derived from: its content, and (a typed day) its manual draft.
        using var content = JsonDocument.Parse(command.ContentJson);
        var documents = new List<JsonElement> { content.RootElement };
        if (command.ManualDraft is { } draft)
        {
            documents.Add(JsonSerializer.SerializeToElement(draft, DraftOptions));
        }

        var opened = WorkKinds.Closed(limited.WorkKinds, kinds)
            .Where(kind => IsTheTasksWork(task, kind, documents.SelectMany(d => Lines(d, kind)).ToList()))
            .ToList();
        if (opened.Count == 0
            || await HandingToAsync(repository, command.FarmId, task, command.OperatorUserId, opened, nowUtc, null, ct) is not { } handing
            || command.LogDate < PlannedWorkDoor.FarmLocalDay(handing.SinceUtc)
            || await ClaimedByAnotherRecordAsync(
                repository, command.FarmId, task.Id, command.DailyLogId, command.Scope, recordPlots, handing.ReopenedUtc, ct))
        {
            return (refused, null);
        }

        var rest = await WorkKindGate.DecideForAsync(
            repository, command.FarmId, command.OperatorUserId, limited,
            kinds.Where(k => !opened.Contains(k)).ToList(), nowUtc, capturedAtUtc, ct);
        if (rest.Refusal is not null)
        {
            return (refused, null);
        }

        // An opened kind is no longer closed for THIS record, so its typed rows are derived like any other.
        var stillClosed = rest.ClosedKinds.Where(k => !opened.Contains(k)).ToHashSet(StringComparer.Ordinal);
        return (rest with { ClosedKinds = stillClosed }, new AssignedTaskOpening(task.Id, opened));
    }

    /// <summary>
    /// The stored record a create resends, when this sender's record of that id was already accepted through the task the
    /// command names: it is answered as saved, whatever the task is by now and whatever new device id the resend carries.
    /// Null = not such a resend.
    /// </summary>
    public static async Task<DailyLog?> AcceptedBeforeAsync(
        IShramSafalRepository repository, CreateDailyLogCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(command);
        if (command.CompletesPlannedTaskId is not { } taskId || taskId == Guid.Empty || command.DailyLogId is not { } logId)
        {
            return null;
        }

        var log = await repository.GetDailyLogByIdAsync(logId, ct);
        if (log is null || (Guid)log.FarmId != command.FarmId || log.OperatorUserId.Value != command.OperatorUserId)
        {
            return null;
        }

        var link = LinkOf(await repository.GetAuditEventsForEntityAsync(log.Id, "DailyLog", ct), command.FarmId, command.OperatorUserId);
        return link?.PlannedWorkId == taskId ? log : null;
    }

    /// <summary>Did a task open any kind of work on this record for this person? Only his own revision of it is asked
    /// <see cref="ForRevisionAsync"/>; every other editor is treated as on any record.</summary>
    public static bool OpenedFor(IEnumerable<AuditEvent> recordEvents, Guid farmId, Guid userId) =>
        LinkOf(recordEvents, farmId, userId) is not null;

    /// <summary>
    /// Of the first money a record's lines state that was NOT found, the part that never was to be: priced lines a task let in at
    /// create. How the server knows them: the create wrote the record's opening row (<see cref="OpenedAction"/>) naming the kinds
    /// the task opened (the earliest such row is the create's; no phone can write one), and a line priced as the record was
    /// created, in one of those kinds, is one of them. A task never opens money, so such a line holds no other money back.
    /// </summary>
    public static async Task<IReadOnlySet<Guid>> LinesLeftWithoutMoneyAsync(
        IShramSafalRepository repository,
        DailyLog log,
        RecordFirstMoney first,
        IReadOnlyCollection<Guid> notFound,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(first);
        ArgumentNullException.ThrowIfNull(notFound);
        if (notFound.Count == 0)
        {
            return new HashSet<Guid>();
        }

        var atCreate = (await repository.GetAuditEventsForEntityAsync(log.Id, "DailyLog", ct))
            .Where(a => a.Action == OpenedAction && a.FarmId == (Guid)log.FarmId)
            .OrderBy(a => a.OccurredAtUtc)
            .Select(a => Read(a.Payload))
            .FirstOrDefault();
        return atCreate is null
            ? new HashSet<Guid>()
            : notFound
                .Where(id => first.Known.TryGetValue(id, out var line)
                    && RecordMoneyLines.BucketOf(line.Kind) is { } kind && atCreate.Kinds.Contains(kind))
                .ToHashSet();
    }

    /// <summary>
    /// Money sent under the id of a priced line the server left without money because a task let that line in. The phone keeps the
    /// refused entry and re-sends it unchanged, perhaps after the record changed or his limit was lifted: it is taken only while
    /// the record still holds that line with that amount, and the entry names the record's current day and the plot its money
    /// stands on now (none for several plots, the whole farm or an unanswered "which plot"). Asked of every sender, and it only
    /// refuses: who may record money is decided by the ordinary gates. Null = nothing to refuse, every other id included.
    /// </summary>
    public static async Task<Error?> RefuseOutOfDateLineMoneyAsync(
        IShramSafalRepository repository,
        Guid farmId,
        Guid? costEntryId,
        decimal amount,
        Guid? plotId,
        DateOnly entryDate,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        if (costEntryId is not { } moneyId || moneyId == Guid.Empty)
        {
            return null;
        }

        // The record is found by the id itself, from the opening rows: the entry may name a day the record has left. Asked of
        // every money entry, so only the rows that name this id are read (register G69), never all the farm has ever opened.
        var opening = (await repository.GetAuditEventsForFarmByActionNamingAsync(farmId, OpenedAction, moneyId, ct))
            .FirstOrDefault(a => a.FarmId == farmId && UnpaidLineMoneyIn(a.Payload).Contains(moneyId));
        if (opening is null)
        {
            return null;
        }

        var refused = ShramSafalErrors.TaskLineMoneyOutOfDate;
        var log = await repository.GetDailyLogByIdAsync(opening.EntityId, ct);
        if (log is null || (Guid)log.FarmId != farmId)
        {
            return refused;
        }

        var content = (await repository.GetCurrentDailyLogContentsAsync([log.Id], ct))
            .FirstOrDefault(c => c.DailyLogId == log.Id && c.FarmId == log.FarmId);
        if (content is null)
        {
            return refused;
        }

        using var document = JsonDocument.Parse(content.DocumentJson);
        var line = RecordMoneyLines.Of(log.Id, document.RootElement)
            .FirstOrDefault(l => MoneyEntryIdentity.ForRecordLine(log.Id, l.Kind, l.LineId) == moneyId);
        var place = OpenPlace.IsOpen(log, content.DocumentJson) ? null : RecordMoneyPlace.PlotOf(log);
        return line is not null
            && decimal.Round(line.Amount, 2, MidpointRounding.AwayFromZero) == decimal.Round(amount, 2, MidpointRounding.AwayFromZero)
            && entryDate == log.LogDate
            && plotId == place
                ? null
                : refused;
    }

    /// <summary>
    /// A revision of a record a task opened work on, by the person it opened that for, while he is limited from some kind. Every
    /// NEW or CHANGED line of a kind he does not hold passes the create's test: the task still stands on him and is not
    /// cancelled (it is normally done by now), it still covers the record's place, the line is still its work, and the history
    /// still shows that another person handed it to him. The line's amounts are exactly those it had; a new line has none.
    /// Untouched lines stay and lines may be removed.
    /// </summary>
    public static async Task<AssignedTaskRevision> ForRevisionAsync(
        IShramSafalRepository repository,
        DailyLog log,
        IReadOnlyCollection<AuditEvent> recordEvents,
        FarmAccess limited,
        Guid actorUserId,
        string? currentDocumentJson,
        string incomingDocumentJson,
        DateTime nowUtc,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(recordEvents);
        ArgumentNullException.ThrowIfNull(limited);
        using var incoming = JsonDocument.Parse(incomingDocumentJson);
        using var current = string.IsNullOrWhiteSpace(currentDocumentJson) ? null : JsonDocument.Parse(currentDocumentJson);
        var changed = WorkKinds.Closed(limited.WorkKinds, WorkKinds.All)
            .Select(kind => (Kind: kind, Lines: NewOrChanged(current is null ? [] : Lines(current.RootElement, kind), Lines(incoming.RootElement, kind))))
            .Where(k => k.Lines.Count > 0)
            .ToList();
        if (changed.Count == 0)
        {
            return new AssignedTaskRevision(null, null);
        }

        var refused = new AssignedTaskRevision(ShramSafalErrors.WorkKindForbidden, null);
        var farmId = (Guid)log.FarmId;
        if (actorUserId != log.OperatorUserId.Value || LinkOf(recordEvents, farmId, actorUserId) is not { } link)
        {
            return refused;
        }

        var task = await repository.GetPlannedWorkByIdAsync(link.PlannedWorkId, ct);
        var kinds = changed.Select(k => k.Kind).ToList();
        if (task is null
            || task.FarmId != log.FarmId
            || task.AssigneeUserId != actorUserId
            || task.Status == PlannedWorkStatus.Cancelled
            || !task.CoversRecordPlace(log.Scope, log.PlotIds.ToList())
            || !changed.All(k => k.Lines.All(line => AssignedTaskKinds.Covers(task.Title, k.Kind, line.Now) && SameAmounts(line.Before, line.Now)))
            || await HandingToAsync(repository, farmId, task, actorUserId, kinds, nowUtc, null, ct) is null)
        {
            return refused;
        }

        var beyond = kinds.Where(k => !link.Kinds.Contains(k)).ToList();
        return new AssignedTaskRevision(null, beyond.Count == 0 ? null : new AssignedTaskOpening(task.Id, beyond));
    }

    /// <summary>
    /// A move by a person still limited from what a task opened on this record. It stays inside the task's place; and where it
    /// gains a plot or goes to an earlier day, it does so only as a create could: the plot still waiting for the work and held by
    /// no other record of the task, the day not before the task was given to him as of this record's opening. A record opened
    /// before a reopen gains no plot at all. Null = nothing to refuse (every record no task opened, and every unlimited mover).
    /// </summary>
    public static async Task<Error?> RefuseMoveAsync(
        IShramSafalRepository repository,
        DailyLog log,
        Guid actorUserId,
        DailyLogScope newScope,
        IReadOnlyCollection<Guid> newPlotIds,
        DateOnly newDate,
        DateTime nowUtc,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(newPlotIds);
        var gained = newPlotIds.Where(plot => !log.PlotIds.Contains(plot)).ToList();
        var toWholeFarm = newScope == DailyLogScope.Farm && log.Scope != DailyLogScope.Farm;
        var gains = toWholeFarm || gained.Count > 0;
        var placeChanges = newScope != log.Scope || gains || newPlotIds.Count != log.PlotIds.Count;
        var earlier = newDate < log.LogDate;
        var farmId = (Guid)log.FarmId;
        if ((!placeChanges && !earlier)
            || await WorkKindGate.LimitedAccessAsync(repository, farmId, actorUserId, ct) is not { } limited)
        {
            return null;
        }

        var recordEvents = await repository.GetAuditEventsForEntityAsync(log.Id, "DailyLog", ct);
        if (LinkOf(recordEvents, farmId, actorUserId) is not { } link
            || WorkKinds.Closed(limited.WorkKinds, link.Kinds) is not { Count: > 0 } stillClosed)
        {
            return null;
        }

        var refused = ShramSafalErrors.WorkKindForbidden;
        var task = await repository.GetPlannedWorkByIdAsync(link.PlannedWorkId, ct);
        if (task is null || task.FarmId != log.FarmId || (placeChanges && !task.CoversRecordPlace(newScope, newPlotIds)))
        {
            return refused;
        }

        if (!gains && !earlier)
        {
            return null; // only plots taken off
        }

        // The record is tied to the task from its first opening row, as the claim check reads it.
        var openedUtc = recordEvents.Where(a => a.Action == OpenedAction && a.FarmId == farmId).Min(a => a.OccurredAtUtc);
        if (await HandingToAsync(repository, farmId, task, actorUserId, stillClosed, nowUtc, openedUtc, ct) is not { } handing
            || newDate < PlannedWorkDoor.FarmLocalDay(handing.SinceUtc)
            // A reopen hands the work over for new records: an older one gains no plot, or one reopen would give a plot two.
            || (gains && openedUtc < handing.ReopenedUtc)
            || (gained.Count > 0 && !task.CoversOpenPlace(DailyLogScope.MultiPlot, gained))
            || (gains && await ClaimedByAnotherRecordAsync(
                repository, farmId, task.Id, log.Id, toWholeFarm ? DailyLogScope.Farm : DailyLogScope.MultiPlot, gained,
                handing.ReopenedUtc, ct)))
        {
            return refused;
        }

        return null;
    }

    /// <summary>Every kind a task opened on one record for <paramref name="userId"/>, read from the record's audit rows.</summary>
    public static IReadOnlySet<string> OpenedKinds(IEnumerable<AuditEvent> recordEvents, Guid farmId, Guid userId) =>
        Openings(recordEvents, farmId, userId).SelectMany(o => o.Kinds).ToHashSet(StringComparer.Ordinal);

    /// <summary>
    /// The append-only row that ties a record to the task that opened kinds on it. Saved with the change it belongs to (P1).
    /// A create passes its content: the row then names the money ids of the priced lines the task let in
    /// (<see cref="RefuseOutOfDateLineMoneyAsync"/>). A revision adds no priced line through a task, so it passes none.
    /// </summary>
    public static AuditEvent Opened(
        Guid dailyLogId,
        Guid farmId,
        AssignedTaskOpening opening,
        Guid actorUserId,
        string? actorRole,
        string? clientCommandId,
        string? appVersion,
        string? deviceId,
        string? ipHash,
        string? createContentJson = null)
    {
        ArgumentNullException.ThrowIfNull(opening);
        return AuditEventFactory.Create(
            entityType: "DailyLog",
            entityId: dailyLogId,
            action: OpenedAction,
            actorUserId: actorUserId,
            actorRole: string.IsNullOrWhiteSpace(actorRole) ? "unknown" : actorRole,
            payload: new
            {
                logId = dailyLogId,
                plannedWorkId = opening.PlannedWorkId,
                kinds = opening.Kinds,
                unpaidLineMoneyIds = PricedLineMoney(dailyLogId, opening.Kinds, createContentJson),
            },
            farmId: farmId,
            clientCommandId: clientCommandId,
            appVersion: string.IsNullOrWhiteSpace(appVersion) ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current : appVersion,
            deviceId: string.IsNullOrWhiteSpace(deviceId) ? "unknown" : deviceId,
            ipHash: string.IsNullOrWhiteSpace(ipHash) ? "sha256:unknown" : ipHash,
            sourceAiJobId: null);
    }

    private static List<Guid> PricedLineMoney(Guid dailyLogId, IReadOnlyList<string> openedKinds, string? contentJson)
    {
        if (string.IsNullOrWhiteSpace(contentJson))
        {
            return [];
        }

        using var document = JsonDocument.Parse(contentJson);
        return RecordMoneyLines.Of(dailyLogId, document.RootElement)
            .Where(line => line.Amount > 0m && RecordMoneyLines.BucketOf(line.Kind) is { } bucket && openedKinds.Contains(bucket))
            .Select(line => MoneyEntryIdentity.ForRecordLine(dailyLogId, line.Kind, line.LineId))
            .ToList();
    }

    private static IEnumerable<Guid> UnpaidLineMoneyIn(string payload)
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            return document.RootElement.ValueKind == JsonValueKind.Object
                && document.RootElement.TryGetProperty(UnpaidLineMoneyKey, out var ids) && ids.ValueKind == JsonValueKind.Array
                    ? ids.EnumerateArray()
                        .Where(id => id.ValueKind == JsonValueKind.String && id.TryGetGuid(out _))
                        .Select(id => id.GetGuid())
                        .ToList()
                    : [];
        }
        catch (JsonException)
        {
            // An unreadable row names no line (money under that id is asked only the ordinary gates; the trace says so).
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("work_kinds.task_row_unreadable"));
            return [];
        }
    }

    /// <summary>
    /// The task as it stands in a person's hands. <c>SinceUtc</c>: when it was last put there, as far as the record asked about
    /// goes (the farm's day of it is the earliest that record may be dated). <c>ReopenedUtc</c>: the newest reopen by someone
    /// who could give it to him (null = none); records tied to the task before it no longer count.
    /// </summary>
    private sealed record Handing(DateTime SinceUtc, DateTime? ReopenedUtc);

    /// <summary>
    /// When another person put the task, as it now stands, in <paramref name="userId"/>'s hands; null when the server's own
    /// history cannot show it. The newest step that made or gave the task, and every later change of who, what or where (an
    /// owner's message that reworded it included), must each be by someone other than him who may give him work and may himself
    /// record every one of <paramref name="kinds"/>. A change whose history names only other fields is not asked; one that names
    /// none is. A task's edit replaces all its words at once, so the step that gives it states its title and place too. A reopen
    /// by such a person is a fresh handing in time; it makes good nothing done to the task before it, and it moves no floor under
    /// a record already tied to the task (<paramref name="recordOpenedUtc"/>; null = a record being made now). The writers'
    /// standing is read as it is now.
    /// </summary>
    private static async Task<Handing?> HandingToAsync(
        IShramSafalRepository repository,
        Guid farmId,
        PlannedWork task,
        Guid userId,
        IReadOnlyCollection<string> kinds,
        DateTime nowUtc,
        DateTime? recordOpenedUtc,
        CancellationToken ct)
    {
        var history = (await repository.GetAuditEventsForEntityAsync(task.Id, RecordKinds.PlannedWork, ct))
            .Where(a => a.FarmId == farmId)
            .ToList();
        var own = history.Where(a => !StepsThatLeaveTheWork.Contains(a.Action)
            && (HandingSteps.Contains(a.Action) || !ChangedOnlyOtherFields(a.Payload, "changedFields")));
        var reworded = (await repository.GetAuditEventsForFarmByActionsAsync(farmId, [OwnerMessageDecidedAction], ct))
            .Where(a => a.FarmId == farmId && IdIn(a.Payload, "jobId") == task.Id && !ChangedOnlyOtherFields(a.Payload, "jobChangedFields"));
        var changes = own.Concat(reworded).OrderBy(a => a.OccurredAtUtc).ToList();
        if (changes.LastOrDefault(a => HandingSteps.Contains(a.Action)) is not { } hand)
        {
            return null;
        }

        foreach (var writer in changes.Where(a => a.OccurredAtUtc >= hand.OccurredAtUtc).Select(a => a.ActorUserId.Value).Distinct())
        {
            if (!await MayHandOverAsync(repository, farmId, writer, userId, kinds, nowUtc, ct))
            {
                return null;
            }
        }

        var since = hand.OccurredAtUtc;
        DateTime? reopened = null;
        foreach (var reopen in history.Where(a => a.Action == ReopenedStep).OrderByDescending(a => a.OccurredAtUtc))
        {
            if (!await MayHandOverAsync(repository, farmId, reopen.ActorUserId.Value, userId, kinds, nowUtc, ct))
            {
                continue;
            }

            reopened ??= reopen.OccurredAtUtc;
            if (reopen.OccurredAtUtc > recordOpenedUtc)
            {
                continue; // after this record was opened: it raises nothing under it
            }

            since = reopen.OccurredAtUtc > since ? reopen.OccurredAtUtc : since;
            break;
        }

        return new Handing(since, reopened);
    }

    /// <summary>May <paramref name="writer"/> hand this work to <paramref name="userId"/>: someone else, who may give him work and may himself record every one of the kinds.</summary>
    private static async Task<bool> MayHandOverAsync(
        IShramSafalRepository repository,
        Guid farmId,
        Guid writer,
        Guid userId,
        IReadOnlyCollection<string> kinds,
        DateTime nowUtc,
        CancellationToken ct) =>
        writer != userId
        && PlannedWorkAuthority.MayMake(await PlannedWorkSeats.OfAsync(repository, farmId, writer, nowUtc, ct), userId)
        && !(await WorkKindGate.LimitedAccessAsync(repository, farmId, writer, ct) is { } limit
            && WorkKinds.Closed(limit.WorkKinds, kinds).Count > 0);

    /// <summary>Does the row name the fields its change touched, none of them saying who, what or where? A row that names none, or cannot be read, answers no.</summary>
    private static bool ChangedOnlyOtherFields(string payload, string key)
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            return document.RootElement.ValueKind == JsonValueKind.Object
                && document.RootElement.TryGetProperty(key, out var fields)
                && fields.ValueKind == JsonValueKind.Array
                && fields.EnumerateArray().All(f => f.ValueKind == JsonValueKind.String && !WhoWhatAndWhere.Contains(f.GetString()!));
        }
        catch (JsonException)
        {
            // Counted as a change of the work, the stricter reading; the trace says so.
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("work_kinds.task_row_unreadable"));
            return false;
        }
    }

    /// <summary>
    /// Does another record that still exists already stand on this task on one of these plots (the whole farm meets every plot)?
    /// A record is tied from its first row; one tied before <paramref name="countFromUtc"/> (a reopen) no longer counts,
    /// whatever was added to it since.
    /// </summary>
    private static async Task<bool> ClaimedByAnotherRecordAsync(
        IShramSafalRepository repository,
        Guid farmId,
        Guid taskId,
        Guid? ownLogId,
        DailyLogScope scope,
        IReadOnlyCollection<Guid> plots,
        DateTime? countFromUtc,
        CancellationToken ct)
    {
        var others = (await repository.GetAuditEventsForFarmByActionsAsync(farmId, [OpenedAction], ct))
            .Where(a => a.FarmId == farmId && a.EntityId != ownLogId && IdIn(a.Payload, "plannedWorkId") == taskId)
            .GroupBy(a => a.EntityId)
            .Where(record => countFromUtc is not { } from || record.Min(a => a.OccurredAtUtc) >= from)
            .Select(record => record.Key)
            .ToList();
        foreach (var otherId in others)
        {
            var other = await repository.GetDailyLogByIdAsync(otherId, ct);
            if (other is not null
                && (Guid)other.FarmId == farmId
                && (scope == DailyLogScope.Farm || other.Scope == DailyLogScope.Farm || other.PlotIds.Any(plots.Contains)))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>The task the record is tied to (the first opening names it; every later one is of the same task) and all it opened.</summary>
    private static AssignedTaskOpening? LinkOf(IEnumerable<AuditEvent> recordEvents, Guid farmId, Guid userId)
    {
        var openings = Openings(recordEvents, farmId, userId).ToList();
        return openings.Count == 0
            ? null
            : new AssignedTaskOpening(openings[0].PlannedWorkId, openings.SelectMany(o => o.Kinds).Distinct(StringComparer.Ordinal).ToList());
    }

    private static IEnumerable<AssignedTaskOpening> Openings(IEnumerable<AuditEvent> recordEvents, Guid farmId, Guid userId)
    {
        ArgumentNullException.ThrowIfNull(recordEvents);
        foreach (var row in recordEvents
                     .Where(a => a.Action == OpenedAction && a.FarmId == farmId && a.ActorUserId.Value == userId)
                     .OrderBy(a => a.OccurredAtUtc))
        {
            if (Read(row.Payload) is { } opening)
            {
                yield return opening;
            }
        }
    }

    private static AssignedTaskOpening? Read(string payload)
    {
        if (IdIn(payload, "plannedWorkId") is not { } taskId)
        {
            return null;
        }

        using var document = JsonDocument.Parse(payload);
        return document.RootElement.TryGetProperty("kinds", out var kinds) && kinds.ValueKind == JsonValueKind.Array
            ? new AssignedTaskOpening(
                taskId,
                kinds.EnumerateArray().Where(k => k.ValueKind == JsonValueKind.String).Select(k => k.GetString()!).ToList())
            : null;
    }

    /// <summary>The id an audit row's payload states under <paramref name="key"/>; null when it states none.</summary>
    private static Guid? IdIn(string payload, string key)
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            return document.RootElement.ValueKind == JsonValueKind.Object
                && document.RootElement.TryGetProperty(key, out var value)
                && value.ValueKind == JsonValueKind.String
                && value.TryGetGuid(out var id)
                    ? id
                    : null;
        }
        catch (JsonException)
        {
            // An unreadable row ties nothing to a task (the door keeps its ordinary refusal; the trace says so).
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("work_kinds.task_row_unreadable"));
            return null;
        }
    }

    private static bool IsTheTasksWork(PlannedWork task, string kind, IReadOnlyList<JsonElement> lines) =>
        lines.Count > 0 && lines.All(line => AssignedTaskKinds.Covers(task.Title, kind, line));

    /// <summary>The lines of <paramref name="after"/> that no line of <paramref name="before"/> says word for word, each with the line of its id as it was.</summary>
    private static List<(JsonElement? Before, JsonElement Now)> NewOrChanged(List<JsonElement> before, List<JsonElement> after)
    {
        var unmatched = new List<JsonElement>(before);
        var changed = new List<(JsonElement? Before, JsonElement Now)>();
        foreach (var line in after)
        {
            var same = unmatched.FindIndex(held => JsonElement.DeepEquals(held, line));
            if (same >= 0)
            {
                unmatched.RemoveAt(same);
                continue;
            }

            JsonElement? earlier = null;
            if (IdOf(line) is { } id && before.FindIndex(held => IdOf(held) == id) is var at && at >= 0)
            {
                earlier = before[at];
            }

            changed.Add((earlier, line));
        }

        return changed;
    }

    private static bool SameAmounts(JsonElement? before, JsonElement now)
    {
        var had = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        if (before is { } held)
        {
            CollectAmounts(held, string.Empty, had);
        }

        var has = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        CollectAmounts(now, string.Empty, has);
        return had.Count == has.Count
            && has.All(amount => had.TryGetValue(amount.Key, out var was) && JsonElement.DeepEquals(was, amount.Value));
    }

    private static void CollectAmounts(JsonElement element, string path, Dictionary<string, JsonElement> found)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in element.EnumerateObject())
            {
                var at = $"{path}/{property.Name}";
                if (!LogContentDocument.MoneyKeys.Contains(property.Name))
                {
                    CollectAmounts(property.Value, at, found);
                }
                else if (property.Value.ValueKind != JsonValueKind.Null)
                {
                    found[at] = property.Value;
                }
            }
        }
        else if (element.ValueKind == JsonValueKind.Array)
        {
            var index = 0;
            foreach (var item in element.EnumerateArray())
            {
                CollectAmounts(item, $"{path}/{index++}", found);
            }
        }
    }

    private static List<JsonElement> Lines(JsonElement document, string bucket) =>
        document.ValueKind == JsonValueKind.Object
        && document.TryGetProperty(bucket, out var lines) && lines.ValueKind == JsonValueKind.Array
            ? lines.EnumerateArray().ToList()
            : [];

    private static string? IdOf(JsonElement line) =>
        line.ValueKind == JsonValueKind.Object && line.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.String
            ? id.GetString()
            : null;
}
