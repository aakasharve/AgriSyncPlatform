// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using Microsoft.Extensions.Options;
using User.Application.Ports;
using User.Domain.Common;
using User.Domain.Security;

namespace User.Application.UseCases.Auth.PilotCodes;

/// <summary>What the gate hands back when a person may go on. <see cref="CodeHash"/> is set only when a stranger's code was checked
/// and must be claimed with the account; null means no code is involved (gate off, or a phone the server already knows).</summary>
public sealed record PilotCodeAdmission(string? CodeHash);

/// <summary>
/// The pilot-code gate (founder 10 Dec; architect C2/C3). With <c>Auth:PilotCodesRequired</c> ON, a phone number the server has
/// NEVER seen needs a valid, unused pilot code to open an account; a phone it knows signs in with no code. One code, one phone, for
/// life. Used by start-otp (before any SMS is sent), verify-otp (before the one-time code is checked, so a refusal never burns the
/// SMS code) and register.
///
/// <list type="bullet">
/// <item>no code → <c>PILOT_CODE_REQUIRED</c> · not found or revoked → <c>PILOT_CODE_INVALID</c> · already redeemed → <c>PILOT_CODE_USED</c></item>
/// <item>Guess limiter: <see cref="MaxWrongGuessesPerWindow"/> wrong codes per <see cref="GuessWindow"/> per client address, then
/// <c>otp.rate_limited_pilot_code</c> (HTTP 429) for that address, a right code included, until the oldest guess ages out.
/// "No code typed" is not a guess and is not counted.</item>
/// <item>The claim is NOT made here: the account is saved together with the claim by <see cref="TrySaveNewAccountAsync"/>.</item>
/// </list>
/// With the gate OFF it does nothing at all (not even a read), so every path behaves exactly as before (P11).
/// </summary>
public sealed class PilotCodeGate(
    IUserRepository users,
    IPilotCodeRepository codes,
    IPilotCodeGuessLog guesses,
    IOptions<PilotCodeOptions> options,
    IClock clock)
{
    public const int MaxWrongGuessesPerWindow = 10;
    public static readonly TimeSpan GuessWindow = TimeSpan.FromHours(1);

    /// <summary>The shared key of a request that carries no client address: one stricter budget, never none.</summary>
    private const string UnknownClientKey = "client:unknown";

    public bool Required => options.Value.PilotCodesRequired;

    public async Task<Result<PilotCodeAdmission>> AdmitAsync(
        string phoneNormalized, string? pilotCode, string? clientKey, CancellationToken ct = default)
    {
        var settings = options.Value;
        if (!settings.PilotCodesRequired)
        {
            return Result.Success(new PilotCodeAdmission(null));
        }

        // A phone the server already knows signs in with no code (a returning farmer; a code typed again is ignored).
        if (await users.ExistsByPhoneAsync(phoneNormalized, ct))
        {
            return Result.Success(new PilotCodeAdmission(null));
        }

        var normalized = PilotCodeFormat.Normalize(pilotCode);
        if (normalized.Length == 0)
        {
            return Result.Failure<PilotCodeAdmission>(UserErrors.PilotCodeRequired);
        }

        var key = string.IsNullOrWhiteSpace(clientKey) ? UnknownClientKey : clientKey;
        var now = clock.UtcNow;
        if (guesses.CountSince(key, now - GuessWindow) >= MaxWrongGuessesPerWindow)
        {
            return Result.Failure<PilotCodeAdmission>(UserErrors.PilotCodeGuessLimited);
        }

        // The startup guard has proved the key is there; a gate that is on without one must never hash with an empty key.
        var pepper = settings.PilotCodePepper;
        if (string.IsNullOrWhiteSpace(pepper))
        {
            throw new InvalidOperationException("Auth:PilotCodePepper is not set while Auth:PilotCodesRequired is on.");
        }

        var hash = PilotCodeFormat.Hash(normalized, pepper);
        var status = await codes.FindStatusAsync(hash, ct);
        switch (status)
        {
            case PilotCodeStatus.Issued:
                return Result.Success(new PilotCodeAdmission(hash));

            case PilotCodeStatus.Redeemed:
                guesses.Record(key, now);
                return Result.Failure<PilotCodeAdmission>(UserErrors.PilotCodeUsed);

            default:
                // Not found, or revoked: the same answer, so a person cannot tell a withdrawn code from a made-up one.
                guesses.Record(key, now);
                return Result.Failure<PilotCodeAdmission>(UserErrors.PilotCodeInvalid);
        }
    }

    /// <summary>
    /// Saves the new account together with the claim on its code, in one transaction. False when the code was taken in the
    /// meantime: nothing is saved and the caller answers <see cref="UserErrors.PilotCodeUsed"/>.
    /// </summary>
    public Task<bool> TrySaveNewAccountAsync(string codeHash, Guid userId, DateTime utcNow, CancellationToken ct = default) =>
        codes.TrySaveWithRedemptionAsync(codeHash, userId, utcNow, ct);
}
