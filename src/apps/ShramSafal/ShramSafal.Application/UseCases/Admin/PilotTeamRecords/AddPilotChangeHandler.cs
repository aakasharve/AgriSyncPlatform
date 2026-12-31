// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19)
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>
/// What a team member types for one change: the release fields (each optional), the India day it reached farmers, what we hoped to
/// improve, the part of the app affected (a research-event part word), what we saw, and the row it replaces (if any).
/// </summary>
public sealed record AddPilotChangeCommand(
    Guid ActorUserId,
    string? AppVersion,
    long? VersionCode,
    string? GitSha,
    string? BuiltAtUtc,
    string? BuildMode,
    IReadOnlyDictionary<string, bool>? Flags,
    string? VoiceModel,
    string? SortingModel,
    string? PromptVersion,
    DateOnly? ReachedFarmersOn,
    string? HopedToImprove,
    string? PartAffected,
    string? WhatWeSaw,
    Guid? ReplacesChangeId);

/// <summary>An app build's <c>release-manifest.json</c>, exactly as the file is (a JSON object).</summary>
public sealed record AddPilotChangeFromManifestCommand(Guid ActorUserId, JsonElement Manifest);

/// <summary>One change log row as the routes send it back.</summary>
public sealed record PilotChangeDto(
    Guid ChangeId,
    string Source,
    string? AppVersion,
    long? VersionCode,
    string? GitSha,
    string? BuiltAtUtc,
    string? BuildMode,
    IReadOnlyDictionary<string, bool>? Flags,
    string? VoiceModel,
    string? SortingModel,
    string? PromptVersion,
    DateOnly? ReachedFarmersOn,
    string? HopedToImprove,
    string? PartAffected,
    string? WhatWeSaw,
    Guid EnteredByUserId,
    DateTime EnteredAtUtc,
    Guid? ReplacesChangeId)
{
    public static PilotChangeDto From(PilotChange c) => new(
        c.Id,
        PilotChangeWords.Source.Word(c.Source),
        c.AppVersion,
        c.VersionCode,
        c.GitSha,
        c.BuiltAtUtc,
        c.BuildMode,
        c.Flags,
        c.VoiceModel,
        c.SortingModel,
        c.PromptVersion,
        c.ReachedFarmersOn,
        c.HopedToImprove,
        c.PartAffected is { } part ? PilotResearchWords.Part.Word(part) : null,
        c.WhatWeSaw,
        c.EnteredByUserId,
        c.EnteredAtUtc,
        c.ReplacesChangeId);
}

/// <summary>
/// spec: trusted-control-room-2026-11-20 (plan v2 T19). Reads an app build's <c>release-manifest.json</c> as it is: a JSON object
/// with exactly the keys <see cref="Keys"/>, each once. Any other key is refused (<see cref="KeyUnknown"/>: the snake_case Play
/// release manifest, an APK hash, a misspelt key), a missing one too (<see cref="KeyMissing"/>), and any switch in <c>flags</c> whose
/// value is not true or false (<see cref="FlagNotBoolean"/>). The switch NAMES are never checked against a list: they change between
/// builds. Every field lands exactly as the file gives it; nothing is filled in from the server.
/// </summary>
public static class PilotReleaseManifest
{
    public const string NotAnObject = "pilot.manifest_not_an_object";
    public const string KeyUnknown = "pilot.manifest_key_unknown";
    public const string KeyRepeated = "pilot.manifest_key_repeated";
    public const string KeyMissing = "pilot.manifest_key_missing";
    public const string FlagNotBoolean = "pilot.manifest_flag_not_boolean";
    public const string ValueNotValid = "pilot.manifest_value_not_valid";

    /// <summary>The manifest's keys, exactly (the pilot orchestrator's camelCase file).</summary>
    public static IReadOnlyList<string> Keys { get; } =
    [
        "appVersion", "versionCode", "gitSha", "builtAtUtc", "buildMode", "flags", "voiceModel", "sortingModel", "promptVersion",
    ];

    /// <summary>The fields, or the refusal (code and plain words naming the key or switch).</summary>
    public static (PilotReleaseFields? Fields, Error? Refusal) Read(JsonElement manifest)
    {
        if (manifest.ValueKind != JsonValueKind.Object)
        {
            return (null, Error.Validation(NotAnObject, "The release file must be one JSON object."));
        }

        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in manifest.EnumerateObject())
        {
            if (!Keys.Contains(property.Name, StringComparer.Ordinal))
            {
                return (null, Error.Validation(KeyUnknown, $"The release file has a key this list does not take: \"{property.Name}\"."));
            }

            if (!seen.Add(property.Name))
            {
                return (null, Error.Validation(KeyRepeated, $"The release file gives \"{property.Name}\" twice."));
            }
        }

        if (Keys.FirstOrDefault(k => !seen.Contains(k)) is { } missing)
        {
            return (null, Error.Validation(KeyMissing, $"The release file has no \"{missing}\"."));
        }

        var flagsElement = manifest.GetProperty("flags");
        if (flagsElement.ValueKind != JsonValueKind.Object)
        {
            return (null, Error.Validation(ValueNotValid, "\"flags\" must be an object of switch names and true or false."));
        }

