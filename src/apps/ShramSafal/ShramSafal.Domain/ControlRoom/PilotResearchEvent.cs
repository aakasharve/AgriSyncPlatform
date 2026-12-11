using AgriSync.BuildingBlocks.Domain;

namespace ShramSafal.Domain.ControlRoom;

/// <summary>What kind of contact or sighting one research event records (plan v2 T3; the picture's six buttons).</summary>
public enum PilotEventKind
{
    Call = 1,
    Visit = 2,
    ReminderFromUs = 3,
    WatchedUse = 4,
    FarmerTold = 5,

    /// <summary>
    /// A demonstration. Never about the farmer's own use. When it names the record it made (<see cref="PilotResearchEvent.RecordId"/>)
    /// that ONE record is practice; it never makes the farm-day practice (final audit 3, correction 2).
    /// </summary>
    Demo = 6,
}

/// <summary>Question 1 about a use: what made the farmer use the app that work day. Kept apart from the help given (audit 3, correction 1).</summary>
public enum PilotTrigger
{
    TheyDid = 1,

    /// <summary>The app's own reminder: compatible with independence (audit 3).</summary>
    AppReminder = 2,

    /// <summary>A human reminder from our team.</summary>
    OurReminder = 3,
    FamilyOrMukadam = 4,
    DontKnow = 5,
}

/// <summary>
/// Question 2 about a use: how much help the interaction needed (final audit 3, Q2 table). Only <see cref="Alone"/> can be strictly
/// independent; <see cref="SmallTip"/> and <see cref="TeamReminded"/> are farmer-led, <see cref="StepByStep"/> is assisted,
/// <see cref="TeamCompleted"/> is proxy, <see cref="Unknown"/> is unknown.
/// </summary>
public enum PilotAssistance
{
    Alone = 1,
    SmallTip = 2,
    TeamReminded = 3,
    StepByStep = 4,
    TeamCompleted = 5,
    Unknown = 6,
}

/// <summary>Where the team's knowledge of the interaction comes from (audit 3, correction 1). Left out = unknown, never assumed.</summary>
public enum PilotEvidence
{
    Observed = 1,
    FarmerReport = 2,
    Inferred = 3,
}

/// <summary>The role of the person the event involved (audit 3, correction 6).</summary>
public enum PilotPersonRole
{
    Owner = 1,
    Family = 2,
    Worker = 3,
    Mukadam = 4,
    Other = 5,
}

public enum PilotOutcome
{
    Solved = 1,
    Partly = 2,
    NotSolved = 3,

    /// <summary>Nothing was there to solve: the team only observed (audit 3, correction 6).</summary>
    ObservationOnly = 4,
}

/// <summary>Did the team see the app help the farmer ("value observed": yes, or an observation only).</summary>
public enum PilotHelped
{
    Yes = 1,
    NotSeen = 2,
}

/// <summary>Why the contact happened. <see cref="NotEstablished"/> is the honest default; "Other" is told in the words.</summary>
public enum PilotEventReason
{
    NotEstablished = 1,
    CouldNotFind = 2,
    DidNotUnderstand = 3,
    AppFailed = 4,
    PhoneOrNetwork = 5,
    NoFarmWork = 6,
    VoiceMisunderstood = 7,
    FarmerForgot = 8,
    FarmerSawNoValue = 9,
    Other = 10,
}

/// <summary>The part of the app the event is about (the picture's list; <see cref="None"/> when it is about no part).</summary>
public enum PilotAppPart
{
    VoiceDiary = 1,
    Attendance = 2,
    LabourPayment = 3,
    Expense = 4,
    BillPhoto = 5,
    WorkSchedule = 6,
    PastDays = 7,
    WorkerInvite = 8,
    Approval = 9,
    SignIn = 10,
    None = 11,
}

/// <summary>
/// The answers an event gives when it is about the farmer using the app on a work day: the day, the trigger and the help given
/// (each may be "don't know", never left out), and optionally the jobs the team saw or heard about and how many of them are in
/// the app (both or neither).
/// </summary>
public sealed record PilotUseAnswers(
    DateOnly WorkDay, PilotTrigger Trigger, PilotAssistance Assistance, int? JobsNoted, int? JobsFound);

