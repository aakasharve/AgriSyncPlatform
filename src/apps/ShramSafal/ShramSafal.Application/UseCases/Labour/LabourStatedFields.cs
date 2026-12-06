using System.Text.Json;

namespace ShramSafal.Application.UseCases.Labour;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S6, audit 29 Nov findings D6 and D7) — the five optional facts a labour row on
/// <c>create_daily_log</c> may carry beside its counts, which the first sync used to lose: his own phrase (<see cref="SourceText"/>), the mark the
/// server's check put on the row (<see cref="ProvenanceVerified"/>), the gender word (<see cref="Gender"/>), and the rate beside what it is charged per
/// (<see cref="Rate"/>, <see cref="RateBasis"/>). A rate per acre stays a rate per acre: it never rides in <c>wagePerPerson</c>.
///
/// <para><b>Read RAW from the wire, like the content document.</b> <c>labour[]</c> is deserialised into the generated <c>LabourItem</c> record, which
/// is regenerated from the zod schema in <c>sync-contract</c> and so cannot name these keys until that contract ships. The release gate is "server
/// first" (an older server refuses nothing here — it ignores unknown nested keys — but a newer phone must find them kept), so the server reads the five
/// keys itself and hands them to the write path beside the typed item, matched by the row's client-minted <c>labourAssignmentId</c>. When the generated
/// record gains the members the read below stays correct; it just never needs to change.</para>
///
/// <para><b>Loud on a malformed value, tolerant on an unknown word.</b> A value of the wrong KIND (a number for <c>sourceText</c>, the string
/// <c>"false"</c> for <c>provenanceVerified</c>, a string for <c>rate</c>) is refused whole by <see cref="Problem"/>: silently ignoring it would turn an
/// "unverified" mark into "no mark" and a rate into nothing — a record changing meaning without a trace (P3). A string that is only a word the server
/// does not know (<c>gender</c>, <c>rateBasis</c>) is kept instead (a gender it does not know as "not stated"; a rateBasis it does not know as "other", never a per-person wage), exactly like <c>contractUnit</c> and <c>shift</c>: an optional field
/// never refuses a record over a vocabulary it could not read (P9). <c>null</c> always means "not stated".</para>
/// </summary>
/// <param name="SourceText">His phrase, verbatim. Words: personal data (erased, and shown only to a reader who may hear his words).</param>
/// <param name="ProvenanceVerified"><c>true</c>/<c>false</c> = the server's check of the phrase against his words; <c>null</c> = no check was made.</param>
/// <param name="Gender">The raw word; <see cref="ShramSafal.Domain.Farms.LabourGender.Normalize"/> decides what is kept.</param>
/// <param name="Rate">The rate as stated; never multiplied into a total (NO-MULTIPLY).</param>
/// <param name="RateBasis">The raw word; <see cref="ShramSafal.Domain.Farms.LabourRateBasis.Normalize"/> decides what is kept.</param>
public sealed record LabourStatedFields(
    string? SourceText,
    bool? ProvenanceVerified,
    string? Gender,
    decimal? Rate,
    string? RateBasis)
{
    /// <summary>True when the row states none of the five (the shape every phone before this change sends).</summary>
    public bool IsEmpty => SourceText is null && ProvenanceVerified is null && Gender is null && Rate is null && RateBasis is null;

    /// <summary>
    /// The stated facts of every labour row of a <c>create_daily_log</c> payload, keyed by the row's <c>labourAssignmentId</c>. A row that states none
    /// of them has no entry; a payload with no <c>labour</c> array returns an empty map. Property names are matched case-insensitively, as the
    /// deserialiser matches them, so a check casing can steer around is not a boundary. Call <see cref="Problem"/> first: this reader assumes a payload
    /// that passed it and ignores a value of the wrong kind rather than throw.
    /// </summary>
    public static IReadOnlyDictionary<Guid, LabourStatedFields> ReadAll(JsonElement payload)
    {
        var read = new Dictionary<Guid, LabourStatedFields>();
        foreach (var item in LabourItems(payload))
        {
            if (Find(item, "labourAssignmentId") is not { ValueKind: JsonValueKind.String } idValue
                || !Guid.TryParse(idValue.GetString(), out var id)
                || id == Guid.Empty)
            {
                continue;
            }

            var stated = new LabourStatedFields(
                Find(item, "sourceText") is { ValueKind: JsonValueKind.String } text ? text.GetString() : null,
                Find(item, "provenanceVerified") is { ValueKind: JsonValueKind.True or JsonValueKind.False } mark ? mark.GetBoolean() : null,
                Find(item, "gender") is { ValueKind: JsonValueKind.String } gender ? gender.GetString() : null,
                Find(item, "rate") is { ValueKind: JsonValueKind.Number } rate && rate.TryGetDecimal(out var amount) ? amount : null,
                Find(item, "rateBasis") is { ValueKind: JsonValueKind.String } basis ? basis.GetString() : null);
            if (!stated.IsEmpty)
            {
                read[id] = stated;
            }
        }

        return read;
    }

    /// <summary>
    /// The boundary check, at the same place and in the same posture as the worker-names check: returns <c>null</c> when every labour row is
    /// acceptable, otherwise the sentence the farmer's phone is told (and which a test pins word for word). Absent and <c>null</c> are always fine.
    /// </summary>
    public static string? Problem(JsonElement payload)
    {
        foreach (var item in LabourItems(payload))
        {
            if (Find(item, "sourceText") is { } text && text.ValueKind != JsonValueKind.Null
                && (text.ValueKind != JsonValueKind.String || text.GetString()!.Length > LabourAssignmentFactory.MaxSourceTextLength))
            {
                return $"create_daily_log labour[].sourceText must be a string of at most {LabourAssignmentFactory.MaxSourceTextLength} characters.";
            }

            if (Find(item, "provenanceVerified") is { } mark
                && mark.ValueKind is not (JsonValueKind.True or JsonValueKind.False or JsonValueKind.Null))
            {
                return "create_daily_log labour[].provenanceVerified must be a boolean.";
            }

            if (Find(item, "gender") is { } gender && gender.ValueKind is not (JsonValueKind.String or JsonValueKind.Null))
            {
                return "create_daily_log labour[].gender must be a string.";
            }

            if (Find(item, "rate") is { } rate
                && (rate.ValueKind is not (JsonValueKind.Number or JsonValueKind.Null)
                    || (rate.ValueKind == JsonValueKind.Number && !rate.TryGetDecimal(out _))))
            {
                return "create_daily_log labour[].rate must be a number.";
            }

            if (Find(item, "rateBasis") is { } basis && basis.ValueKind is not (JsonValueKind.String or JsonValueKind.Null))
            {
                return "create_daily_log labour[].rateBasis must be a string.";
            }
        }

        return null;
    }

    private static IEnumerable<JsonElement> LabourItems(JsonElement payload)
    {
        if (payload.ValueKind != JsonValueKind.Object)
        {
            yield break;
        }

        foreach (var labour in payload.EnumerateObject())
        {
            if (!string.Equals(labour.Name, "labour", StringComparison.OrdinalIgnoreCase) || labour.Value.ValueKind != JsonValueKind.Array)
            {
                continue;
            }

            foreach (var item in labour.Value.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.Object)
                {
                    yield return item;
                }
            }
        }
    }

    private static JsonElement? Find(JsonElement item, string name)
    {
        foreach (var field in item.EnumerateObject())
        {
            if (string.Equals(field.Name, name, StringComparison.OrdinalIgnoreCase))
            {
                return field.Value;
            }
        }

        return null;
    }
}
