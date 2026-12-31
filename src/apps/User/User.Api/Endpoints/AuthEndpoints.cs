using System.Security.Claims;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using User.Application.Ports;
using User.Application.UseCases.Auth;
using User.Application.UseCases.Auth.DeviceCheck;
using User.Application.UseCases.Auth.Login;
using User.Application.UseCases.Auth.Logout;
using User.Application.UseCases.Auth.RefreshToken;
using User.Application.UseCases.Auth.RegisterUser;
using User.Application.UseCases.Auth.Session;
using User.Application.UseCases.Auth.StartOtp;
using User.Application.UseCases.Auth.VerifyOtp;
using User.Application.UseCases.Users.GetMeContext;
using User.Application.UseCases.Users.Identity;
using AgriSync.SharedKernel.Contracts.Ids;

namespace User.Api.Endpoints;

public static class AuthEndpoints
{
    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/user/auth").WithTags("Auth");
        var publicGroup = group.MapGroup(string.Empty).RequireRateLimiting("auth");

        publicGroup.MapPost("/register", async (
            RegisterRequest request,
            HttpContext context,
            ILoggerFactory loggerFactory,
            RegisterUserHandler handler,
            IHostEnvironment env,
            CancellationToken ct) =>
        {
            if (!TryValidateRegisterRequest(request, out var validationErrors))
            {
                return Results.ValidationProblem(validationErrors);
            }

            // spec I19 — AppId is ignored (no app membership is ever written at sign-up) and a
            // Role is passed through only so the handler can refuse it.
            var command = new RegisterUserCommand(
                request.Phone!,
                request.Password!,
                request.DisplayName!,
                request.Role,
                BuildDeviceSession(context, request.RememberDevice, request.DeviceId, request.DeviceName, request.Platform),
                request.PilotCode,
                ClientKeyOf(context));

            Result<User.Application.Contracts.Dtos.AuthResponse> result;
            try
            {
                result = await handler.HandleAsync(command, ct);
            }
            catch (ArgumentException ex)
            {
                return CreateValidationErrorResponse(context, loggerFactory, ex);
            }

            if (!result.IsSuccess)
            {
                // spec I19 — closed sign-up is a 403 with its typed code; every other refusal
                // (role chosen, number taken) stays a 400 as before. Pilot lane A1: a stranger without a good pilot code is a
                // 403 (PILOT_CODE_*), too many wrong codes from one address a 429.
                return Results.Json(
                    new { error = result.Error.Code, message = result.Error.Description },
                    statusCode: result.Error.Kind == ErrorKind.Forbidden
                        ? StatusCodes.Status403Forbidden
                        : result.Error.Code.StartsWith("otp.rate_limited", StringComparison.Ordinal)
                            ? StatusCodes.Status429TooManyRequests
                            : StatusCodes.Status400BadRequest);
            }

            // TODO(security): consider X-CSRF-Token on state-changing auth routes — tracked follow-up
            context.Response.Cookies.Append(
                AuthCookieOptions.RefreshCookieName,
                result.Value.RefreshToken,
                AuthCookieOptions.Build(env, result.Value.RefreshExpiresAtUtc, request.RememberDevice));

            // LB-1: native (Android) clients receive the refresh token in the body so the
            // Capacitor app can persist it in the Android Keystore. Web clients get the
            // token-less body; the HttpOnly cookie set above is authoritative for them.
            return NativeClientDetection.IsNativeClient(context)
                ? Results.Ok(new NativeAuthResponseBody(result.Value.UserId, result.Value.AccessToken, result.Value.ExpiresAtUtc, result.Value.RefreshToken, result.Value.DeviceCheckRequired, result.Value.AccountName))
                : Results.Ok(new AuthResponseBody(result.Value.UserId, result.Value.AccessToken, result.Value.ExpiresAtUtc, result.Value.DeviceCheckRequired, result.Value.AccountName));
        })
        .WithName("RegisterUser")
        .AllowAnonymous()
        .LimitedPerPhone<RegisterRequest>(r => r.Phone, "otp.rate_limited");

