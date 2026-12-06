using System.Text.Json;

namespace ShramSafal.Application.UseCases.Logs.Content;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S6, audit 29 Nov finding D12) — the server's reading of the content document's
/// <c>unclearSegments</c> list: what Sathi could not understand of what he said, kept with the record so it is still there tomorrow and on the owner's
/// phone, instead of being dropped when the record is saved.
///
/// <para><b>The narrowest place for it.</b> The content root is strict and its buckets are WORK (each item becomes a task line and may become a typed
/// ledger row), so an unclear part cannot ride in a bucket without being counted as work. It is a list BESIDE the buckets, exactly like the labour
/// place mark: stored with the document in the same save (P1), handed back by the pull, never turned into a task line, a ledger row or a score.
/// Nothing else of the AI answer is kept by this change: <c>questionsForUser</c> and <c>summary</c> are Sathi's own wording, not his, and are left
/// to a product decision (see the register S6 report).</para>
///
/// <para><b>Shape — the phone builds it field by field, so it is strict:</b> an array of at most <see cref="LogContentDocument.MaxUnclearSegments"/>
/// objects, each with a string <c>id</c> of 1 to <see cref="LogContentDocument.MaxItemIdLength"/> characters (unique in the list, the same rule as a
/// bucket's items, so a later version names the SAME part), optionally <c>rawText</c> (<b>his words</b>, at most
/// <see cref="LogContentDocument.MaxUnclearRawTextLength"/> characters) and <c>reason</c> (a short code, at most
/// <see cref="LogContentDocument.MaxUnclearReasonLength"/>), and no other key. <c>rawText</c> is already a <see cref="LogContentDocument.WordKeys"/>
/// entry, so erasure, the words gate and the spoken-ID mask cover it wherever it sits, with no new key. An unknown <c>reason</c> VALUE is kept (a code
/// is not a vocabulary the server polices); only its length is.</para>
/// </summary>
internal static class UnclearSegments
{
    /// <summary>The sentence the phone is told when the list is refused (pinned word for word by a test).</summary>
    internal const string Refused =
        "content unclearSegments must be a list of at most 50 items, each an object with a string id and only the optional keys rawText and reason.";

    /// <summary><c>null</c> when <paramref name="value"/> is an acceptable list, otherwise the reason it is refused whole (never trimmed).</summary>
    internal static string? Problem(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() > LogContentDocument.MaxUnclearSegments)
        {
            return Refused;
        }

        var seenIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in value.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object)
            {
                return Refused;
            }

            var sawId = false;
            foreach (var property in item.EnumerateObject())
            {
                var field = property.Value;
                switch (property.Name)
                {
                    case "id":
                        if (field.ValueKind != JsonValueKind.String
                            || field.GetString() is not { Length: >= 1 and <= LogContentDocument.MaxItemIdLength } id)
                        {
                            return Refused;
                        }

                        if (!seenIds.Add(id))
                        {
                            return "content unclearSegments holds two items with the same id.";
                        }

                        sawId = true;
                        break;
                    case "rawText":
                        if (field.ValueKind != JsonValueKind.String || field.GetString()!.Length > LogContentDocument.MaxUnclearRawTextLength)
                        {
                            return $"content unclearSegments rawText must be a string of at most {LogContentDocument.MaxUnclearRawTextLength} characters.";
                        }

                        break;
                    case "reason":
                        if (field.ValueKind != JsonValueKind.String || field.GetString()!.Length > LogContentDocument.MaxUnclearReasonLength)
                        {
                            return $"content unclearSegments reason must be a string of at most {LogContentDocument.MaxUnclearReasonLength} characters.";
                        }

                        break;
                    default:
                        return Refused;
                }
            }

            if (!sawId)
            {
                return Refused;
            }
        }

        return null;
    }
}