/// <summary>
/// What the team typed for one event, before it is checked. <see cref="Use"/> is null when it is not about a use. The init-only
/// properties are the final audit's optional additions; each left out means "not given", never a default answer.
/// </summary>
public sealed record PilotResearchEventDraft(
    Guid FarmId,
    DateOnly EventDate,
    PilotEventKind Kind,
    PilotUseAnswers? Use,
    PilotAppPart Part,
    int? TeamMinutes,
    PilotEventReason Reason,
    PilotOutcome? Outcome,
    PilotHelped Helped,
    string? WhatHappened,
    string? FollowUp)
{
    /// <summary>When the contact happened (UTC; its India day is <see cref="EventDate"/>).</summary>
    public DateTime? InteractionAtUtc { get; init; }

    /// <summary>The saved record the event is about, on the same farm.</summary>
    public Guid? RecordId { get; init; }

    public PilotPersonRole? PersonRole { get; init; }

    /// <summary>The person's account, when they have one (an opaque id; never a name).</summary>
    public Guid? PersonUserId { get; init; }

    public PilotEvidence? Evidence { get; init; }

    /// <summary>Tile 6 research signal: the farmer used his records for a real decision. Null = not assessed.</summary>
    public bool? UsedForDecision { get; init; }

    /// <summary>Tile 6 research signal: the app replaced a notebook, memory or calls. Null = not assessed.</summary>
    public bool? ReplacedNotebookMemoryOrCalls { get; init; }

    public Guid? FollowUpOwnerUserId { get; init; }

    public DateOnly? FollowUpDue { get; init; }
}

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3). One research
/// event in <c>ssf.pilot_research_events</c>: one call, visit, reminder, watched use, farmer remark or demo about one farm, entered by
/// a team member. Never one row per farm-day (audit 2).
/// <list type="bullet">
/// <item><b>Append-only (P3).</b> A row is never edited or removed by the app (the app role holds SELECT and INSERT only). A correction
/// is a NEW row whose <see cref="ReplacesEventId"/> names the event it replaces; both stay, and the row no other row replaces is the
/// one shown.</item>
/// <item><b>Separate answers.</b> Trigger, assistance and evidence are three fields (audit 3, correction 1). Trigger and assistance
/// exist only when the event is about the farmer using the app on a day (<see cref="AboutUse"/>); any event may state its evidence.
/// A demo is never about a use. Nothing here decides whether a day was independent: that is the pilot's own rule, which weighs only
/// RELEVANT help to the interaction, never "any contact that day".</item>
/// <item><b>Practice is per record.</b> A demo that names a record makes that record practice; nothing makes a farm-day practice.</item>
/// <item><b>The privacy exception (P6).</b> The free words (<see cref="WhatHappened"/>, <see cref="FollowUp"/>) are removed in place,
/// with <see cref="WordsErasedAtUtc"/> stamped, by the two privileged paths only: owner erasure (the erasure worker) and the
/// founder's audited redaction. Every closed answer, the farm, the dates and the chain stay.</item>
/// </list>
/// </summary>
public sealed class PilotResearchEvent : Entity<Guid>
{
    public const int MaxWhatHappenedLength = 2000;
    public const int MaxFollowUpLength = 500;
    public const int MaxTeamMinutes = 1440;

    /// <summary>India Standard Time; "today" and the event day are India days.</summary>
    public static readonly TimeSpan IstOffset = TimeSpan.FromMinutes(330);

    public const string FarmRequired = "pilot.farm_required";
    public const string IdEmpty = "pilot.id_empty";
    public const string EventDateInFuture = "pilot.event_date_in_future";
    public const string InteractionNotUtc = "pilot.interaction_not_utc";
    public const string InteractionInFuture = "pilot.interaction_in_future";
    public const string InteractionNotOnEventDate = "pilot.interaction_not_on_event_date";
    public const string DemoIsNotAUse = "pilot.demo_is_not_a_use";
    public const string WorkDayInFuture = "pilot.work_day_in_future";
    public const string WorkDayAfterEvent = "pilot.work_day_after_event";
    public const string JobsNeedBoth = "pilot.jobs_need_both";
    public const string JobsNegative = "pilot.jobs_negative";
    public const string FoundOverNoted = "pilot.found_over_noted";
    public const string PersonNeedsRole = "pilot.person_needs_role";
    public const string FollowUpDueBeforeEvent = "pilot.follow_up_due_before_event";
    public const string TeamMinutesOutOfRange = "pilot.team_minutes_out_of_range";
    public const string WhatHappenedRequired = "pilot.what_happened_required";
    public const string WhatHappenedTooLong = "pilot.what_happened_too_long";
    public const string FollowUpTooLong = "pilot.follow_up_too_long";

