// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19)
using AgriSync.BuildingBlocks.Domain;

namespace ShramSafal.Domain.ControlRoom;

/// <summary>Where a change log row's release fields came from (plan v2 T19).</summary>
public enum PilotChangeSource
{
    /// <summary>Added from the app build's own <c>release-manifest.json</c>: its fields land exactly as the file gives them.</summary>
    Manifest = 1,

    /// <summary>Typed by the team (a change with no app build, such as a server setting, or a build before manifests).</summary>
    Typed = 2,
}

/// <summary>
/// The fields of one app build's <c>release-manifest.json</c>, as the build wrote them (the pilot orchestrator's camelCase file, not
/// the Play release's snake_case one). <see cref="Flags"/> is each build switch's name and whether it was on; the names change between
/// builds and are never a fixed list. <see cref="VoiceModel"/>, <see cref="SortingModel"/> and <see cref="PromptVersion"/> are kept as
/// said (today the build says <c>server-config</c>: it does not know them), never filled in from the server.
/// </summary>
public sealed record PilotReleaseFields(
    string? AppVersion,
    long? VersionCode,
    string? GitSha,
    string? BuiltAtUtc,
    string? BuildMode,
    IReadOnlyDictionary<string, bool>? Flags,
    string? VoiceModel,
    string? SortingModel,
    string? PromptVersion)
{
    public static PilotReleaseFields None { get; } = new(null, null, null, null, null, null, null, null, null);

    /// <summary>True when any release field is given.</summary>
    public bool AnyGiven =>
        new[] { AppVersion, GitSha, BuiltAtUtc, BuildMode, VoiceModel, SortingModel, PromptVersion }.Any(v => !string.IsNullOrWhiteSpace(v))
        || VersionCode is not null || Flags is { Count: > 0 };
}

/// <summary>
/// spec: trusted-control-room-2026-11-20 (plan v2 T14, carried from T19 on 15 Dec). A change that still needs a voice check, as Today
/// lists it: <see cref="ReleaseName"/> names the release (its app version; a change with none says which kind of entry it is, such as
/// "typed entry"), <see cref="CountsFrom"/> is the India day it reached farmers (or, while that is not known, the India day its line
/// was first entered), and the check is <see cref="Due"/> <see cref="DueAfterDays"/> days after that.
/// </summary>
public sealed record PilotReleaseNeedingCheck(Guid ChangeId, string ReleaseName, DateOnly CountsFrom)
{
    /// <summary>The days a voice check has after a release reached farmers (plan v2 T14: "plus 2 days").</summary>
    public const int DueAfterDays = 2;

    /// <summary>The words after a change's entry kind when it gives no app version ("typed entry", "manifest entry").</summary>
    public const string EntryWord = "entry";

    public DateOnly Due => CountsFrom.AddDays(DueAfterDays);
}

/// <summary>
/// What the team adds for one change: the release fields (from the manifest, or typed), and the team's own fields: the India day it
/// reached farmers, what we hoped to improve, the part of the app affected and, later, what we saw.
/// </summary>
public sealed record PilotChangeDraft(
    PilotChangeSource Source,
    PilotReleaseFields Release,
    DateOnly? ReachedFarmersOn,
    string? HopedToImprove,
    PilotAppPart? PartAffected,
    string? WhatWeSaw);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19). One row of
/// <c>ssf.pilot_changes</c>: one release or change the pilot farmers got, so a number that moves can be read against what changed.
/// <list type="bullet">
/// <item><b>From the manifest, exactly.</b> A row added from an app build's <c>release-manifest.json</c> keeps every field the file
/// gives, as given; a correction of such a row keeps them (the team adds its own fields, never retypes the build's).</item>
/// <item><b>Typed, when there is no manifest.</b> A change with no app build (a server setting, a prompt) is typed by the team.</item>
/// <item><b>Append-only (P3).</b> "What we saw" comes later, as a new row that replaces this one (<see cref="ReplacesChangeId"/>);
/// the old row stays as history.</item>
/// <item><b>No farm and no person</b> in a row: the team's record of its own releases.</item>
/// </list>
/// </summary>
public sealed class PilotChange : Entity<Guid>
{
    public const int MaxAppVersionLength = 32;
    public const int MaxGitShaLength = 64;
    public const int MaxBuiltAtLength = 40;
    public const int MaxBuildModeLength = 32;
    public const int MaxModelLength = 128;
    public const int MaxFlags = 100;
    public const int MaxFlagNameLength = 64;
    public const int MaxWordsLength = 500;

    public const string Empty = "pilot.change_empty";
    public const string TooLong = "pilot.change_too_long";
    public const string VersionCodeNegative = "pilot.change_version_code_negative";
    public const string ReachedInFuture = "pilot.change_reached_farmers_in_future";

    private PilotChange() : base(Guid.Empty)
    {
    }