        publicGroup.MapPost("/login", async (
            LoginRequest request,
            HttpContext context,
            ILoggerFactory loggerFactory,
            LoginHandler handler,
            IHostEnvironment env,
            CancellationToken ct) =>
        {
            try
            {
                var session = BuildDeviceSession(context, request.RememberDevice, request.DeviceId, request.DeviceName, request.Platform);
                var command = new LoginCommand(request.Phone, request.Password, session);
                var result = await handler.HandleAsync(command, ct);

                if (!result.IsSuccess)
                {
                    // R17 release review item 7: a number locked after too many wrong passwords is told so (429), not 401.
                    return result.Error.Code == SignInLockout.PasswordLockedCode
                        ? Results.Json(
                            new { error = result.Error.Code, message = result.Error.Description },
                            statusCode: StatusCodes.Status429TooManyRequests)
                        : Results.Unauthorized();
                }

                // TODO(security): consider X-CSRF-Token on state-changing auth routes — tracked follow-up
                context.Response.Cookies.Append(
                    AuthCookieOptions.RefreshCookieName,
                    result.Value.RefreshToken,
                    AuthCookieOptions.Build(env, result.Value.RefreshExpiresAtUtc, request.RememberDevice));

                // LB-1: native (Android) clients receive the refresh token in the body so the
                // Capacitor app can persist it in the Android Keystore. Web clients get the
                // token-less body; the HttpOnly cookie set above is authoritative for them.
                return NativeClientDetection.IsNativeClient(context)
                    ? Results.Ok(new NativeAuthResponseBody(result.Value.UserId, result.Value.AccessToken, result.Value.ExpiresAtUtc, result.Value.RefreshToken, result.Value.DeviceCheckRequired, result.Value.AccountName))
                    : Results.Ok(new AuthResponseBody(result.Value.UserId, result.Value.AccessToken, result.Value.ExpiresAtUtc, result.Value.DeviceCheckRequired, result.Value.AccountName));
            }
            catch (ArgumentException ex)
            {
                return CreateValidationErrorResponse(context, loggerFactory, ex);
            }
        })
        .WithName("LoginUser")
        .AllowAnonymous()
        .LimitedPerPhone<LoginRequest>(r => r.Phone, "otp.rate_limited");

