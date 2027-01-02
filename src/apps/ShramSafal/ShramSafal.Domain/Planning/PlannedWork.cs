// spec: plr-d10-redesign-real-integration-2026-10-25 — lane L8c-1 (founder D-24 / D-24c / D-24a, D-29, D-30, D-79).
using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.RecordPrivacy;

namespace ShramSafal.Domain.Planning;

/// <summary>
/// What the person said about one task: the words, the day, the place, the person. The same record makes a task and edits it.
/// Every field is words (D-24a, P4): <see cref="PayMode"/>, <see cref="QuantityText"/>, <see cref="CrewText"/> and
/// <see cref="ExpectedHeadcount"/> are kept as said and never become an attendance, a wage, a cost, a job card or a payment.
/// </summary>
public sealed record PlannedWorkDetails(
    string Title,
    PlannedWorkScope Scope,
    IReadOnlyList<Guid> PlotIds,
    DateOnly? PlannedDate,
    PlannedWorkLooseWhen? LooseWhen,
    TimeOnly? PlannedTime,
    Guid? AssigneeUserId,
    string? CrewText,
    int? ExpectedHeadcount,
    string? QuantityText,
    PlannedWorkPayMode? PayMode,
    string? Note);

/// <summary>
/// One task or reminder of one farm (<c>ssf.planned_work</c>): planned work someone made, for the farm or for a person. Its
/// id is minted on the phone, so a re-sent task is the same task.
///
/// <list type="bullet">
/// <item><b>Reminder or assignment.</b> No assignee (or the maker himself) is a personal reminder and grants no authority.
/// An assignee other than the maker is one accountable person (D-24c).</item>
/// <item><b>Date is optional.</b> Undated and loose work is never late (<see cref="IsLate"/>); open work stays until it is
/// done or cancelled.</item>
/// <item><b>Words only (D-24a, P4).</b> This type names no attendance, labour, cost, job-card or payment type.</item>
/// <item><b>The clock.</b> <see cref="ModifiedAtUtc"/> moves forward on every change by <see cref="AudienceStamp"/>'s rule
/// (strictly later, never exactly on a whole second), so every phone's cursor passes it once.</item>
/// <item><b>Rules about WHO (create / edit / cancel / see)</b> live in <see cref="PlannedWorkAuthority"/> and
/// <see cref="PlannedWorkVisibility"/>; this type holds what a task IS and what a step does to it.</item>
/// </list>
/// </summary>
public sealed class PlannedWork : Entity<Guid>
{
    public const int MaxTitle = 200;
    public const int MaxCrewText = 100;
    public const int MaxQuantityText = 200;
    public const int MaxNote = 1000;
    public const int MaxCancelReason = 500;
    public const int MaxHeadcount = 999;
    public const int MaxPlots = 200;

    /// <summary>Most logs one complete step may link (lane L8c-3).</summary>
    public const int MaxLinkedLogs = 100;

    private readonly List<PlannedWorkPlot> plots = [];

    private PlannedWork() : base(Guid.Empty) { } // EF Core

    private PlannedWork(Guid id) : base(id)
    {
    }

    public FarmId FarmId { get; private set; }
    public string Title { get; private set; } = string.Empty;
    public PlannedWorkScope Scope { get; private set; }
    public DateOnly? PlannedDate { get; private set; }
    public PlannedWorkLooseWhen? LooseWhen { get; private set; }
    public TimeOnly? PlannedTime { get; private set; }

    /// <summary>The one accountable person; <c>null</c> = a reminder (आठवण).</summary>
    public Guid? AssigneeUserId { get; private set; }

    public string? CrewText { get; private set; }
    public int? ExpectedHeadcount { get; private set; }
    public string? QuantityText { get; private set; }
    public PlannedWorkPayMode? PayMode { get; private set; }
    public string? Note { get; private set; }
    public PlannedWorkStatus Status { get; private set; }
    public PlannedWorkSource Source { get; private set; }
    public PlannedWorkSourceKind? SourceKind { get; private set; }
    public Guid? SourceDailyLogId { get; private set; }
    public Guid? SourceLogTaskId { get; private set; }
    public string? SourceVoiceRef { get; private set; }
    public Guid? SourcePlotId { get; private set; }

    /// <summary>The farm-local day the task was made (D-29). A day, not an instant.</summary>
    public DateOnly RecordedOn { get; private set; }

    public IReadOnlyList<Guid> LinkedDailyLogIds { get; private set; } = [];
    public Guid CreatedByUserId { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }

    /// <summary>Bumped on every change; the pull's cursor.</summary>
    public DateTime ModifiedAtUtc { get; private set; }

    public DateTime? SeenAtUtc { get; private set; }
    public DateTime? AcceptedAtUtc { get; private set; }
    public DateTime? DoneAtUtc { get; private set; }
    public Guid? DoneByUserId { get; private set; }
    public DateTime? CancelledAtUtc { get; private set; }
    public Guid? CancelledByUserId { get; private set; }
    public string? CancelReason { get; private set; }

    /// <summary>
    /// People the task was taken from by a reassign (P10): their phones are told to forget it. Kept so the pull can name the
    /// withdrawal to exactly them, with nothing else on the task (audit rows hold no assignee).
    /// </summary>
    public IReadOnlyList<Guid> FormerAssigneeUserIds { get; private set; } = [];

