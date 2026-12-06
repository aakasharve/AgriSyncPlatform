using System.Text.Encodings.Web;
using System.Text.Json;
using AgriSync.BuildingBlocks.Domain;

using ShramSafal.Domain.Common;

namespace ShramSafal.Domain.Farms;

/// <summary>
/// Track B typed CHILD of <c>daily_logs</c> (ADR 0023 §1/§2; plan §3.2d) — a labour
/// engagement: who/how-many worked, the rate + basis, and (only if the farmer stated
/// it) a total. EXISTS-join child: plain <see cref="DailyLogId"/> FK, no farm_id, no
/// Provenance, no version chain.
/// <para><b>NO-MULTIPLY honesty rule (load-bearing, ADR §1 / §3.2d):</b> <see cref="TotalCost"/>
/// is stored exactly as supplied (NULL when not stated). It is NEVER computed from
/// rate × count — a per-vine/piece rate persists with a null total rather than a
/// fabricated one.</para>
/// </summary>
public sealed class LabourAssignment : Entity<Guid>
{
    // Devanagari worker names must round-trip readably in jsonb, not as \uXXXX escapes.
    private static readonly JsonSerializerOptions WorkerNamesSerializerOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private LabourAssignment() : base(Guid.Empty) { } // EF Core

    private LabourAssignment(
        Guid id, Guid dailyLogId, LabourEngagementType engagementType,
        int? maleCount, int? femaleCount, int? workerCount, decimal? wagePerPerson,
        ContractUnit? contractUnit, decimal? contractQuantity, decimal? totalCost,
        Guid? linkedActivityId, DateTime createdAtUtc, LabourTime time,
        LabourShift? shift, string? task, string workerNamesJson, string? notes,
        NumericCertainty? costCertainty, string? costSpokenText,
        Guid? engagedThroughFieldOperatorId,
        string? sourceText, bool? provenanceVerified, string? gender, decimal? rate, string? rateBasis)
        : base(id)
    {
        DailyLogId = dailyLogId;
        EngagementType = engagementType;
        MaleCount = maleCount;
        FemaleCount = femaleCount;
        WorkerCount = workerCount;
        WagePerPerson = wagePerPerson;
        ContractUnit = contractUnit;
        ContractQuantity = contractQuantity;
        TotalCost = totalCost;          // NO-MULTIPLY: stored as-given, never computed
        LinkedActivityId = linkedActivityId;
        CreatedAtUtc = createdAtUtc;
        DurationHours = time.Hours;
        TimeBasis = time.Basis;
        Shift = shift;
        Task = task;
        WorkerNamesJson = workerNamesJson;
        Notes = notes;
        CostCertainty = costCertainty;
        CostSpokenText = costSpokenText;
        EngagedThroughFieldOperatorId = engagedThroughFieldOperatorId;
        SourceText = sourceText;
        ProvenanceVerified = provenanceVerified;
        Gender = gender;
        Rate = rate;
        RateBasis = rateBasis;
    }

    public Guid DailyLogId { get; private set; }
    public LabourEngagementType EngagementType { get; private set; }
    public int? MaleCount { get; private set; }
    public int? FemaleCount { get; private set; }
    public int? WorkerCount { get; private set; }
    public decimal? WagePerPerson { get; private set; }
    public ContractUnit? ContractUnit { get; private set; }
    public decimal? ContractQuantity { get; private set; }
    public decimal? TotalCost { get; private set; }
    public Guid? LinkedActivityId { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }

    /// <summary>
    /// Hours worked — paired with <see cref="TimeBasis"/> so it always travels with its
    /// provenance. Alone, a duration is a lie about whether anyone measured it; see
    /// <see cref="LabourTime"/> for why.
    /// </summary>
    public decimal DurationHours { get; private set; }

    /// <summary>Whether <see cref="DurationHours"/> was stated by the farmer or assumed by the server.</summary>
    public LabourTimeBasis TimeBasis { get; private set; }

    /// <summary>Which shift the engagement covers (पूर्ण/अर्धा/रात्रपाळी) — descriptive, not money.</summary>
    public LabourShift? Shift { get; private set; }

    /// <summary>Free-text task spoken by the farmer (फवारणी/छाटणी/…) — descriptive, not money.</summary>
    public string? Task { get; private set; }