        publicGroup.MapPost("/start-otp", async (
            StartOtpRequest request,
            HttpContext context,
            StartOtpHandler handler,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(request?.Phone))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["phone"] = ["Phone is required."],
                });
            }

            var result = await handler.HandleAsync(new StartOtpCommand(request.Phone, request.PilotCode, ClientKeyOf(context)), ct);

            if (result.IsFailure)
            {
                // Pilot lane A1: PILOT_CODE_REQUIRED / _INVALID / _USED are Forbidden (403); the guess limiter's code starts with
                // otp.rate_limited and so stays 429, as every other limit here.
                var statusCode = result.Error.Code.StartsWith("otp.rate_limited") ? 429
                    : result.Error.Kind == ErrorKind.Forbidden ? 403
                    : 400;
                return Results.Json(
                    new { error = result.Error.Code, message = result.Error.Description },
                    statusCode: statusCode);
            }

            return Results.Ok(new
            {
                phoneNumberNormalized = result.Value!.PhoneNumberNormalized,
                expiresAtUtc = result.Value.ExpiresAtUtc,
                resendAfterSeconds = result.Value.ResendAfterSeconds,
                provider = result.Value.ProviderName,
            });
        })
        .WithName("StartOtp")
        .AllowAnonymous()
        .LimitedPerPhone<StartOtpRequest>(r => r.Phone, "otp.rate_limited", sendsCode: true);

        // spec: plr-d10 R14 B5-server (D-218 + D-223, round 2 card 8 = B) - before the permissions page, a phone asks whether this
        // number's person already agreed to one of the notice versions it still accepts. Always 200 { agreedVersion: string | null }
        // in the same shape (an unknown number looks exactly like a person who never agreed); 400 for a malformed request, as
        // start-otp; 429 consent_check.rate_limited over 10 checks per address per hour (on top of this group's "auth" policy).
        // While pilot codes are off it answers null for every number and reads nothing. It stores nothing and logs no number.
        publicGroup.MapPost("/consent-check", async (
            ConsentCheckRequest request,
            HttpContext context,
            User.Application.UseCases.Auth.ConsentCheck.ConsentCheckHandler handler,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(request?.Phone))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["phone"] = ["Phone is required."],
                });
            }

            var result = await handler.HandleAsync(
                new User.Application.UseCases.Auth.ConsentCheck.ConsentCheckCommand(request.Phone, request.NoticeVersions, ClientKeyOf(context)),
                ct);

            if (result.IsFailure)
            {
                var statusCode = result.Error.Code == User.Application.UseCases.Auth.ConsentCheck.ConsentCheckHandler.RateLimitedCode ? 429 : 400;
                return Results.Json(
                    new { error = result.Error.Code, message = result.Error.Description },
                    statusCode: statusCode);
            }

            return Results.Ok(new ConsentCheckResponse(result.Value!.AgreedVersion));
        })
        .WithName("ConsentCheck")
        .AllowAnonymous()
        .LimitedPerPhone<ConsentCheckRequest>(
            r => r.Phone, User.Application.UseCases.Auth.ConsentCheck.ConsentCheckHandler.RateLimitedCode);

        publicGroup.MapPost("/verify-otp", async (
            VerifyOtpRequest request,
            HttpContext context,
            VerifyOtpHandler handler,
            IHostEnvironment env,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(request?.Phone) || string.IsNullOrWhiteSpace(request?.Otp))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["phone"] = string.IsNullOrWhiteSpace(request?.Phone) ? ["Phone is required."] : [],
                    ["otp"] = string.IsNullOrWhiteSpace(request?.Otp) ? ["OTP is required."] : [],
                });
            }

            var session = BuildDeviceSession(context, request.RememberDevice, request.DeviceId, request.DeviceName, request.Platform);
            var result = await handler.HandleAsync(
                new VerifyOtpCommand(request.Phone, request.Otp, request.DisplayName, session, request.PilotCode, ClientKeyOf(context)),
                ct);

            if (result.IsFailure)
            {
                var statusCode = result.Error.Code switch
                {
                    "otp.mismatch" => 401,
                    "otp.expired" => 410,
                    "otp.locked_out" => 429,
                    "otp.no_pending_challenge" => 404,
                    // spec: plr-d10 pilot lane A1 - the pilot-code gate: the three refusals are 403, the guess limiter 429.
                    "otp.rate_limited_pilot_code" => 429,
                    _ when result.Error.Kind == ErrorKind.Forbidden => 403,
                    _ => 400,
                };
                return Results.Json(
                    new { error = result.Error.Code, message = result.Error.Description },
                    statusCode: statusCode);
            }

            // TODO(security): consider X-CSRF-Token on state-changing auth routes — tracked follow-up
            context.Response.Cookies.Append(
                AuthCookieOptions.RefreshCookieName,
                result.Value!.RefreshToken,
                AuthCookieOptions.Build(env, result.Value.RefreshExpiresAtUtc, request.RememberDevice));

            // LB-1: native (Android) clients receive the refresh token in the body so the
            // Capacitor app can persist it in the Android Keystore. Web clients get the
            // token-less body; the HttpOnly cookie set above is authoritative for them.
            if (NativeClientDetection.IsNativeClient(context))
            {
                return Results.Ok(new
                {
                    userId = result.Value.UserId,
                    accessToken = result.Value.AccessToken,
                    expiresAtUtc = result.Value.ExpiresAtUtc,
                    createdNewUser = result.Value.CreatedNewUser,
                    refreshToken = result.Value.RefreshToken,
                    deviceCheckRequired = result.Value.DeviceCheckRequired,
                    accountName = result.Value.AccountName,
                });
            }

            return Results.Ok(new
            {
                userId = result.Value.UserId,
                accessToken = result.Value.AccessToken,
                expiresAtUtc = result.Value.ExpiresAtUtc,
                createdNewUser = result.Value.CreatedNewUser,
                // spec: plr-d10 lane NP-1 — true on a phone this account has never confirmed: the token opens nothing
                // until the phone answers "is this your account?" (POST /user/auth/device-check). The name is the
                // question's, sent only with it. Older apps ignore both fields (P11).
                deviceCheckRequired = result.Value.DeviceCheckRequired,
                accountName = result.Value.AccountName,
            });
        })
        .WithName("VerifyOtp")
        .AllowAnonymous()
        .LimitedPerPhone<VerifyOtpRequest>(r => r.Phone, "otp.rate_limited");

        publicGroup.MapPost("/refresh", async (
            RefreshRequest request,
            HttpContext context,
            RefreshTokenHandler handler,
            IHostEnvironment env,
            CancellationToken ct) =>
        {
            // Web: read refresh token from HttpOnly cookie.
            // Android/native: token comes in the request body ONLY when cookie absent
            //                 AND the request is a native one (see NativeClientDetection).
            var cookieToken = context.Request.Cookies[AuthCookieOptions.RefreshCookieName];
            var resolvedToken = !string.IsNullOrWhiteSpace(cookieToken)
                ? cookieToken
                : (NativeClientDetection.IsNativeClient(context) && !string.IsNullOrWhiteSpace(request.RefreshToken) ? request.RefreshToken : null);

            if (resolvedToken is null)
            {
                return Results.Unauthorized();
            }

            var session = BuildDeviceSession(context, request.RememberDevice, request.DeviceId, request.DeviceName, request.Platform);
            var command = new RefreshTokenCommand(resolvedToken, session);
            var result = await handler.HandleAsync(command, ct);

            if (!result.IsSuccess)
            {
                // Clear stale cookie on failure so browsers don't retry with a bad token.
                context.Response.Cookies.Delete(AuthCookieOptions.RefreshCookieName, AuthCookieOptions.BuildForDelete(env));
                return Results.Unauthorized();
            }

            // TODO(security): consider X-CSRF-Token on state-changing auth routes — tracked follow-up
            context.Response.Cookies.Append(
                AuthCookieOptions.RefreshCookieName,
                result.Value.RefreshToken,
                AuthCookieOptions.Build(env, result.Value.RefreshExpiresAtUtc, request.RememberDevice));

            // LB-1: native (Android) clients receive the refresh token in the body so the
            // Capacitor app can persist it in the Android Keystore. Web clients get the
            // token-less body; the HttpOnly cookie set above is authoritative for them.
            return NativeClientDetection.IsNativeClient(context)
                ? Results.Ok(new NativeAuthResponseBody(result.Value.UserId, result.Value.AccessToken, result.Value.ExpiresAtUtc, result.Value.RefreshToken, result.Value.DeviceCheckRequired, result.Value.AccountName))
                : Results.Ok(new AuthResponseBody(result.Value.UserId, result.Value.AccessToken, result.Value.ExpiresAtUtc, result.Value.DeviceCheckRequired, result.Value.AccountName));
        })
        .WithName("RefreshToken")
        .AllowAnonymous();

        // spec: plr-d10-redesign-real-integration-2026-10-25 — lane NP-1 (founder D-56, CTO call D-85).
        // The phone's answer to "हे खातं ‹नाव› यांचं आहे — तुम्ही तेच आहात का?". The refresh credential (cookie on the
        // web, body on Android — exactly as /refresh and /logout) names the session that was asked, so this route is
        // anonymous at the bearer level: the held access token is not what proves anything here.
        //   "yes" → 200 { outcome: "confirmed", userId, accessToken, expiresAtUtc, deviceCheckRequired: false }
        //           (the phone keeps its refresh credential; nothing is rotated, so a retried tap is harmless)
        //   "no"  → 200 { outcome: "declined" }, the session ends (cookie cleared), the support mark stays,
        //           the account and its other phones are untouched.
        publicGroup.MapPost("/device-check", async (
            DeviceCheckAnswerRequest? request,
            HttpContext context,
            AnswerDeviceCheckHandler handler,
            IHostEnvironment env,
            CancellationToken ct) =>
        {
            var answer = request?.Answer?.Trim().ToLowerInvariant();
            if (answer is not ("yes" or "no"))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["answer"] = ["Answer must be \"yes\" or \"no\"."],
                });
            }

            var cookieToken = context.Request.Cookies[AuthCookieOptions.RefreshCookieName];
            var refreshToken = !string.IsNullOrWhiteSpace(cookieToken)
                ? cookieToken
                : (NativeClientDetection.IsNativeClient(context) && !string.IsNullOrWhiteSpace(request!.RefreshToken) ? request.RefreshToken : null);
            if (refreshToken is null)
            {
                return Results.Unauthorized();
            }

            var result = await handler.HandleAsync(new AnswerDeviceCheckCommand(refreshToken, ItIsMe: answer == "yes"), ct);
            if (!result.IsSuccess)
            {
                if (result.Error.Kind == ErrorKind.Conflict)
                {
                    return Results.Json(
                        new { error = result.Error.Code, message = result.Error.Description },
                        statusCode: StatusCodes.Status409Conflict);
                }

                // No open question on that credential: the same answer a dead refresh gets.
                context.Response.Cookies.Delete(AuthCookieOptions.RefreshCookieName, AuthCookieOptions.BuildForDelete(env));
                return Results.Unauthorized();
            }

            if (!result.Value.Confirmed)
            {
                context.Response.Cookies.Delete(AuthCookieOptions.RefreshCookieName, AuthCookieOptions.BuildForDelete(env));
                return Results.Ok(new { outcome = "declined" });
            }

            return Results.Ok(new
            {
                outcome = "confirmed",
                userId = result.Value.UserId,
                accessToken = result.Value.AccessToken,
                expiresAtUtc = result.Value.ExpiresAtUtc,
                deviceCheckRequired = false,
            });
        })
        .WithName("AnswerDeviceCheck")
        .AllowAnonymous();

        // AllowAnonymous: logout must work even after the 15-min access token expires.
        // The refresh token (cookie or native body) is the capability — bearer is not required.
        publicGroup.MapPost("/logout", async (
            LogoutRequest? request,
            HttpContext context,
            LogoutCurrentDeviceHandler logoutCurrentDeviceHandler,
            IHostEnvironment env,
            CancellationToken ct) =>
        {
            // Web: cookie carries the token (withCredentials). Native: body carries it.
            var cookieToken = context.Request.Cookies[AuthCookieOptions.RefreshCookieName];
            var refreshToken = !string.IsNullOrWhiteSpace(cookieToken)
                ? cookieToken
                : (NativeClientDetection.IsNativeClient(context) ? request?.RefreshToken : null);

            // Revoke only the current device session. Idempotent — unknown/null token is a safe no-op.
            await logoutCurrentDeviceHandler.HandleAsync(new LogoutCurrentDeviceCommand(refreshToken), ct);

            // Always clear the cookie regardless of whether the token was found.
            context.Response.Cookies.Delete(AuthCookieOptions.RefreshCookieName, AuthCookieOptions.BuildForDelete(env));

            return Results.Ok(new { message = "Logged out successfully" });
        })
        .WithName("LogoutUser")
        .AllowAnonymous();

        group.MapPost("/logout-all", async (
            HttpContext context,
            RevokeAllDeviceSessionsHandler revokeAllHandler,
            IHostEnvironment env,
            CancellationToken ct) =>
        {
            if (!TryGetUserId(context.User, out var userId))
            {
                return Results.Unauthorized();
            }

            await revokeAllHandler.HandleAsync(new RevokeAllDeviceSessionsCommand(userId), ct);

            context.Response.Cookies.Delete(AuthCookieOptions.RefreshCookieName, AuthCookieOptions.BuildForDelete(env));

            return Results.Ok(new { message = "All sessions revoked" });
        })
        .WithName("LogoutAll")
        .RequireAuthorization();

        // spec: plr-d7-m1-multiuser-2026-10-26 (step 1, P11) — `?includePending=true` (sent by this
        // release's phone on every call) also lists the caller's seats that are not Active, each
        // with its status. Without it: Active seats only, what an older installed app understands.
        group.MapGet("/me/context", async (
            bool? includePending,
            ClaimsPrincipal user,
            GetMeContextHandler handler,
            CancellationToken ct) =>
        {
            if (!TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            var result = await handler.HandleAsync(new UserId(userId), includePending == true, ct);

            return result.IsSuccess
                ? Results.Ok(result.Value)
                : Results.NotFound(new { error = result.Error.Code, message = result.Error.Description });
        })
        .WithName("GetMeContext")
        .RequireAuthorization();

        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane IDENT, S1) — his own identity card ("माझी ओळख"). The person is ALWAYS the
        // token's subject: no route or body names another user (a userId in the body is ignored). Not sync: the card belongs to the login, not to
        // a farm. Under /user/auth, so admin-elevated like /me/context (TenantTransactionMiddleware's skip-list); the tables it writes carry no
        // row security, and the held-phone gate refuses a phone that has not confirmed the account (auth.device_unconfirmed) like every other route.
        group.MapGet("/me/identity", async (
            ClaimsPrincipal user,
            GetMyIdentityHandler handler,
            CancellationToken ct) =>
        {
            if (!TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            var result = await handler.HandleAsync(new UserId(userId), ct);
            return result.IsSuccess
                ? Results.Ok(result.Value)
                : Results.NotFound(new { error = result.Error.Code, message = result.Error.Description });
        })
        .WithName("GetMyIdentity")
        .RequireAuthorization();

        // A WHOLE replace of his card. 200 = the card as stored (with `downgraded`); 400 = a rule broken (identity.*, with its words); 409
        // identity.stale = another phone saved first (with `currentVersion`; nothing changed); 404 = no login row. X-App-Version is recorded on
        // the row as telemetry (E9), never read as permission.
        group.MapPut("/me/identity", async (
            HttpContext context,
            ClaimsPrincipal user,
            SetMyIdentityHandler handler,
            CancellationToken ct) =>
        {
            if (!TryGetUserId(user, out var userId))
            {
                return Results.Unauthorized();
            }

            SetMyIdentityRequest? request;
            try
            {
                using var document = await System.Text.Json.JsonDocument.ParseAsync(context.Request.Body, cancellationToken: ct);
                request = SetMyIdentityRequest.Parse(document.RootElement);
            }
            catch (System.Text.Json.JsonException)
            {
                request = null;
            }

            if (request is null)
            {
                return Results.BadRequest(new
                {
                    error = User.Domain.Common.UserIdentityErrors.BodyInvalid.Code,
                    message = User.Domain.Common.UserIdentityErrors.BodyInvalid.Description,
                });
            }

            var outcome = await handler.HandleAsync(
                new UserId(userId), request, context.Request.Headers["X-App-Version"].FirstOrDefault(), ct);
            if (outcome.IsSuccess)
            {
                return Results.Ok(outcome.Saved);
            }

            var error = outcome.Error!;
            return error.Kind switch
            {
                ErrorKind.Conflict => Results.Json(
                    new { error = error.Code, message = error.Description, currentVersion = outcome.CurrentVersion },
                    statusCode: StatusCodes.Status409Conflict),
                ErrorKind.NotFound => Results.NotFound(new { error = error.Code, message = error.Description }),
                _ => Results.BadRequest(new { error = error.Code, message = error.Description }),
            };
        })
        .WithName("SetMyIdentity")
        .RequireAuthorization();

        return endpoints;
    }

    /// <remarks>spec: trusted-control-room-2026-11-20 (CR-3, H10) — the platform passes through
    /// <see cref="DeviceSessionPlatform.FromClient"/>: blank is "unknown" as before, and the control room's reserved name is
    /// "unknown" too, so no route here can mint a session that is issued with the door mark.</remarks>
    private static DeviceSessionRequest BuildDeviceSession(
        HttpContext context, bool rememberDevice, string? deviceId, string? deviceName, string? platform)
    {
        var resolvedDeviceId = !string.IsNullOrWhiteSpace(deviceId)
            ? deviceId!
            : (context.Request.Headers["X-Device-Id"].FirstOrDefault() ?? "unknown");
        return new DeviceSessionRequest(
            DeviceId: resolvedDeviceId,
            RememberDevice: rememberDevice,
            DeviceName: deviceName,
            Platform: DeviceSessionPlatform.FromClient(platform));
    }

    /// <summary>
    /// spec: plr-d10 pilot lane A1 - the caller's network address for the pilot-code guess limiter: <c>Connection.RemoteIpAddress</c> as
    /// <c>UseForwardedHeaders</c> leaves it (nginx's <c>X-Forwarded-For</c>, believed only from the loopback proxy, the last entry only; a header
    /// a phone writes is never trusted). An IPv6 address is keyed by its /64 (one line is handed a whole /64); an IPv4-mapped address counts
    /// as the IPv4 it carries; no address at all is null, which the gate treats as one shared, stricter key.
    /// </summary>
    internal static string? ClientKeyOf(HttpContext context)
    {
        var ip = context.Connection.RemoteIpAddress;
        if (ip is null)
        {
            return null;
        }

        if (ip.IsIPv4MappedToIPv6)
        {
            ip = ip.MapToIPv4();
        }

        if (ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6)
        {
            var bytes = ip.GetAddressBytes();
            Array.Clear(bytes, 8, 8);
            return $"ip:{new System.Net.IPAddress(bytes)}/64";
        }

        return $"ip:{ip}";
    }

    private static IResult CreateValidationErrorResponse(HttpContext context, ILoggerFactory loggerFactory, ArgumentException ex)
    {
        loggerFactory
            .CreateLogger("User.Api.Endpoints.AuthEndpoints")
            .LogWarning(ex, "Auth validation error for endpoint {Endpoint}", context.Request.Path);

        return Results.BadRequest(new { error = "validation_error", message = "Invalid request" });
    }

    private static bool TryGetUserId(ClaimsPrincipal user, out Guid userId)
    {
        var subject = user.FindFirstValue("sub") ?? user.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(subject, out userId);
    }

    private static bool TryValidateRegisterRequest(RegisterRequest? request, out Dictionary<string, string[]> errors)
    {
        errors = [];

        if (request is null)
        {
            errors["body"] = ["Request body is required."];
            return false;
        }

        if (string.IsNullOrWhiteSpace(request.Phone))
        {
            errors["phone"] = ["Phone is required."];
        }

        if (string.IsNullOrWhiteSpace(request.Password))
        {
            errors["password"] = ["Password is required."];
        }

        if (string.IsNullOrWhiteSpace(request.DisplayName))
        {
            errors["displayName"] = ["Display name is required."];
        }

        return errors.Count == 0;
    }
}

