// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot KPI sheet, section 4; audit gap G6) - what the server's
// ai.invocation event must say about a voice parse so the pilot numbers can be read later: whether it was a recording or
// typed text, and where the time went. Numbers and fixed words only; never what he said.
using System.Text.Json;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class VoiceParseMeasurementTests
{
    [Fact]
    public async Task A_recording_is_counted_as_voice_and_typed_words_as_text()
    {
        var spoken = ParseWorld.Create(VsRig.Create());
        var typed = ParseWorld.Create(VsRig.Create());

        Assert.True((await spoken.Handler.HandleAsync(spoken.AudioCommand())).IsSuccess);
        Assert.True((await typed.Handler.HandleAsync(typed.TextCommand("आज पाणी दिलं"))).IsSuccess);

        Assert.Equal("voice", Assert.Single(spoken.Analytics.Events).Trigger);
        var text = Assert.Single(typed.Analytics.Events);
        Assert.Equal("text", text.Trigger);
        Assert.DoesNotContain("पाणी", text.PropsJson, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_typed_parse_is_noted_on_its_job_and_a_recording_is_not()
    {
        var typedRig = VsRig.Create();
        var typed = ParseWorld.Create(typedRig);
        var spokenRig = VsRig.Create();
        var spoken = ParseWorld.Create(spokenRig);

        Assert.True((await typed.Handler.HandleAsync(typed.TextCommand("आज पाणी दिलं"))).IsSuccess);
        Assert.True((await spoken.Handler.HandleAsync(spoken.AudioCommand())).IsSuccess);

        Assert.True((await typedRig.JobAsync(JobIdOf(typed))).WasTypedInput());
        Assert.False((await spokenRig.JobAsync(JobIdOf(spoken))).WasTypedInput());
    }

    [Fact]
    public async Task Only_the_known_numbers_of_the_phones_timing_line_are_kept()
    {
        var world = ParseWorld.Create(VsRig.Create());
        const string line = "stopToAck=410,stt=2400,stopToResult=7100,recording=31400,net=4g,mem=huge,upload=-1,server=5s,farmer=ramu,money=500,s3=99999999";

        Assert.True((await world.Handler.HandleAsync(world.AudioCommand() with { PhonePreviousTiming = line })).IsSuccess);

        using var props = JsonDocument.Parse(Assert.Single(world.Analytics.Events).PropsJson);
        var kept = props.RootElement.GetProperty("phonePreviousRecordingTiming");
        Assert.Equal(
            new[] { "net", "recordingMs", "stopToAckMs", "stopToResultMs", "sttMs" },
            kept.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal).ToArray());
        Assert.Equal(2400, kept.GetProperty("sttMs").GetInt32());
        Assert.Equal("4g", kept.GetProperty("net").GetString());
    }

    [Fact]
    public async Task A_phone_that_sends_no_timing_line_leaves_that_value_empty()
    {
        var world = ParseWorld.Create(VsRig.Create());

        Assert.True((await world.Handler.HandleAsync(world.AudioCommand())).IsSuccess);

        using var props = JsonDocument.Parse(Assert.Single(world.Analytics.Events).PropsJson);
        Assert.Equal(JsonValueKind.Null, props.RootElement.GetProperty("phonePreviousRecordingTiming").ValueKind);
    }

    private static Guid JobIdOf(ParseWorld world)
    {
        using var props = JsonDocument.Parse(Assert.Single(world.Analytics.Events).PropsJson);
        return props.RootElement.GetProperty("jobId").GetGuid();
    }

    [Fact]
    public async Task The_servers_own_stage_times_are_stored_with_the_parse()
    {
        var world = ParseWorld.Create(VsRig.Create());

        Assert.True((await world.Handler.HandleAsync(world.AudioCommand())).IsSuccess);

        using var props = JsonDocument.Parse(Assert.Single(world.Analytics.Events).PropsJson);
        var server = props.RootElement.GetProperty("serverTiming");
        Assert.Equal("two-stage", server.GetProperty("path").GetString());
        foreach (var stage in new[] { "s3Ms", "sttMs", "structMs", "totalMs" })
        {
            Assert.True(server.GetProperty(stage).GetInt32() >= 0);
        }
    }
}