    /// <summary>
    /// Worker names as stated, serialized as a JSON array. Never null — defaults to
    /// <c>"[]"</c> when the farmer named no one. Purely descriptive; plays no part
    /// in the NO-MULTIPLY money invariant above.
    /// </summary>
    /// <remarks>
    /// WARNING: Serialized with <see cref="JavaScriptEncoder.UnsafeRelaxedJsonEscaping"/>
    /// for readable Devanagari in jsonb, but NOT HTML-safe. Never embed raw JSON in HTML,
    /// &lt;script&gt;, Html.Raw, or dangerouslySetInnerHTML — deserialize and render as text only.
    /// </remarks>
    public string WorkerNamesJson { get; private set; } = "[]";

    /// <summary>
    /// LABOUR_PHASE2 migration ③ (founder decision O-3) — the farmer's own note
    /// about this engagement, stored exactly as typed.
    /// </summary>
    /// <remarks>
    /// <para>Before this column the note reached the server on every
    /// <c>create_daily_log</c> mutation (<c>LabourItem.Notes</c>, generated from
    /// <c>create_daily_log.zod.ts</c>) and was DISCARDED — there was nowhere to
    /// put it. O-3: <i>"if the product lets a farmer enter a note, it must survive
    /// capture → write → read-back → clean-device reconstruction."</i></para>
    /// <para><b>NULL means "no note", never an empty note.</b> A whitespace-only
    /// value is not a note, so it is normalised to <c>null</c> rather than stored
    /// as <c>""</c> — otherwise a reader cannot tell "the farmer wrote nothing"
    /// from "the farmer wrote a space". Everything else is stored verbatim
    /// (trimmed at the edges only): this is the farmer's own words, not a
    /// derived value, and nothing here parses, classifies or shortens them.</para>
    /// <para>Descriptive only. It participates in NO money rule, NO headcount
    /// and NO attribution — like <see cref="Task"/> and <see cref="Shift"/>.
    /// This is a column on the engagement, deliberately NOT a notes subsystem.</para>
    /// </remarks>
    public string? Notes { get; private set; }

    // ── wave-3.12, spec Ruling 5 — how sure the farmer was of the COST ──
    /// <summary>NULL when he was never asked. Never defaulted to Reported (P4).
    /// <c>Unknown</c> is the only honest home for a cost he cannot recall:
    /// <c>CostEntry.Create</c> throws on <c>amount &lt;= 0</c>, so "आठवत नाही" must never
    /// become a CostEntry row at all.
    /// <para>Qualifies <see cref="TotalCost"/> and nothing else. It does NOT relax
    /// NO-MULTIPLY: an <see cref="NumericCertainty.Approximate"/> cost is still stored
    /// exactly as the farmer stated it, and a cost he never stated stays NULL no matter
    /// what certainty rides beside it.</para></summary>
    public NumericCertainty? CostCertainty { get; private set; }

    /// <summary>His own words for the cost, kept verbatim beside it.</summary>
    public string? CostSpokenText { get; private set; }

    /// <summary>
    /// Final direction §3 (2026-09-01) — THROUGH WHOM this crew was engaged: a
    /// FieldOperatorId, never an AppRole (both may be the same human on the
    /// same day and must remain two rows in two tables). ENGAGEMENT-scoped by
    /// construction: Shankar with 8 on grapes and 4 on cane is two engagements,
    /// never "12 unique people". NULL = nobody said through whom — never "no
    /// mukadam". Set at Create only (R1): re-attributing a recorded engagement
    /// is a correction story this release does not ship. The mukadam's own
    /// presence stays his own AttendanceMark; this field has nowhere to
    /// contradict it. Anonymous remainder stays arithmetic — no worker row is
    /// ever minted from this link (D9.12; FieldOperatorSingleProducerRules).
    /// </summary>
    public Guid? EngagedThroughFieldOperatorId { get; private set; }

    // ── register S6 (audit 29 Nov, findings D6 and D7) — five optional facts a labour row used to LOSE on its first sync ──
    // All five are NULL on every row written before this change and on every row whose sentence did not state them: NULL is "not stated", never a
    // default (P4). None of them is a quantity or a total: they qualify a row, they never replace one (P7).

    /// <summary>
    /// His own phrase this labour row came from, verbatim (trimmed at the edges only). HIS WORDS: personal data, removed by account erasure
    /// (<c>ErasureWorker</c>) and sent only to a reader who may hear his words (the same rule as the content's <c>sourceText</c>). NULL = no phrase was
    /// kept, never an empty string. The length bound is the transport's (<c>LabourAssignmentFactory.MaxSourceTextLength</c>); nothing here shortens it.
    /// </summary>
    public string? SourceText { get; private set; }

