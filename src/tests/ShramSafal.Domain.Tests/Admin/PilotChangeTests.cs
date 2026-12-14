// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19)
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

/// <summary>
/// The pilot's change log: a row added from an app build's <c>release-manifest.json</c> keeps every field exactly as the file gives
/// it (the fixture is a copy of the 14 Dec test build's file: nothing secret in it), any key the file should not have is refused (the
/// Play release's snake_case manifest too), any switch that is not true or false is refused, the switch names are never a list,
/// <c>server-config</c> is kept as said, a typed change needs no manifest, and "what we saw" comes later as a row that replaces.
/// Made-up GUIDs and words only.
/// </summary>
public sealed class PilotChangeTests
{
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private static readonly Guid Staff = Guid.Parse("7e190000-0000-4000-8000-00000000a5a1");

    private static string Fixture() =>
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Admin", "Fixtures", "release-manifest.json"));

    private static JsonElement Json(string text)
    {
        using var doc = JsonDocument.Parse(text);
        return doc.RootElement.Clone();
    }

    [Fact]
    public async Task Manifest_fields_land_verbatim()
    {
        var text = Fixture();
        var store = new MemoryStore();
        var r = await Handler(store).HandleAsync(new AddPilotChangeFromManifestCommand(Staff, Json(text)));

        r.IsSuccess.Should().BeTrue(r.IsSuccess ? string.Empty : r.Error.Code);
        var row = store.Rows.Should().ContainSingle().Subject;
        row.Source.Should().Be(PilotChangeSource.Manifest);

        // Every field exactly as the file gives it, read back from the file itself (not from a copy of its values).
        var file = Json(text);
        row.AppVersion.Should().Be(file.GetProperty("appVersion").GetString()).And.Be("1.0.18-test");
        row.VersionCode.Should().Be(file.GetProperty("versionCode").GetInt64()).And.Be(26);
        row.GitSha.Should().Be(file.GetProperty("gitSha").GetString());
        row.BuiltAtUtc.Should().Be(file.GetProperty("builtAtUtc").GetString()).And.Be("2026-12-14T04:26:32.128Z",
            "the build time is kept as the text the build wrote, never re-formatted");
        row.BuildMode.Should().Be("fieldtest");
        row.VoiceModel.Should().Be(file.GetProperty("voiceModel").GetString());
        row.SortingModel.Should().Be(file.GetProperty("sortingModel").GetString());
        row.PromptVersion.Should().Be(file.GetProperty("promptVersion").GetString());
        var flags = file.GetProperty("flags").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetBoolean());
        flags.Should().HaveCount(11);
        row.Flags.Should().BeEquivalentTo(flags, "every switch, by its own name, with its own value");
        row.Flags!["VITE_SIMULATE_UNLOCK"].Should().BeFalse();
        (row.ReachedFarmersOn, row.HopedToImprove, row.PartAffected, row.WhatWeSaw).Should().Be(((DateOnly?)null, (string?)null, (PilotAppPart?)null, (string?)null),
            "the team's own fields wait for the team");

