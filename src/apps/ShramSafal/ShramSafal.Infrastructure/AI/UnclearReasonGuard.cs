using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A1a-fix-2, merge-gate ruling) - every unclear item leaves the server with a
/// <c>reason</c> the phone accepts. The phone reads it through a CLOSED z.enum (<c>UnclearReasonSchema</c>,
/// <c>src/clients/mobile-web/src/domain/ai/contracts/AgriLogResponseSchema.ts</c>); any other value sends the whole voice note down the
/// phone's looser "schema drift" path. The model writes its own words there: the 10:08 note came back with
/// <c>"ambiguous_quantity_or_unit"</c>.
///
/// <para>An item whose <c>reason</c> is not in <see cref="PhoneAccepts"/> gets <c>reason: "unknown"</c>, and the model's original value is
/// moved to <c>reasonSaid</c> (the item is <c>.passthrough()</c> on the phone, so the extra key is kept). Only the reason changes: every
/// other key stays as written. An item with a phone value, or with no reason, is untouched. Exact match: the phone's list is exact.</para>
/// </summary>
internal static class UnclearReasonGuard
{
    /// <summary>The model's original reason, when it was not a phone value.</summary>
    internal const string SaidKey = "reasonSaid";

    /// <summary>The value an unknown reason becomes.</summary>
    internal const string Unknown = "unknown";

    /// <summary>
    /// The phone's <c>UnclearReasonSchema</c> values, exactly. Pinned both ways against the phone's file by
    /// <c>The_servers_list_of_accepted_reasons_equals_the_phones_both_ways</c>: a value the phone adds or drops must change here too.
    /// </summary>
    internal static readonly IReadOnlySet<string> PhoneAccepts = new HashSet<string>(StringComparer.Ordinal)
    {
        "ambiguous_verb",
        "unknown_vocabulary",
        "incomplete_sentence",
        "conflicting_markers",
        "no_actionable_content",
        "audio_quality",
        "mixed_languages",
        Unknown,
    };

    public static void Apply(JsonObject root)
    {
        if (root["unclearSegments"] is not JsonArray items)
        {
            return;
        }

        foreach (var item in items.OfType<JsonObject>())
        {
            if (!item.TryGetPropertyValue("reason", out var reason)
                || (reason is JsonValue value && value.TryGetValue<string>(out var text) && PhoneAccepts.Contains(text)))
            {
                continue;
            }

            // In place, so the key keeps its position. A JSON null is no word of the model's (the phone refuses null too): it becomes
            // "unknown" with nothing beside it.
            var said = reason?.DeepClone();
            item["reason"] = Unknown;
            if (said is not null)
            {
                item[SaidKey] = said;
            }
        }
    }
}
