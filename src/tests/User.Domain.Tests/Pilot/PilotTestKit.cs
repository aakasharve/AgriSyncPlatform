// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1) - the doubles the pilot-code tests share.
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.Extensions.Options;
using User.Application.Ports;
using User.Application.Ports.External;
using User.Application.UseCases.Auth.PilotCodes;
using User.Domain.Security;
using DomainUser = global::User.Domain.Identity.User;
using DomainRefreshToken = global::User.Domain.Security.RefreshToken;

namespace UserDomainTests.Pilot;

internal static class PilotTestKit
{
    public static readonly string Pepper = new string('p', 8) + "-test-pepper-0123456789-abcdef";
    public static readonly DateTime T0 = new(2026, 12, 10, 6, 0, 0, DateTimeKind.Utc);

    public static PilotCodeOptions OnOptions() => new() { PilotCodesRequired = true, PilotCodePepper = Pepper };

    /// <summary>The gate as the older hand-built hosts need it: OFF, so they behave exactly as they always did.</summary>
    public static PilotCodeGate OffGate() => new PilotWorld(gateOn: false).Gate;
}

/// <summary>One phone-number book + one code table + one guess log: the world the gate and handlers act on.</summary>
internal sealed class PilotWorld
{
    public PilotWorld(bool gateOn = true, DateTime? now = null)
    {
        Now = now ?? PilotTestKit.T0;
        Clock = new MovingClock(() => Now);
        Users = new FakeUsers();
        Codes = new FakePilotCodes(Users);
        Log = new FakeGuessLog();
        Options = Microsoft.Extensions.Options.Options.Create(gateOn ? PilotTestKit.OnOptions() : new PilotCodeOptions());
        Gate = new PilotCodeGate(Users, Codes, Log, Options, Clock);
    }

    public DateTime Now { get; set; }
    public IClock Clock { get; }
    public FakeUsers Users { get; }
    public FakePilotCodes Codes { get; }
    public FakeGuessLog Log { get; }
    public IOptions<PilotCodeOptions> Options { get; }
    public PilotCodeGate Gate { get; }

    /// <summary>Puts one Issued code in the table and returns the code as it is shown to a person.</summary>
    public string IssueCode(PilotCodeStatus status = PilotCodeStatus.Issued)
    {
        var shown = PilotCodeFormat.Generate();
        Codes.Rows[PilotCodeFormat.Hash(shown, PilotTestKit.Pepper)] = status;
        return shown;
    }
}

internal sealed class MovingClock(Func<DateTime> now) : IClock
{
    public DateTime UtcNow => now();
}

/// <summary>Known phones, plus a "staged" user that only becomes real when its unit of work is saved (as EF does).</summary>
internal sealed class FakeUsers : IUserRepository
{
    public Dictionary<string, DomainUser> ByPhone { get; } = new();
    public List<DomainUser> Staged { get; } = [];
    public int ExistsCalls { get; private set; }
    public int PlainSaveCalls { get; private set; }

    /// <summary>R14 B5-server: how many times a person was looked up by id or number (the consent check's "never asked").</summary>
    public int LookupCalls { get; private set; }

    public void Know(string phone)
    {
        ByPhone[phone] = DomainUser.Register(new UserId(Guid.NewGuid()), User.Domain.Identity.PhoneNumber.Create(phone), "Known Person", "hash", PilotTestKit.T0);
    }

    public Task<DomainUser?> GetByIdAsync(Guid id, CancellationToken ct = default)
    {
        LookupCalls++;
        return Task.FromResult(ByPhone.Values.FirstOrDefault(u => u.Id.Value == id));
    }

    public Task<DomainUser?> GetByPhoneAsync(string phone, CancellationToken ct = default)
    {
        LookupCalls++;
        return Task.FromResult(ByPhone.GetValueOrDefault(phone));
    }

    public Task<bool> ExistsByPhoneAsync(string phone, CancellationToken ct = default)
    {
        ExistsCalls++;
        return Task.FromResult(ByPhone.ContainsKey(phone));
    }

    public Task AddAsync(DomainUser user, CancellationToken ct = default)
    {
        Staged.Add(user);
        return Task.CompletedTask;
    }

    /// <summary>The plain save: persists whatever is staged (the path used when no pilot code is involved).</summary>
    public Task SaveChangesAsync(CancellationToken ct = default)
    {
        PlainSaveCalls++;
        Persist();
        return Task.CompletedTask;
    }

    public void Persist()
    {
        foreach (var user in Staged)
        {
            ByPhone[user.Phone.Value] = user;
        }

        Staged.Clear();
    }

    public void Discard() => Staged.Clear();
}

/// <summary>The code table. A save with a redemption persists the staged user AND flips the code, or neither (one transaction).</summary>
internal sealed class FakePilotCodes(FakeUsers users) : IPilotCodeRepository
{
    public Dictionary<string, PilotCodeStatus> Rows { get; } = new();
    public List<(string Hash, Guid UserId)> Redemptions { get; } = [];
    public int FindCalls { get; private set; }

    /// <summary>Set to simulate the other phone winning the race between this phone's admission and its save.</summary>
    public bool LoseTheRace { get; set; }

    public Task<PilotCodeStatus?> FindStatusAsync(string codeHash, CancellationToken ct = default)
    {
        FindCalls++;
        return Task.FromResult(Rows.TryGetValue(codeHash, out var status) ? (PilotCodeStatus?)status : null);
    }