    private PilotResearchEvent() : base(Guid.Empty)
    {
    }

    private PilotResearchEvent(Guid id) : base(id)
    {
    }

    public Guid FarmId { get; private set; }

    /// <summary>The India day the call, visit, reminder, sighting, remark or demo happened.</summary>
    public DateOnly EventDate { get; private set; }

    /// <summary>When the contact happened, when the team gave the time (UTC).</summary>
    public DateTime? InteractionAtUtc { get; private set; }

    public PilotEventKind Kind { get; private set; }

    /// <summary>The saved record the event is about (on the same farm), or null.</summary>
    public Guid? RecordId { get; private set; }

    public PilotPersonRole? PersonRole { get; private set; }

    public Guid? PersonUserId { get; private set; }

    /// <summary>True when the event is about the farmer using the app on <see cref="WorkDay"/>.</summary>
    public bool AboutUse { get; private set; }

    public DateOnly? WorkDay { get; private set; }

    public PilotTrigger? Trigger { get; private set; }

    public PilotAssistance? Assistance { get; private set; }

    public PilotEvidence? Evidence { get; private set; }

    public int? JobsNoted { get; private set; }

    public int? JobsFound { get; private set; }

    public bool? UsedForDecision { get; private set; }

    public bool? ReplacedNotebookMemoryOrCalls { get; private set; }

    public PilotAppPart Part { get; private set; }

    public int? TeamMinutes { get; private set; }

    public PilotEventReason Reason { get; private set; }

    public PilotOutcome? Outcome { get; private set; }

    public PilotHelped Helped { get; private set; }

    /// <summary>The team's words. Null only after erasure or redaction (<see cref="WordsErasedAtUtc"/> is then set).</summary>
    public string? WhatHappened { get; private set; }

    public string? FollowUp { get; private set; }

    public Guid? FollowUpOwnerUserId { get; private set; }

    public DateOnly? FollowUpDue { get; private set; }

    /// <summary>When erasure or redaction removed the words; null while they are kept.</summary>
    public DateTime? WordsErasedAtUtc { get; private set; }

    public Guid EnteredByUserId { get; private set; }

    public DateTime EnteredAtUtc { get; private set; }

    /// <summary>The event this one corrects, or null for a first entry.</summary>
    public Guid? ReplacesEventId { get; private set; }

    /// <summary>The India day of a UTC time.</summary>
    public static DateOnly IstDay(DateTime utc) => DateOnly.FromDateTime(utc + IstOffset);

    /// <summary>
    /// The first reason <paramref name="draft"/> cannot be recorded, as a stable code, or null when it can. <paramref name="nowUtc"/>
    /// is now; no date or time may be after it (dates are India days).
    /// </summary>
    public static string? Refusal(PilotResearchEventDraft draft, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(draft);
        var todayIst = IstDay(nowUtc);

        if (draft.FarmId == Guid.Empty)
        {
            return FarmRequired;
        }

        if (draft.RecordId == Guid.Empty || draft.PersonUserId == Guid.Empty || draft.FollowUpOwnerUserId == Guid.Empty)
        {
            return IdEmpty;
        }

        if (draft.EventDate > todayIst)
        {
            return EventDateInFuture;
        }

        if (draft.InteractionAtUtc is { } at)
        {
            if (at.Kind != DateTimeKind.Utc)
            {
                return InteractionNotUtc;
            }

            if (at > nowUtc)
            {
                return InteractionInFuture;
            }

            if (IstDay(at) != draft.EventDate)
            {
                return InteractionNotOnEventDate;
            }
        }

        if (draft.Use is { } use)
        {
            if (draft.Kind == PilotEventKind.Demo)
            {
                return DemoIsNotAUse;
            }

            if (use.WorkDay > todayIst)
            {
                return WorkDayInFuture;
            }

            if (use.WorkDay > draft.EventDate)
            {
                return WorkDayAfterEvent;
            }

            if (use.JobsNoted.HasValue != use.JobsFound.HasValue)
            {
                return JobsNeedBoth;
            }

            if (use.JobsNoted < 0 || use.JobsFound < 0)
            {
                return JobsNegative;
            }

            if (use.JobsFound > use.JobsNoted)
            {
                return FoundOverNoted;
            }
        }

        if (draft.PersonUserId is not null && draft.PersonRole is null)
        {
            return PersonNeedsRole;
        }

        if (draft.FollowUpDue < draft.EventDate)
        {
            return FollowUpDueBeforeEvent;
        }

        if (draft.TeamMinutes is < 0 or > MaxTeamMinutes)
        {
            return TeamMinutesOutOfRange;
        }

        var what = draft.WhatHappened?.Trim();
        if (string.IsNullOrEmpty(what))
        {
            return WhatHappenedRequired;
        }

        if (what.Length > MaxWhatHappenedLength)
        {
            return WhatHappenedTooLong;
        }

        if ((draft.FollowUp?.Trim().Length ?? 0) > MaxFollowUpLength)
        {
            return FollowUpTooLong;
        }

        return null;
    }

