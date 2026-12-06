// spec: plr-d10-redesign-real-integration-2026-10-25 — lane L8c-4 Task 1 (founder D-78 = 1, D-29, D-31, D-26, E4, P3, P11).
using System.Text.Json;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Planning.PlannedWork;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using SharedFarmId = AgriSync.SharedKernel.Contracts.Ids.FarmId;

namespace ShramSafal.Application.UseCases.Logs.Content;

/// <summary>
/// spec: plr-d10-redesign-real-integration-2026-10-25 (lane L8c-4, D-78 = 1) - a spoken "to do" becomes the speaker's OWN
/// reminder, written by the SERVER in the same unit of work as the log's content: no half state (the log and its reminders
/// commit together or not at all, P1), and the same path for every app version because both ways a log's details arrive
/// (<see cref="LogContentStaging"/>: create and revision) and the voice parse a 1.0.17 phone confirms go through it.
///
/// <list type="bullet">
/// <item><b>His own.</b> Created by the one who wrote this version of the log, with no assignee: it is handed to nobody
/// without his tap (D-78), and it grants no authority (D-24). Source <c>VoiceLog</c> / kind <c>Spoken</c> for what was said;
/// <c>Planning</c> / <c>Typed</c> for a reminder typed into a manual save. No attendance, wage, job card or cost is touched.</item>
/// <item><b>Replay-safe.</b> The id is <see cref="PlannedWorkIds"/>'s - the same every time - and a task that already exists
/// (even one he cancelled) is skipped by id, never re-made and never rewritten. A revision therefore adds a task for a NEW
/// item only; a removed item leaves its task, a reworded one leaves its task as it was (P3: he edits or cancels it himself).</item>
/// <item><b>One more guard for a revision.</b> The phone's correction flow gives the SAME words new item ids; an item whose
/// words (trimmed, case-insensitive) are those of a task this log already made is that task, not a second one.</item>
/// <item><b>A spoken correction of the day (in-app test 30 Nov, 2c; CTO ruling).</b> On a revision, an item with the SAME words
/// as a task this log made (by its id, or by its words under a fresh id) and a clear cue for ANOTHER day re-dates that task -
/// only when it is still Open, handed to nobody and the one correcting made it, AND only when THIS version changed that
/// item's day against the version before it (round 2, review H1): an item that says what it said before never moves its
/// task, so a day he chose by hand in the planner survives every later correction of something else, and moving the log to
/// another day never re-dates its reminders. One <c>PlannedWorkRedatedFromVoice</c> audit row says was and is (P3). Never a
/// second task; done, cancelled and someone else's tasks stay as they were.</item>
/// <item><b>A day only from a clear cue</b> (<see cref="DueHintResolver"/>, from the log's day); otherwise undated - never
/// "today by default" (D-29).</item>
/// <item><b>A place only when it can be trusted (E4).</b> <c>Unspecified</c> unless the item itself names a plot, other than the
/// log's own (the log's plot is where he was, not a place he said: it is the task's <c>source_plot_id</c>), that belongs to the
/// log's farm and that the speaker covers; anything else falls back to <c>Unspecified</c>.</item>
/// <item><b>A record over several plots (D-205; D-30).</b> It has no one plot to be the source, so the task carries the place:
/// the plot the item names, else all the record's plots as ONE task (shown on each, counted once). The same E4 check.</item>
/// <item><b>Made while "which plot" was open (D-204).</b> No place at all until he answers; then it takes the place it would have
/// had (<c>PlaceWaitingAsync</c>, register G59).</item>
/// <item><b>Words (D-31).</b> Only a short title; never the transcript, the audio, the source text or the interpretation.</item>
/// <item><b>Audit.</b> One <c>PlannedWorkCreatedFromVoice</c> row per task, by the speaker, with the four fields and no words.</item>
/// <item><b>Who sees it</b> is <see cref="PlannedWorkVisibility"/>, including the log's own audience: a log the owner hid
/// ("फक्त मी") hides its tasks from every reader the log is hidden from, except its maker and the primary owner.</item>
/// </list>
/// </summary>
public static class SpokenReminders
{
    /// <summary>The audit step of a spoken create (the action is <c>PlannedWorkCreatedFromVoice</c>).</summary>
    public const string CreatedFromVoiceStep = "CreatedFromVoice";

    /// <summary>The audit step of a spoken re-dating (the action is <c>PlannedWorkRedatedFromVoice</c>).</summary>
    public const string RedatedFromVoiceStep = "RedatedFromVoice";

