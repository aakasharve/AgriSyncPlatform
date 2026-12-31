// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T20)
namespace ShramSafal.Domain.ControlRoom;

/// <summary>
/// One column a source reads, and the migration that made it (the CreateTable, CREATE TABLE or AddColumn that brought it in).
/// The table and the column are checked against the EF model, and the migration's own file is checked to name both.
/// </summary>
public sealed record PilotSourceColumn(string Name, string Migration);

/// <summary>
/// One kind of saved row that proves a farm used a part of the app: the table (schema and name), the columns the rule reads, and
/// the rule in words. A source is a saved row the server already keeps; none is a new table or a new column.
/// </summary>
public sealed record PilotPartSource(string Table, IReadOnlyList<PilotSourceColumn> Columns, string Proves);

/// <summary>
/// The sources of one part of the app (<see cref="Sources"/>), or, when none can be named yet, why it is not measured yet
/// (<see cref="NotMeasuredReason"/>, a stable code). Never both empty. <see cref="NeedsWorkers"/> is true for a part that is only
/// of use on a farm with workers (plan v2 §5, "farms this part fits").
/// </summary>
public sealed record PilotPartSourcing(
    PilotAppPart Part, IReadOnlyList<PilotPartSource> Sources, string? NotMeasuredReason, bool NeedsWorkers = false);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T20, "capture now, table later"). For every part of the app a research event
/// can name (<see cref="PilotAppPart"/>, except <see cref="PilotAppPart.None"/>), the saved rows that prove a farm used it, each
/// confirmed in the repo before it is listed (the table and its columns are in the EF model; the named migration made them). The
/// feature table (P1-5: found, used, used again, helped) is built later from these sources and the research events' own answers
/// (part, helped, used for a decision; T3). Nothing here is read or shown yet: no screen, no new table.
/// <para>A farm's use of a part is a row of its own farm (<c>farm_id</c>); a sign-in is a person's, counted for a farm through the
/// person's seat on it.</para>
/// </summary>
public static class PilotPartSources
{
    // The migrations the columns come from (each one's file names the table and the column).
    private const string AddAuditEvents = "20260222080909_AddAuditEvents";
    private const string InitialSchema = "20260218070000_InitialShramSafalSchema";
    private const string AddProvenanceColumns = "20260514000000_AddProvenanceColumns";
    private const string AddDailyLogContents = "20261030102448_AddDailyLogContents";
    private const string AddAttendanceMarks = "20260831180408_AddAttendanceMarks";
    private const string AddCostCategoriesLookup = "20260515130000_AddCostCategoriesLookup";
    private const string AddCostEntryDirection = "20260815081057_AddCostEntryDirectionAndLineDetail";
    private const string AddAttachmentsPhase2 = "20260222083740_AddAttachmentsPhase2";
    private const string AddDocumentExtractionSession = "20260306075409_AddDocumentExtractionSession";
    private const string AddScheduleAndMigrationDomain = "20260419072119_AddScheduleAndMigrationDomain";
    private const string AddOwnScheduleItems = "20261123040137_AddOwnScheduleItems";
    private const string AddScheduleFeed = "20261123071136_AddScheduleFeed";
    private const string AddFarmInvitations = "20260418162619_AddFarmInvitations";
    private const string AddPersonalInvitations = "20261106063315_AddPersonalInvitations";
    private const string AddCostEntryApprovals = "20261106221812_AddCostEntryApprovals";

    /// <summary>The User context's first migration (public.refresh_tokens).</summary>
    private const string UserInitial = "20260308072006_Phase2UserInitial";

    private static PilotSourceColumn C(string name, string migration) => new(name, migration);

    private static readonly PilotPartSource DailyLogsFromVoice = new(
        "ssf.daily_logs",
        [C("farm_id", AddAuditEvents), C("created_at_utc", AddAuditEvents), C("source", AddProvenanceColumns)],
        "A record saved from what was said: provenance source 'voice' (Source.Voice).");

    private static readonly PilotPartSource AttendanceMarks = new(
        "ssf.attendance_marks",
        [C("farm_id", AddAttendanceMarks), C("work_date", AddAttendanceMarks), C("recorded_at_utc", AddAttendanceMarks)],
        "A worker's day marked present or absent for the farm.");

    private static readonly PilotPartSource DailyLogsAtTheAttendanceDoor = new(
        "ssf.daily_logs",
        [C("farm_id", AddAuditEvents), C("created_at_utc", AddAuditEvents), C("capture_scope", AddDailyLogContents)],
        "A record saved at the attendance door: capture scope 'labour' (DailyLog.CaptureScopeLabour).");

    private static readonly PilotPartSource LabourMoney = new(
        "ssf.cost_entries",
        [C("farm_id", InitialSchema), C("created_at_utc", InitialSchema), C("category_id", AddCostCategoriesLookup)],
        "Money paid to workers: category 'labour_payout' (a job card paid out) or 'labour_misc' (a day's wages).");

    private static readonly PilotPartSource ExpenseMoney = new(
        "ssf.cost_entries",
        [
            C("farm_id", InitialSchema), C("created_at_utc", InitialSchema), C("category_id", AddCostCategoriesLookup),
            C("direction", AddCostEntryDirection),
        ],
        "Money the farm spent: any entry not of a labour category ('labour_payout', 'labour_misc') whose direction is not 'Income'.");

