using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using User.Application.Contracts.Dtos;
using User.Application.Ports;
using User.Application.UseCases.Auth.Session;
using User.Domain.Common;
using User.Domain.Identity;

namespace User.Application.UseCases.Auth.Login;

public sealed class LoginHandler(
    IUserRepository userRepository,
    IRefreshTokenRepository refreshTokenRepository,
    IPasswordHasher passwordHasher,
    IJwtTokenService jwtTokenService,
    IIdGenerator idGenerator,
    IClock clock,
    SignInLockout lockout)
{
    public async Task<Result<AuthResponse>> HandleAsync(LoginCommand command, CancellationToken ct = default)
    {
        var phone = PhoneNumber.Create(command.Phone);

        // R17 release review item 7: past the per-number limit nothing is checked, so a right guess made now is worth nothing.
        if (lockout.IsPasswordLocked(phone.Value))
        {
            return Result.Failure<AuthResponse>(SignInLockout.PasswordLocked);
        }

        var user = await userRepository.GetByPhoneAsync(phone.Value, ct);

        if (user is null)
        {
            // Counted like a wrong password, so the answers never tell which numbers have an account.
            lockout.PasswordFailed(phone.Value);
            return Result.Failure<AuthResponse>(UserErrors.InvalidCredentials);
        }

        if (!user.IsActive)
        {
            return Result.Failure<AuthResponse>(UserErrors.UserDeactivated);
        }

        if (!passwordHasher.Verify(command.Password, user.Credential.PasswordHash))
        {
            lockout.PasswordFailed(phone.Value);
            return Result.Failure<AuthResponse>(UserErrors.InvalidCredentials);
        }

        lockout.PasswordSucceeded(phone.Value);

        var utcNow = clock.UtcNow;

        // spec I19 (pre-launch repair, D-23) — a password login NEVER marks the number verified.
        // It used to stamp PhoneVerifiedAtUtc on the first successful login, so anyone who had
        // registered a stranger's number with a password became that "verified" number and could
        // start a farm or join one by QR. Only a correct SMS code verifies a number now
        // (VerifyOtpHandler). The founder's own test users stay verified because their seeders
        // mark them verified on purpose (PurveshDemoSeeder, BlankTestUserSeeder, E2eFixtureSeeder);
        // the token below simply reports the stored state.

        // spec: plr-d10 lane NP-1 (founder D-56) — the test-only password sign-in asks on a new phone exactly like SMS,
        // so the phone shows the same screens; a sign-in that names no phone (the admin console) is not held.
        var hold = await NewPhoneQuestion.HoldForPasswordSignInAsync(refreshTokenRepository, user.Id, command.Session.DeviceId, ct);

        // Revoke existing session for the same device only — other device sessions are preserved.
        await refreshTokenRepository.RevokeActiveForUserDeviceAsync(
            user.Id, command.Session.DeviceId, utcNow, "same_device_login", ct);

        // Generate new tokens
        var memberships = user.Memberships
            .Where(m => !m.IsRevoked)
            .Select(m => new MembershipClaim(m.AppId, m.Role.ToString()))
            .ToList();

        var tokens = jwtTokenService.GenerateTokens(user.Id, phone.Value, user.DisplayName, memberships, phoneVerified: user.PhoneVerifiedAtUtc.HasValue, deviceCheckPending: hold is not null);

        // Store new refresh token (hashed), with device metadata
        var newRefreshTokenId = idGenerator.New();
        var refreshToken = new Domain.Security.RefreshToken(
            newRefreshTokenId,
            user.Id,
            RefreshTokenHasher.Hash(tokens.RefreshToken),
            command.Session.DeviceId,
            command.Session.DeviceName,
            command.Session.Platform,
            utcNow,
            utcNow.Add(RefreshTokenPolicy.Lifetime));
        if (hold is { } asked)
        {
            refreshToken.HoldForDeviceCheck(asked);
        }

        await refreshTokenRepository.AddAsync(refreshToken, ct);
        await refreshTokenRepository.SaveChangesAsync(ct);

        return Result.Success(new AuthResponse(
            user.Id, tokens.AccessToken, tokens.RefreshToken, tokens.ExpiresAtUtc, refreshToken.ExpiresAtUtc,
            DeviceCheckRequired: hold is not null,
            AccountName: hold is not null ? user.DisplayName : null));
    }
}
