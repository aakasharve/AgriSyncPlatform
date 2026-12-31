// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 7) - the sign-in lockout for hand-built handlers.
using AgriSync.BuildingBlocks.Abstractions;
using User.Application.Ports;
using User.Application.UseCases.Auth;

namespace UserDomainTests;

/// <summary>A lockout with an empty memory (nothing locked) for tests that build LoginHandler / VerifyOtpHandler by hand.</summary>
internal static class SignInLockoutTestKit
{
    public static SignInLockout Fresh() => new(new ListFailureLog(), new WallClock());

    public static SignInLockout Over(ISignInFailureLog log, IClock clock) => new(log, clock);

    internal sealed class ListFailureLog : ISignInFailureLog
    {
        private readonly Dictionary<string, List<DateTime>> _byKey = [];

        public int CountSince(string key, DateTime sinceUtc) =>
            _byKey.TryGetValue(key, out var at) ? at.Count(t => t >= sinceUtc) : 0;

        public void Record(string key, DateTime utcNow)
        {
            if (!_byKey.TryGetValue(key, out var at))
            {
                _byKey[key] = at = [];
            }

            at.Add(utcNow);
        }

        public void Clear(string key) => _byKey.Remove(key);
    }

    private sealed class WallClock : IClock
    {
        public DateTime UtcNow => DateTime.UtcNow;
    }
}