    private PilotChange(Guid id) : base(id)
    {
    }

    public PilotChangeSource Source { get; private set; }

    public string? AppVersion { get; private set; }

    public long? VersionCode { get; private set; }

    public string? GitSha { get; private set; }

    /// <summary>The build time exactly as the manifest wrote it (ISO 8601 text), never re-formatted.</summary>
    public string? BuiltAtUtc { get; private set; }

    public string? BuildMode { get; private set; }

    /// <summary>Each build switch's name and whether it was on; null when not given.</summary>
    public IReadOnlyDictionary<string, bool>? Flags { get; private set; }

    public string? VoiceModel { get; private set; }

    public string? SortingModel { get; private set; }

    public string? PromptVersion { get; private set; }

    /// <summary>The India day the change reached the pilot farmers; null while not known.</summary>
    public DateOnly? ReachedFarmersOn { get; private set; }

    public string? HopedToImprove { get; private set; }

    public PilotAppPart? PartAffected { get; private set; }

    /// <summary>What we saw after it (added later, as a row that replaces this one).</summary>
    public string? WhatWeSaw { get; private set; }

    public Guid EnteredByUserId { get; private set; }

    public DateTime EnteredAtUtc { get; private set; }

    public Guid? ReplacesChangeId { get; private set; }

    /// <summary>The release fields as stored.</summary>
    public PilotReleaseFields Release => new(
        AppVersion, VersionCode, GitSha, BuiltAtUtc, BuildMode, Flags, VoiceModel, SortingModel, PromptVersion);

    /// <summary>The stable code that says why this draft cannot be recorded on <paramref name="nowUtc"/>; null when it can.</summary>
    public static string? Refusal(PilotChangeDraft draft, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(draft);
        ArgumentNullException.ThrowIfNull(draft.Release);
        var r = draft.Release;

        if (!r.AnyGiven && Clean(draft.HopedToImprove) is null && Clean(draft.WhatWeSaw) is null)
        {
            return Empty;
        }

        if (r.VersionCode is < 0)
        {
            return VersionCodeNegative;
        }

        if (Longer(r.AppVersion, MaxAppVersionLength) || Longer(r.GitSha, MaxGitShaLength) || Longer(r.BuiltAtUtc, MaxBuiltAtLength)
            || Longer(r.BuildMode, MaxBuildModeLength) || Longer(r.VoiceModel, MaxModelLength) || Longer(r.SortingModel, MaxModelLength)
            || Longer(r.PromptVersion, MaxModelLength) || Longer(draft.HopedToImprove, MaxWordsLength)
            || Longer(draft.WhatWeSaw, MaxWordsLength)
            || r.Flags is { } flags && (flags.Count > MaxFlags || flags.Keys.Any(k => string.IsNullOrWhiteSpace(k) || k.Length > MaxFlagNameLength)))
        {
            return TooLong;
        }

        return draft.ReachedFarmersOn is { } day && day > PilotResearchEvent.IstDay(nowUtc) ? ReachedInFuture : null;
    }

    public static PilotChange Record(Guid id, PilotChangeDraft draft, DateTime nowUtc, Guid enteredByUserId, Guid? replacesChangeId)
    {
        if (Refusal(draft, nowUtc) is { } refusal)
        {
            throw new InvalidOperationException($"This change cannot be recorded: {refusal}.");
        }

        if (id == Guid.Empty)
        {
            throw new ArgumentException("A change needs an id.", nameof(id));
        }

        if (enteredByUserId == Guid.Empty)
        {
            throw new ArgumentException("A change needs the person who entered it.", nameof(enteredByUserId));
        }

        if (replacesChangeId == id)
        {
            throw new ArgumentException("A change cannot replace itself.", nameof(replacesChangeId));
        }

        // Manifest fields land exactly as given (no trimming); typed fields are the team's words, trimmed.
        var manifest = draft.Source == PilotChangeSource.Manifest;
        string? Field(string? value) => manifest ? value : Clean(value);
        var r = draft.Release;
        return new PilotChange(id)
        {
            Source = draft.Source,
            AppVersion = Field(r.AppVersion),
            VersionCode = r.VersionCode,
            GitSha = Field(r.GitSha),
            BuiltAtUtc = Field(r.BuiltAtUtc),
            BuildMode = Field(r.BuildMode),
            Flags = r.Flags is null ? null : new Dictionary<string, bool>(r.Flags, StringComparer.Ordinal),
            VoiceModel = Field(r.VoiceModel),
            SortingModel = Field(r.SortingModel),
            PromptVersion = Field(r.PromptVersion),
            ReachedFarmersOn = draft.ReachedFarmersOn,
            HopedToImprove = Clean(draft.HopedToImprove),
            PartAffected = draft.PartAffected,
            WhatWeSaw = Clean(draft.WhatWeSaw),
            EnteredByUserId = enteredByUserId,
            EnteredAtUtc = nowUtc,
            ReplacesChangeId = replacesChangeId,
        };
    }

