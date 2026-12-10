// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using User.Domain.Security;

namespace User.Application.Ports;

/// <summary>
/// The pilot-code table, as the sign-in doors need it. The app role may only read a code and move it from Issued to Redeemed
/// (grants in the <c>AddPilotCodes</c> migration); codes are issued by the <c>--issue-pilot-codes</c> command, never by a route.
/// </summary>
public interface IPilotCodeRepository
{
    /// <summary>The state of the code whose hash this is, or null when there is no such code.</summary>
    Task<PilotCodeStatus?> FindStatusAsync(string codeHash, CancellationToken ct = default);

    /// <summary>
    /// Saves the pending new account (whatever the caller has just added: the user, and at register the first session) AND claims
    /// the code for it, in ONE database transaction: <c>UPDATE ... SET status = 1, redeemed_by_user_id, redeemed_at_utc WHERE
    /// id = @id AND status = 0</c>. When no Issued row is left to claim (the other phone won), nothing is saved, the account included,
    /// and this returns false. Asks for an outcome, never a SQLSTATE (E2).
    /// </summary>
    Task<bool> TrySaveWithRedemptionAsync(string codeHash, Guid userId, DateTime utcNow, CancellationToken ct = default);
}

/// <summary>
/// A short memory of wrong pilot codes per client address: the guess limiter's store. In-process (one API process in the pilot).
/// The 10-an-hour decision lives in the gate; this only counts.
/// </summary>
public interface IPilotCodeGuessLog
{
    /// <summary>How many wrong guesses this client made at or after <paramref name="sinceUtc"/>.</summary>
    int CountSince(string clientKey, DateTime sinceUtc);

    void Record(string clientKey, DateTime utcNow);
}