/// <param name="AppId">spec I19 — accepted for wire compatibility and IGNORED: sign-up never writes an
/// app membership.</param>
/// <param name="Role">spec I19 — must be absent. Any value is refused
/// (<c>auth.register_role_not_allowed</c>); the caller never chooses an account role.</param>
public sealed record RegisterRequest(
    string? Phone,
    string? Password,
    string? DisplayName,
    string? AppId = null,
    string? Role = null,
    bool RememberDevice = false,
    string? DeviceId = null,
    string? DeviceName = null,
    string? Platform = null,
    string? PilotCode = null);

public sealed record LoginRequest(
    string Phone, string Password,
    bool RememberDevice = false, string? DeviceId = null, string? DeviceName = null, string? Platform = null);

// rememberDevice must be sent explicitly by the client on refresh; default false avoids silent session->persistent escalation
public sealed record RefreshRequest(
    string? RefreshToken = null,            // web: omitted (cookie used); android: the Keystore token
    bool RememberDevice = false, string? DeviceId = null, string? DeviceName = null, string? Platform = null);

/// <param name="PilotCode">spec: plr-d10 pilot lane A1 - optional ("pilotCode"): the code a stranger was given. A phone the server already
/// knows needs none, and an old app that sends none keeps working (P11).</param>
public sealed record StartOtpRequest(string? Phone, string? PilotCode = null);

