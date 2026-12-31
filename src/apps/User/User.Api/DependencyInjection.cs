using AgriSync.BuildingBlocks.Auth.Jwt;
using Microsoft.Extensions.Options;
using User.Application.UseCases.Auth;
using User.Application.UseCases.Auth.DeviceCheck;
using User.Application.UseCases.Auth.PilotCodes;
using User.Application.UseCases.Auth.Login;
using User.Application.UseCases.Auth.Logout;
using User.Application.UseCases.Auth.RefreshToken;
using User.Application.UseCases.Auth.RegisterUser;
using User.Application.UseCases.Auth.StartOtp;
using User.Application.UseCases.Auth.VerifyOtp;
using User.Application.UseCases.Users.GetMeContext;
using User.Infrastructure;

namespace User.Api;

public static class DependencyInjection
{
    public static IServiceCollection AddUserApi(this IServiceCollection services, IConfiguration configuration)
    {
        // Infrastructure (DbContext, repos, password hasher, JWT issuer, SMS sender)
        services.AddUserInfrastructure(configuration);

        // JWT token validation (shared BuildingBlocks extension)
        services.AddJwtTokenValidation(configuration);
        services.AddAuthorization();

        // Phase 3 OTP policy (plan §5.2) — Application-layer, provider-agnostic.
        services.Configure<OtpPolicyOptions>(configuration.GetSection(OtpPolicyOptions.SectionName));

        // spec I19 (pre-launch repair, D-23) — password self-registration is closed unless
        // Auth:AllowPasswordRegistration is explicitly true (test stacks only; default false).
        services.Configure<PasswordRegistrationOptions>(configuration.GetSection(PasswordRegistrationOptions.SectionName));

        // spec: plr-d10 pilot lane A1 - the pilot-code gate used by start-otp, verify-otp and register. Its options and store are wired
        // (and its startup check run) in AddUserInfrastructure above.
        services.AddScoped<PilotCodeGate>();
        // R17 release review item 7 - the per-number lockout on password sign-in and SMS codes (its memory is a singleton).
        services.AddScoped<User.Application.UseCases.Auth.SignInLockout>();
        // R17 release review item 18 - the per-number and per-network SMS limits in front of the sign-in routes.
        services.AddOptions<User.Api.Endpoints.AuthRequestLimitOptions>();
        services.AddSingleton<User.Api.Endpoints.AuthRequestLimits>();

        // Use-case handlers
        services.AddScoped<RegisterUserHandler>();
        services.AddScoped<LoginHandler>();
        services.AddScoped<RefreshTokenHandler>();
        services.AddScoped<GetMeContextHandler>();
        services.AddScoped<StartOtpHandler>();
        // spec: plr-d10 R14 B5-server - "has this number's person already agreed?" before the permissions page. Its ledger reader
        // (IConsentOnFileReader) is registered by the composition root; a host without it answers null for every number.
        services.AddScoped<User.Application.UseCases.Auth.ConsentCheck.ConsentCheckHandler>();
        services.AddScoped<VerifyOtpHandler>();
        services.AddScoped<LogoutCurrentDeviceHandler>();
        services.AddScoped<RevokeAllDeviceSessionsHandler>();
        // spec: plr-d10 lane NP-1 — the answer to the one-time new-phone question.
        services.AddScoped<AnswerDeviceCheckHandler>();
        // spec: plr-d10 pilot lane IDENT (S1) — a person's own identity card (GET / PUT /user/auth/me/identity).
        services.AddScoped<User.Application.UseCases.Users.Identity.GetMyIdentityHandler>();
        services.AddScoped<User.Application.UseCases.Users.Identity.SetMyIdentityHandler>();

        return services;
    }
}
