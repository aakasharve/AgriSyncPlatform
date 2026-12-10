// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using System.Collections.Concurrent;
using User.Application.Ports;

namespace User.Infrastructure.Security;

/// <summary>
/// The guess limiter's memory: when each client address typed a wrong pilot code, newest last. In-process on purpose, like the
/// ASP.NET rate limiter that guards every auth route (one API process serves the pilot); a restart forgets, which only ever
/// gives a guesser a fresh budget of ten, never a farmer a refusal. Bounded: at most <see cref="MaxEntriesPerClient"/> guesses
/// are kept per address, and addresses with nothing recent are dropped as new ones arrive.
/// </summary>
public sealed class InMemoryPilotCodeGuessLog : IPilotCodeGuessLog
{
    internal const int MaxEntriesPerClient = 64;
    internal const int PruneAboveClients = 5000;

    // A guess older than this can never count (the gate's window is one hour): safe to forget.
    private static readonly TimeSpan Retention = TimeSpan.FromHours(2);

    private readonly ConcurrentDictionary<string, List<DateTime>> _byClient = new(StringComparer.Ordinal);

    public int CountSince(string clientKey, DateTime sinceUtc)
    {
        if (!_byClient.TryGetValue(clientKey, out var entries))
        {
            return 0;
        }

        lock (entries)
        {
            return entries.Count(at => at >= sinceUtc);
        }
    }

    public void Record(string clientKey, DateTime utcNow)
    {
        var entries = _byClient.GetOrAdd(clientKey, _ => []);
        lock (entries)
        {
            entries.RemoveAll(at => at < utcNow - Retention);
            entries.Add(utcNow);
            if (entries.Count > MaxEntriesPerClient)
            {
                entries.RemoveRange(0, entries.Count - MaxEntriesPerClient);
            }
        }

        if (_byClient.Count > PruneAboveClients)
        {
            Prune(utcNow);
        }
    }

    private void Prune(DateTime utcNow)
    {
        foreach (var (key, entries) in _byClient)
        {
            bool empty;
            lock (entries)
            {
                entries.RemoveAll(at => at < utcNow - Retention);
                empty = entries.Count == 0;
            }

            if (empty)
            {
                _byClient.TryRemove(key, out _);
            }
        }
    }
}