    /// <summary>
    /// Lane REM-1 (MU-3: what you may no longer see leaves your phone): when the owner's reminder settings last changed in a way that
    /// can change who sees THIS reminder (a category's audience, or its maker's always-show mark), or when the reminder was given to
    /// someone else or moved to other plots (fix round, review M1). <c>null</c> = never. Only a task carrying it is named in a pull's
    /// withdrawn list for a reader who no longer sees it, so a person who never held a reminder is told nothing (P10, D-26); and it is
    /// named by THIS time, not by a later edit's, so each reader is told at most once. Moves <see cref="ModifiedAtUtc"/> with it.
    /// </summary>
    public DateTime? ReminderAudienceChangedAtUtc { get; private set; }

    // ---- spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 5): a plan made from the farmer's OWN schedule by his second act ("plan", then who) ----

    /// <summary>The task key of the own work this plan was made from (with <see cref="OwnItemId"/>: a STABLE identity, never a step id), or null.</summary>
    public string? ScheduleTaskKey { get; private set; }

    /// <summary>The own work (<c>ssf.own_schedule_items</c>) this plan was made from, or null for every other plan.</summary>
    public Guid? OwnItemId { get; private set; }

    /// <summary>Which occurrence of the own work this is (1 = the first; a repeating work makes one open occurrence at a time), or null.</summary>
    public int? Occurrence { get; private set; }

    /// <summary>
    /// The day the schedule last said the work is due (null = nothing is due yet: a WAITING plan). Kept apart from <see cref="PlannedDate"/> so a day the
    /// farmer chose by hand survives a recompute that did not change what the schedule says; a real event that changes it moves the plan.
    /// </summary>
    public DateOnly? ScheduleDueOn { get; private set; }

    /// <summary>The window the work is EXPECTED in (the plan as written). Expected and actual are both kept: an event moves the plan, never this.</summary>
    public DateOnly? ExpectedFrom { get; private set; }

    public DateOnly? ExpectedTo { get; private set; }

    /// <summary>The latest answer about the work's sign ("when seen" works only), or null when nobody has answered.</summary>
    public ScheduleSignAnswer? SignAnswer { get; private set; }

    /// <summary>A plan from the own schedule with nothing due yet and no day chosen: it waits (for the sign, or for the work it follows to be recorded).</summary>
    public bool IsWaiting => OwnItemId is not null && !IsClosed && PlannedDate is null && LooseWhen is null;

    public IReadOnlyList<PlannedWorkPlot> Plots => plots;

    public bool IsClosed => Status is PlannedWorkStatus.Done or PlannedWorkStatus.Cancelled;

