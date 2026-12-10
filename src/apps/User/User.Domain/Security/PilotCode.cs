// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
namespace User.Domain.Security;

/// <summary>Stored as smallint: 0 Issued, 1 Redeemed, 2 Revoked.</summary>
public enum PilotCodeStatus : short
{
    Issued = 0,
    Redeemed = 1,
    Revoked = 2,
}

/// <summary>
/// One pilot code, as the server keeps it: only the HMAC of the code (never the code), the batch it was issued in, and, once a
/// stranger's phone has used it to open an account, WHO and WHEN. One code opens one account for life: a redeemed code is
/// never redeemed again and is never un-redeemed (a returning phone is recognised by its account, not by its code).
///
/// <para>The row is created by the <c>--issue-pilot-codes</c> command on the migration connection; the app role may only read it and
/// move it from Issued to Redeemed (grants in the <c>AddPilotCodes</c> migration). <see cref="Status"/> is the concurrency token, so two
/// phones that race one code produce one winner: the second UPDATE finds no Issued row and its whole unit of work, the account
/// insert included, rolls back.</para>
/// </summary>
public sealed class PilotCode
{
    private PilotCode()
    {
        CodeHash = string.Empty;
        BatchLabel = string.Empty;
    }

    public Guid Id { get; private set; }
    public string CodeHash { get; private set; }
    public string BatchLabel { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public PilotCodeStatus Status { get; private set; }
    public Guid? RedeemedByUserId { get; private set; }
    public DateTime? RedeemedAtUtc { get; private set; }

    public static PilotCode Issue(Guid id, string codeHash, string batchLabel, DateTime utcNow)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(codeHash);
        ArgumentException.ThrowIfNullOrWhiteSpace(batchLabel);

        return new PilotCode
        {
            Id = id,
            CodeHash = codeHash,
            BatchLabel = batchLabel,
            CreatedAtUtc = utcNow,
            Status = PilotCodeStatus.Issued,
        };
    }

    /// <summary>The account this code opened. Only an Issued code can be redeemed.</summary>
    public void Redeem(Guid userId, DateTime utcNow)
    {
        if (Status != PilotCodeStatus.Issued)
        {
            throw new InvalidOperationException($"A pilot code that is {Status} cannot be redeemed.");
        }

        Status = PilotCodeStatus.Redeemed;
        RedeemedByUserId = userId;
        RedeemedAtUtc = utcNow;
    }

    /// <summary>Withdraws a code nobody has used. A code that opened an account is not revoked: the account exists.</summary>
    public void Revoke()
    {
        if (Status == PilotCodeStatus.Redeemed)
        {
            throw new InvalidOperationException("A pilot code that opened an account cannot be revoked.");
        }

        Status = PilotCodeStatus.Revoked;
    }
}