/// <summary>spec: plr-d10 R14 B5-server - the consent check's body: the typed number and the notice versions the phone still accepts.</summary>
public sealed record ConsentCheckRequest(string? Phone, IReadOnlyList<string>? NoticeVersions = null);

/// <summary>spec: plr-d10 R14 B5-server - the one answer shape: the version that person agreed to, or null (always written, never omitted).</summary>
public sealed record ConsentCheckResponse(string? AgreedVersion);

/// <summary>
/// spec: plr-d10 lane NP-1 — the answer to the new-phone question: <c>"yes"</c> (होय) or <c>"no"</c> (नाही).
/// Web clients send no token (the cookie carries it); Android sends its Keystore refresh token, as for /refresh.
/// </summary>
public sealed record DeviceCheckAnswerRequest(string? Answer, string? RefreshToken = null);

/// <summary>
/// Optional body for POST /logout. Web clients send nothing (cookie carries the token).
/// Native (Android) clients send the Keystore-persisted refresh token so the server
/// can revoke the session even when the HttpOnly cookie path is unavailable.
/// </summary>
public sealed record LogoutRequest(string? RefreshToken = null);

public sealed record VerifyOtpRequest(
    string? Phone, string? Otp, string? DisplayName,
    bool RememberDevice = false, string? DeviceId = null, string? DeviceName = null, string? Platform = null,
    string? PilotCode = null);