    /// <summary>A reminder: nobody else is accountable. It grants no authority (D-24).</summary>
    public bool IsReminder => AssigneeUserId is null || AssigneeUserId == CreatedByUserId;

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9) — open work that stands on
    /// <paramref name="userId"/>. This says only who holds it NOW. Whether holding it opens any kind of work he is otherwise
    /// limited from depends on WHO put it in his hands, read from the task's history (<c>AssignedTaskWork</c>): a task he made
    /// or took himself opens nothing (D-24), one he made that another person later gave back to him does.
    /// </summary>
    public bool IsOpenAssignmentTo(Guid userId) => userId != Guid.Empty && !IsClosed && AssigneeUserId == userId;

    /// <summary>
    /// spec: plr-d10 (register S9) — is a record of this scope on these plots INSIDE the task's place? A task of one or several
    /// plots: every plot of the record is one of its live plots (the whole farm is not). A whole-farm task: any record of the
    /// farm (the record's own plots are checked against the farm by its door). A task whose place was not said holds nothing to
    /// check against, so it covers nothing (P4).
    /// </summary>
    public bool CoversRecordPlace(Logs.DailyLogScope recordScope, IReadOnlyCollection<Guid> recordPlotIds)
    {
        ArgumentNullException.ThrowIfNull(recordPlotIds);
        return Scope switch
        {
            PlannedWorkScope.Plot or PlannedWorkScope.MultiPlot => recordScope != Logs.DailyLogScope.Farm
                && recordPlotIds.Count > 0
                && recordPlotIds.All(plot => LivePlots.Any(row => row.PlotId == plot)),
            PlannedWorkScope.Farm => true,
            _ => false,
        };
    }

    /// <summary>
    /// spec: plr-d10 (register S9) — <see cref="CoversRecordPlace"/>, and every plot the record names is still waiting for the
    /// work: a plot already done takes no further done-record. A whole-farm task has no plot rows.
    /// </summary>
    public bool CoversOpenPlace(Logs.DailyLogScope recordScope, IReadOnlyCollection<Guid> recordPlotIds) =>
        CoversRecordPlace(recordScope, recordPlotIds)
        && (Scope == PlannedWorkScope.Farm
            || recordPlotIds.All(plot => LivePlots.Any(row => row.PlotId == plot && row.Status == PlannedWorkPlotStatus.Pending)));

    /// <summary>
    /// Late = open work with a DATE before <paramref name="today"/> (the farm-local day). Undated and loose work is never late
    /// (D-24c), nor is closed work.
    /// </summary>
    public bool IsLate(DateOnly today) => !IsClosed && PlannedDate is { } date && date < today;

    /// <summary>The plots this task names now (a dropped row is gone from the task).</summary>
    public IEnumerable<PlannedWorkPlot> LivePlots => plots.Where(p => p.Status != PlannedWorkPlotStatus.Dropped);

    /// <summary>Makes a task. Throws <see cref="ArgumentException"/> for a shape the record forbids; the doors turn that into a refusal.</summary>
    public static PlannedWork Create(
        Guid id,
        FarmId farmId,
        PlannedWorkDetails details,
        PlannedWorkSource source,
        PlannedWorkSourceKind? sourceKind,
        DateOnly recordedOn,
        Guid createdByUserId,
        DateTime nowUtc,
        Guid? sourceDailyLogId = null,
        Guid? sourceLogTaskId = null,
        string? sourceVoiceRef = null,
        Guid? sourcePlotId = null)
    {
        if (id == Guid.Empty)
        {
            throw new ArgumentException("A task needs its own id.", nameof(id));
        }

        if (farmId.Value == Guid.Empty)
        {
            throw new ArgumentException("A task belongs to a farm.", nameof(farmId));
        }

        if (createdByUserId == Guid.Empty)
        {
            throw new ArgumentException("A task has a maker.", nameof(createdByUserId));
        }

        if (!Enum.IsDefined(source) || (sourceKind is { } kind && !Enum.IsDefined(kind)))
        {
            throw new ArgumentException("Unknown source.", nameof(source));
        }

        if (sourceVoiceRef is { Length: > 80 })
        {
            throw new ArgumentException("The recording reference is too long.", nameof(sourceVoiceRef));
        }

        var task = new PlannedWork(id)
        {
            FarmId = farmId,
            Source = source,
            SourceKind = sourceKind,
            SourceDailyLogId = sourceDailyLogId,
            SourceLogTaskId = sourceLogTaskId,
            SourceVoiceRef = sourceVoiceRef,
            SourcePlotId = sourcePlotId,
            RecordedOn = recordedOn,
            CreatedByUserId = createdByUserId,
            CreatedAtUtc = nowUtc,
            ModifiedAtUtc = AudienceStamp.NextModified(nowUtc.AddTicks(-1), nowUtc),
        };
        task.Apply(details, nowUtc);
        task.Status = task.AssigneeUserId is null ? PlannedWorkStatus.Open : PlannedWorkStatus.Assigned;
        return task;
    }

    /// <summary>The fixed namespace of the plan id a phone mints for one occurrence of one own work. Never changes.</summary>
    public static readonly Guid ScheduleIdNamespace = Guid.Parse("5f1c7e20-93a4-4b8d-8e65-2d0a4c9b7f31");

    /// <summary>
    /// The id two phones mint for the same occurrence of the same own work, so a plan made offline on both is one plan (the server also finds an open plan
    /// of the work by its link and answers with it, whatever id is sent).
    /// </summary>
    public static Guid ScheduleIdFor(Guid ownItemId, int occurrence)
    {
        if (ownItemId == Guid.Empty || occurrence < 1)
        {
            throw new ArgumentException("An own work and an occurrence of 1 or more are required.");
        }

        return Finance.MoneyEntryIdentity.V5(ScheduleIdNamespace, $"{ownItemId.ToString("D").ToLowerInvariant()}:{occurrence}");
    }

    /// <summary>
    /// The farmer's second act on one own work: "plan", then who (approved spec: saving an own work makes no plan). The plan is on the work's plot, worded with
    /// its name, linked by the work's stable identity, dated when the schedule gives a due day and otherwise WAITING, with the expected window kept beside.
    /// Its source is <see cref="PlannedWorkSource.Schedule"/>.
    /// </summary>
    public static PlannedWork CreateFromSchedule(
        Guid id,
        FarmId farmId,
        string title,
        Guid plotId,
        Guid? assigneeUserId,
        string? note,
        Guid ownItemId,
        string taskKey,
        int occurrence,
        ScheduleResolution resolution,
        ScheduleSignAnswer? signAnswer,
        DateOnly recordedOn,
        Guid createdByUserId,
        DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(resolution);
        if (ownItemId == Guid.Empty || occurrence < 1 || !ScheduleTaskContent.IsValidKey(taskKey) || plotId == Guid.Empty)
        {
            throw new ArgumentException("A plan from the own schedule names its work, key, plot and an occurrence of 1 or more.");
        }

        var due = resolution.Due?.From;
        var details = new PlannedWorkDetails(
            title, PlannedWorkScope.Plot, [plotId], due, null, null, assigneeUserId, null, null, null, null, note);
        var work = Create(id, farmId, details, PlannedWorkSource.Schedule, null, recordedOn, createdByUserId, nowUtc, sourcePlotId: plotId);
        work.OwnItemId = ownItemId;
        work.ScheduleTaskKey = taskKey;
        work.Occurrence = occurrence;
        work.ScheduleDueOn = due;
        work.ExpectedFrom = resolution.Expected?.From;
        work.ExpectedTo = resolution.Expected?.To;
        work.SignAnswer = signAnswer;
        return work;
    }

    /// <summary>
    /// What the schedule says now about this plan's own work (a sign was seen, the work it follows was recorded, corrected or taken back). Only an OPEN plan
    /// follows; a closed one is history. When the due day the schedule gives CHANGED, the plan moves to it (null = back to waiting); a day the farmer chose
    /// by hand is kept while the schedule says the same thing. The expected window and the sign's answer are refreshed. The status never changes here: a
    /// sign seen is not "done", and no record is never "not done". Returns true when anything changed (the caller writes the history row).
    /// </summary>
    public bool FollowSchedule(ScheduleResolution resolution, ScheduleSignAnswer? signAnswer, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(resolution);
        if (OwnItemId is null || IsClosed)
        {
            return false;
        }

        var changed = false;
        var due = resolution.Due?.From;
        if (due != ScheduleDueOn)
        {
            ScheduleDueOn = due;
            PlannedDate = due;
            if (due is null)
            {
                PlannedTime = null;
            }
            else
            {
                LooseWhen = null;
            }

            changed = true;
        }

        if (ExpectedFrom != resolution.Expected?.From || ExpectedTo != resolution.Expected?.To)
        {
            ExpectedFrom = resolution.Expected?.From;
            ExpectedTo = resolution.Expected?.To;
            changed = true;
        }

        if (SignAnswer != signAnswer)
        {
            SignAnswer = signAnswer;
            changed = true;
        }

        if (changed)
        {
            Touch(nowUtc);
        }

        return changed;
    }

    /// <summary>
    /// Changes when, where, who and what. Whether the caller MAY is <see cref="PlannedWorkAuthority"/>'s. A new assignee
    /// resets the answers (seen, accepted) and remembers the old one for the withdrawal (P10); the same assignee keeps them.
    /// </summary>
    public PlannedWorkStep Edit(PlannedWorkDetails details, DateTime nowUtc)
    {
        if (IsClosed)
        {
            return PlannedWorkStep.Closed;
        }

        var before = AssigneeUserId;
        var wasReminder = IsReminder;
        var plotsBefore = LivePlots.Select(p => p.PlotId).OrderBy(id => id).ToList();
        Apply(details, nowUtc);
        // Lane REM-1 fix round (review M1): a reminder that stops being one (given to someone else) or moves to other plots stops being
        // widened-visible to the readers who may have held it; the stamp lets the pull name it to them once (MU-3), content-free.
        if (wasReminder && (!IsReminder || !LivePlots.Select(p => p.PlotId).OrderBy(id => id).SequenceEqual(plotsBefore)))
        {
            ReminderAudienceChangedAtUtc = ModifiedAtUtc;
        }

        if (AssigneeUserId != before)
        {
            if (before is { } old && old != CreatedByUserId && !FormerAssigneeUserIds.Contains(old))
            {
                FormerAssigneeUserIds = [.. FormerAssigneeUserIds, old];
            }

            SeenAtUtc = null;
            AcceptedAtUtc = null;
            Status = AssigneeUserId is null ? PlannedWorkStatus.Open : PlannedWorkStatus.Assigned;
        }

        return PlannedWorkStep.Applied;
    }

    /// <summary>
    /// spec: plr-d10 register G59 (founder D-204) - made from a record, still open, handed to nobody and with NO place at all:
    /// what a reminder made while its record's "which plot" was not answered looks like.
    /// </summary>
    public bool WaitsForItsPlace =>
        SourceDailyLogId is not null && Status == PlannedWorkStatus.Open && AssigneeUserId is null
        && Scope == PlannedWorkScope.Unspecified && SourcePlotId is null && !LivePlots.Any();

    /// <summary>
    /// spec: plr-d10 register G59 - its record's place is answered: a waiting reminder (<see cref="WaitsForItsPlace"/>) takes
    /// the place stated here - the record's one plot as its source, and/or the plots it names. Its words, day and people stay.
    /// False (nothing changes) when it does not wait, or when there is no place to take.
    /// </summary>
    public bool TakeRecordPlace(PlannedWorkScope scope, IReadOnlyList<Guid> plotIds, Guid? sourcePlotId, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(plotIds);
        if (!WaitsForItsPlace || (plotIds.Count == 0 && sourcePlotId is null))
        {
            return false;
        }

        if (plotIds.Count > 0)
        {
            Edit(
                new PlannedWorkDetails(
                    Title, scope, plotIds, PlannedDate, LooseWhen, PlannedTime, AssigneeUserId, CrewText, ExpectedHeadcount,
                    QuantityText, PayMode, Note),
                nowUtc);
        }
        else
        {
            Touch(nowUtc);
        }

        SourcePlotId = sourcePlotId;
        return true;
    }

    /// <summary>
    /// spec: plr-d10 (register S9) — the task's words, people and place as they stand, by wire name, so the history of a change
    /// can say WHICH of them it changed (<see cref="FieldsChanged"/>). Names go into history; the values never do.
    /// </summary>
    public IReadOnlyList<(string Field, string Value)> StatedFields() =>
    [
        ("title", Title),
        ("scope", Scope.ToString()),
        ("plotIds", string.Join(',', LivePlots.Select(p => p.PlotId).OrderBy(id => id))),
        ("assigneeUserId", AssigneeUserId?.ToString() ?? string.Empty),
        ("plannedDate", PlannedDate?.ToString("O", System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty),
        ("looseWhen", LooseWhen?.ToString() ?? string.Empty),
        ("plannedTime", PlannedTime?.ToString("O", System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty),
        ("crewText", CrewText ?? string.Empty),
        ("expectedHeadcount", ExpectedHeadcount?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty),
        ("quantityText", QuantityText ?? string.Empty),
        ("payMode", PayMode?.ToString() ?? string.Empty),
        ("note", Note ?? string.Empty),
    ];

    /// <summary>The names of the fields that differ between two <see cref="StatedFields"/> of one task.</summary>
    public static IReadOnlyList<string> FieldsChanged(
        IReadOnlyList<(string Field, string Value)> before, IReadOnlyList<(string Field, string Value)> after)
    {
        ArgumentNullException.ThrowIfNull(before);
        ArgumentNullException.ThrowIfNull(after);
        return before.Zip(after)
            .Where(pair => !string.Equals(pair.First.Value, pair.Second.Value, StringComparison.Ordinal))
            .Select(pair => pair.First.Field)
            .ToList();
    }

    /// <summary>The assignee has seen it. Stamped once; a task already accepted stays accepted.</summary>
    public PlannedWorkStep MarkSeen(Guid byUserId, DateTime nowUtc)
    {
        // Fix round 1 (L005): the assignee is asked BEFORE the state, so a non-assignee is "not yours" on a closed task too.
        if (AssigneeUserId is not { } assignee || assignee != byUserId)
        {
            return PlannedWorkStep.NotAssignee;
        }

        if (IsClosed)
        {
            return PlannedWorkStep.Closed;
        }

        if (SeenAtUtc is not null)
        {
            return PlannedWorkStep.AlreadyDone;
        }

        SeenAtUtc = nowUtc;
        Status = Status == PlannedWorkStatus.Accepted ? Status : PlannedWorkStatus.Seen;
        Touch(nowUtc);
        return PlannedWorkStep.Applied;
    }

    /// <summary>The assignee accepts it. Stamped once; accepting also stamps "seen" if he had not.</summary>
    public PlannedWorkStep Accept(Guid byUserId, DateTime nowUtc)
    {
        if (AssigneeUserId is not { } assignee || assignee != byUserId)
        {
            return PlannedWorkStep.NotAssignee;
        }

        if (IsClosed)
        {
            return PlannedWorkStep.Closed;
        }

        if (AcceptedAtUtc is not null)
        {
            return PlannedWorkStep.AlreadyDone;
        }

        SeenAtUtc ??= nowUtc;
        AcceptedAtUtc = nowUtc;
        Status = PlannedWorkStatus.Accepted;
        Touch(nowUtc);
        return PlannedWorkStep.Applied;
    }

    /// <summary>Cancels the work. Whether the caller may is <see cref="PlannedWorkAuthority"/>'s. Stamped once.</summary>
    public PlannedWorkStep Cancel(Guid byUserId, string? reason, DateTime nowUtc)
    {
        if (Status == PlannedWorkStatus.Cancelled)
        {
            return PlannedWorkStep.AlreadyDone;
        }

        if (Status == PlannedWorkStatus.Done)
        {
            return PlannedWorkStep.Closed;
        }

        var trimmed = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();
        if (trimmed is { Length: > MaxCancelReason })
        {
            throw new ArgumentException("The reason is too long.", nameof(reason));
        }

        Status = PlannedWorkStatus.Cancelled;
        CancelledAtUtc = nowUtc;
        CancelledByUserId = byUserId;
        CancelReason = trimmed;
        Touch(nowUtc);
        return PlannedWorkStep.Applied;
    }

    /// <summary>
    /// Lane L8c-3 (D-24d): who may say the work is done. The assignee; for a personal reminder (nobody else is accountable) the
    /// maker. Everyone else - the old assignee after a reassign, a holder of PlanWork, the primary owner - may not: only the
    /// person who did the work says it was done. One place.
    /// </summary>
    public bool MayComplete(Guid userId) =>
        userId != Guid.Empty && (AssigneeUserId is { } assignee ? assignee == userId : CreatedByUserId == userId);

    /// <summary>
    /// Lane L8c-3 (D-24d, D-30): the assignee (or a reminder's maker) says the work was done on these plots, with these logs.
    /// <list type="bullet">
    /// <item>Each named plot row that is still pending becomes Done (stamped once, its own logs appended). A row already Done
    /// is left exactly as it was: a second complete never un-does or re-stamps anything (replay-safe).</item>
    /// <item>The task becomes Done only when <paramref name="somethingLeft"/> is false and every live plot row is Done (a task
    /// with no plot rows: when <paramref name="somethingLeft"/> is false). Otherwise it stays pending: it is Accepted (the
    /// assignee is doing it), never Done.</item>
    /// <item>The task keeps every log ever linked to it (each once).</item>
    /// </list>
    /// Whether the logs exist, are this farm's, are on the named plots, and whether handed-out work has one at all is the
    /// handler's rule (it reads the logs); this type holds what the step does. Throws <see cref="ArgumentException"/> for a plot
    /// that is not a live plot of this task, so the door refuses the bytes.
    /// </summary>
    /// <param name="logIdsByPlot">For each named plot, the logs of this step that are on it (may be empty).</param>
    public PlannedWorkStep Complete(
        Guid byUserId,
        IReadOnlyCollection<Guid> plotIds,
        IReadOnlyDictionary<Guid, IReadOnlyList<Guid>> logIdsByPlot,
        IReadOnlyCollection<Guid> dailyLogIds,
        bool somethingLeft,
        DateTime nowUtc)
    {
        // The person comes before the state (the L8c-1 L005 lesson): a non-assignee is "not yours" on a closed task too.
        if (!MayComplete(byUserId))
        {
            return PlannedWorkStep.NotAssignee;
        }

        if (Status == PlannedWorkStatus.Cancelled)
        {
            return PlannedWorkStep.Closed;
        }

        if (Status == PlannedWorkStatus.Done)
        {
            return PlannedWorkStep.AlreadyDone;
        }

        ArgumentNullException.ThrowIfNull(plotIds);
        ArgumentNullException.ThrowIfNull(logIdsByPlot);
        ArgumentNullException.ThrowIfNull(dailyLogIds);
        var named = plotIds.Distinct().ToList();
        if (named.Count != plotIds.Count || named.Count > MaxPlots || named.Any(id => id == Guid.Empty))
        {
            throw new ArgumentException("The plots must be real, each named once.", nameof(plotIds));
        }

        var live = LivePlots.ToList();
        if (named.Any(id => live.All(p => p.PlotId != id)))
        {
            throw new ArgumentException("A plot named here is not a plot of this task.", nameof(plotIds));
        }

        if (dailyLogIds.Any(id => id == Guid.Empty) || dailyLogIds.Distinct().Count() != dailyLogIds.Count || dailyLogIds.Count > MaxLinkedLogs)
        {
            throw new ArgumentException("The logs must be real, each named once.", nameof(dailyLogIds));
        }

        var changed = false;
        foreach (var row in live.Where(p => named.Contains(p.PlotId) && p.Status == PlannedWorkPlotStatus.Pending))
        {
            row.MarkDone(byUserId, nowUtc, logIdsByPlot.TryGetValue(row.PlotId, out var own) ? own : []);
            changed = true;
        }

        var newLogs = dailyLogIds.Where(id => !LinkedDailyLogIds.Contains(id)).ToList();
        if (newLogs.Count > 0)
        {
            LinkedDailyLogIds = [.. LinkedDailyLogIds, .. newLogs];
            changed = true;
        }

        var becomesDone = !somethingLeft && live.All(p => p.Status == PlannedWorkPlotStatus.Done);
        if (AssigneeUserId is not null && AcceptedAtUtc is null)
        {
            // Doing the work is accepting it: the card never shows "done" over a task nobody accepted.
            SeenAtUtc ??= nowUtc;
            AcceptedAtUtc = nowUtc;
            Status = PlannedWorkStatus.Accepted;
            changed = true;
        }

        if (becomesDone)
        {
            Status = PlannedWorkStatus.Done;
            DoneAtUtc = nowUtc;
            DoneByUserId = byUserId;
            changed = true;
        }

        if (!changed)
        {
            return PlannedWorkStep.AlreadyDone;
        }

        Touch(nowUtc);
        return PlannedWorkStep.Applied;
    }

    /// <summary>
    /// Lane L8c-3 (D-24d, P3): the owner says "this was not done". A Done task goes back to pending (Accepted when its
    /// assignee had accepted it, otherwise as it was before) and every plot row that was Done goes back to Pending; the done
    /// stamps and the links to the logs that were taken for the work are cleared (the work is to be done again, and logs that
    /// did not satisfy the owner must not keep showing a confirmation on it). The history is the audit row: the step, and the
    /// reason. Whether the caller may (the primary owner) is the door's rule. The reason is required, at most
    /// <see cref="MaxCancelReason"/> characters; <see cref="ArgumentException"/> otherwise.
    /// </summary>
    public PlannedWorkStep Reopen(string? reason, DateTime nowUtc)
    {
        var trimmed = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();
        if (trimmed is null || trimmed.Length > MaxCancelReason)
        {
            throw new ArgumentException("A reopen needs a reason of at most 500 characters.", nameof(reason));
        }

        if (Status == PlannedWorkStatus.Cancelled)
        {
            return PlannedWorkStep.Closed;
        }

        if (Status != PlannedWorkStatus.Done)
        {
            return PlannedWorkStep.NotDone;
        }

        foreach (var row in plots.Where(p => p.Status == PlannedWorkPlotStatus.Done))
        {
            row.Reopen();
        }

        LinkedDailyLogIds = [];
        DoneAtUtc = null;
        DoneByUserId = null;
        Status = AcceptedAtUtc is not null ? PlannedWorkStatus.Accepted
            : AssigneeUserId is null ? PlannedWorkStatus.Open
            : PlannedWorkStatus.Assigned;
        Touch(nowUtc);
        return PlannedWorkStep.Applied;
    }

    /// <summary>
    /// spec: r18-build-plan-2026-12-31 (F9, P3): the speaker says "नाही, हे काम अजून बाकी आहे" about a task the server marked done
    /// from his note. The task goes back EXACTLY as it stood before that mark: every plot row that was Done is Pending again, the
    /// note is unlinked, the done stamps are cleared, and the seen and accepted stamps are what they were before (the mark itself
    /// stamped them), so the status is Accepted, Seen or Assigned as it was. Whether the mark was the server's, from a note, and
    /// who may take it back is the door's rule (it reads the task's history); the history of the undo is the audit row.
    /// </summary>
    public PlannedWorkStep UndoCloseFromNote(DateTime? seenAtBefore, DateTime? acceptedAtBefore, DateTime nowUtc)
    {
        if (Status == PlannedWorkStatus.Cancelled)
        {
            return PlannedWorkStep.Closed;
        }

        if (Status != PlannedWorkStatus.Done)
        {
            return PlannedWorkStep.NotDone;
        }

        foreach (var row in plots.Where(p => p.Status == PlannedWorkPlotStatus.Done))
        {
            row.Reopen();
        }

        LinkedDailyLogIds = [];
        DoneAtUtc = null;
        DoneByUserId = null;
        SeenAtUtc = seenAtBefore;
        AcceptedAtUtc = acceptedAtBefore;
        Status = acceptedAtBefore is not null ? PlannedWorkStatus.Accepted
            : AssigneeUserId is null ? PlannedWorkStatus.Open
            : seenAtBefore is not null ? PlannedWorkStatus.Seen
            : PlannedWorkStatus.Assigned;
        Touch(nowUtc);
        return PlannedWorkStep.Applied;
    }

    /// <summary>
    /// Lane L8c-3: a log this task links to changed its standing (the owner confirmed it, or doubted it). Moves the task past
    /// every phone's cursor and nothing else - what it says and where it stands are untouched - so the next pull resends it
    /// with its new confirmation state. The state itself is never stored here: it is read from the logs.
    /// </summary>
    public void NoteLinkedLogChanged(DateTime nowUtc) => Touch(nowUtc);

    /// <summary>
    /// Lane REM-1: the owner's reminder settings changed in a way that can change who sees this reminder. Moves the task past every
    /// phone's cursor and stamps why; what it says and where it stands are untouched. The next pull resends it to who now sees it
    /// and withdraws it from who no longer does.
    /// </summary>
    public void NoteReminderAudienceChanged(DateTime nowUtc)
    {
        Touch(nowUtc);
        ReminderAudienceChangedAtUtc = ModifiedAtUtc;
    }

    /// <summary>
    /// spec: plr-d10 schedule slice 12b - the farmer accepted (or took back) a change of the schedule's owner for the work this plan was made from: the plan's words follow the work
    /// (its title and, when <c>changeQuantity</c> is set - the work states one, or a take-back restores one - its quantity words) and, when a person holds the job, his trail RESTARTS (not seen, not accepted: he sees a changed job). A closed
    /// plan is history and never changes. The day, the person and the note are untouched. Returns false when nothing needed to change or the plan is closed.
    /// </summary>
    public bool ChangeFromOwnerMessage(string title, string? quantityText, bool changeQuantity, DateTime nowUtc)
    {
        if (IsClosed || OwnItemId is null)
        {
            return false;
        }

        var cleanTitle = title?.Trim();
        if (string.IsNullOrEmpty(cleanTitle) || cleanTitle.Length > MaxTitle)
        {
            throw new ArgumentException($"The task needs words, at most {MaxTitle} characters.", nameof(title));
        }

        var quantity = changeQuantity ? Clean(quantityText, MaxQuantityText, "quantity words") : QuantityText;
        Title = cleanTitle;
        QuantityText = quantity;
        if (AssigneeUserId is not null)
        {
            SeenAtUtc = null;
            AcceptedAtUtc = null;
            Status = PlannedWorkStatus.Assigned;
        }

        Touch(nowUtc);
        return true;
    }

    /// <summary>True when <paramref name="dailyLogId"/> is linked to this task or to one of its plot rows.</summary>
    public bool Links(Guid dailyLogId) =>
        LinkedDailyLogIds.Contains(dailyLogId) || plots.Any(p => p.LinkedDailyLogIds.Contains(dailyLogId));

    private void Touch(DateTime nowUtc) => ModifiedAtUtc = AudienceStamp.NextModified(ModifiedAtUtc, nowUtc);

    private void Apply(PlannedWorkDetails details, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(details);
        var title = details.Title?.Trim();
        if (string.IsNullOrEmpty(title) || title.Length > MaxTitle)
        {
            throw new ArgumentException($"The task needs words, at most {MaxTitle} characters.", nameof(details));
        }

        if (!Enum.IsDefined(details.Scope))
        {
            throw new ArgumentException("Unknown scope.", nameof(details));
        }

        var plotIds = (details.PlotIds ?? []).ToList();
        if (plotIds.Any(p => p == Guid.Empty) || plotIds.Distinct().Count() != plotIds.Count || plotIds.Count > MaxPlots)
        {
            throw new ArgumentException("The plots must be real, each named once.", nameof(details));
        }

        var expected = details.Scope switch
        {
            PlannedWorkScope.Plot => plotIds.Count == 1,
            PlannedWorkScope.MultiPlot => plotIds.Count >= 2,
            _ => plotIds.Count == 0,
        };
        if (!expected)
        {
            throw new ArgumentException($"A {details.Scope} task cannot name {plotIds.Count} plots.", nameof(details));
        }

        if (details.PlannedDate is not null && details.LooseWhen is not null)
        {
            throw new ArgumentException("A task has a date or a loose word, not both.", nameof(details));
        }

        if (details.LooseWhen is { } loose && !Enum.IsDefined(loose))
        {
            throw new ArgumentException("Unknown loose word.", nameof(details));
        }

        if (details.PlannedTime is not null && details.PlannedDate is null)
        {
            throw new ArgumentException("A time needs a date.", nameof(details));
        }

        if (details.PayMode is { } pay && !Enum.IsDefined(pay))
        {
            throw new ArgumentException("Unknown pay word.", nameof(details));
        }

        var crew = Clean(details.CrewText, MaxCrewText, "crew words");
        var quantity = Clean(details.QuantityText, MaxQuantityText, "quantity words");
        var note = Clean(details.Note, MaxNote, "note");
        if (details.AssigneeUserId is null && (crew is not null || details.ExpectedHeadcount is not null))
        {
            throw new ArgumentException("Crew words and a headcount need a person to give the work to.", nameof(details));
        }

        if (details.AssigneeUserId == Guid.Empty)
        {
            throw new ArgumentException("The assignee must be a real person.", nameof(details));
        }

        if (details.ExpectedHeadcount is { } headcount && (headcount < 1 || headcount > MaxHeadcount))
        {
            throw new ArgumentException($"The expected headcount is 1 to {MaxHeadcount}.", nameof(details));
        }

        Title = title;
        Scope = details.Scope;
        PlannedDate = details.PlannedDate;
        LooseWhen = details.LooseWhen;
        PlannedTime = details.PlannedTime;
        AssigneeUserId = details.AssigneeUserId;
        CrewText = crew;
        ExpectedHeadcount = details.ExpectedHeadcount;
        QuantityText = quantity;
        PayMode = details.PayMode;
        Note = note;
        SetPlots(plotIds);
        Touch(nowUtc);
    }

    private void SetPlots(IReadOnlyList<Guid> plotIds)
    {
        foreach (var row in plots)
        {
            if (!plotIds.Contains(row.PlotId))
            {
                row.Drop();
            }
        }

        foreach (var plotId in plotIds)
        {
            if (plots.FirstOrDefault(p => p.PlotId == plotId) is { } existing)
            {
                existing.Restore();
            }
            else
            {
                plots.Add(new PlannedWorkPlot(Id, FarmId, plotId));
            }
        }
    }

    private static string? Clean(string? text, int max, string what)
    {
        var trimmed = string.IsNullOrWhiteSpace(text) ? null : text.Trim();
        return trimmed is { } t && t.Length > max ? throw new ArgumentException($"The {what} are too long.") : trimmed;
    }
}

/// <summary>
/// One plot of a task (<c>ssf.planned_work_plots</c>). Carries its own farm (a direct tenant column, F8). Completion is per
/// plot (D-30; lane L8c-3 sets it): a combined quantity is never split across plots.
/// </summary>
public sealed class PlannedWorkPlot
{
    private PlannedWorkPlot()
    {
    } // EF Core

    internal PlannedWorkPlot(Guid plannedWorkId, FarmId farmId, Guid plotId)
    {
        PlannedWorkId = plannedWorkId;
        FarmId = farmId;
        PlotId = plotId;
        Status = PlannedWorkPlotStatus.Pending;
    }

    public Guid PlannedWorkId { get; private set; }
    public Guid PlotId { get; private set; }
    public FarmId FarmId { get; private set; }
    public PlannedWorkPlotStatus Status { get; private set; }
    public DateTime? DoneAtUtc { get; private set; }
    public Guid? DoneByUserId { get; private set; }
    public IReadOnlyList<Guid> LinkedDailyLogIds { get; private set; } = [];

    internal void MarkDone(Guid byUserId, DateTime nowUtc, IReadOnlyList<Guid> logIds)
    {
        Status = PlannedWorkPlotStatus.Done;
        DoneAtUtc = nowUtc;
        DoneByUserId = byUserId;
        LinkedDailyLogIds = [.. LinkedDailyLogIds, .. logIds.Where(id => !LinkedDailyLogIds.Contains(id))];
    }

    internal void Reopen()
    {
        Status = PlannedWorkPlotStatus.Pending;
        DoneAtUtc = null;
        DoneByUserId = null;
        LinkedDailyLogIds = [];
    }

    internal void Drop()
    {
        if (Status == PlannedWorkPlotStatus.Pending)
        {
            Status = PlannedWorkPlotStatus.Dropped;
        }
    }

    internal void Restore()
    {
        if (Status == PlannedWorkPlotStatus.Dropped)
        {
            Status = PlannedWorkPlotStatus.Pending;
        }
    }
}
