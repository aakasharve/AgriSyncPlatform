// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using Microsoft.EntityFrameworkCore;
using User.Application.Ports;
using User.Domain.Security;

namespace User.Infrastructure.Persistence.Repositories;

/// <summary>
/// The pilot-code table. <c>pilot_codes</c> carries no row security: it holds hashes only, and the sign-in routes that read it are
/// anonymous. The app role holds SELECT and UPDATE on it and nothing else (migration <c>AddPilotCodes</c>).
/// </summary>
internal sealed class PilotCodeRepository(UserDbContext db) : IPilotCodeRepository
{
    public async Task<PilotCodeStatus?> FindStatusAsync(string codeHash, CancellationToken ct = default)
    {
        var status = await db.PilotCodes
            .AsNoTracking()
            .Where(c => c.CodeHash == codeHash)
            .Select(c => (PilotCodeStatus?)c.Status)
            .FirstOrDefaultAsync(ct);
        return status;
    }

    /// <summary>
    /// ONE SaveChanges: the unit of work holds the new user (and, at register, its first session) that the caller just added, plus
    /// the code moved from Issued to Redeemed. EF sends them in one transaction, and the code's UPDATE is
    /// <c>... WHERE id = @id AND status = 0</c> (<c>status</c> is the concurrency token), so when another phone redeemed the code first the
    /// UPDATE touches no row, EF raises <see cref="DbUpdateConcurrencyException"/>, and the whole transaction, the account included, rolls back.
    /// </summary>
    public async Task<bool> TrySaveWithRedemptionAsync(string codeHash, Guid userId, DateTime utcNow, CancellationToken ct = default)
    {
        var code = await db.PilotCodes.FirstOrDefaultAsync(c => c.CodeHash == codeHash, ct);
        if (code is null || code.Status != PilotCodeStatus.Issued)
        {
            DiscardPendingAccount();
            return false;
        }

        code.Redeem(userId, utcNow);
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateConcurrencyException)
        {
            DiscardPendingAccount();
            return false;
        }
    }

    /// <summary>Forget everything this unit of work had staged (the new account, its session): a refused claim leaves no trace in the context.</summary>
    private void DiscardPendingAccount() => db.ChangeTracker.Clear();
}