        var flags = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var flag in flagsElement.EnumerateObject())
        {
            if (flag.Value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            {
                return (null, Error.Validation(FlagNotBoolean, $"The switch \"{flag.Name}\" must be true or false."));
            }

            if (!flags.TryAdd(flag.Name, flag.Value.GetBoolean()))
            {
                return (null, Error.Validation(KeyRepeated, $"The switch \"{flag.Name}\" is given twice."));
            }
        }

        var versionCode = manifest.GetProperty("versionCode");
        if (versionCode.ValueKind != JsonValueKind.Number || !versionCode.TryGetInt64(out var code))
        {
            return (null, Error.Validation(ValueNotValid, "\"versionCode\" must be a whole number."));
        }

        var texts = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var key in Keys.Where(k => k is not ("flags" or "versionCode")))
        {
            var value = manifest.GetProperty(key);
            if (value.ValueKind != JsonValueKind.String)
            {
                return (null, Error.Validation(ValueNotValid, $"\"{key}\" must be text."));
            }

            texts[key] = value.GetString()!;
        }

        return (new PilotReleaseFields(
            texts["appVersion"], code, texts["gitSha"], texts["builtAtUtc"], texts["buildMode"], flags, texts["voiceModel"],
            texts["sortingModel"], texts["promptVersion"]), null);
    }
}

/// <summary>
/// Adds one row to <c>ssf.pilot_changes</c> (plan v2 T19), typed by the team (<c>POST /admin/pilot/changes</c>) or from an app
/// build's manifest (<c>POST /admin/pilot/changes/from-manifest</c>). The words and the row's own rules are checked first; a
/// correction (or "what we saw") must name a row that exists and that no other row replaces yet. A correction of a row added from a
/// manifest keeps that row's build fields exactly (the team sends only its own fields). Nothing is ever changed or removed. No farm is
/// read (the row names none), so there is no cross-farm audit row. The route gate (tick <c>visits.mine</c> on a Platform seat) is the
/// endpoint's.
/// </summary>
public sealed class AddPilotChangeHandler(IPilotChangeStore store, IClock clock)
{
    public const string WordUnknown = AddPilotMonthlyCostHandler.WordUnknown;
    public const string ChangeNotFound = "pilot.change_not_found";
    public const string ChangeAlreadyReplaced = "pilot.change_already_replaced";
    public const string ManifestFieldsKept = "pilot.change_manifest_fields_kept";

    public async Task<Result<PilotChangeDto>> HandleAsync(AddPilotChangeCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        PilotAppPart? part = null;
        if (command.PartAffected is not null)
        {
            if (!PilotResearchWords.Part.TryParse(command.PartAffected, out var parsed))
            {
                return Fail(Error.Validation(WordUnknown, "The part affected must be one of the research events' part words."));
            }

            part = parsed;
        }

        var typed = new PilotReleaseFields(
            command.AppVersion, command.VersionCode, command.GitSha, command.BuiltAtUtc, command.BuildMode, command.Flags,
            command.VoiceModel, command.SortingModel, command.PromptVersion);
        var source = PilotChangeSource.Typed;
        var release = typed;
        if (command.ReplacesChangeId is { } replaces)
        {
            var replaced = await store.FindAsync(replaces, ct);
            if (replaced is null)
            {
                return Fail(Error.NotFound(ChangeNotFound, "The change this replaces was not found."));
            }

            if (replaced.Source == PilotChangeSource.Manifest)
            {
                if (typed.AnyGiven)
                {
                    return Fail(Error.Validation(
                        ManifestFieldsKept, "This change came from the build's release file: its build fields stay as they are; send only ours."));
                }

                (source, release) = (PilotChangeSource.Manifest, replaced.Release);
            }

            if (await store.IsReplacedAsync(replaces, ct))
            {
                return Fail(Error.Conflict(ChangeAlreadyReplaced, "This change was already replaced; replace the newer row instead."));
            }
        }

        return await AddAsync(
            new PilotChangeDraft(source, release, command.ReachedFarmersOn, command.HopedToImprove, part, command.WhatWeSaw),
            command.ActorUserId, command.ReplacesChangeId, ct);
    }

    public async Task<Result<PilotChangeDto>> HandleAsync(AddPilotChangeFromManifestCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        var (fields, refusal) = PilotReleaseManifest.Read(command.Manifest);
        if (refusal is not null)
        {
            return Fail(refusal);
        }

        return await AddAsync(
            new PilotChangeDraft(PilotChangeSource.Manifest, fields!, null, null, null, null), command.ActorUserId, null, ct);
    }

    private async Task<Result<PilotChangeDto>> AddAsync(PilotChangeDraft draft, Guid actor, Guid? replaces, CancellationToken ct)
    {
        var now = clock.UtcNow;
        if (PilotChange.Refusal(draft, now) is { } refusal)
        {
            return Fail(Error.Validation(refusal, refusal switch
            {
                PilotChange.Empty => "A change needs at least a build field, what we hoped to improve or what we saw.",
                PilotChange.VersionCodeNegative => "The version code cannot be below zero.",
                PilotChange.ReachedInFuture => "The day it reached farmers cannot be after today.",
                PilotChange.TooLong =>
                    "A field is too long: app version 32, git commit 64, build time 40, build mode 32, a model or prompt version 128, "
                    + "our words 500, at most 100 switches with names of 64.",
                _ => "This change cannot be recorded as entered.",
            }));
        }

        var change = PilotChange.Record(Guid.NewGuid(), draft, now, actor, replaces);
        if (!await store.TryAddAsync(change, ct))
        {
            return Fail(Error.Conflict(ChangeAlreadyReplaced, "Someone replaced this change just now; reload and try again."));
        }

        return Result.Success(PilotChangeDto.From(change));
    }

    private static Result<PilotChangeDto> Fail(Error error) => Result.Failure<PilotChangeDto>(error);
}
