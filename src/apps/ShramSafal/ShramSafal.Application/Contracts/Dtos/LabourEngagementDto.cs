namespace ShramSafal.Application.Contracts.Dtos;

/// <summary>
/// LABOUR_PHASE2 Phase 3 — one <c>LabourAssignment</c> as a device reads it back
/// on <c>/sync/pull</c>. Nested on <see cref="DailyLogDto"/> as a sibling of
/// <c>Tasks</c> and <c>VerificationEvents</c>, so labour rides the pull machinery
/// that already exists rather than a second channel.
/// </summary>
/// <remarks>
/// <para><b>Why this exists.</b> Labour was written and never read back. A farmer
/// recorded 8 workers on Phone A; Phone B, freshly installed, saw the log with no
/// labour on it at all. Founder decision B4: labour read-back is a launch
/// requirement, proven by a clean-device journey.</para>
///
/// <para><b>CURRENT TRUTH ONLY. History is not here and must never be added.</b>
/// <c>LabourAssignment</c> is mutated in place, so this record IS the corrected
/// truth; <c>ssf.labour_corrections</c> answers a different question ("what was it
/// before?") and is fetched on demand, never on the pull. <c>LabourCorrection</c>'s
/// own remarks state the split verbatim: readers see corrected truth <i>"without
/// knowing corrections exist."</i> The everyday labour view must not consume an
/// audit ledger.</para>
///
/// <para><b><see cref="WorkerCount"/> is projected, never recomputed (doctrine
/// P7).</b> There is no resolved <c>headcount</c> member and there must never be
/// one: 8 workers with 3 people named is still 8. A projection that recounted
/// heads from <see cref="AttributedOperators"/> would shrink the farmer's own
/// number for being helpful — which is exactly how P7 breaks, and it would pass
/// every test that only checks the database.</para>
///
/// <para><b>No per-person money.</b> <see cref="WagePerPerson"/> and
/// <see cref="TotalCost"/> are the engagement's own stated figures, carried
/// verbatim (NO-MULTIPLY: <c>TotalCost</c> is null unless the farmer stated one,
/// and is never rate × count). Nothing here divides money by people.</para>
///
/// <para><b>The id is the client's.</b> <see cref="LabourAssignmentId"/> is the
/// id the phone minted, which survives as the server primary key
/// (<c>ValueGeneratedNever</c>; proven end-to-end over <c>/sync/push</c> by
/// <c>SyncEndpointsTests.CreateDailyLog_WithLabour_IsAccepted</c>). So the
/// attribution picker and the correction path key on the same id after a round
/// trip, with no mapping layer.</para>
///
/// <para><b>Enums travel as NAMES.</b> <see cref="EngagementType"/>,
/// <see cref="ContractUnit"/>, <see cref="Shift"/> and <see cref="TimeBasis"/> are
/// <c>string</c>, matching every other enum in this DTO layer and making an
/// ordinal on the wire structurally impossible.</para>
/// </remarks>
public sealed record LabourEngagementDto(
    Guid LabourAssignmentId,

    /// <summary>The log this engagement belongs to — the anchor, restated so a flattened client list stays addressable.</summary>
    Guid DailyLogId,

    /// <summary><c>"Hired"</c> / <c>"Contract"</c> / <c>"Self"</c>.</summary>
    string EngagementType,

    /// <summary>
    /// The canonical reported headcount, exactly as stored. <c>null</c> means
    /// "we were not told" and NEVER "zero people worked" — an explicitly stated
    /// 0 stores 0 and stays distinguishable from silence.
    /// </summary>
    int? WorkerCount,

    /// <summary>The gender split exactly as stated; never derived from <see cref="WorkerCount"/>.</summary>
    int? MaleCount,
    int? FemaleCount,

    decimal? WagePerPerson,

    /// <summary><c>"Tree"</c> / <c>"Acre"</c> / <c>"Row"</c> / <c>"LumpSum"</c>, or null.</summary>
    string? ContractUnit,
    decimal? ContractQuantity,

    /// <summary>Stated total only (NO-MULTIPLY) — null when the farmer stated none.</summary>
    decimal? TotalCost,

    // ─────────────────────────────────────────────────────────────────────────
    // DURATION AND ITS PROVENANCE — PAIRED. Doctrine P8: `DurationHours` alone is
    // a lie; `DurationHours + TimeBasis` is a record.
    //
    // Both are REQUIRED positional parameters with no default and no nullability,
    // deliberately: omitting either is a COMPILE ERROR at every construction
    // site, so hours can never travel here without their basis. That is the
    // structural half. The other half is that there is exactly ONE construction
    // site (`DtoMappingExtensions.ToDto(this LabourAssignment, …)`), which reads
    // both from the same entity on two adjacent lines, so they cannot disagree
    // either. `LabourEngagementDtoPairingTests` fails if either property is ever
    // made optional or nullable.
    //
    // Do NOT "tidy" this into `decimal? DurationHours = null` for a caller that
    // does not know the basis: a caller that does not know the basis does not
    // know the duration.
    // ─────────────────────────────────────────────────────────────────────────

    decimal DurationHours,

    /// <summary><c>"Explicit"</c> (the farmer stated it) or <c>"Assumed"</c> (the server filled it in).</summary>
    string TimeBasis,

    /// <summary><c>"Full"</c> / <c>"Half"</c> / <c>"Night"</c>, or null. Descriptive, never money.</summary>
    string? Shift,

    /// <summary>The task as spoken (फवारणी/छाटणी/…). Descriptive, never money.</summary>
    string? Task,

    /// <summary>
    /// LABOUR_PHASE2 O-3 — the farmer's own note, verbatim. <c>null</c> means no
    /// note was written; it is never an empty string.
    /// </summary>
    string? Notes,

    /// <summary>
    /// Worker names AS STATED, free text. Never null — an empty list means the
    /// farmer named nobody, which is a complete record (doctrine P9), not a gap.
    /// This is NOT attribution: these names resolve to no identity and carry no
    /// id. <see cref="AttributedOperators"/> is the identified overlay.
    /// </summary>
    IReadOnlyList<string> WorkerNames,

    DateTime CreatedAtUtc,

    Guid? LinkedActivityId,

    /// <summary>
    /// The LIVE attribution set — who is attributed RIGHT NOW, after every
    /// correction. Empty is normal and complete. It NEVER modifies
    /// <see cref="WorkerCount"/>: three named people on an eight-worker
    /// engagement is still eight (P7).
    /// </summary>
    IReadOnlyList<AttributedOperatorDto> AttributedOperators,

    /// <summary>
    /// lane MU-3 fix 1 (F10) — <c>true</c> when a per-person wage WAS stated and is withheld from this reader (he
    /// does not see wages): <see cref="WagePerPerson"/> is then null by rule, never "not stated" (P4). Additive;
    /// absent = nothing withheld.
    /// </summary>
    bool? WageWithheld = null,

    /// <summary>
    /// lane MU-3 fix 1 (F10) — <c>true</c> when a crew total WAS stated and is withheld from this reader (he does
    /// not see the farm's money): <see cref="TotalCost"/> is then null by rule, never "not stated". Additive.
    /// </summary>
    bool? TotalCostWithheld = null,

    /// <summary>
    /// spec: plr-d10 repair D-9 paper, part 8b (a) ("कोणामार्फत?") — the मुकादम (a field operator of THIS farm, checked when the log was made) this crew
    /// was engaged THROUGH, exactly as stored; <c>null</c> = none was named. It was written and never read back, so a second phone or a reinstall could
    /// not show whom he picked. WRITTEN ONLY WHEN SET: a line that has none carries no such key, so its bytes are what they were (P11). Additive and
    /// last. It never changes <see cref="WorkerCount"/> or any other reported quantity (P7): it says through whom, not how many.
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    Guid? EngagedThroughFieldOperatorId = null,

    // ─────────────────────────────────────────────────────────────────────────
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S6, audit 29 Nov findings D6 and D7) — five facts a labour row states beside its
    // counts, which the phone's own row held and the first sync replaced with this shape. ADDITIVE and LAST, each WRITTEN ONLY WHEN SET: a row that
    // states none of them carries none of these keys, so its bytes are what they were (P11) and a phone that does not know them ignores them.
    // None of them is a quantity or a total: they qualify a row, never replace what he reported (P7).
    // ─────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// His own phrase this row came from, verbatim. HIS WORDS: sent only to a reader who may hear his words (the content's rule), and withheld whole when
    /// it names money for a reader who does not see money. Absent = no phrase was kept.
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? SourceText = null,

    /// <summary>
    /// The mark the server's check put on the row: <c>false</c> = its phrase is NOT in what he said ("unverified" stays unverified on every phone),
    /// <c>true</c> = it is. Absent = no check was made (a typed row). It is a mark on a row, never a reason to hide or refuse one.
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    bool? ProvenanceVerified = null,

    /// <summary><c>"male"</c> / <c>"female"</c> / <c>"mixed"</c> / <c>"unknown"</c> — the word the crew was named by; never a count. Absent = not stated.</summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? Gender = null,

    /// <summary>
    /// The rate as stated, beside <see cref="RateBasis"/>. A rate per acre is a rate per acre: it is NOT <see cref="WagePerPerson"/> and is never
    /// multiplied into <see cref="TotalCost"/>. MONEY of a wage kind: withheld exactly like <see cref="WagePerPerson"/> (<see cref="WageWithheld"/>
    /// says so), never ₹0. Absent = not stated.
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    decimal? Rate = null,

    /// <summary>
    /// What <see cref="Rate"/> is charged per: <c>"per_person_day"</c> / <c>"per_vine"</c> / <c>"per_row"</c> / <c>"per_acre"</c> /
    /// <c>"lump_sum"</c> — the phone's own words, one vocabulary on the wire, in the column and here; a basis stated but not understood is stored and sent as <c>"other"</c> (never a per-person wage). Absent = the sentence did not say. Withheld
    /// together with the rate.
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? RateBasis = null);

/// <summary>
/// One live attribution row (<c>FieldOperatorWorkRow</c>) as a device reads it.
/// </summary>
/// <remarks>
/// <para><see cref="DisplayNameAtAttach"/> is the SNAPSHOT taken when the person
/// was attached, never the operator's current name — a payout approved for "बाळू"
/// must still read "बाळू" after a rename. <c>FullName</c> is deliberately absent:
/// it is not snapshotted onto work rows, so duplicating PII across every row is
/// not possible from here.</para>
/// <para>No count, no wage, no money — the same reason
/// <c>FieldOperatorWorkRow</c> carries none. Attribution is an overlay on a
/// reported quantity, never a replacement for it.</para>
/// </remarks>
public sealed record AttributedOperatorDto(
    Guid FieldOperatorId,
    string DisplayNameAtAttach);
