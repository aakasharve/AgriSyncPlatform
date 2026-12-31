// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 7)
using System.Collections.Concurrent;
using User.Application.Ports;

namespace User.Infrastructure.Security;

/// <summary>
/// The sign-in lockout's memory: when each wrong password or code was typed, per number and kind, newest last. In-process on purpose,
/// like <see cref="InMemoryPilotCodeGuessLog"/> (one API process serves the pilot); a restart forgets, which only ever gives a guesser
/// a fresh budget, never a farmer a refusal. Bounded: at most <see cref="MaxEntriesPerKey"/> failures per key, and keys with nothing
/// recent are dropped as new ones arrive.
/// </summary>
public sealed class InMemorySignInFailureLog : ISignInFailureLog
{
    internal const int MaxEntriesPerKey = 64;
    internal const int PruneAboveKeys = 5000;

    // The longest lockout window is one hour: a failure older than this can never count.
    private static readonly TimeSpan Retention = TimeSpan.FromHours(2);

    private readonly ConcurrentDictionary<string, List<DateTime>> _byKey = new(StringComparer.Ordinal);

    public int CountSince(string key, DateTime sinceUtc)
    {
        if (!_byKey.TryGetValue(key, out var entries))
        {
            return 0;
        }

        lock (entries)
        {
            return entries.Count(at => at >= sinceUtc);
        }
    }

    public void Record(string key, DateTime utcNow)
    {
        var entries = _byKey.GetOrAdd(key, _ => []);
        lock (entries)
        {
            entries.RemoveAll(at => at < utcNow - Retention);
            entries.Add(utcNow);
            if (entries.Count > MaxEntriesPerKey)
            {
                entries.RemoveRange(0, entries.Count - MaxEntriesPerKey);
            }
        }

        if (_byKey.Count > PruneAboveKeys)
        {
            Prune(utcNow);
        }
    }

    public void Clear(string key) => _byKey.TryRemove(key, out _);

    private void Prune(DateTime utcNow)
    {
        foreach (var (key, entries) in _byKey)
        {
            bool empty;
            lock (entries)
            {
                entries.RemoveAll(at => at < utcNow - Retention);
                empty = entries.Count == 0;
            }

            if (empty)
            {
                _byKey.TryRemove(key, out _);
            }
        }
    }
}