    private static readonly PilotPartSource BillAttachments = new(
        "ssf.attachments",
        [C("farm_id", AddAttachmentsPhase2), C("created_at_utc", AddAttachmentsPhase2), C("linked_entity_type", AddAttachmentsPhase2)],
        "A photo kept with the farm's money: linked entity type 'Bill' or 'CostEntry'.");

    private static readonly PilotPartSource BillReadings = new(
        "ssf.document_extraction_sessions",
        [
            C("farm_id", AddDocumentExtractionSession), C("created_at_utc", AddDocumentExtractionSession),
            C("document_type", AddDocumentExtractionSession),
        ],
        "A bill photo read for the farm: document type 'Receipt'.");

    private static readonly PilotPartSource ScheduleTaken = new(
        "ssf.schedule_subscriptions",
        [C("farm_id", AddScheduleAndMigrationDomain), C("adopted_at_utc", AddScheduleAndMigrationDomain)],
        "A crop schedule taken for one of the farm's plots.");

    private static readonly PilotPartSource OwnScheduleItems = new(
        "ssf.own_schedule_items",
        [C("farm_id", AddOwnScheduleItems), C("created_at_utc", AddOwnScheduleItems)],
        "A step the farm wrote into its own schedule.");

    private static readonly PilotPartSource ScheduleTaskAnswers = new(
        "ssf.schedule_task_events",
        [C("farm_id", AddScheduleFeed), C("recorded_at_utc", AddScheduleFeed)],
        "A schedule step answered (done, not needed, and so on) for one of the farm's plots.");

    private static readonly PilotPartSource EarlierDayRecords = new(
        "ssf.daily_logs",
        [C("farm_id", AddAuditEvents), C("log_date", AddAuditEvents), C("created_at_utc", AddAuditEvents)],
        "A record of an earlier day: its work day is before the India day it was saved on.");

    private static readonly PilotPartSource PersonalInvitations = new(
        "ssf.farm_personal_invitations",
        [C("farm_id", AddPersonalInvitations), C("created_at_utc", AddPersonalInvitations)],
        "A personal invitation the farm made for one person.");

    private static readonly PilotPartSource JoinInvitations = new(
        "ssf.farm_invitations",
        [C("farm_id", AddFarmInvitations), C("created_at_utc", AddFarmInvitations)],
        "The farm's join invitation (the code others join with).");

    private static readonly PilotPartSource RecordApprovals = new(
        "ssf.verification_events",
        [C("daily_log_id", InitialSchema), C("status", InitialSchema), C("reason", InitialSchema), C("occurred_at_utc", InitialSchema)],
        "A record of the farm approved by a person: status 'Verified', not a mark the server writes by itself (its reason); the farm "
        + "is the record's own (ssf.daily_logs.farm_id).");

    private static readonly PilotPartSource BillApprovals = new(
        "ssf.cost_entry_approvals",
        [C("farm_id", AddCostEntryApprovals), C("approved_at_utc", AddCostEntryApprovals)],
        "A bill of the farm approved.");

    private static readonly PilotPartSource Sessions = new(
        "public.refresh_tokens",
        [C("user_id", UserInitial), C("created_at_utc", UserInitial)],
        "A sign-in: one row per session (the AdminOps device count reads it the same way).");

    /// <summary>Every part of the app except <see cref="PilotAppPart.None"/>, each with its sources or its reason, in part order.</summary>
    public static IReadOnlyList<PilotPartSourcing> All { get; } =
    [
        new(PilotAppPart.VoiceDiary, [DailyLogsFromVoice], null),
        new(PilotAppPart.Attendance, [AttendanceMarks, DailyLogsAtTheAttendanceDoor], null, NeedsWorkers: true),
        new(PilotAppPart.LabourPayment, [LabourMoney], null, NeedsWorkers: true),
        new(PilotAppPart.Expense, [ExpenseMoney], null),
        new(PilotAppPart.BillPhoto, [BillAttachments, BillReadings], null),
        new(PilotAppPart.WorkSchedule, [ScheduleTaken, OwnScheduleItems, ScheduleTaskAnswers], null),
        new(PilotAppPart.PastDays, [EarlierDayRecords], null),
        new(PilotAppPart.WorkerInvite, [PersonalInvitations, JoinInvitations], null, NeedsWorkers: true),
        new(PilotAppPart.Approval, [RecordApprovals, BillApprovals], null),
        new(PilotAppPart.SignIn, [Sessions], null),
    ];

    /// <summary>The sources of <paramref name="part"/>; null for <see cref="PilotAppPart.None"/> (an event about no part proves no use).</summary>
    public static PilotPartSourcing? For(PilotAppPart part) => All.FirstOrDefault(s => s.Part == part);

    /// <summary>
    /// Whether <paramref name="part"/> fits a pilot farm with <paramref name="workerCount"/> workers (plan v2 §5, the bottom of
    /// "used it"): a part that needs workers (attendance, labour payment, worker invite) fits only a farm with at least one worker;
    /// every other part fits every pilot farm; <see cref="PilotAppPart.None"/> fits no farm. A pure rule: nothing is read here.
    /// </summary>
    public static bool FitsFarm(PilotAppPart part, int workerCount)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(workerCount);
        return For(part) is { } sourcing && (!sourcing.NeedsWorkers || workerCount > 0);
    }
}
