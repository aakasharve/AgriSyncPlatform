using System.Text.Json;

namespace ShramSafal.Application.UseCases.Logs.Content;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 2, review M1) — which <c>observations</c> rows of a stored
/// content document are NOTES HE MADE, as opposed to rows the phone wrote into that bucket by itself.
///
/// <para>The phone mirrors every planned task as a note of type <c>reminder</c> (so the reminder shows on the record), and gives a
/// note with no words the literal text <c>No text</c> (<c>log-partition-builders.ts</c>). Neither is something he noticed: a
/// reminder is future work (it has its own home, <c>SpokenReminders</c>), and "No text" is a placeholder, not his words (P4). So
/// neither becomes a typed note row, and neither earns the day anything. The rows stay in the document exactly as sent.</para>
/// </summary>
public static class ContentNotes
{
    /// <summary>The phone's placeholder for a note with no words.</summary>
    public const string NoWordsPlaceholder = "No text";

    /// <summary>Is this <c>observations</c> row a note he made (it has words of his, and is not a mirrored reminder)?</summary>
    public static bool IsHisNote(JsonElement item)
    {
        if (item.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        if (item.TryGetProperty("noteType", out var noteType)
            && noteType.ValueKind == JsonValueKind.String
            && string.Equals(noteType.GetString()?.Trim(), "reminder", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        return TextOf(item) is { } text && !string.Equals(text, NoWordsPlaceholder, StringComparison.Ordinal);
    }

    /// <summary>The note's own text (<c>textRaw</c>), trimmed; null when it has none.</summary>
    public static string? TextOf(JsonElement item) =>
        item.ValueKind == JsonValueKind.Object
        && item.TryGetProperty("textRaw", out var raw)
        && raw.ValueKind == JsonValueKind.String
        && raw.GetString()!.Trim() is { Length: > 0 } text
            ? text
            : null;
}