    /// <summary>Records <paramref name="draft"/> as entered at <paramref name="nowUtc"/>. Throws when <see cref="Refusal"/> refuses it.</summary>
    public static PilotResearchEvent Record(
        Guid id,
        PilotResearchEventDraft draft,
        DateTime nowUtc,
        Guid enteredByUserId,
        Guid? replacesEventId)
    {
        if (Refusal(draft, nowUtc) is { } refusal)
        {
            throw new InvalidOperationException($"This research event cannot be recorded: {refusal}.");
        }

        if (id == Guid.Empty)
        {
            throw new ArgumentException("An event needs an id.", nameof(id));
        }

        if (enteredByUserId == Guid.Empty)
        {
            throw new ArgumentException("An event needs the person who entered it.", nameof(enteredByUserId));
        }

        var followUp = draft.FollowUp?.Trim();
        return new PilotResearchEvent(id)
        {
            FarmId = draft.FarmId,
            EventDate = draft.EventDate,
            InteractionAtUtc = draft.InteractionAtUtc,
            Kind = draft.Kind,
            RecordId = draft.RecordId,
            PersonRole = draft.PersonRole,
            PersonUserId = draft.PersonUserId,
            AboutUse = draft.Use is not null,
            WorkDay = draft.Use?.WorkDay,
            Trigger = draft.Use?.Trigger,
            Assistance = draft.Use?.Assistance,
            Evidence = draft.Evidence,
            JobsNoted = draft.Use?.JobsNoted,
            JobsFound = draft.Use?.JobsFound,
            UsedForDecision = draft.UsedForDecision,
            ReplacedNotebookMemoryOrCalls = draft.ReplacedNotebookMemoryOrCalls,
            Part = draft.Part,
            TeamMinutes = draft.TeamMinutes,
            Reason = draft.Reason,
            Outcome = draft.Outcome,
            Helped = draft.Helped,
            WhatHappened = draft.WhatHappened!.Trim(),
            FollowUp = string.IsNullOrEmpty(followUp) ? null : followUp,
            FollowUpOwnerUserId = draft.FollowUpOwnerUserId,
            FollowUpDue = draft.FollowUpDue,
            EnteredByUserId = enteredByUserId,
            EnteredAtUtc = nowUtc,
            ReplacesEventId = replacesEventId,
        };
    }
}

/// <summary>One closed list's stored and wire words, in a fixed order. Exact spelling only: a guess is never made.</summary>
public sealed class PilotWordList<T> where T : struct, Enum
{
    private readonly (T Value, string Word)[] _pairs;

    internal PilotWordList(params (T Value, string Word)[] pairs)
    {
        var all = Enum.GetValues<T>();
        if (pairs.Length != all.Length || pairs.Select(p => p.Value).Distinct().Count() != all.Length)
        {
            throw new InvalidOperationException($"Every {typeof(T).Name} needs exactly one word.");
        }

        _pairs = pairs;
    }

    public IReadOnlyList<string> Words => _pairs.Select(p => p.Word).ToList();

    public string Word(T value)
    {
        foreach (var (v, w) in _pairs)
        {
            if (EqualityComparer<T>.Default.Equals(v, value))
            {
                return w;
            }
        }

        throw new ArgumentOutOfRangeException(nameof(value), value, $"Unknown {typeof(T).Name}.");
    }