    /// <summary>
    /// The rows still standing: every row no later row replaces (a replaced row stays as history), entered before
    /// <paramref name="countedAtUtc"/>.
    /// </summary>
    public static IReadOnlyList<PilotChange> Current(IReadOnlyList<PilotChange> rows, DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        var known = rows.Where(r => r.EnteredAtUtc < countedAtUtc).ToList();
        var replaced = known.Where(r => r.ReplacesChangeId is not null).Select(r => r.ReplacesChangeId!.Value).ToHashSet();
        return known.Where(r => !replaced.Contains(r.Id)).ToList();
    }

    /// <summary>
    /// The current changes that need a voice check (Today's "check: voice after a release"): each one that changed the voice model, the
    /// sorting model or the prompt version from the last value an earlier change gave (the first value ever given is a change), with
    /// no voice check still counted that was checked on or after the day it reached farmers (or, while that day is not known, the day
    /// it was first entered). A field a change leaves empty is not known for it and changes nothing; <c>server-config</c> is compared
    /// as said. In release order.
    /// </summary>
    public static IReadOnlyList<Guid> NeedingVoiceCheck(
        IReadOnlyList<PilotChange> rows, IReadOnlyList<PilotVoiceCheck> checks, DateTime countedAtUtc) =>
        ReleasesNeedingVoiceCheck(rows, checks, countedAtUtc).Select(r => r.ChangeId).ToList();

    /// <summary>
    /// <see cref="NeedingVoiceCheck"/>, each with the name Today gives its release and the India day it counts from (its check is due
    /// <see cref="PilotReleaseNeedingCheck.DueAfterDays"/> days later). Same rule, same order.
    /// </summary>
    public static IReadOnlyList<PilotReleaseNeedingCheck> ReleasesNeedingVoiceCheck(
        IReadOnlyList<PilotChange> rows, IReadOnlyList<PilotVoiceCheck> checks, DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(checks);
        var known = rows.Where(r => r.EnteredAtUtc < countedAtUtc).ToDictionary(r => r.Id);
        var checkedDays = PilotVoiceCheck.Current(checks, countedAtUtc).Select(c => c.CheckedOn).ToList();

        // The day a change counts from, and its line's first entry (a correction keeps its place in the order).
        DateTime FirstEntered(PilotChange change)
        {
            var row = change;
            for (var steps = 0; row.ReplacesChangeId is { } earlier && known.TryGetValue(earlier, out var prior) && steps < known.Count; steps++)
            {
                row = prior;
            }

            return row.EnteredAtUtc;
        }

        var ordered = Current(known.Values.ToList(), countedAtUtc)
            .Select(c => (Change: c, Day: c.ReachedFarmersOn ?? PilotResearchEvent.IstDay(FirstEntered(c)), First: FirstEntered(c)))
            .OrderBy(x => x.Day).ThenBy(x => x.First).ThenBy(x => x.Change.Id)
            .ToList();

        var due = new List<PilotReleaseNeedingCheck>();
        string? voice = null, sorting = null, prompt = null;
        foreach (var (change, day, _) in ordered)
        {
            // Each of the three is followed on its own (no short-circuit: every field's last value moves).
            var changed = Moved(change.VoiceModel, ref voice) | Moved(change.SortingModel, ref sorting) | Moved(change.PromptVersion, ref prompt);
            if (changed && !checkedDays.Any(d => d >= day))
            {
                due.Add(new PilotReleaseNeedingCheck(change.Id, ReleaseNameOf(change), day));
            }
        }

        return due;
    }

    /// <summary>A release's name on Today: its app version, else the kind of entry it is ("typed entry"; "manifest entry").</summary>
    public static string ReleaseNameOf(PilotChange change)
    {
        ArgumentNullException.ThrowIfNull(change);
        return change.AppVersion ?? PilotChangeWords.Source.Word(change.Source) + " " + PilotReleaseNeedingCheck.EntryWord;
    }

    /// <summary>True when <paramref name="value"/> is given and differs from <paramref name="last"/>, which then becomes it.</summary>
    private static bool Moved(string? value, ref string? last)
    {
        if (value is null || string.Equals(value, last, StringComparison.Ordinal))
        {
            return false;
        }

        last = value;
        return true;
    }

    private static bool Longer(string? text, int max) => text is { } t && t.Length > max;

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();
}

/// <summary>The words <c>ssf.pilot_changes</c> stores and the routes send and accept.</summary>
public static class PilotChangeWords
{
    public static PilotWordList<PilotChangeSource> Source { get; } = new(
        (PilotChangeSource.Manifest, "manifest"),
        (PilotChangeSource.Typed, "typed"));
}
