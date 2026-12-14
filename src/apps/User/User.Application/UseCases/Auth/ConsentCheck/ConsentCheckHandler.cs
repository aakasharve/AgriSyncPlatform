// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B5-server; D-218 + D-223, round 2 card 8 = B)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using User.Application.Ports;
using User.Application.UseCases.Auth.PilotCodes;
using User.Domain.Identity;

namespace User.Application.UseCases.Auth.ConsentCheck;

/// <summary>
/// <c>POST /user/auth/consent-check</c>: before the permissions page, a phone asks whether the person this number names already
/// agreed to one of the notice versions it still accepts. A yes lets that phone skip the page; anything else shows it. The server is
/// the only record (P10): the phone keeps no list of numbers.
///
/// <para>Rules, in order (R14 plan, B5-server):</para>
/// <list type="number">
/// <item><b>Pilot codes off</b> (<see cref="PilotCodeGate.Required"/> false): <c>null</c> for every number, and nothing is read or
/// counted. <c>start-otp</c> then tells nothing about whether a number is registered, so neither may this (D-223).</item>
/// <item><b>Budget:</b> at most <see cref="MaxChecksPerWindow"/> checks per client address per <see cref="CheckWindow"/>, in memory
/// only (<see cref="IConsentCheckLog"/>); a request with no address shares one stricter key.</item>
/// <item><b>Find the person:</b> the number is normalised as <c>start-otp</c> does; no person gives <c>null</c>.</item>
/// <item><b>Read the ledger</b> through <see cref="IConsentOnFileReader"/>; the answer is passed on only when it is one of the versions
/// asked.</item>
/// <item><b>Store nothing:</b> no row, no analytics event, and no log line (this handler has no logger: the number appears nowhere).</item>
/// </list>
/// The request's shape (a number of 10-12 digits, 1..10 short version names) is checked first; that reads nothing and tells nothing.
/// An unknown number and a person who never agreed give the same <c>null</c> answer. A database fault is not hidden as "no": it
/// surfaces as a server error, which the phone treats like "no" (any failure shows the page, B5).
/// </summary>
/// <param name="consentOnFile">The composition root's ledger reader. Absent in a host that does not wire it (the hand-built test hosts):
/// then every answer is <c>null</c>, which shows the page (fail closed), as <c>IMePictureSnapshotReader</c> is optional in the identity
/// handlers.</param>
public sealed class ConsentCheckHandler(
    IUserRepository users,
    IConsentCheckLog checks,
    IClock clock,
    PilotCodeGate pilotGate,
    IConsentOnFileReader? consentOnFile = null)
{
    public const int MaxChecksPerWindow = 10;
    public static readonly TimeSpan CheckWindow = TimeSpan.FromHours(1);
    public const int MaxNoticeVersions = 10;
    public const int MaxNoticeVersionLength = 64;

    public const string RateLimitedCode = "consent_check.rate_limited";
    public const string InvalidPhoneCode = "consent_check.invalid_phone";
    public const string InvalidNoticeVersionsCode = "consent_check.invalid_notice_versions";

    /// <summary>The shared key of a request that carries no client address: one stricter budget, never none.</summary>
    private const string UnknownClientKey = "client:unknown";

    private static readonly ConsentCheckResult NotKnown = new(null);

    public async Task<Result<ConsentCheckResult>> HandleAsync(ConsentCheckCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        // The request's shape first: pure, reads nothing. The message never carries the number (no logger here on purpose: the
        // refusal IS the signal, and a log line would carry what was typed).
        if (string.IsNullOrWhiteSpace(command.Phone))
        {
            return InvalidPhone();
        }

        string phone;
        try
        {
            phone = PhoneNumber.Create(command.Phone).Value;
        }
        catch (ArgumentException)
        {
            return Result.Failure<ConsentCheckResult>(Error.Validation(InvalidPhoneCode, InvalidPhoneMessage));
        }

        if (!TryReadVersions(command.NoticeVersions, out var versions))
        {
            return Result.Failure<ConsentCheckResult>(Error.Validation(
                InvalidNoticeVersionsCode,
                $"noticeVersions must hold 1 to {MaxNoticeVersions} names of 1 to {MaxNoticeVersionLength} characters."));
        }

        // Rule 1: pilot codes off -> the same answer for every number, and nothing is read or counted.
        if (!pilotGate.Required)
        {
            return Result.Success(NotKnown);
        }

        // Rule 2: the budget, per client address, in memory only.
        var key = string.IsNullOrWhiteSpace(command.ClientKey) ? UnknownClientKey : command.ClientKey;
        var now = clock.UtcNow;
        if (checks.CountSince(key, now - CheckWindow) >= MaxChecksPerWindow)
        {
            return Result.Failure<ConsentCheckResult>(Error.Conflict(
                RateLimitedCode, "Too many checks from this address. Try again later."));
        }

        checks.Record(key, now);

        if (consentOnFile is null)
        {
            return Result.Success(NotKnown);
        }

        // Rule 3: the person this number names.
        var user = await users.GetByPhoneAsync(phone, ct);
        if (user is null)
        {
            return Result.Success(NotKnown);
        }

        // Rule 4: his ledger, read under his own identity by the composition root. Only an asked version is ever passed on.
        var agreed = await consentOnFile.FindAgreedNoticeVersionAsync(user.Id, versions, ct);
        return Result.Success(agreed is not null && versions.Contains(agreed) ? new ConsentCheckResult(agreed) : NotKnown);
    }

    private const string InvalidPhoneMessage = "Phone number must be 10-12 digits.";

    private static Result<ConsentCheckResult> InvalidPhone() =>
        Result.Failure<ConsentCheckResult>(Error.Validation(InvalidPhoneCode, InvalidPhoneMessage));

    private static bool TryReadVersions(IReadOnlyList<string>? raw, out IReadOnlySet<string> versions)
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        versions = set;
        if (raw is null || raw.Count is 0 or > MaxNoticeVersions)
        {
            return false;
        }

        foreach (var item in raw)
        {
            var name = item?.Trim();
            if (string.IsNullOrEmpty(name) || name.Length > MaxNoticeVersionLength)
            {
                return false;
            }

            set.Add(name);
        }

        return true;
    }
}
