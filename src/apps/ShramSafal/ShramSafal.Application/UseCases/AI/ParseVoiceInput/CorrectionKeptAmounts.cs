// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.5; review round 1, finding M4)
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ShramSafal.Application.UseCases.AI.ParseVoiceInput;

/// <summary>
/// A "बदला" parse changes ONE saved entry by a few spoken words ("सुतळी नाही, दोरी"). The answer repeats the whole entry, so the
/// amounts he saved before come back in it although today's words do not say them. The said-amount guard at the AI edge
/// (<c>SaidAmountGuard</c>) cannot know that: it sees a number that is not in the transcript, removes it and names the key in
/// the row's <c>unsaidRemoved</c> list. On a correction that would erase a real, earlier-said amount.
///
/// <para>This puts back exactly what was taken: for a row of the answer that carries <c>unsaidRemoved</c>, each named key the
/// row no longer has is restored from the SAME row of the entry he is changing, and the name leaves the list. "The same row" is
/// found by what the row IS, never by its place in the list (review round 2, N8; the answer may list the rows in another
/// order): the same <c>id</c>, else the same words (<c>sourceText</c>), else the same name (product, reason, title, machine
/// type) when exactly one entry row has it, else the only row of that part on both sides. A row that cannot be paired is left
/// as the guard left it. A key the entry never had stays removed (the model made it up now, it was never his). Nothing else
/// on the row is touched; a row with no counterpart in the entry is left as the guard left it.</para>
/// </summary>
internal static class CorrectionKeptAmounts
{
    /// <summary>The list <c>SaidAmountGuard</c> writes on a row (the name is the wire contract between the two layers).</summary>
    public const string RemovedKey = "unsaidRemoved";

    public static string Restore(string answerJson, JsonElement entry)
    {
        if (string.IsNullOrWhiteSpace(answerJson) || entry.ValueKind != JsonValueKind.Object
            || !answerJson.Contains(RemovedKey, StringComparison.Ordinal))
        {
            return answerJson;
        }

        JsonObject root;
        try
        {
            if (JsonNode.Parse(answerJson) is not JsonObject parsed)
            {
                return answerJson;
            }

            root = parsed;
        }
        catch (JsonException ex)
        {
            // Not JSON: nothing to restore. Leave a trace (no silent swallow).
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent(
                "ParseVoice.CorrectionKeptAmounts.MalformedJson",
                tags: new System.Diagnostics.ActivityTagsCollection { ["exception.message"] = ex.Message }));
            return answerJson;
        }

        foreach (var bucket in entry.EnumerateObject())
        {
            if (bucket.Value.ValueKind != JsonValueKind.Array || root[bucket.Name] is not JsonArray rows)
            {
                continue;
            }

            var before = bucket.Value.EnumerateArray().Where(e => e.ValueKind == JsonValueKind.Object).ToList();
            var answerRows = rows.OfType<JsonObject>().ToList();
            foreach (var row in answerRows)
            {
                if (row[RemovedKey] is not JsonArray removed || SameRow(row, before, answerRows.Count) is not { } saved)
                {
                    continue;
                }

                for (var k = removed.Count - 1; k >= 0; k--)
                {
                    var key = removed[k] is JsonValue name && name.TryGetValue<string>(out var text) ? text : null;
                    if (key is null)
                    {
                        continue;
                    }

                    if (row[key] is not null)
                    {
                        // Already back on the row (the correction guard keeps what he did not change): the note is stale.
                        removed.RemoveAt(k);
                        continue;
                    }

                    if (!saved.TryGetProperty(key, out var kept) || kept.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
                    {
                        continue;
                    }

                    row[key] = JsonNode.Parse(kept.GetRawText());
                    removed.RemoveAt(k);
                }

                if (removed.Count == 0)
                {
                    row.Remove(RemovedKey);
                }
            }
        }

        return root.ToJsonString();
    }

    private static readonly string[] NameKeys = ["productName", "rawProductName", "reason", "title", "type"];

    /// <summary>The entry row this answer row is, or null when that cannot be told.</summary>
    private static JsonElement? SameRow(JsonObject row, List<JsonElement> before, int answerRows)
    {
        foreach (var key in new[] { "id", "sourceText" })
        {
            if (TextOf(row[key]) is { Length: > 0 } mine)
            {
                var same = before.Where(e => e.TryGetProperty(key, out var theirs) && theirs.ValueKind == JsonValueKind.String && theirs.GetString() == mine).ToList();
                if (same.Count == 1)
                {
                    return same[0];
                }
            }
        }

        foreach (var key in NameKeys)
        {
            if (TextOf(row[key]) is { Length: > 0 } mine)
            {
                var same = before.Where(e => e.TryGetProperty(key, out var theirs) && theirs.ValueKind == JsonValueKind.String
                                             && string.Equals(theirs.GetString()?.Trim(), mine, StringComparison.OrdinalIgnoreCase)).ToList();
                if (same.Count == 1)
                {
                    return same[0];
                }
            }
        }

        return before.Count == 1 && answerRows == 1 ? before[0] : null;
    }

    private static string? TextOf(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : null;
}
