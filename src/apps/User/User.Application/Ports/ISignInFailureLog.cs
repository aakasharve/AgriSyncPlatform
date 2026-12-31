namespace User.Application.Ports;

/// <summary>
/// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 7, "no per-account lockout") - when each wrong
/// password or wrong sign-in code was typed for one phone number, newest last. Keyed by <see cref="SignInLockout"/>'s own keys
/// (the normalised number and what was being tried), never by address: a guesser who changes address still meets the same count.
/// </summary>
public interface ISignInFailureLog
{
    /// <summary>How many failures were recorded under <paramref name="key"/> at or after <paramref name="sinceUtc"/>.</summary>
    int CountSince(string key, DateTime sinceUtc);

    void Record(string key, DateTime utcNow);

    /// <summary>A success forgets the earlier failures of that key.</summary>
    void Clear(string key);
}
