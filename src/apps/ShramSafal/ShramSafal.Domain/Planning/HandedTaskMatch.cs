// spec: r18-build-plan-2026-12-31 (F9 "the work given to him, marked done from his note"; doctrine P1, P3, P4)
using System.Text.Json;
using ShramSafal.Domain.Compare;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Domain.Planning;

/// <summary>
/// Which task HANDED to the speaker a note he just saved tells of. A task is a candidate only when every one of these holds:
/// <list type="bullet">
/// <item>it is open, dated and not waiting for its day, and it was given to him by someone else (his own reminder is not "given to
/// him": the phone's own question handles that);</item>
/// <item>it is a task of one or several plots, the note is a note of plots (not the whole farm), and every plot of the task still
/// waiting for the work is a plot of the note;</item>
/// <item>its day is the note's day, or at most <see cref="MaxDaysLate"/> days before it, and it was made on or before the note's
/// day (a note about an earlier day never closes work given later);</item>
/// <item>a line of the note that says the work WAS done (no status, or "completed"; never a line said to be still to do) is the
/// task's work by the one table that decides it (<see cref="AssignedTaskKinds.Covers"/>).</item>
/// </list>
/// The server may mark a task done by itself only when there is exactly ONE candidate, the table knows the task's words (not
/// only "the same words inside the line"), and nothing of it is done yet (so taking it back restores it exactly). Anything
/// else is doubt: nothing is marked, and the candidates are only asked about (P4: never a mark from a guess).
/// </summary>
public static class HandedTaskMatch
{
    /// <summary>
    /// How late a task may be and still be the work a note tells of: its day is the note's day or at most this many days
    /// before it. Tomorrow's task, or one more than this many days late, is never matched.
    /// </summary>
    public const int MaxDaysLate = 3;

    /// <summary>The kinds of line that can show work done (labour, machinery and money never are a task's work).</summary>
    private static readonly string[] DoneKinds = [WorkKinds.CropActivities, WorkKinds.Irrigation, WorkKinds.Inputs];

    /// <summary>The candidates among <paramref name="tasks"/>, the closest day first; <see cref="HandedTaskFinding.Clear"/> when one is certain.</summary>
    public static HandedTaskFinding Find(
        IEnumerable<PlannedWork> tasks,
        Guid speakerUserId,
        DateOnly noteDay,
        DailyLogScope noteScope,
        IReadOnlyCollection<Guid> notePlotIds,
        JsonElement content)
    {
        ArgumentNullException.ThrowIfNull(tasks);
        ArgumentNullException.ThrowIfNull(notePlotIds);
        var candidates = tasks
            .Where(task => IsCandidate(task, speakerUserId, noteDay, noteScope, notePlotIds, content))
            .OrderBy(task => noteDay.DayNumber - task.PlannedDate!.Value.DayNumber)
            .ThenBy(task => task.CreatedAtUtc)
            .ThenBy(task => task.Id)
            .ToList();
        var clear = candidates.Count == 1 && IsCertain(candidates[0]) ? candidates[0] : null;
        return new HandedTaskFinding(clear, candidates);
    }

    /// <summary>True when <paramref name="task"/> may be the work the note tells of (see the type's rules).</summary>
    public static bool IsCandidate(
        PlannedWork task,
        Guid speakerUserId,
        DateOnly noteDay,
        DailyLogScope noteScope,
        IReadOnlyCollection<Guid> notePlotIds,
        JsonElement content)
    {
        if (task is null || notePlotIds is null || speakerUserId == Guid.Empty
            || task.IsClosed || task.IsWaiting || task.IsReminder || task.AssigneeUserId != speakerUserId)
        {
            return false;
        }

        if (task.Scope is not (PlannedWorkScope.Plot or PlannedWorkScope.MultiPlot) || noteScope == DailyLogScope.Farm || notePlotIds.Count == 0)
        {
            return false;
        }

        if (task.PlannedDate is not { } due || due > noteDay || due.DayNumber < noteDay.DayNumber - MaxDaysLate || noteDay < task.RecordedOn)
        {
            return false;
        }

        var waiting = task.LivePlots.Where(p => p.Status == PlannedWorkPlotStatus.Pending).Select(p => p.PlotId).ToList();
        if (waiting.Count == 0 || !waiting.All(notePlotIds.Contains))
        {
            return false;
        }

        return DoneKinds.Any(kind => Lines(content, kind).Any(line => SaysDone(line) && AssignedTaskKinds.Covers(task.Title, kind, line)));
    }

    /// <summary>The table knows the task's words, and nothing of it is done or linked yet.</summary>
    private static bool IsCertain(PlannedWork task) =>
        WorkRecogniser.Recognise(task.Title) is not null
        && task.LinkedDailyLogIds.Count == 0
        && task.LivePlots.All(p => p.Status == PlannedWorkPlotStatus.Pending && p.LinkedDailyLogIds.Count == 0);

    /// <summary>A line that says the work was done: no status, or "completed"; never a line said to be still to do.</summary>
    private static bool SaysDone(JsonElement line)
    {
        if (line.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        if (line.TryGetProperty("plannedOnly", out var planned) && planned.ValueKind == JsonValueKind.True)
        {
            return false;
        }

        if (!line.TryGetProperty("status", out var status) || status.ValueKind == JsonValueKind.Null)
        {
            return true;
        }

        return status.ValueKind == JsonValueKind.String
            && string.Equals(status.GetString()?.Trim(), "completed", StringComparison.OrdinalIgnoreCase);
    }

    private static IEnumerable<JsonElement> Lines(JsonElement document, string bucket) =>
        document.ValueKind == JsonValueKind.Object
        && document.TryGetProperty(bucket, out var lines) && lines.ValueKind == JsonValueKind.Array
            ? lines.EnumerateArray()
            : [];
}

/// <summary>What <see cref="HandedTaskMatch.Find"/> found: the one certain task (or none), and every candidate, closest day first.</summary>
public sealed record HandedTaskFinding(PlannedWork? Clear, IReadOnlyList<PlannedWork> Candidates);
