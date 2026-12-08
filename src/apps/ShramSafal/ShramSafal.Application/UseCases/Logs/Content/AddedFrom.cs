using System.Text.Json;
using System.Text.Json.Nodes;

namespace ShramSafal.Application.UseCases.Logs.Content;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) - the server's reading of the content
/// document's <c>addedFrom</c> mark: this record was ADDED LATER, and from what - Sathi's question (<c>question</c>), the question about a
/// part that was not told (<c>part</c>, which one), or "tell more" (<c>more</c>). So what he first told and what was added after being
/// asked can be told apart on every phone (P8).
///
/// <para>Beside the buckets, like the labour place mark: it is never a work row, a task line or a score, and it holds no words and no money,
/// so no reader's cut removes it. The phone builds it from the button that opened the mic, so the shape is strict.</para>
/// </summary>
internal static class AddedFrom
{
    private const string Refused = "content addedFrom must be an object with kind question, part or more, and a part name only for kind part.";

    /// <summary>The phone's <c>PartKey</c>, word for word.</summary>
    private static readonly HashSet<string> Parts = new(StringComparer.Ordinal)
    {
        "crop", "labour", "irrigation", "inputs", "expense", "machinery", "observation", "planned",
    };

    internal static string? Problem(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object)
        {
            return Refused;
        }

        string? kind = null;
        string? part = null;
        foreach (var property in value.EnumerateObject())
        {
            if (property.Value.ValueKind != JsonValueKind.String)
            {
                return Refused;
            }

            switch (property.Name)
            {
                case "kind":
                    kind = property.Value.GetString();
                    break;
                case "part":
                    part = property.Value.GetString();
                    break;
                default:
                    return Refused;
            }
        }

        return kind switch
        {
            "part" => part is not null && Parts.Contains(part) ? null : Refused,
            "question" or "more" => part is null ? null : Refused,
            _ => Refused,
        };
    }

    /// <summary>
    /// How a record came to exist does not change when its lines are corrected (P3): the stored mark stays, whether the revision
    /// leaves it out (a phone that does not know the key) or says something else. Returns <paramref name="incomingJson"/> itself
    /// when there is nothing to carry.
    /// </summary>
    internal static string CarryForward(string currentJson, string incomingJson, JsonSerializerOptions write)
    {
        const string Key = LogContentDocument.AddedFromKey;
        if (!currentJson.Contains(Key, StringComparison.Ordinal)
            || JsonNode.Parse(currentJson) is not JsonObject current
            || current[Key] is not JsonObject held
            || JsonNode.Parse(incomingJson) is not JsonObject incoming
            || JsonNode.DeepEquals(incoming[Key], held))
        {
            return incomingJson;
        }

        incoming[Key] = held.DeepClone();
        return incoming.ToJsonString(write);
    }
}
