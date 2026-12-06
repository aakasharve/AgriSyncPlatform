namespace ShramSafal.Domain.Farms;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S6, audit 29 Nov finding D7) — what a labour <c>rate</c> is charged PER, exactly as the
/// farmer's sentence says it: per person per day, per vine, per row, per acre, or one lump sum. The five values are the phone's own words for it
/// (<c>LabourEvent.rateBasis</c>, the AI answer's <c>rateBasis</c>), so the wire, the stored column and the read-back all carry the SAME string and no
/// mapping layer can drift (doctrine P8: a value that may be stated or assumed travels with which one it is).
///
/// <para><b>Why it exists.</b> A rate per acre used to be sent as <c>wagePerPerson</c>, and came back as "₹N each". A rate and its basis are two facts of
/// one statement; folding the rate into the per-person wage threw the basis away and made a per-acre price look like a day wage. A rate is therefore
/// stored beside its basis (<c>LabourAssignment.Rate</c> / <c>RateBasis</c>) and only a rate said <i>per person per day</i> is also a per-person wage.</para>
///
/// <para><b>Tolerant, never throwing.</b> <see cref="Normalize"/> accepts the value in any case, with spaces, hyphens or none (<c>PerAcre</c>,
/// <c>per acre</c>, <c>PER_ACRE</c>). A basis that was <i>stated</i> but is not one of the five ("daily", "per hectare") is stored as
/// <see cref="Other"/>: an optional word never refuses a record (P9), and it is never guessed into one of the five (P4) - but it is not lost as
/// "nothing said" either, because a blank basis is read as the legacy per-person wage and a basis the server could not read must NEVER be.
/// Only a blank or missing word is <c>null</c> (not stated).</para>
/// </summary>
public static class LabourRateBasis
{
    public const string PerPersonDay = "per_person_day";
    public const string PerVine = "per_vine";
    public const string PerRow = "per_row";
    public const string PerAcre = "per_acre";
    public const string LumpSum = "lump_sum";

    /// <summary>
    /// A basis was STATED but is not one of the five. Stored (so the row says a basis was given), sent back as <c>rateBasis: "other"</c>, and
    /// never a per-person wage. It is not in <see cref="All"/>: the phone and the prompt are never asked to send it.
    /// </summary>
    public const string Other = "other";

    /// <summary>The five values, in the order the phone's AI contract lists them. (<see cref="Other"/> is a stored value only.)</summary>
    public static readonly IReadOnlyList<string> All = [PerPersonDay, PerVine, PerRow, PerAcre, LumpSum];

    /// <summary>
    /// The canonical value for what was sent: one of the five, <see cref="Other"/> when something was said that is not one of them, or
    /// <c>null</c> when it is blank (nothing was said).
    /// </summary>
    public static string? Normalize(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        // Letters only, lower case: "Per Acre", "per-acre", "PER_ACRE" and "peracre" are the same word.
        var compact = new string(raw.Where(char.IsLetter).ToArray()).ToLowerInvariant();
        return compact switch
        {
            "perpersonday" => PerPersonDay,
            "pervine" => PerVine,
            "perrow" => PerRow,
            "peracre" => PerAcre,
            "lumpsum" => LumpSum,
            // Stated and not understood ("daily", "per hectare", "₹/vine", "other"): kept as a stated-but-unread basis, never as blank.
            _ => Other,
        };
    }

    /// <summary>
    /// THE one rule for whether a stated rate is also a per-person wage, used by every writer of a labour row (the voice path and the push path both
    /// reach it through <c>LabourAssignmentFactory.FromParsed</c>), so the two can never disagree:
    /// <list type="bullet">
    /// <item>a stated <paramref name="wagePerPerson"/> is the wage and wins, always;</item>
    /// <item>otherwise a positive <paramref name="rate"/> is the wage only when its basis was said <c>per_person_day</c>, or NO basis was said at all
    /// (the legacy reading every shipped phone and the manual form rely on, P11);</item>
    /// <item>a rate per vine, per row, per acre, a lump sum, or a basis that was said but not understood (<see cref="Other"/>) is never the wage (P7).</item>
    /// </list>
    /// Returns <c>null</c> when the row states no wage.
    /// </summary>
    public static decimal? WageFrom(decimal? wagePerPerson, decimal? rate, string? statedBasis)
    {
        if (wagePerPerson is not null)
        {
            return wagePerPerson;
        }

        // Only a positive rate is a rate (LabourAssignment.Create stores nothing else); a 0 or a negative is "not stated", never a wage.
        if (rate is not > 0m)
        {
            return null;
        }

        var basis = Normalize(statedBasis);
        return basis is null || basis == PerPersonDay ? rate : null;
    }
}
