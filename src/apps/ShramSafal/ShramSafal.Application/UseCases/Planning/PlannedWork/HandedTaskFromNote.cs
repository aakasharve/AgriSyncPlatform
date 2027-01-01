// spec: r18-build-plan-2026-12-31 (F9 "the work given to him, marked done from his note"; doctrine P1, P3, P4, P10)
using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;

namespace ShramSafal.Application.UseCases.Planning.PlannedWork;

/// <summary>
/// A note the speaker just saved on his plots, read against the open work given to him (<see cref="HandedTaskMatch"/>):
/// <list type="bullet">
/// <item>exactly one clear match: the task is marked done BY HIM (he is the one who did the work and said so), linked to this note
/// on each of its plots, with one audit row <c>PlannedWorkCompletedFromNote</c> that keeps the note, and what the task stood at
/// before (so the speaker can take it back exactly: <see cref="ReopenPlannedWorkHandler"/>);</item>
/// <item>doubt (several candidates, or words the table does not know): nothing is marked and nothing is written; the answer only
/// names the candidates so the phone may ask him;</item>
/// <item>nothing matched: no answer at all.</item>
/// </list>
/// The caller isolates this step from the saved note (a failure here never touches the note) and saves it: this type stages.
/// </summary>
public sealed class HandedTaskFromNote(
    IShramSafalRepository repository, ScheduleFeed? scheduleFeed = null, ILogger<HandedTaskFromNote>? logger = null)
{
    public const string ClosedStep = "CompletedFromNote";
    public const string UndoneStep = "NoteCloseUndone";
    public const string ClosedAction = "PlannedWork" + ClosedStep;
    public const string UndoneAction = "PlannedWork" + UndoneStep;

    /// <summary>The steps of a task's history that change whether it is done (the last one says how it stands).</summary>
    private static readonly HashSet<string> DoneSteps = new(StringComparer.Ordinal)
    {
        "PlannedWorkCompleted",
        ClosedAction,
        "PlannedWorkReopened",
        UndoneAction,
    };

    /// <summary>
    /// Reads <paramref name="log"/> (saved, with its content <paramref name="contentJson"/>) against the open work given to its
    /// speaker and stages the close of a clear match. Null = nothing to say. Saving is the caller's.
    /// </summary>
    public async Task<HandedTaskAnswerDto?> AnswerAsync(
        DailyLog log, string? contentJson, PlannedWorkCaller caller, DateTime nowUtc, CancellationToken ct = default)
    {
        if (log is null || caller is null || string.IsNullOrWhiteSpace(contentJson) || log.WasCapturedAtLabourDoor)
        {
            return null;
        }

        var speaker = log.OperatorUserId.Value;
        var farmId = (Guid)log.FarmId;
        var plots = log.PlotIds.Concat(log.PlotId is { } single ? [single] : []).Distinct().ToList();
        if (speaker == Guid.Empty || caller.ActorUserId != speaker || plots.Count == 0 || log.Scope == DailyLogScope.Farm)
        {
            return null;
        }

        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(contentJson);
        }
        catch (JsonException ex)
        {
            logger?.LogWarning(ex, "The content of daily log {LogId} could not be read for the work given to its speaker; nothing is marked.", log.Id);
            return null;
        }

        using (document)
        {
            // D-204: a note whose plot is not decided is work on no plot yet.
            if (OpenPlace.IsOpen(log, document.RootElement)
                || !(await PlannedWorkSeats.OfAsync(repository, farmId, speaker, nowUtc, ct)).Active)
            {
                return null;
            }

            var tasks = await repository.GetOpenPlannedWorkGivenToAsync(farmId, speaker, ct);
            var finding = HandedTaskMatch.Find(
                tasks.Where(t => (Guid)t.FarmId == farmId), speaker, log.LogDate, log.Scope, plots, document.RootElement);
            if (finding.Candidates.Count == 0)
            {
                return null;
            }

            if (finding.Clear is not { } task)
            {
                return new HandedTaskAnswerDto(
                    HandedTaskAnswerDto.Ask, finding.Candidates.Select(t => Dto(t, log.LogDate, Waiting(t))).ToList());
            }

            var wasStatus = task.Status;
            var seenBefore = task.SeenAtUtc;
            var acceptedBefore = task.AcceptedAtUtc;
            var waiting = Waiting(task);
            var step = task.Complete(
                speaker,
                waiting,
                waiting.ToDictionary(id => id, _ => (IReadOnlyList<Guid>)[log.Id]),
                [log.Id],
                somethingLeft: false,
                nowUtc);
            if (step != PlannedWorkStep.Applied || task.Status != PlannedWorkStatus.Done)
            {
                return null;
            }

            // A plan from the own schedule done with a record is that work's record: the works that follow it move (the same save).
            if (scheduleFeed is not null && task.OwnItemId is not null)
            {
                await scheduleFeed.RecomputeForPlanAsync(task, "record:completed", caller, nowUtc, ct);
            }

            await AuditAsync(repository, task, ClosedStep, caller, new
            {
                PlannedWorkId = task.Id,
                FarmId = farmId,
                Status = task.Status.ToString(),
                Step = ClosedStep,
                DailyLogId = log.Id,
                WasStatus = wasStatus.ToString(),
                WasSeenAtUtc = seenBefore,
                WasAcceptedAtUtc = acceptedBefore,
            }, ct);
            return new HandedTaskAnswerDto(HandedTaskAnswerDto.Closed, [Dto(task, log.LogDate, waiting)]);
        }
    }

    /// <summary>
    /// The server's mark from a note that <paramref name="actor"/> may take back: the task's LAST done-changing step is a close from
    /// a note, made for him (he is the one it was marked done by). Null otherwise - then only the owner's reopen applies.
    /// </summary>
    public static async Task<NoteClose?> TakeBackableAsync(
        IShramSafalRepository repository, Domain.Planning.PlannedWork work, Guid actor, CancellationToken ct, ILogger? logger = null)
    {
        if (work.Status != PlannedWorkStatus.Done || work.DoneByUserId != actor || actor == Guid.Empty)
        {
            return null;
        }

        var last = (await repository.GetAuditEventsForEntityAsync(work.Id, PlannedWorkDoor.AuditEntityType, ct))
            .Where(a => a.FarmId == (Guid)work.FarmId && DoneSteps.Contains(a.Action))
            .OrderBy(a => a.OccurredAtUtc)
            .LastOrDefault();
        if (last is null || last.Action != ClosedAction || last.ActorUserId.Value != actor)
        {
            return null;
        }

        try
        {
            using var payload = JsonDocument.Parse(last.Payload);
            var root = payload.RootElement;
            return new NoteClose(
                GuidOf(root, "dailyLogId"),
                TimeOf(root, "wasSeenAtUtc"),
                TimeOf(root, "wasAcceptedAtUtc"));
        }
        catch (JsonException ex)
        {
            // A history row that cannot be read proves nothing: only the owner's reopen applies.
            logger?.LogWarning(ex, "The note-close history row of planned work {PlannedWorkId} could not be read; it is not taken back.", work.Id);
            return null;
        }
    }

    /// <summary>Stages a task's audit row with its own payload (no title, no words, no person: P6).</summary>
    internal static Task AuditAsync(
        IShramSafalRepository repository, Domain.Planning.PlannedWork work, string step, PlannedWorkCaller caller, object payload, CancellationToken ct) =>
        repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: PlannedWorkDoor.AuditEntityType,
                entityId: work.Id,
                action: $"PlannedWork{step}",
                actorUserId: caller.ActorUserId,
                actorRole: string.IsNullOrWhiteSpace(caller.ActorRole) ? "unknown" : caller.ActorRole,
                payload: payload,
                farmId: (Guid)work.FarmId,
                clientCommandId: caller.ClientMutationId,
                appVersion: string.IsNullOrWhiteSpace(caller.ClientAppVersion) || caller.ClientAppVersion == "unknown"
                    ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
                    : caller.ClientAppVersion,
                deviceId: caller.AuditDeviceId,
                ipHash: caller.AuditIpHash,
                sourceAiJobId: null),
            ct);

    /// <summary>The task's plots still waiting for the work: the ones this note is the work of.</summary>
    private static List<Guid> Waiting(Domain.Planning.PlannedWork task) =>
        task.LivePlots.Where(p => p.Status == PlannedWorkPlotStatus.Pending).Select(p => p.PlotId).ToList();

    private static HandedTaskDto Dto(Domain.Planning.PlannedWork task, DateOnly noteDay, IReadOnlyList<Guid> plots) =>
        new(
            task.Id,
            task.Title,
            plots,
            task.Source switch
            {
                PlannedWorkSource.Schedule => "schedule",
                PlannedWorkSource.Planning => "planning",
                _ => "note",
            },
            task.PlannedDate!.Value,
            noteDay.DayNumber - task.PlannedDate!.Value.DayNumber,
            task.Status.ToString());

    private static Guid? GuidOf(JsonElement root, string name) =>
        root.ValueKind == JsonValueKind.Object && root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
        && Guid.TryParse(value.GetString(), out var id)
            ? id
            : null;

    private static DateTime? TimeOf(JsonElement root, string name) =>
        root.ValueKind == JsonValueKind.Object && root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
        && DateTime.TryParse(value.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var at)
            ? DateTime.SpecifyKind(at, DateTimeKind.Utc)
            : null;
}

/// <summary>A close from a note the speaker may take back: the note, and the task's seen and accepted stamps before it.</summary>
public sealed record NoteClose(Guid? DailyLogId, DateTime? SeenAtBefore, DateTime? AcceptedAtBefore);
