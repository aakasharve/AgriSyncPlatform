using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ShramSafal.Application.UseCases.Logs.Content;

/// <summary>
/// spec: r18-build-plan-2026-12-31 (D-240) - the server's reading of the content document's <c>savedByItself</c> mark: the phone saved
/// this record BY ITSELF when the net came back, from a voice note he spoke while offline, through the same checked save as a tapped
/// one. <c>spokenAtUtc</c> is when he spoke (the waiting note's own time), so the owner's notice can say it without a guess (P4).
///
/// <para>Beside the buckets, like <see cref="AddedFrom"/>: it is never a work row, a task line or a score, holds no words and no money,
/// and changes no quantity (P7). Strict: exactly <c>{ "spokenAtUtc": "&lt;ISO-8601 UTC, ends in Z&gt;" }</c>. RELEASE GATE: server
/// before phone.</para>
/// </summary>
internal static class SavedByItself
{
    private const string Refused = "content savedByItself must be an object with only spokenAtUtc, an ISO-8601 UTC time ending in Z.";

    internal static string? Problem(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object)
        {
            return Refused;
        }

        string? spokenAt = null;
        foreach (var property in value.EnumerateObject())
        {
            if (property.Name != "spokenAtUtc" || property.Value.ValueKind != JsonValueKind.String || spokenAt is not null)
            {
                return Refused;
            }

            spokenAt = property.Value.GetString();
        }

        return spokenAt is { Length: > 0 and <= LogContentDocument.MaxCapturedAtLength }
               && spokenAt.EndsWith('Z')
               && DateTime.TryParse(spokenAt, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsed)
               && parsed.Kind == DateTimeKind.Utc
            ? null
            : Refused;
    }

    /// <summary>
    /// A revision that leaves the mark out (a phone that does not know the key, or <c>null</c>) keeps the stored one: how the record
    /// came to be saved does not vanish when its lines are corrected (P3). A revision that sends a value keeps its own. Returns
    /// <paramref name="incomingJson"/> itself when there is nothing to carry.
    /// </summary>
    internal static string CarryForward(string currentJson, string incomingJson, JsonSerializerOptions write)
    {
        const string Key = LogContentDocument.SavedByItselfKey;
        if (!currentJson.Contains(Key, StringComparison.Ordinal)
            || JsonNode.Parse(currentJson) is not JsonObject current
            || current[Key] is not JsonObject held
            || JsonNode.Parse(incomingJson) is not JsonObject incoming
            || incoming[Key] is not null)
        {
            return incomingJson;
        }

        incoming[Key] = held.DeepClone();
        return incoming.ToJsonString(write);
    }
}