    public Task<bool> TrySaveWithRedemptionAsync(string codeHash, Guid userId, DateTime utcNow, CancellationToken ct = default)
    {
        if (LoseTheRace || !Rows.TryGetValue(codeHash, out var status) || status != PilotCodeStatus.Issued)
        {
            users.Discard();
            return Task.FromResult(false);
        }

        Rows[codeHash] = PilotCodeStatus.Redeemed;
        Redemptions.Add((codeHash, userId));
        users.Persist();
        return Task.FromResult(true);
    }
}

internal sealed class FakeGuessLog : IPilotCodeGuessLog
{
    public List<(string Key, DateTime At)> Entries { get; } = [];

    public int CountSince(string clientKey, DateTime sinceUtc) => Entries.Count(e => e.Key == clientKey && e.At >= sinceUtc);

    public void Record(string clientKey, DateTime utcNow) => Entries.Add((clientKey, utcNow));
}

internal sealed class CountingSms : ISmsSender
{
    public List<string> Sent { get; } = [];

    public Task<Result<SmsDispatchReceipt>> SendOtpAsync(string phoneNumberInternational, string otpCode, CancellationToken cancellationToken = default)
    {
        Sent.Add(phoneNumberInternational);
        return Task.FromResult(Result.Success(new SmsDispatchReceipt("req-1", "test")));
    }
}

/// <summary>Hashes as "h:" + text, so a test can put a known OTP in a challenge and verify it.</summary>
internal sealed class PlainHasher : IPasswordHasher
{
    public string Hash(string plainText) => "h:" + plainText;
    public bool Verify(string plainText, string hash) => hash == "h:" + plainText;
}

internal sealed class ListOtps : IOtpChallengeRepository
{
    public List<OtpChallenge> Rows { get; } = [];

    public Task AddAsync(OtpChallenge challenge, CancellationToken ct = default)
    {
        Rows.Add(challenge);
        return Task.CompletedTask;
    }

    // The 10 Dec join: the OTP port is per door (CR-3 S-A1) and counts a guess before checking it (S-A2).
    public Task<OtpChallenge?> GetPendingByPhoneAsync(string p, OtpPurpose purpose, CancellationToken ct = default) =>
        Task.FromResult(Rows.LastOrDefault(r => r.PhoneNumberNormalized == p && r.Purpose == purpose && r.Status == OtpChallengeStatus.Pending));

    public Task<int> CountIssuedSinceAsync(string p, OtpPurpose purpose, DateTime since, CancellationToken ct = default) =>
        Task.FromResult(Rows.Count(r => r.PhoneNumberNormalized == p && r.Purpose == purpose && r.CreatedAtUtc >= since));

    public Task<bool> TryCountAttemptAsync(OtpChallenge challenge, DateTime utcNow, CancellationToken ct = default) =>
        Task.FromResult(challenge.TryCountAttempt(utcNow));

    public Task<IReadOnlyList<DateTime>> GetIssuedAtSinceAsync(string p, OtpPurpose purpose, DateTime since, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<DateTime>>(Rows.Where(r => r.PhoneNumberNormalized == p && r.Purpose == purpose && r.CreatedAtUtc >= since).Select(r => r.CreatedAtUtc).ToList());

    public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;
}

internal sealed class ListRefreshTokens : IRefreshTokenRepository
{
    public List<DomainRefreshToken> Added { get; } = [];

    public Task<DomainRefreshToken?> GetByTokenHashAsync(string tokenHash, CancellationToken ct = default) => Task.FromResult<DomainRefreshToken?>(null);
    public Task AddAsync(DomainRefreshToken refreshToken, CancellationToken ct = default)
    {
        Added.Add(refreshToken);
        return Task.CompletedTask;
    }

    public Task RevokeActiveForUserDeviceAsync(Guid userId, string deviceId, DateTime utcNow, string reason, CancellationToken ct = default) => Task.CompletedTask;
    public Task RevokeHeldForUserDeviceAsync(Guid userId, string deviceId, DateTime utcNow, string reason, CancellationToken ct = default) => Task.CompletedTask;
    public Task RevokeAllForUserAsync(Guid userId, DateTime utcNow, string reason = "revoked_all", CancellationToken ct = default) => Task.CompletedTask;
    public Task<bool> HasUnheldSessionOnDeviceAsync(Guid userId, string deviceId, CancellationToken ct = default) => Task.FromResult(true);
    public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;
}

internal sealed class FakeJwt : IJwtTokenService
{
    public TokenPair GenerateTokens(Guid userId, string phone, string displayName, IReadOnlyCollection<MembershipClaim> memberships, bool phoneVerified, bool deviceCheckPending, bool controlRoomDoor = false)
        => new("access", "refresh-" + Guid.NewGuid().ToString("N"), DateTime.UtcNow.AddMinutes(15));

    // The 10 Dec join: the port also says whether the session is the control room's door (CR-3 H10).
    public TokenPair GenerateIdentityTokens(Guid userId, bool phoneVerified, bool deviceCheckPending, bool controlRoomDoor = false)
        => new("access", "refresh-" + Guid.NewGuid().ToString("N"), DateTime.UtcNow.AddMinutes(15));
}

internal sealed class GuidIds : IIdGenerator
{
    public Guid New() => Guid.NewGuid();
}

internal sealed class NoAnalytics : IAnalyticsWriter
{
    public Task EmitAsync(AnalyticsEvent analyticsEvent, CancellationToken cancellationToken = default) => Task.CompletedTask;
    public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken cancellationToken = default) => Task.CompletedTask;
}