    public bool TryParse(string? word, out T value)
    {
        foreach (var (v, w) in _pairs)
        {
            if (string.Equals(w, word, StringComparison.Ordinal))
            {
                value = v;
                return true;
            }
        }

        value = default;
        return false;
    }

    public T Parse(string word) =>
        TryParse(word, out var value)
            ? value
            : throw new InvalidOperationException($"'{word}' is not a {typeof(T).Name} word.");
}

/// <summary>The words <c>ssf.pilot_research_events</c> stores and the routes send and accept.</summary>
public static class PilotResearchWords
{
    public static PilotWordList<PilotEventKind> Kind { get; } = new(
        (PilotEventKind.Call, "call"),
        (PilotEventKind.Visit, "visit"),
        (PilotEventKind.ReminderFromUs, "reminder_from_us"),
        (PilotEventKind.WatchedUse, "watched_use"),
        (PilotEventKind.FarmerTold, "farmer_told"),
        (PilotEventKind.Demo, "demo"));

    public static PilotWordList<PilotTrigger> Trigger { get; } = new(
        (PilotTrigger.TheyDid, "they_did"),
        (PilotTrigger.AppReminder, "app_reminder"),
        (PilotTrigger.OurReminder, "our_reminder"),
        (PilotTrigger.FamilyOrMukadam, "family_or_mukadam"),
        (PilotTrigger.DontKnow, "dont_know"));

    public static PilotWordList<PilotAssistance> Assistance { get; } = new(
        (PilotAssistance.Alone, "alone"),
        (PilotAssistance.SmallTip, "small_tip"),
        (PilotAssistance.TeamReminded, "team_reminded"),
        (PilotAssistance.StepByStep, "step_by_step"),
        (PilotAssistance.TeamCompleted, "team_completed"),
        (PilotAssistance.Unknown, "unknown"));

    public static PilotWordList<PilotEvidence> Evidence { get; } = new(
        (PilotEvidence.Observed, "observed"),
        (PilotEvidence.FarmerReport, "farmer_report"),
        (PilotEvidence.Inferred, "inferred"));

    public static PilotWordList<PilotPersonRole> PersonRole { get; } = new(
        (PilotPersonRole.Owner, "owner"),
        (PilotPersonRole.Family, "family"),
        (PilotPersonRole.Worker, "worker"),
        (PilotPersonRole.Mukadam, "mukadam"),
        (PilotPersonRole.Other, "other"));

    public static PilotWordList<PilotOutcome> Outcome { get; } = new(
        (PilotOutcome.Solved, "solved"),
        (PilotOutcome.Partly, "partly"),
        (PilotOutcome.NotSolved, "not_solved"),
        (PilotOutcome.ObservationOnly, "observation_only"));

    public static PilotWordList<PilotHelped> Helped { get; } = new(
        (PilotHelped.Yes, "yes"),
        (PilotHelped.NotSeen, "not_seen"));

    public static PilotWordList<PilotEventReason> Reason { get; } = new(
        (PilotEventReason.NotEstablished, "not_established"),
        (PilotEventReason.CouldNotFind, "could_not_find"),
        (PilotEventReason.DidNotUnderstand, "did_not_understand"),
        (PilotEventReason.AppFailed, "app_failed"),
        (PilotEventReason.PhoneOrNetwork, "phone_or_network"),
        (PilotEventReason.NoFarmWork, "no_farm_work"),
        (PilotEventReason.VoiceMisunderstood, "voice_misunderstood"),
        (PilotEventReason.FarmerForgot, "farmer_forgot"),
        (PilotEventReason.FarmerSawNoValue, "farmer_saw_no_value"),
        (PilotEventReason.Other, "other"));

    public static PilotWordList<PilotAppPart> Part { get; } = new(
        (PilotAppPart.VoiceDiary, "voice_diary"),
        (PilotAppPart.Attendance, "attendance"),
        (PilotAppPart.LabourPayment, "labour_payment"),
        (PilotAppPart.Expense, "expense"),
        (PilotAppPart.BillPhoto, "bill_photo"),
        (PilotAppPart.WorkSchedule, "work_schedule"),
        (PilotAppPart.PastDays, "past_days"),
        (PilotAppPart.WorkerInvite, "worker_invite"),
        (PilotAppPart.Approval, "approval"),
        (PilotAppPart.SignIn, "sign_in"),
        (PilotAppPart.None, "none"));
}
