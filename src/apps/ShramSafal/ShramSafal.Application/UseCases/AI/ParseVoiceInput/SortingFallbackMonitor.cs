using System.Text.RegularExpressions;

namespace ShramSafal.Application.UseCases.AI.ParseVoiceInput;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1, round 12) - the fallback is LOUD. In the
/// 1,549-log test the Gemini credit ran out a third of the way through; the server switched to the backup sorter without a
/// warning and 1,700 of 2,267 calls were sorted by it, with about twice the harmful mistakes. Nobody could see it.
///
/// <para>Every time the sorter falls back, the orchestrator records it here and writes ONE warning line. This holds a
/// count since the server started and the last reason the Gemini sorter gave (its first 120 characters), and
/// <c>/ai/health</c> shows both. In memory only: a restart starts the count again, and each server instance has its own.
/// The farmer sees nothing different.</para>
/// </summary>
public static partial class SortingFallbackMonitor
{
    /// <summary>How much of a provider's reason is kept and logged.</summary>
    public const int ReasonLength = 120;

    private static long _count;
    private static string? _lastGeminiError;
    private static DateTime? _lastGeminiErrorAtUtc;
    private static readonly object Gate = new();

    /// <summary>How many times the sorter fell back to its backup since this server started.</summary>
    public static long Count => Interlocked.Read(ref _count);

    /// <summary>The last reason the Gemini sorter gave when it failed (first 120 characters); null when it never has.</summary>
    public static string? LastGeminiError
    {
        get
        {
            lock (Gate)
            {
                return _lastGeminiError;
            }
        }
    }

    /// <summary>When <see cref="LastGeminiError"/> was recorded; null when it never was.</summary>
    public static DateTime? LastGeminiErrorAtUtc
    {
        get
        {
            lock (Gate)
            {
                return _lastGeminiErrorAtUtc;
            }
        }
    }

    /// <summary>
    /// Records one fallback and returns the reason as it may be logged: one line, at most <see cref="ReasonLength"/>
    /// characters, with anything that looks like a key taken out.
    /// </summary>
    public static string Record(string primaryProvider, string backupProvider, string? reason)
    {
        var shown = Shorten(reason);
        Interlocked.Increment(ref _count);
        if (string.Equals(primaryProvider, "Gemini", StringComparison.OrdinalIgnoreCase))
        {
            lock (Gate)
            {
                _lastGeminiError = shown;
                _lastGeminiErrorAtUtc = DateTime.UtcNow;
            }
        }

        return shown;
    }

    /// <summary>One line, no key, at most 120 characters. Exposed for the tests.</summary>
    public static string Shorten(string? reason)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            return "no reason given";
        }

        var oneLine = Whitespace().Replace(KeyLike().Replace(reason, "$1$2=[hidden]"), " ").Trim();
        return oneLine.Length <= ReasonLength ? oneLine : oneLine[..ReasonLength];
    }

    /// <summary>For the tests only: back to "never fell back".</summary>
    public static void Reset()
    {
        Interlocked.Exchange(ref _count, 0);
        lock (Gate)
        {
            _lastGeminiError = null;
            _lastGeminiErrorAtUtc = null;
        }
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();

    // "key=AIza...", "api_key: ...", "Bearer ...": a secret never reaches a log line or the health answer.
    [GeneratedRegex(@"(?i)\b(key|api[_-]?key|token|authorization)\b\s*[=:]\s*[^\s&""',;]+|\b(bearer)\s+[^\s&""',;]+")]
    private static partial Regex KeyLike();
}