        // Switch names are never a list: a build with switches no one has seen before lands the same way.
        var renamed = text.Replace("VITE_DAILY_LOOP", "VITE_SOMETHING_NEW_NEXT_WEEK", StringComparison.Ordinal);
        var next = await Handler(store).HandleAsync(new AddPilotChangeFromManifestCommand(Staff, Json(renamed)));
        next.IsSuccess.Should().BeTrue(next.IsSuccess ? string.Empty : next.Error.Code);
        next.Value!.Flags.Should().ContainKey("VITE_SOMETHING_NEW_NEXT_WEEK").And.NotContainKey("VITE_DAILY_LOOP");
    }

    [Fact]
    public async Task Unknown_key_refused()
    {
        var store = new MemoryStore();
        var text = Fixture();

        // An APK hash is not a key of this file.
        var withHash = text.Replace("\"buildMode\"", "\"apkSha256\": \"Example-not-a-real-hash\",\n  \"buildMode\"", StringComparison.Ordinal);
        await Refused(store, withHash, PilotReleaseManifest.KeyUnknown, "apkSha256");

        // A key with the right meaning but the wrong spelling.
        await Refused(store, text.Replace("\"appVersion\"", "\"AppVersion\"", StringComparison.Ordinal), PilotReleaseManifest.KeyUnknown, "AppVersion");

        // The Play release's snake_case manifest (release-build.yml) is a different file: refused at its first key.
        const string PlayRelease = """
            {
              "git_sha": "0000000000000000000000000000000000000000",
              "apk_sha256": "Example-not-a-real-hash",
              "aab_sha256": "Example-not-a-real-hash",
              "web_manifest_sha256": "Example-not-a-real-hash",
              "node_cap_sync_and_gradle": "v24.0.0",
              "built_at_utc": "2026-12-14T04:26:32.128000Z"
            }
            """;
        await Refused(store, PlayRelease, PilotReleaseManifest.KeyUnknown, "git_sha");

        // Not one object; a key missing; a key twice; a value of the wrong kind: each its own code.
        await Refused(store, "[1, 2]", PilotReleaseManifest.NotAnObject, null);
        await Refused(store, text.Replace("\"buildMode\": \"fieldtest\",", string.Empty, StringComparison.Ordinal), PilotReleaseManifest.KeyMissing, "buildMode");
        await Refused(store, text.Replace("\"buildMode\": \"fieldtest\",", "\"buildMode\": \"fieldtest\", \"buildMode\": \"release\",", StringComparison.Ordinal),
            PilotReleaseManifest.KeyRepeated, "buildMode");
        await Refused(store, text.Replace("\"versionCode\": 26", "\"versionCode\": \"26\"", StringComparison.Ordinal), PilotReleaseManifest.ValueNotValid, "versionCode");
        await Refused(store, text.Replace("\"versionCode\": 26", "\"versionCode\": 26.5", StringComparison.Ordinal), PilotReleaseManifest.ValueNotValid, "versionCode");

        store.Rows.Should().BeEmpty("nothing refused is written");
    }

    [Fact]
    public async Task Flag_value_not_boolean_refused()
    {
        var store = new MemoryStore();
        var text = Fixture();
        foreach (var value in new[] { "\"true\"", "1", "0", "null", "{}", "[true]" })
        {
            await Refused(store, text.Replace("\"VITE_SIMULATE_UNLOCK\": false", $"\"VITE_SIMULATE_UNLOCK\": {value}", StringComparison.Ordinal),
                PilotReleaseManifest.FlagNotBoolean, "VITE_SIMULATE_UNLOCK");
        }

        const string FlagsNotAnObject = """
            {"appVersion":"1.0.0-test","versionCode":1,"gitSha":"0000000","builtAtUtc":"2026-12-14T00:00:00Z","buildMode":"fieldtest",
             "flags":[],"voiceModel":"server-config","sortingModel":"server-config","promptVersion":"server-config"}
            """;
        await Refused(store, FlagsNotAnObject, PilotReleaseManifest.ValueNotValid, "flags");
        store.Rows.Should().BeEmpty();
    }

    [Fact]
    public async Task Server_config_prompt_version_kept_as_said()
    {
        var store = new MemoryStore();
        var r = await Handler(store).HandleAsync(new AddPilotChangeFromManifestCommand(Staff, Json(Fixture())));

        r.IsSuccess.Should().BeTrue();
        r.Value!.PromptVersion.Should().Be("server-config", "the build did not know it: kept as said, never filled in from the server");
        r.Value.VoiceModel.Should().Be("server-config");
        r.Value.SortingModel.Should().Be("server-config");

        // The first change that names the models needs a voice check; the next with the same words does not.
        var first = store.Rows.Single();
        PilotChange.NeedingVoiceCheck(store.Rows, [], Now.AddMinutes(1)).Should().Equal([first.Id]);
        var same = await Handler(store, Now.AddHours(1)).HandleAsync(new AddPilotChangeFromManifestCommand(Staff, Json(
            Fixture().Replace("\"versionCode\": 26", "\"versionCode\": 27", StringComparison.Ordinal))));
        same.IsSuccess.Should().BeTrue();
        PilotChange.NeedingVoiceCheck(store.Rows, [], Now.AddHours(2)).Should().Equal([first.Id], "server-config again: nothing said changed");
    }

    [Fact]
    public async Task Typed_entry_allowed_without_manifest()
    {
        var store = new MemoryStore();
        var typed = await Handler(store).HandleAsync(Typed() with
        {
            PromptVersion = "  Example: sorting prompt 8  ",
            ReachedFarmersOn = new DateOnly(2026, 12, 13),
            HopedToImprove = "Example: fewer amounts read as workers.",
            PartAffected = "voice_diary",
        });

        typed.IsSuccess.Should().BeTrue(typed.IsSuccess ? string.Empty : typed.Error.Code);
        typed.Value!.Source.Should().Be("typed");
        typed.Value.PromptVersion.Should().Be("Example: sorting prompt 8", "the team's words, trimmed");
        typed.Value.AppVersion.Should().BeNull("no app build: nothing invented");
        typed.Value.PartAffected.Should().Be("voice_diary");

        (await Handler(store).HandleAsync(Typed())).Error.Code.Should().Be(PilotChange.Empty, "a change that says nothing is refused");
        (await Handler(store).HandleAsync(Typed() with { HopedToImprove = "Example.", PartAffected = "everything" }))
            .Error.Code.Should().Be(AddPilotChangeHandler.WordUnknown);
        (await Handler(store).HandleAsync(Typed() with { HopedToImprove = "Example.", ReachedFarmersOn = new DateOnly(2026, 12, 15) }))
            .Error.Code.Should().Be(PilotChange.ReachedInFuture);
        (await Handler(store).HandleAsync(Typed() with { HopedToImprove = new string('a', 501) })).Error.Code.Should().Be(PilotChange.TooLong);
        store.Rows.Should().HaveCount(1);
    }

    [Fact]
    public async Task What_we_saw_replaces_and_a_manifest_rows_build_fields_are_kept()
    {
        var store = new MemoryStore();
        var built = await Handler(store).HandleAsync(new AddPilotChangeFromManifestCommand(Staff, Json(Fixture())));
        built.IsSuccess.Should().BeTrue();

        // The team cannot retype the build's fields in a correction of a manifest row.
        (await Handler(store).HandleAsync(Typed() with { AppVersion = "1.0.19", ReplacesChangeId = built.Value!.ChangeId }))
            .Error.Code.Should().Be(AddPilotChangeHandler.ManifestFieldsKept);

        var saw = await Handler(store, Now.AddHours(1)).HandleAsync(Typed() with
        {
            ReachedFarmersOn = new DateOnly(2026, 12, 13),
            HopedToImprove = "Example: fewer missed workers.",
            WhatWeSaw = "Example: two farms stopped re-recording.",
            ReplacesChangeId = built.Value.ChangeId,
        });
        saw.IsSuccess.Should().BeTrue(saw.IsSuccess ? string.Empty : saw.Error.Code);
        saw.Value!.Source.Should().Be("manifest", "the build's fields are still the manifest's");
        saw.Value.AppVersion.Should().Be("1.0.18-test");
        saw.Value.Flags.Should().BeEquivalentTo(built.Value.Flags);
        saw.Value.WhatWeSaw.Should().Be("Example: two farms stopped re-recording.");

        (await Handler(store).HandleAsync(Typed() with { WhatWeSaw = "Example.", ReplacesChangeId = built.Value.ChangeId }))
            .Error.Code.Should().Be(AddPilotChangeHandler.ChangeAlreadyReplaced);
        (await Handler(store).HandleAsync(Typed() with { WhatWeSaw = "Example.", ReplacesChangeId = Guid.Parse("7e190000-0000-4000-8000-00000000ffff") }))
            .Error.Code.Should().Be(AddPilotChangeHandler.ChangeNotFound);

        store.Rows.Should().HaveCount(2, "the old row stays");
        PilotChange.Current(store.Rows, Now.AddDays(1)).Should().ContainSingle().Which.Id.Should().Be(saw.Value.ChangeId);
    }

    [Fact]
    public void A_release_that_changed_the_voice_needs_a_check_until_one_is_made_after_it_reached_farmers()
    {
        PilotChange Change(DateTime at, string? voice, string? sorting = "Example: sorting 1", string? prompt = "Example: prompt 1",
            DateOnly? reached = null) =>
            PilotChange.Record(Guid.NewGuid(), new PilotChangeDraft(PilotChangeSource.Typed,
                PilotReleaseFields.None with { VoiceModel = voice, SortingModel = sorting, PromptVersion = prompt }, reached,
                "Example: what we hoped.", null, null),
                at, Staff, null);
        PilotVoiceCheck Check(DateOnly on, DateTime at) =>
            PilotVoiceCheck.Record(Guid.NewGuid(), PilotVoiceCheckTests.Draft(on: on), at, Staff, null);

        var r1 = Change(Now.AddDays(-10), "Example: speech 1", reached: new DateOnly(2026, 12, 4));
        var r2 = Change(Now.AddDays(-6), "Example: speech 1", reached: new DateOnly(2026, 12, 8)); // nothing changed
        var r3 = Change(Now.AddDays(-3), "Example: speech 1", prompt: "Example: prompt 2", reached: new DateOnly(2026, 12, 11));
        var r4 = Change(Now.AddDays(-2), null, null, null); // a typed change saying nothing of the voice: changes nothing
        var rows = new[] { r1, r2, r3, r4 };

        PilotChange.NeedingVoiceCheck(rows, [], Now).Should().Equal([r1.Id, r3.Id], "the first models ever given, and the new prompt");

        var before = Check(new DateOnly(2026, 12, 10), Now.AddDays(-4));
        PilotChange.NeedingVoiceCheck(rows, [before], Now).Should().Equal([r3.Id], "a check on 10 Dec clears r1 (4 Dec), not r3 (11 Dec)");

        var after = Check(new DateOnly(2026, 12, 11), Now.AddDays(-1));
        PilotChange.NeedingVoiceCheck(rows, [before, after], Now).Should().BeEmpty("a check on the day it reached farmers clears it");
        PilotChange.NeedingVoiceCheck(rows, [before, after], Now.AddDays(-1)).Should().Equal([r3.Id], "a check entered later is not yet there");
    }

    private static async Task Refused(MemoryStore store, string text, string code, string? named)
    {
        var r = await Handler(store).HandleAsync(new AddPilotChangeFromManifestCommand(Staff, Json(text)));
        r.IsSuccess.Should().BeFalse(code);
        r.Error.Code.Should().Be(code);
        r.Error.Kind.Should().Be(ErrorKind.Validation);
        if (named is not null)
        {
            r.Error.Description.Should().Contain(named, "the refusal names the key or switch");
        }
    }

    private static AddPilotChangeCommand Typed() =>
        new(Staff, null, null, null, null, null, null, null, null, null, null, null, null, null, null);

    private static AddPilotChangeHandler Handler(MemoryStore store, DateTime? now = null) => new(store, new Clock(now ?? Now));

    private sealed class Clock(DateTime now) : IClock
    {
        public DateTime UtcNow => now;
    }

    private sealed class MemoryStore : IPilotChangeStore
    {
        public List<PilotChange> Rows { get; } = [];

        public Task<PilotChange?> FindAsync(Guid changeId, CancellationToken ct) => Task.FromResult(Rows.FirstOrDefault(r => r.Id == changeId));

        public Task<bool> IsReplacedAsync(Guid changeId, CancellationToken ct) => Task.FromResult(Rows.Any(r => r.ReplacesChangeId == changeId));

        public Task<bool> TryAddAsync(PilotChange change, CancellationToken ct)
        {
            if (change.ReplacesChangeId is { } r && Rows.Any(x => x.ReplacesChangeId == r)) return Task.FromResult(false);
            Rows.Add(change);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotChange>> ListAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<PilotChange>>(Rows.ToList());
    }
}
