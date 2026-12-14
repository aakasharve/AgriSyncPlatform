// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B5-server; D-218 + D-223, round 2 card 8 = B)
using System.Collections.Concurrent;
using User.Application.Ports;

namespace User.Infrastructure.Security;

/// <summary>
/// The consent check's budget memory: when each client address asked, newest last. A sibling of
/// <see cref="InMemoryPilotCodeGuessLog"/> and in-process for the same reason (one API process serves the pilot); a restart forgets,
/// which only ever gives a caller a fresh budget of ten. It holds the address key and the time, never a phone number. Bounded: at most
/// <see cref="MaxEntriesPerClient"/> entries per address, and addresses with nothing recent are dropped as new ones arrive.
/// </summary>
public sealed class InMemoryConsentCheckLog : IConsentCheckLog
{
    internal const int MaxEntriesPerClient = 64;
    internal const int PruneAboveClients = 5000;

    // A check older than this can never count (the handler's window is one hour): safe to forget.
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
