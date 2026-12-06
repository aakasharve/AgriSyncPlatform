// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3, G58; founder D-204; doctrine P1, P4, P7, P8, P11)
using System.Text.Json;

namespace ShramSafal.Domain.Logs;

/// <summary>
/// Is a saved record's place still NOT DECIDED? The phone's own mark and the phone's own rule (mobile-web
/// <c>domain/logs/openPlace.ts</c>), read from the record's stored content: every line of it (labour apart; the reminder mirrors
/// apart) was said as another place than the one picked (<c>placeKind</c> otherPlace / allWord / unclear), he has not answered
/// (<c>placeAnswered</c>), and the record still sits on exactly the plots written beside the line (<c>placeAnchor</c>). His answer,
/// or a move, decides it.
///
/// <para>While it is not decided, the plots of the record are only where it is KEPT. No reader may count it as work, money, water or
/// a reminder of those plots (P4). Who may see or change the record is not touched by this: that stays the record's own plots.</para>
///
/// <para>Labour rows are not part of the content document, so their mark travels beside the buckets, as <c>labourPlace</c> (G58).
/// It is read as the phone reads its labour rows: it never counts AGAINST a record whose every other line is open, and it decides
/// only when the record has no other line. A record without it (older phone, or labour saved at a door that sends no content)
/// reads as it did before. A record saved before the rule carries no anchor and reads as it always did (P11).</para>
/// </summary>
public static class OpenPlace
{
    /// <summary>The key whose presence in a stored document is what makes it worth reading at all.</summary>
    public const string AnchorKey = "placeAnchor";

    /// <summary>The content document's mark for the record's labour (<c>ZLabourPlace</c>).</summary>
    public const string LabourPlaceKey = "labourPlace";

    private const string LabourBucket = "labour";

    private static readonly string[] Buckets =
        ["cropActivities", "irrigation", LabourBucket, "inputs", "machinery", "activityExpenses", "observations", "plannedTasks"];