    /// <summary>
    /// The mark the server's own check put on this row: <c>true</c> = its phrase is in what he said, <c>false</c> = it is NOT ("unverified": shown with
    /// a mark, never silently trusted), NULL = no check was made (a typed row). It is a mark on a row, never a reason to refuse one (P9).
    /// </summary>
    public bool? ProvenanceVerified { get; private set; }

    /// <summary>The word the crew was named by (<see cref="LabourGender"/>), or NULL. Never derived from the counts and never changes them (P7).</summary>
    public string? Gender { get; private set; }

    /// <summary>
    /// The rate as stated, beside what it is charged per (<see cref="RateBasis"/>). A rate per acre stays a rate per acre: it is NOT
    /// <see cref="WagePerPerson"/>, and it is never multiplied into <see cref="TotalCost"/> (NO-MULTIPLY). Only a positive rate is a rate: a zero or a
    /// negative one is "not stated" (P9: it can never refuse a record).
    /// </summary>
    public decimal? Rate { get; private set; }

    /// <summary>What <see cref="Rate"/> is charged per (<see cref="LabourRateBasis"/>), or NULL when the sentence did not say.</summary>
    public string? RateBasis { get; private set; }

    public static LabourAssignment Create(
        Guid id, Guid dailyLogId, LabourEngagementType engagementType,
        int? maleCount, int? femaleCount, int? workerCount, decimal? wagePerPerson,
        ContractUnit? contractUnit, decimal? contractQuantity, decimal? totalCost,
        Guid? linkedActivityId, DateTime createdAtUtc, LabourTime time,
        LabourShift? shift = null, string? task = null, IReadOnlyList<string>? workerNames = null,
        string? notes = null,
        // wave-3.12 — trailing and OPTIONAL so every pre-existing call site keeps
        // compiling and keeps writing NULL, which is exactly "not asked, not stated".
        NumericCertainty? costCertainty = null, string? costSpokenText = null,
        // Task 3.6 (spec: 2026-08-28-labour-v2-release-1) — the crew link, trailing
        // and OPTIONAL for the same reason: every pre-existing call site keeps
        // compiling and keeps writing NULL = "nobody said through whom".
        Guid? engagedThroughFieldOperatorId = null,
        // register S6 (audit 29 Nov D6, D7) - trailing and OPTIONAL like the ones above: every existing call site keeps writing NULL = "not stated".
        string? sourceText = null, bool? provenanceVerified = null, string? gender = null,
        decimal? rate = null, string? rateBasis = null)
    {
        // Closes default(LabourTime): a readonly record struct always has an implicit
        // public parameterless constructor, so the zero value is reachable no matter how
        // the named factories on LabourTime are locked down. Basis == Unspecified is what
        // makes that reachable-but-never-intended state detectable; Hours <= 0 is the
        // second half (LabourTime.Explicit/Assumed already guard it, but Create must not
        // trust an unvalidated caller of the struct's implicit default ctor).
        if (time.Basis == LabourTimeBasis.Unspecified || time.Hours <= 0)
        {
            throw new ArgumentException(
                "LabourTime must be explicitly Explicit or Assumed with positive hours — " +
                "default(LabourTime) is not a valid duration.", nameof(time));
        }

        // B002 (Labour V2 R1, 3.3 review carried to 3.5): the name pipe is the
        // write boundary, and it is SERVER-AUTHORITATIVE — trim each spoken
        // name and drop whitespace-only entries, so 'गणेश ' and 'गणेश' can
        // never become two people on the record or mask a contradiction the
        // attendance check keys by name. Same posture as `notes` below: keep
        // the farmer's words, shed the edges. No dedupe — identical names are
        // legitimate (two real people called बाळू) and merging is identity
        // resolution's job (rule 10), never serialization's.
        var normalizedWorkerNames = workerNames is null
            ? null
            : workerNames
                .Where(n => !string.IsNullOrWhiteSpace(n))
                .Select(n => n.Trim())
                .ToList();

        var workerNamesJson = normalizedWorkerNames is null || normalizedWorkerNames.Count == 0
            ? "[]"
            : JsonSerializer.Serialize(normalizedWorkerNames, WorkerNamesSerializerOptions);

        return new(id, dailyLogId, engagementType, maleCount, femaleCount, workerCount,
               wagePerPerson, contractUnit, contractQuantity, totalCost, linkedActivityId, createdAtUtc, time,
               shift, task, workerNamesJson,
               // "   " is not a note (see the Notes remarks). Trim the edges and
               // keep the farmer's words; blank becomes the honest null.
               string.IsNullOrWhiteSpace(notes) ? null : notes.Trim(),
               costCertainty, costSpokenText, engagedThroughFieldOperatorId,
               // His phrase: the edges are shed and nothing else is changed; blank is the honest null (like the note above).
               string.IsNullOrWhiteSpace(sourceText) ? null : sourceText.Trim(),
               provenanceVerified,
               LabourGender.Normalize(gender),
               // Only a positive rate is a rate (a 0 or a negative is "not stated", never a refusal: P9).
               rate is > 0m ? rate : null,
               LabourRateBasis.Normalize(rateBasis));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // CORRECTION (Task 12b.1b, spec: 2026-07-13-labour-attendance-approval-design)
    //
    // "Mutated in place" is what makes a correction visible to every reader
    // without any of them knowing corrections exist. Before this task the class
    // had no mutator at all, so that was not expressible — which invites a later
    // implementer to widen the property setters instead. These are the ONLY two
    // mutators, they are intention-named, and there is deliberately no
    // general-purpose Update: the correctable surface is exactly labour
    // quantity and duration, and nothing else may move.
    //
    // NEITHER TRIPS THE SINGLE-PRODUCER PIN. LabourAnchorRules.
    // LabourAssignment_is_constructed_in_exactly_one_production_file matches the
    // literal string "LabourAssignment.Create(" — these methods call no factory
    // and construct nothing, so the pin stays green and stays MEANINGFUL. Do not
    // "fix" the pin to also cover correction: correction is not construction,
    // and a pin widened to catch it would fire on this very file.
    // ─────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// Task 12b.2 — corrects the headcount, all three numbers TOGETHER in one
    /// operation, so the row can never land in a contradictory state such as
    /// <c>WorkerCount=6, Male=5, Female=4</c>.
    ///
    /// <para><b>Silence stays NULL (P4).</b> When none of the three is stated
    /// the count is preserved as <c>null</c> — "we were not told" — rather than
    /// resolved to a fabricated <c>0</c>. This mirrors
    /// <c>LabourAssignmentFactory.FromParsed</c> exactly, so a corrected row and
    /// a freshly recorded row obey the same rule. An explicitly stated 0 still
    /// stores 0 and stays distinguishable from silence.
    /// Task 6 (spec: 2026-08-28-labour-v2-release-1) — <see cref="LabourHeadcount.Resolve"/>
    /// now preserves that same all-silent-is-null rule itself, so calling it
    /// directly is sufficient; the explicit outer null-check this method used
    /// to need before that change is gone (it was equivalent, and duplicating
    /// the same predicate in two places invites the two copies drifting apart
    /// later).</para>
    /// </summary>
    public void CorrectHeadcount(int? workerCount, int? maleCount, int? femaleCount)
    {
        // The split is stored exactly as stated; only the total is resolved.
        MaleCount = maleCount;
        FemaleCount = femaleCount;
        WorkerCount = LabourHeadcount.Resolve(workerCount, maleCount, femaleCount);
    }

    /// <summary>
    /// Task 12b.3 — corrects the duration and its basis ATOMICALLY.
    ///
    /// <para>It takes a <see cref="LabourTime"/>, never a bare
    /// <c>decimal</c>, precisely so <see cref="DurationHours"/> can never be
    /// moved without <see cref="TimeBasis"/> travelling with it (P8): a
    /// duration with no provenance is a lie about whether anyone measured
    /// it.</para>
    ///
    /// <para>Validated on the SAME rules as <see cref="Create"/> — an
    /// <see cref="LabourTimeBasis.Unspecified"/> basis or non-positive hours
    /// throws, because <c>default(LabourTime)</c> is reachable through the
    /// struct's implicit parameterless constructor no matter how its named
    /// factories are locked down.</para>
    ///
    /// <para>A reviewer who says nothing about hours must never reach this
    /// method: silence is not a correction, and the existing
    /// <see cref="LabourTimeBasis.Assumed"/> value is then left exactly as it
    /// was rather than overwritten with a guess. That decision belongs to the
    /// caller, which is why there is no "null means leave it" overload
    /// here.</para>
    /// </summary>
    public void CorrectDuration(LabourTime time)
    {
        if (time.Basis == LabourTimeBasis.Unspecified || time.Hours <= 0)
        {
            throw new ArgumentException(
                "LabourTime must be explicitly Explicit or Assumed with positive hours — " +
                "default(LabourTime) is not a valid duration.", nameof(time));
        }

        DurationHours = time.Hours;
        TimeBasis = time.Basis;
    }
}
