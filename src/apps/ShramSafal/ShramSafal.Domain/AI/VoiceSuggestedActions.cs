namespace ShramSafal.Domain.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D13) — the ONE list of the words the server uses to
/// suggest what the phone does with a parsed recording. Before this the same idea had three spellings: the server sent four words
/// (<c>auto_confirm / review_flagged / manual_review / save_as_draft</c>), the phone's port declared three
/// (<c>auto_confirm / manual_review / ask_clarification</c>) and the phone's confidence contract declared four (with <c>ask_clarification</c> missing).
/// The server never sent <c>ask_clarification</c>.
///
/// <para>The words are pinned by <c>sync-contract/schemas/voice-suggested-actions.json</c> (proposed beside the generated payloads, read by a test
/// in the domain test project), so the phone and the server cannot drift apart again without a failing test. A SUGGESTION only: nothing is saved,
/// confirmed or discarded because of one — the recording is saved unconfirmed whatever it says, and what a farmer sees is decided by his own words
/// and his own confirmation.</para>
///
/// <para><b>How the server picks one</b> (<c>ParseVoiceInputHandler.DetermineSuggestedAction</c>, doctrine P4 and P8): from what the answer ITSELF carries
/// — the mark the server's own check put on each row (<c>provenanceVerified</c>, a quote that is not in his transcript is <c>false</c>) and the
/// per-field levels when the model gave them — never from a confidence number the model did not state. An answer with no confidence stated is not
/// given one.</para>
/// </summary>
public static class VoiceSuggestedActions
{
    /// <summary>
    /// Nothing is doubtful AND there is positive evidence (a stated high confidence, every field level high, or every row verified against a quote
    /// that exists): the recording can be taken as it stands. The absence of a doubt alone is not evidence, so a bare answer is
    /// <see cref="ReviewFlagged"/>.
    /// </summary>
    public const string AutoConfirm = "auto_confirm";

    /// <summary>At least one row, or one field, is doubtful - or nothing at all backs the answer: show it to the farmer with the doubtful part marked.</summary>
    public const string ReviewFlagged = "review_flagged";

    /// <summary>Nothing usable to confirm (no rows), or a field is doubtful enough that a person must look: the full form.</summary>
    public const string ManualReview = "manual_review";

    /// <summary>The answer is too doubtful to use as a record: keep his words only, as a draft.</summary>
    public const string SaveAsDraft = "save_as_draft";

    /// <summary>The whole list, in the order the contract file lists it.</summary>
    public static readonly IReadOnlyList<string> All = [AutoConfirm, ReviewFlagged, ManualReview, SaveAsDraft];

    /// <summary>True when <paramref name="value"/> is exactly one of <see cref="All"/> (case-sensitive: the wire is lower snake_case).</summary>
    public static bool IsKnown(string? value) => value is not null && All.Contains(value);
}
