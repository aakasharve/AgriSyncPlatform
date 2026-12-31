// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 18: "all /user/auth/* share 10 requests/min per IP")
using System.Globalization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using User.Domain.Identity;

namespace User.Api.Endpoints;

/// <summary>
/// The sizes of the sign-in limits that live in this context (the per-network "auth" ceiling is the host's policy). The
/// defaults are production's; the host relaxes them only for the E2E harness (<c>ALLOW_E2E_SEED</c>, never set in prod).
/// </summary>
public sealed class AuthRequestLimitOptions
{
    /// <summary>Calls per <see cref="PerPhoneWindow"/> naming one phone number (normalised): start-otp, verify-otp, login,
    /// register and consent-check together.</summary>
    public int PerPhonePermitLimit { get; set; } = 20;

    public TimeSpan PerPhoneWindow { get; set; } = TimeSpan.FromMinutes(1);

    /// <summary>SMS codes asked for (start-otp) per <see cref="CodeSendsPerNetworkWindow"/> from one client network (an IPv4
    /// address, or an IPv6 /64), whatever the numbers.</summary>
    public int CodeSendsPerNetworkPermitLimit { get; set; } = 10;

    public TimeSpan CodeSendsPerNetworkWindow { get; set; } = TimeSpan.FromMinutes(1);
}

/// <summary>
/// R17 release review item 18. Before, every <c>/user/auth/*</c> call from one address shared ONE budget of 10 a minute: a
/// village Wi-Fi or a carrier's shared address with many phones on it (each refreshing its sign-in every 15 minutes, each
/// sign-in being 3-4 calls) refused farmers who had done nothing. Now the host's "auth" ceiling per network is much higher, and
/// the tight limits are keyed by what they protect:
/// <list type="bullet">
/// <item>per phone number: <see cref="AuthRequestLimitOptions.PerPhonePermitLimit"/> a minute - one number's retries never
/// use up another farmer's budget (wrong codes and passwords are bounded per number by <c>SignInLockout</c>);</item>
/// <item>SMS sends per network: <see cref="AuthRequestLimitOptions.CodeSendsPerNetworkPermitLimit"/> a minute - the old
/// per-address bound on start-otp, so SMS pumping from one network is held as before, now without the other calls sharing
/// it. Only a start-otp that SENT a code counts: a refused one (a wrong pilot code, a number past its own limits) costs
/// nothing and has its own limiter, so guessers on a shared network cannot spend a farmer's SMS budget. The database's
/// per-number limits and the pilot-code gate stay in front of every SMS.</item>
/// </list>
/// In-process, like the host's limiters (one API process serves the pilot).
/// </summary>
public sealed class AuthRequestLimits : IDisposable
{
    private readonly PartitionedRateLimiter<string> _perPhone;
    private readonly PartitionedRateLimiter<string> _codeSendsPerNetwork;

    public AuthRequestLimits(IOptions<AuthRequestLimitOptions> options)
    {
        var o = options.Value;
        _perPhone = Fixed(o.PerPhonePermitLimit, o.PerPhoneWindow);
        _codeSendsPerNetwork = Fixed(o.CodeSendsPerNetworkPermitLimit, o.CodeSendsPerNetworkWindow);
        CodeSendsWindowSeconds = (int)Math.Ceiling(o.CodeSendsPerNetworkWindow.TotalSeconds);
    }

    public const string PerPhoneMessage = "Too many tries for this number just now. Wait a minute, then try again.";

    public const string CodeSendsMessage = "Too many codes were asked for from this network just now. Wait a minute, then try again.";

    public RateLimitLease AcquireForPhone(string normalisedPhone) => _perPhone.AttemptAcquire("phone:" + normalisedPhone);

    /// <summary>The network's SMS budget for this window is spent: refuse the send before anything is done.</summary>
    public bool CodeSendsSpent(string? networkKey) =>
        _codeSendsPerNetwork.GetStatistics(SmsKey(networkKey)) is { CurrentAvailablePermits: <= 0 };

    /// <summary>A code was sent from this network: count it (after the send, so only real sends count).</summary>
    public void CountCodeSend(string? networkKey)
    {
        using var _ = _codeSendsPerNetwork.AttemptAcquire(SmsKey(networkKey));
    }

    public int CodeSendsWindowSeconds { get; }

    private static string SmsKey(string? networkKey) => "sms:" + (networkKey ?? "unknown");

    public void Dispose()
    {
        _perPhone.Dispose();
        _codeSendsPerNetwork.Dispose();
    }

    private static PartitionedRateLimiter<string> Fixed(int permitLimit, TimeSpan window) =>
        PartitionedRateLimiter.Create<string, string>(key => RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = permitLimit,
            Window = window,
            QueueLimit = 0,
            AutoReplenishment = true,
        }));
}

internal static class AuthRequestLimitFilters
{
    /// <summary>
    /// The per-number limit (and, for the code-sending route, the per-network SMS limit) in front of a sign-in route. A
    /// number that is not a valid mobile number is not keyed (the route refuses it with 400; the network ceiling still holds).
    /// Refused: 429 with <c>Retry-After</c> and <c>{ error, message }</c>, <paramref name="refusalCode"/> being a code the route
    /// already answers with, so every installed phone reads it as it does today (P11).
    /// </summary>
    public static RouteHandlerBuilder LimitedPerPhone<TRequest>(
        this RouteHandlerBuilder route, Func<TRequest, string?> phoneOf, string refusalCode, bool sendsCode = false)
        where TRequest : class =>
        route.AddEndpointFilter(async (context, next) =>
        {
            var limits = context.HttpContext.RequestServices.GetRequiredService<AuthRequestLimits>();
            var request = context.Arguments.OfType<TRequest>().FirstOrDefault();
            if (request is not null && NormalisedOrNull(phoneOf(request)) is { } phone)
            {
                using var lease = limits.AcquireForPhone(phone);
                if (!lease.IsAcquired)
                {
                    return TooMany(context.HttpContext, RetryAfterOf(lease), refusalCode, AuthRequestLimits.PerPhoneMessage);
                }
            }

            if (!sendsCode)
            {
                return await next(context);
            }

            var network = AuthEndpoints.ClientKeyOf(context.HttpContext);
            if (limits.CodeSendsSpent(network))
            {
                return TooMany(context.HttpContext, limits.CodeSendsWindowSeconds, refusalCode, AuthRequestLimits.CodeSendsMessage);
            }

            var result = await next(context);
            if (result is IStatusCodeHttpResult { StatusCode: StatusCodes.Status200OK })
            {
                limits.CountCodeSend(network);
            }

            return result;
        });

    private static string? NormalisedOrNull(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        try
        {
            return PhoneNumber.Create(raw).Value;
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    private static int RetryAfterOf(RateLimitLease lease) =>
        lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter) && retryAfter > TimeSpan.Zero
            ? (int)Math.Ceiling(retryAfter.TotalSeconds)
            : 60;

    private static IResult TooMany(HttpContext http, int retryAfterSeconds, string code, string message)
    {
        http.Response.Headers["Retry-After"] = retryAfterSeconds.ToString(CultureInfo.InvariantCulture);
        return Results.Json(new { error = code, message }, statusCode: StatusCodes.Status429TooManyRequests);
    }
}
