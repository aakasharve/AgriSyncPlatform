using Xunit;

namespace ShramSafal.Domain.Tests.AI;

/// <summary>
/// R17 release review item 19 — on a machine that is MEANT to have ffmpeg (CI sets
/// <c>AGRISYNC_REQUIRE_FFMPEG=1</c>), a missing ffmpeg must FAIL the voice-split proofs, never skip them:
/// a skip on the gate read as "nothing to prove", and the splitter went unproven on every run.
/// </summary>
public sealed class FfmpegRequirementTests
{
    [Fact]
    public void Ffmpeg_present_runs_the_test_whatever_the_flag()
    {
        Assert.Null(Record.Exception(() => FfmpegRequirement.Decide(available: true, requireFlag: null, "why")));
        Assert.Null(Record.Exception(() => FfmpegRequirement.Decide(available: true, requireFlag: "1", "why")));
    }

    [Fact]
    public void Ffmpeg_missing_and_not_required_skips_with_the_reason()
    {
        var ex = Record.Exception(() => FfmpegRequirement.Decide(available: false, requireFlag: null, "no ffmpeg here"));
        var skip = Assert.IsType<SkipException>(ex);
        Assert.Equal("no ffmpeg here", skip.Message);
    }

    [Fact]
    public void Ffmpeg_missing_when_required_fails_and_says_why()
    {
        var ex = Record.Exception(() => FfmpegRequirement.Decide(available: false, requireFlag: "1", "no ffmpeg here"));
        Assert.NotNull(ex);
        Assert.IsNotType<SkipException>(ex);
        Assert.Contains("AGRISYNC_REQUIRE_FFMPEG=1", ex!.Message);
        Assert.Contains("ffmpeg is not on PATH", ex.Message);
        Assert.Contains("no ffmpeg here", ex.Message);
    }
}
