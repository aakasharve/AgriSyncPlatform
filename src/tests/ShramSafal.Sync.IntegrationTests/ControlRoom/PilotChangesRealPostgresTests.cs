// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19)
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Migrations;
using ShramSafal.Sync.IntegrationTests.Analytics;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.ControlRoom;

/// <summary>
/// The pilot's change log, <c>ssf.pilot_changes</c>, on a scratch database as the application role (doctrine E3: every test opens
/// with <see cref="AdminCountingRealPostgresHarness.GuardAsync"/>). What is proved: the app role reads and adds rows but can never
/// change, remove or empty one; the database refuses a source or part word it does not know, a negative version code, switches that
/// are not one JSON object, a row replacing itself and a second correction of the same row; a row added from the 14 Dec test build's
/// <c>release-manifest.json</c> (a copy in ShramSafal.Domain.Tests, nothing secret in it) lands in the database exactly as the file
/// gives it, switches and all, and "what we saw" is a new row that keeps the build's fields, with no cross-farm read; <c>Down()</c>
/// refuses while a row exists. Made-up GUIDs and words only.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotChangesRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid Staff = Id("5a01");
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);

    private const string Insert = """
        INSERT INTO ssf.pilot_changes (id, source, app_version, version_code, flags, prompt_version, part_affected, hoped_to_improve,
                                       entered_by_user_id, entered_at_utc, replaces_change_id)
        VALUES (@id, @source, 'Example: 1.0.0', @code, CAST(@flags AS jsonb), 'Example: prompt 1', @part, 'Example: what we hoped.',
                @staff, @now, @replaces);
        """;

    protected override string ScratchPrefix => "ssf_t19_changes";

    protected override Task SeedAsync(NpgsqlConnection superuser) => Task.CompletedTask;

    [SkippableFact]
    public async Task App_role_cannot_update_or_delete()
    {
        await GuardAsync();

        var id = Id("d001");
        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        await AddAsync(app, id);
        (await ScalarAsync(app, "SELECT count(*) FROM ssf.pilot_changes WHERE id = @id", ("id", id)))
            .Should().Be(1, "the app role reads and adds");

        foreach (var sql in new[]
                 {
                     "UPDATE ssf.pilot_changes SET what_we_saw = 'Example: changed.' WHERE id = @id",
                     "UPDATE ssf.pilot_changes SET flags = '{}'::jsonb WHERE id = @id",
                     "DELETE FROM ssf.pilot_changes WHERE id = @id",
                     "TRUNCATE ssf.pilot_changes",
                 })
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => ExecAsync(app, sql, ("id", id)));
            refused.SqlState.Should().Be(PostgresErrorCodes.InsufficientPrivilege, sql);
        }

        foreach (var (privilege, held) in new[]
                 {
                     ("SELECT", true), ("INSERT", true), ("UPDATE", false), ("DELETE", false), ("TRUNCATE", false),
                     ("REFERENCES", false), ("TRIGGER", false),
                 })
        {
            (await ScalarAsSuperuserAsync(
                    "SELECT CASE WHEN has_table_privilege('agrisync_app', 'ssf.pilot_changes', @p) THEN 1 ELSE 0 END",
                    ("p", privilege)))
                .Should().Be(held ? 1 : 0, $"agrisync_app {(held ? "holds" : "never holds")} {privilege}");
        }

        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_changes WHERE id = @id AND what_we_saw IS NULL AND flags = '{\"VITE_EXAMPLE\": true}'::jsonb",
                ("id", id)))
            .Should().Be(1, "the row is exactly as it was added");
        (await ScalarAsSuperuserAsync(
                "SELECT CASE WHEN c.relrowsecurity THEN 1 ELSE 0 END FROM pg_class c WHERE c.oid = 'ssf.pilot_changes'::regclass"))
            .Should().Be(0, "a staff record with no farm in it: no row-level security (RlsExemptionAllowlistTests)");

        // Down() refuses while a row exists, and changes nothing.
        var down = await Assert.ThrowsAsync<PostgresException>(() => ExecAsSuperuserAsync(AddPilotChanges.DownGuardSql));
        down.MessageText.Should().Contain("ssf.pilot_changes still holds rows");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_changes")).Should().Be(1);
    }

    [SkippableFact]
    public async Task The_database_keeps_each_changes_own_rules()
    {
        await GuardAsync();

        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();

        async Task<string> Refused(Guid id, string source = "typed", long? code = 1, string? flags = "{\"VITE_EXAMPLE\": true}",
            string? part = "voice_diary", Guid? replaces = null)
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() => AddAsync(app, id, source, code, flags, part, replaces));
            return ex.ConstraintName ?? ex.SqlState;
        }

        (await Refused(Id("d101"), source: "pasted")).Should().Be("ck_pilot_changes_source");
        (await Refused(Id("d102"), part: "everything")).Should().Be("ck_pilot_changes_part");
        (await Refused(Id("d103"), code: -1)).Should().Be("ck_pilot_changes_version_code");
        (await Refused(Id("d104"), flags: "[true]")).Should().Be("ck_pilot_changes_flags", "the switches are one object of names");
        (await Refused(Id("d105"), replaces: Id("d105"))).Should().Be("ck_pilot_changes_not_self");

        var first = Id("d111");
        await AddAsync(app, first, flags: null, part: null, code: null);
        await AddAsync(app, Id("d112"), replaces: first);
        (await Refused(Id("d113"), replaces: first)).Should().Be("ux_pilot_changes_replaces", "one correction per row");
        (await Refused(Id("d114"), replaces: Id("dfff"))).Should().Be("fk_pilot_changes_replaces");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_changes")).Should().Be(2);
    }

    [SkippableFact]
    public async Task Manifest_fields_land_verbatim_in_the_database_and_what_we_saw_keeps_them()
    {
        await GuardAsync();

        var text = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Admin", "Fixtures", "release-manifest.json"));
        using var file = JsonDocument.Parse(text);
        var expectedFlags = file.RootElement.GetProperty("flags").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetBoolean());

        var provider = BuildProvider();
        var auditBefore = await AllCrossFarmAuditRowsAsync();
        Guid builtId, sawId;
        await using (var scope = AdminScope(provider))
        {
            var handler = new AddPilotChangeHandler(scope.ServiceProvider.GetRequiredService<IPilotChangeStore>(), new FixedClock());

            var built = await handler.HandleAsync(new AddPilotChangeFromManifestCommand(Staff, file.RootElement.Clone()));
            built.IsSuccess.Should().BeTrue(built.IsSuccess ? "" : built.Error.Code);
            builtId = built.Value!.ChangeId;

            var saw = await handler.HandleAsync(new AddPilotChangeCommand(
                Staff, null, null, null, null, null, null, null, null, null, new DateOnly(2026, 12, 14), "Example: fewer missed workers.",
                "voice_diary", "Example: two farms stopped re-recording.", builtId));
            saw.IsSuccess.Should().BeTrue(saw.IsSuccess ? "" : saw.Error.Code);
            sawId = saw.Value!.ChangeId;
        }

        // Read back on a fresh scope (no tracked entity): every field exactly as the file gives it.
        await using (var scope = AdminScope(provider))
        {
            var rows = await scope.ServiceProvider.GetRequiredService<IPilotChangeStore>().ListAsync(default);
            rows.Should().HaveCount(2, "what we saw is a new row; the old row stays");
            foreach (var row in rows)
            {
                row.Source.Should().Be(PilotChangeSource.Manifest);
                row.AppVersion.Should().Be(file.RootElement.GetProperty("appVersion").GetString());
                row.VersionCode.Should().Be(file.RootElement.GetProperty("versionCode").GetInt64());
                row.GitSha.Should().Be(file.RootElement.GetProperty("gitSha").GetString());
                row.BuiltAtUtc.Should().Be(file.RootElement.GetProperty("builtAtUtc").GetString());
                row.BuildMode.Should().Be(file.RootElement.GetProperty("buildMode").GetString());
                row.VoiceModel.Should().Be("server-config");
                row.SortingModel.Should().Be("server-config");
                row.PromptVersion.Should().Be("server-config", "kept as said, never filled in from the server");
                row.Flags.Should().BeEquivalentTo(expectedFlags);
            }

            var saw = rows.Single(r => r.Id == sawId);
            (saw.ReplacesChangeId, saw.WhatWeSaw, saw.PartAffected).Should().Be(((Guid?)builtId, "Example: two farms stopped re-recording.", (PilotAppPart?)PilotAppPart.VoiceDiary));
            rows.Single(r => r.Id == builtId).WhatWeSaw.Should().BeNull("the old row is never changed");
        }

        // And in the columns themselves: the build time as text, every switch a JSON true or false.
        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_changes WHERE id = @id AND built_at_utc = '2026-12-14T04:26:32.128Z' AND version_code = 26",
                ("id", builtId)))
            .Should().Be(1);
        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_changes c, jsonb_each(c.flags) f WHERE c.id = @id AND jsonb_typeof(f.value) = 'boolean'",
                ("id", builtId)))
            .Should().Be(expectedFlags.Count);
        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_changes WHERE id = @id AND flags ->> 'VITE_SIMULATE_UNLOCK' = 'false'", ("id", builtId)))
            .Should().Be(1);

        (await AllCrossFarmAuditRowsAsync()).Should().Be(auditBefore, "a change names no farm: nothing is read across farms");
    }

    private static Task AddAsync(NpgsqlConnection app, Guid id, string source = "typed", long? code = 1,
        string? flags = "{\"VITE_EXAMPLE\": true}", string? part = "voice_diary", Guid? replaces = null) =>
        ExecAsync(app, Insert, ("id", id), ("source", source), ("code", code), ("flags", flags), ("part", part), ("staff", Staff),
            ("now", Now), ("replaces", replaces));

    private static async Task<long> ScalarAsync(NpgsqlConnection db, string sql, params (string Name, object Value)[] parameters)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    /// <summary>A made-up id of this class (never the harness's <c>G</c> range).</summary>
    private static Guid Id(string tail) => Guid.Parse($"7e19a000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }
}