    /// <summary>The record, judged by <paramref name="documentJson"/> (its current content). Unreadable or no content = decided.</summary>
    public static bool IsOpen(DailyLog log, string? documentJson)
    {
        ArgumentNullException.ThrowIfNull(log);
        if (log.PlotIds.Count == 0 || documentJson is null || !documentJson.Contains(AnchorKey, StringComparison.Ordinal))
        {
            return false;
        }

        try
        {
            using var document = JsonDocument.Parse(documentJson);
            return IsOpen(log, document.RootElement);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    /// <summary>The same over a document already read.</summary>
    public static bool IsOpen(DailyLog log, JsonElement content)
    {
        ArgumentNullException.ThrowIfNull(log);
        if (log.PlotIds.Count == 0 || content.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        var plots = log.PlotIds.OrderBy(id => id).ToList();
        var anyOpen = false;
        foreach (var bucket in Buckets)
        {
            if (!content.TryGetProperty(bucket, out var rows) || rows.ValueKind != JsonValueKind.Array)
            {
                continue;
            }

            foreach (var row in rows.EnumerateArray())
            {
                if (OpenOn(row, plots))
                {
                    anyOpen = true;
                }
                else if (bucket != LabourBucket && !IsMirror(bucket, row))
                {
                    return false; // one line that is not open: the record's place is stated
                }
            }
        }

        // Labour's mark: reached only when no line above states the record's place, so it can add "not decided", never remove it.
        if (content.TryGetProperty(LabourPlaceKey, out var labourPlace) && OpenOn(labourPlace, plots))
        {
            anyOpen = true;
        }

        return anyOpen;
    }

    /// <summary>Is any line, or labour's mark, still open on the plots the record is on - also when other lines state its place?</summary>
    public static bool AnyWaiting(DailyLog log, string? documentJson)
    {
        ArgumentNullException.ThrowIfNull(log);
        if (log.PlotIds.Count == 0 || documentJson is null || !documentJson.Contains(AnchorKey, StringComparison.Ordinal))
        {
            return false;
        }

        try
        {
            using var document = JsonDocument.Parse(documentJson);
            return Waiting(log, document.RootElement).Any();
        }
        catch (JsonException)
        {
            return false;
        }
    }

    /// <summary>
    /// register G59 (D-204; P3, P4) - did the change from <paramref name="beforeJson"/> to <paramref name="afterJson"/> ANSWER
    /// "which plot"? Only when every line (and labour's mark) that was open before is still there under its own id and now says
    /// it is answered (<c>placeAnswered</c>), and the record no longer reads open. A line removed or replaced, or one added
    /// without a mark, can change how the record reads but answers nothing; a mark an edit leaves as it was is not an answer.
    /// </summary>
    public static bool WasAnswered(DailyLog log, string beforeJson, string afterJson)
    {
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(beforeJson);
        ArgumentNullException.ThrowIfNull(afterJson);
        if (log.PlotIds.Count == 0 || !beforeJson.Contains(AnchorKey, StringComparison.Ordinal))
        {
            return false;
        }

        try
        {
            using var before = JsonDocument.Parse(beforeJson);
            using var after = JsonDocument.Parse(afterJson);
            if (after.RootElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            var waited = Waiting(log, before.RootElement).ToList();
            return waited.Count > 0
                && waited.All(open => AnsweredIn(after.RootElement, open))
                && !IsOpen(log, after.RootElement);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    /// <summary>Is the line (or labour's mark) that waited still there under its own id, and answered?</summary>
    private static bool AnsweredIn(JsonElement after, (string Bucket, string? Id) open) =>
        open.Bucket == LabourPlaceKey
            ? after.ValueKind == JsonValueKind.Object && after.TryGetProperty(LabourPlaceKey, out var mark) && Answered(mark)
            : open.Id is not null && Rows(after, open.Bucket).Any(row => Text(row, "id") == open.Id && Answered(row));

    /// <summary>Each line, and labour's mark (its bucket is <see cref="LabourPlaceKey"/>), open on the record's plots.</summary>
    private static IEnumerable<(string Bucket, string? Id)> Waiting(DailyLog log, JsonElement content)
    {
        if (content.ValueKind != JsonValueKind.Object)
        {
            yield break;
        }

        var plots = log.PlotIds.OrderBy(id => id).ToList();
        foreach (var bucket in Buckets)
        {
            foreach (var row in Rows(content, bucket))
            {
                if (OpenOn(row, plots))
                {
                    yield return (bucket, Text(row, "id"));
                }
            }
        }

        if (content.TryGetProperty(LabourPlaceKey, out var labourPlace) && OpenOn(labourPlace, plots))
        {
            yield return (LabourPlaceKey, null);
        }
    }

    private static IEnumerable<JsonElement> Rows(JsonElement content, string bucket) =>
        content.TryGetProperty(bucket, out var rows) && rows.ValueKind == JsonValueKind.Array
            ? rows.EnumerateArray().Where(row => row.ValueKind == JsonValueKind.Object)
            : [];

    private static bool Answered(JsonElement row) =>
        row.ValueKind == JsonValueKind.Object && row.TryGetProperty("placeAnswered", out var answered)
        && answered.ValueKind == JsonValueKind.True;

    /// <summary>Was this line (or labour's mark) said to be another place than the one picked, and not answered?</summary>
    public static bool SaidElsewhere(JsonElement row) =>
        row.ValueKind == JsonValueKind.Object
        && Text(row, "placeKind") is "otherPlace" or "allWord" or "unclear"
        && !(row.TryGetProperty("placeAnswered", out var answered) && answered.ValueKind == JsonValueKind.True);

    private static bool OpenOn(JsonElement row, IReadOnlyList<Guid> sortedPlots)
    {
        if (!SaidElsewhere(row) || !row.TryGetProperty(AnchorKey, out var anchor) || anchor.ValueKind != JsonValueKind.Array
            || anchor.GetArrayLength() != sortedPlots.Count)
        {
            return false;
        }

        var ids = new List<Guid>(sortedPlots.Count);
        foreach (var value in anchor.EnumerateArray())
        {
            if (value.ValueKind != JsonValueKind.String || !Guid.TryParse(value.GetString(), out var id))
            {
                return false;
            }

            ids.Add(id);
        }

        return ids.OrderBy(id => id).SequenceEqual(sortedPlots);
    }

    /// <summary>The reminder note the phone writes beside every planned task: never a line of its own.</summary>
    private static bool IsMirror(string bucket, JsonElement row)
    {
        if (row.ValueKind != JsonValueKind.Object || SaidElsewhere(row))
        {
            return false;
        }

        if (bucket == "plannedTasks")
        {
            return Text(row, "sourceType") == "observation_derived";
        }

        return bucket == "observations"
            && row.TryGetProperty("tags", out var tags) && tags.ValueKind == JsonValueKind.Array
            && tags.EnumerateArray().Any(t => t.ValueKind == JsonValueKind.String && t.GetString() is "planned_task" or "manual_task");
    }

    private static string? Text(JsonElement row, string key) =>
        row.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}