    /// <summary>
    /// Stages the reminders for the planned items of <paramref name="content"/> (staged, never saved: the caller's own save
    /// commits them with the log). <paramref name="isRevision"/>: this is a later version of the log.
    /// <paramref name="previousContent"/>: the version this one replaces; without it no reminder is ever re-dated.
    /// </summary>
    public static async Task StageFromContentAsync(
        IShramSafalRepository repository,
        DailyLog log,
        JsonElement content,
        bool isRevision,
        DateTime nowUtc,
        ContentAuditStamp audit,
        CancellationToken ct,
        JsonElement? previousContent = null)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(audit);

        var found = PlannedWorkProjection.Project(log.Id, log.LogDate, content);
        if (found.Count == 0)
        {
            return;
        }

        var spokenLog = log.SourceAiJobId is not null
            || log.VoiceClipId is not null
            || (content.TryGetProperty("fullTranscript", out var said)
                && said.ValueKind == JsonValueKind.String
                && !string.IsNullOrWhiteSpace(said.GetString()));

        // What the version before this one said, read against the log's day AS IT IS NOW (both versions against the same day:
        // a log moved to another day changes neither item, so it re-dates nothing).
        IReadOnlyList<SpokenReminder> saidBefore = isRevision && previousContent is { } previous
            ? PlannedWorkProjection.Project(log.Id, log.LogDate, previous)
            : [];
        // spec: plr-d10 register G25 (D-204) - "which plot" not answered: the record's plots are not places he said.
        await StageAsync(repository, log, found, saidBefore, spokenLog, isRevision, OpenPlace.IsOpen(log, content), nowUtc, audit, ct);
    }

    /// <summary>
    /// A 1.0.17 phone confirms a spoken log through its voice parse and sends no content: the parse's own planned items are the
    /// source (<see cref="PlannedWorkProjection.ProjectJob"/>). Only ever called when the create carried no content at all - a
    /// phone that sent content has said, in that document, exactly which items it kept.
    /// </summary>
    public static async Task StageFromJobAsync(
        IShramSafalRepository repository,
        DailyLog log,
        string normalizedResultJson,
        DateTime nowUtc,
        ContentAuditStamp audit,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(audit);
        if (string.IsNullOrWhiteSpace(normalizedResultJson))
        {
            return;
        }

        IReadOnlyList<SpokenReminder> found;
        try
        {
            using var parsed = JsonDocument.Parse(normalizedResultJson);
            found = PlannedWorkProjection.ProjectJob(log.Id, log.LogDate, parsed.RootElement);
        }
        catch (JsonException)
        {
            // A stored parse that is not JSON has no planned items to read; the log itself is untouched (and the trace says so).
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("planned_work.spoken.job_parse_unreadable"));
            return;
        }

        if (found.Count > 0)
        {
            await StageAsync(repository, log, found, saidBefore: [], spokenLog: true, isRevision: false, placeOpen: false, nowUtc, audit, ct);
        }
    }

    /// <summary>The audit step of a reminder given its record's place (the action is <c>PlannedWorkPlacedFromRecord</c>).</summary>
    public const string PlacedFromRecordStep = "PlacedFromRecord";

    /// <summary>
    /// spec: plr-d10 register G59 (founder D-204; D-30, E4, P3) - "which plot" has just been answered: each reminder made from
    /// this record that still waits for its place (<see cref="Domain.Planning.PlannedWork.WaitsForItsPlace"/>) takes the place it
    /// would have if it were made from the record now. A reminder whose item the record no longer holds is left as it was.
    /// <paramref name="placesLeft"/>: the plots the record was only kept on and no longer names (a move answered): an item naming
    /// one of them says where it was kept, not a place he said. Staged, never saved.
    /// </summary>
    internal static async Task<IReadOnlyList<Domain.Planning.PlannedWork>> PlaceWaitingAsync(
        IShramSafalRepository repository,
        DailyLog log,
        JsonElement content,
        IReadOnlyCollection<Guid> placesLeft,
        DateTime nowUtc,
        ContentAuditStamp audit,
        CancellationToken ct)
    {
        var farmId = (Guid)log.FarmId;
        var waiting = (await repository.GetPlannedWorkBySourceLogAsync(farmId, log.Id, ct))
            .Where(t => t.WaitsForItsPlace)
            .OrderBy(t => t.CreatedAtUtc)
            .ThenBy(t => t.Id)
            .ToList();
        var placed = new List<Domain.Planning.PlannedWork>();
        if (waiting.Count == 0)
        {
            return placed;
        }

        var items = PlannedWorkProjection.Project(log.Id, log.LogDate, content);
        var ownPlaces = OwnPlaces(log);
        var sharedPlots = SharedPlots(log);
        var caller = Caller(audit);
        foreach (var task in waiting)
        {
            (PlannedWorkScope Scope, IReadOnlyList<Guid> PlotIds) place;
            if (task.Source == PlannedWorkSource.LogLeftover)
            {
                place = LogLeftovers.PlaceOf(log);
            }
            else
            {
                var item = ItemOf(task, items);
                if (item is null)
                {
                    continue;
                }

                if (item.NamedPlotId is { } named && placesLeft.Contains(named) && !ownPlaces.Contains(named))
                {
                    item = item with { NamedPlotId = null };
                }

                place = await PlaceAsync(repository, farmId, item, ownPlaces, sharedPlots, audit.ActorUserId, nowUtc, ct);
            }

            if (task.TakeRecordPlace(place.Scope, place.PlotIds, log.PlotId, nowUtc))
            {
                await PlannedWorkDoor.AuditAsync(repository, task, PlacedFromRecordStep, caller, ct);
                placed.Add(task);
            }
        }

        return placed;
    }

    /// <summary>Does a reminder of this record wait for its place that <paramref name="content"/> can still give one
    /// (<see cref="PlaceWaitingAsync"/>)?</summary>
    internal static async Task<bool> AnyToPlaceAsync(
        IShramSafalRepository repository, DailyLog log, JsonElement content, CancellationToken ct)
    {
        var items = PlannedWorkProjection.Project(log.Id, log.LogDate, content);
        return (await repository.GetPlannedWorkBySourceLogAsync((Guid)log.FarmId, log.Id, ct))
            .Any(task => task.WaitsForItsPlace && (task.Source == PlannedWorkSource.LogLeftover || ItemOf(task, items) is not null));
    }

    /// <summary>The item of this version a task was made from: by its id, else by its words.</summary>
    private static SpokenReminder? ItemOf(Domain.Planning.PlannedWork task, IReadOnlyList<SpokenReminder> items) =>
        items.FirstOrDefault(i => i.TaskId == task.Id) ?? items.FirstOrDefault(i => Words(i.Title) == Words(task.Title));

    private static HashSet<Guid> OwnPlaces(DailyLog log) =>
        log.PlotIds.Append(log.PlotId ?? Guid.Empty).Where(p => p != Guid.Empty).ToHashSet();

    private static IReadOnlyList<Guid> SharedPlots(DailyLog log) => log.SharedPlotCount() is null ? [] : log.PlotIds.ToList();

    private static PlannedWorkCaller Caller(ContentAuditStamp audit) => new(
        audit.ActorUserId, audit.ActorRole ?? "unknown", audit.ClientCommandId, audit.AppVersion, audit.DeviceId, audit.IpHash);

    private static async Task StageAsync(
        IShramSafalRepository repository,
        DailyLog log,
        IReadOnlyList<SpokenReminder> found,
        IReadOnlyList<SpokenReminder> saidBefore,
        bool spokenLog,
        bool isRevision,
        bool placeOpen,
        DateTime nowUtc,
        ContentAuditStamp audit,
        CancellationToken ct)
    {
        var farmId = (Guid)log.FarmId;
        var ownPlaces = OwnPlaces(log);
        var sharedPlots = SharedPlots(log);

        // The tasks this log already made: the correction flow's fresh ids for the same words are not new items.
        List<Domain.Planning.PlannedWork> made = [];
        if (isRevision)
        {
            // REM-1: a leftover is made from a log task line, not from a planned item: its words are not "a task this log already made".
            made = (await repository.GetPlannedWorkBySourceLogAsync(farmId, log.Id, ct))
                .Where(t => t.Source != PlannedWorkSource.LogLeftover)
                .OrderBy(t => t.CreatedAtUtc)
                .ThenBy(t => t.Id)
                .ToList();
        }

        var madeWords = made.Select(t => Words(t.Title)).ToHashSet(StringComparer.Ordinal);

        // A task one item of this version stands for is never also taken for another item: first the items that ARE a task by id.
        var itemIds = found.Select(r => r.TaskId).ToHashSet();
        var claimed = made.Where(t => itemIds.Contains(t.Id)).Select(t => t.Id).ToHashSet();

        var caller = Caller(audit);

        foreach (var reminder in found)
        {
            // By id, not by exception: the task is already there (made earlier, replayed, or cancelled since) - it is never made again.
            if (await repository.GetPlannedWorkByIdAsync(reminder.TaskId, ct) is { } own)
            {
                // A correction that keeps the item's id and its words and names another day is the same re-dating.
                if (isRevision && Words(own.Title) == Words(reminder.Title) && DayChangedInThisVersion(reminder, saidBefore))
                {
                    await RedateAsync(repository, own, reminder, nowUtc, caller, ct);
                }

                continue;
            }

            if (isRevision && madeWords.Contains(Words(reminder.Title)))
            {
                // The same words under a fresh id: it is the task this log already made, never a second one. Which one, when the
                // log made several with these words: the one already on the item's day, else one that may be re-dated, else any.
                var same = made.Where(t => !claimed.Contains(t.Id) && Words(t.Title) == Words(reminder.Title)).ToList();
                var dayChanged = DayChangedInThisVersion(reminder, saidBefore);
                var match = same.FirstOrDefault(t => t.PlannedDate == reminder.DueDate)
                    ?? (dayChanged ? same.FirstOrDefault(t => MayRedate(t, reminder, audit.ActorUserId)) : null)
                    ?? same.FirstOrDefault();
                if (match is not null)
                {
                    claimed.Add(match.Id);
                    if (dayChanged)
                    {
                        await RedateAsync(repository, match, reminder, nowUtc, caller, ct);
                    }
                }

                continue;
            }

            // Place not decided (D-204): no plot at all - not the record's, and not the id the phone put on the item from it.
            var (scope, plotIds) = placeOpen
                ? (PlannedWorkScope.Unspecified, (IReadOnlyList<Guid>)[])
                : await PlaceAsync(repository, farmId, reminder, ownPlaces, sharedPlots, audit.ActorUserId, nowUtc, ct);
            var spoken = spokenLog || reminder.ItemSourceType == "ai_extracted";

            Domain.Planning.PlannedWork task;
            try
            {
                task = Domain.Planning.PlannedWork.Create(
                    reminder.TaskId,
                    new SharedFarmId(farmId),
                    new PlannedWorkDetails(
                        reminder.Title, scope, plotIds, reminder.DueDate, LooseWhen: null, PlannedTime: null, AssigneeUserId: null,
                        CrewText: null, ExpectedHeadcount: null, QuantityText: null, PayMode: null, Note: null),
                    spoken ? PlannedWorkSource.VoiceLog : PlannedWorkSource.Planning,
                    spoken ? PlannedWorkSourceKind.Spoken : PlannedWorkSourceKind.Typed,
                    recordedOn: log.LogDate,
                    createdByUserId: audit.ActorUserId,
                    nowUtc,
                    sourceDailyLogId: log.Id,
                    sourcePlotId: placeOpen ? null : log.PlotId);
            }
            catch (ArgumentException)
            {
                // A shape the record forbids cannot come from these rules; if it ever does, the item stays in the log's own
                // content and the log still saves (P9: an optional extra never refuses the record) - and the trace says so.
                System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("planned_work.spoken.item_not_made"));
                continue;
            }

            await repository.AddPlannedWorkAsync(task, ct);
            await PlannedWorkDoor.AuditAsync(repository, task, CreatedFromVoiceStep, caller, ct);
        }
    }

    /// <summary>
    /// Round 2 (review H1; CTO ruling): did THIS version change the item's day? The same item of the version before is the one
    /// with its id, else (the correction flow's fresh ids) the ones with its words. Changed = the version before held the item
    /// and none of those said this day. An item the version before did not hold at all has no earlier day to differ from, so it
    /// re-dates nothing. The day is the RESOLVED day, both versions read against the log's present day: a cue reworded to the
    /// same day ("उद्या" / "उद्या सकाळी") is not a change, and neither is a log moved to another day.
    /// </summary>
    private static bool DayChangedInThisVersion(SpokenReminder reminder, IReadOnlyList<SpokenReminder> saidBefore)
    {
        var same = saidBefore.Where(b => b.TaskId == reminder.TaskId).ToList();
        if (same.Count == 0)
        {
            same = saidBefore.Where(b => Words(b.Title) == Words(reminder.Title)).ToList();
        }

        return same.Count > 0 && same.All(b => b.DueDate != reminder.DueDate);
    }

    /// <summary>
    /// In-app test of 30 Nov, fault 2c (CTO ruling; P3): may this correction move this task to the item's day? Only a task that is
    /// still Open (not done, not cancelled, handed to nobody), that the one correcting MADE himself, when the item's cue is a
    /// clear day and it is another day than the task's. A correction with no clear day never takes a day away.
    /// </summary>
    private static bool MayRedate(Domain.Planning.PlannedWork task, SpokenReminder reminder, Guid speaker) =>
        task.Status == PlannedWorkStatus.Open
        && task.AssigneeUserId is null
        && task.CreatedByUserId == speaker
        && reminder.DueDate is { } day
        && task.PlannedDate != day;

    /// <summary>
    /// "उद्या नाही, परवा खत द्यायचं": the speaker's own spoken correction of his own open reminder IS his edit. The task keeps its
    /// id, its words, its place and everything else; only its day moves (a loose word gives way to the day), through the
    /// record's own <see cref="Domain.Planning.PlannedWork.Edit"/>, so every phone's cursor passes it. The history is ONE audit
    /// row, <c>PlannedWorkRedatedFromVoice</c>: the day it was, the day it is, by whom (the row's actor) and when (the row's
    /// time). Anything else - done, cancelled, handed out, someone else's, the same day, no clear day - is left exactly as it was.
    /// </summary>
    private static async Task RedateAsync(
        IShramSafalRepository repository, Domain.Planning.PlannedWork task, SpokenReminder reminder, DateTime nowUtc,
        PlannedWorkCaller caller, CancellationToken ct)
    {
        if (!MayRedate(task, reminder, caller.ActorUserId) || reminder.DueDate is not { } day)
        {
            return;
        }

        var was = task.PlannedDate;
        var wasLoose = task.LooseWhen;
        try
        {
            var step = task.Edit(
                new PlannedWorkDetails(
                    task.Title, task.Scope, task.LivePlots.Select(p => p.PlotId).ToList(), day, LooseWhen: null, task.PlannedTime,
                    task.AssigneeUserId, task.CrewText, task.ExpectedHeadcount, task.QuantityText, task.PayMode, task.Note),
                nowUtc);
            if (step != PlannedWorkStep.Applied)
            {
                return;
            }
        }
        catch (ArgumentException)
        {
            // The record refused the shape: the task stays as it was and the log still saves (P9) - and the trace says so.
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("planned_work.spoken.item_not_redated"));
            return;
        }

        await PlannedWorkDoor.AuditRedateAsync(repository, task, RedatedFromVoiceStep, caller, was, wasLoose, day, ct);
    }

    /// <summary>
    /// E4: a plot is trusted only when it is this farm's and the speaker covers it; otherwise "not fixed".
    /// <para>spec: D-205 (register S4, audit A14; D-30) — <paramref name="sharedPlots"/> is the plot set of a record over
    /// several plots (else empty). Such a record gives its tasks no source plot, so without a place of their own they reached
    /// none of its plots: the plot the item names, else the whole set as one task.</para>
    /// </summary>
    private static async Task<(PlannedWorkScope Scope, IReadOnlyList<Guid> PlotIds)> PlaceAsync(
        IShramSafalRepository repository, Guid farmId, SpokenReminder reminder, HashSet<Guid> ownPlaces, IReadOnlyList<Guid> sharedPlots,
        Guid speaker, DateTime nowUtc, CancellationToken ct)
    {
        IReadOnlyList<Guid> plots;
        if (sharedPlots.Count > 0)
        {
            plots = reminder.NamedPlotId is { } one ? [one] : sharedPlots;
        }
        else if (reminder.NamedPlotId is { } elsewhere && !ownPlaces.Contains(elsewhere))
        {
            plots = [elsewhere];
        }
        else
        {
            return (PlannedWorkScope.Unspecified, []);
        }

        if (await ScheduleChangeGate.RefusePlotsOfFarmAsync(repository, farmId, plots, ShramSafalErrors.PlotNotFound, ct) is not null
            || await PlotScopeGate.RefuseAsync(repository, farmId, plots.Select(p => (Guid?)p), speaker, nowUtc, ct) is not null)
        {
            return (PlannedWorkScope.Unspecified, []);
        }

        return (plots.Count == 1 ? PlannedWorkScope.Plot : PlannedWorkScope.MultiPlot, plots);
    }

    private static string Words(string title) => title.Trim().ToLowerInvariant();
}
