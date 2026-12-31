using Xunit;

namespace ShramSafal.Domain.Tests.AI;

/// <summary>
/// R17 release review item 19 — the voice-split and transcoder proofs need a real ffmpeg on PATH.
/// <para>
/// A developer machine without ffmpeg reports them Skipped (never Passed). A machine that is MEANT to have it — CI,
/// which installs ffmpeg and sets <c>AGRISYNC_REQUIRE_FFMPEG=1</c> — FAILS them instead, so a broken install can never
/// turn the long-recording proofs back into silent skips on the merge gate.
/// </para>
/// </summary>
internal static class FfmpegRequirement
{
    public const string RequireVariable = "AGRISYNC_REQUIRE_FFMPEG";

    public static void SkipOrFailWhenMissing(string reason) => SkipOrFailWhenMissing(OnPath(), reason);

    public static void SkipOrFailWhenMissing(bool available, string reason) =>
        Decide(available, Environment.GetEnvironmentVariable(RequireVariable), reason);

    internal static void Decide(bool available, string? requireFlag, string reason)
    {
        if (available)
        {
            return;
        }

        if (string.Equals(requireFlag?.Trim(), "1", StringComparison.Ordinal))
        {
            Assert.Fail($"{RequireVariable}=1 but ffmpeg is not on PATH, so this proof cannot run: {reason}");
        }

        Skip.If(true, reason);
    }

    public static bool OnPath()
    {
        var names = OperatingSystem.IsWindows() ? new[] { "ffmpeg.exe" } : ["ffmpeg"];
        return (Environment.GetEnvironmentVariable("PATH") ?? string.Empty)
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
            .Any(dir => names.Any(n => File.Exists(Path.Combine(dir.Trim(), n))));
    }
}
