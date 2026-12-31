using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Auth;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.Extensions.Logging;
using User.Application.Ports;
using User.Application.UseCases.Auth.PilotCodes;
using User.Application.UseCases.Auth.Session;
using User.Domain.Common;
using User.Domain.Identity;
using User.Domain.Security;

namespace User.Application.UseCases.Auth.VerifyOtp;

/// <summary>
/// Validates an OTP and either logs in the existing user or creates a new
/// one. Emits an identity-only JWT (plan §4.2) — no role / farm / account
/// claims.
///
/// Invariant I1 is preserved: lookup by <c>PhoneNumberNormalized</c>
/// before Register. A duplicate phone can never create a second User.
///
/// Spec §5.4 + §8.6.2: re-submitting the same valid OTP is idempotent
/// in the sense that the caller receives the same identity back. The
/// challenge itself, however, can only be Consumed once — a second
/// correct submission on the same challenge returns
/// <c>AlreadyConsumed</c>, because the challenge row transitions to
/// terminal state. Callers who want a fresh token after an expired
/// session should hit refresh-token, not re-verify.
/// </summary>
public sealed class VerifyOtpHandler(
    IOtpChallengeRepository otpRepository,
    IUserRepository userRepository,
    IRefreshTokenRepository refreshTokenRepository,
    IPasswordHasher passwordHasher,
    IJwtTokenService jwtTokenService,
    IIdGenerator idGenerator,
    IClock clock,
    ILogger<VerifyOtpHandler> logger,
    IAnalyticsWriter analytics,
    PilotCodeGate pilotGate,
    SignInLockout lockout)
{
    public async Task<Result<VerifyOtpResult>> HandleAsync(VerifyOtpCommand command, CancellationToken ct = default)
    {
        PhoneNumber phone;
        try
        {
            phone = PhoneNumber.Create(command.Phone);
        }
        catch (ArgumentException ex)
        {
            return Result.Failure<VerifyOtpResult>(Error.Validation("otp.invalid_phone", ex.Message));
        }

        if (string.IsNullOrWhiteSpace(command.Otp) || command.Otp.Length < 4)
        {
            return Result.Failure<VerifyOtpResult>(Error.Validation("otp.invalid_code", "OTP is required."));
        }

        // spec: trusted-control-room-2026-11-20 (fix wave S-A1, D-159): a code is checked only at the door it was issued
        // for. Only the console's door builds a session under the reserved platform (every /user/auth route turns a
        // client-sent one into "unknown"), so the session says which door this is: the farmer route never sees a door
        // code (it answers exactly as for a number with no code), and the door never accepts a farmer's code.
        var purpose = command.Session.Platform == ControlRoomSessionClaims.SessionPlatform
            ? OtpPurpose.ControlRoomDoor
            : OtpPurpose.FarmerApp;

        // R17 release review item 7: too many wrong codes for this number (whichever code, whichever address) - refused before
        // anything is checked, so the code is not used up and a right guess now is worth nothing. The existing otp.locked_out.
        if (lockout.IsCodeLocked(phone.Value, purpose))
        {
            return Result.Failure<VerifyOtpResult>(SignInLockout.CodeLocked);
        }

        // spec: plr-d10 pilot lane A1 - the pilot-code gate (a stranger's phone needs a valid unused code when the gate is on), asked
        // BEFORE the one-time code is checked: a refused code must not burn the SMS code (architect C3). A known phone passes with no code.
        // The 10 Dec join: the farmer app's door only. The control-room door admits only a person on the control room's own
        // list (CR-3 People and access), checked by the door before this handler runs; it has no pilot code to give.
        var admission = purpose == OtpPurpose.FarmerApp
            ? await pilotGate.AdmitAsync(phone.Value, command.PilotCode, command.ClientKey, ct)
            : Result.Success(new PilotCodeAdmission(null));
        if (admission.IsFailure)
        {
            return Result.Failure<VerifyOtpResult>(admission.Error);
        }

        var challenge = await otpRepository.GetPendingByPhoneAsync(phone.Value, purpose, ct);
        if (challenge is null)
        {
            return Result.Failure<VerifyOtpResult>(Error.Unauthenticated(
                "otp.no_pending_challenge",
                "No active OTP for this phone. Request a new code."));
        }

        var utcNow = clock.UtcNow;
        OtpVerificationOutcome outcome;
        if (challenge.ExpireIfLapsed(utcNow))
        {
            outcome = OtpVerificationOutcome.Expired;
        }
        else if (!await otpRepository.TryCountAttemptAsync(challenge, utcNow, ct))
        {
            // S-A2 (AU-F2): the guess is counted in the database BEFORE it is checked, in one conditional statement, so
            // a burst of parallel guesses can never check more than the code's maximum. Not counted means a parallel guess
            // used the last attempt (or used or ended the code): this guess is never checked. The re-read status says which.
            outcome = challenge.Status switch
            {
                OtpChallengeStatus.Consumed => OtpVerificationOutcome.AlreadyConsumed,
                OtpChallengeStatus.Expired => OtpVerificationOutcome.Expired,
                _ => OtpVerificationOutcome.LockedOut,
            };
        }
        else
        {
            var matches = passwordHasher.Verify(command.Otp, challenge.OtpHash);
            outcome = challenge.ApplyCountedAttempt(matches, utcNow);
            if (!matches)
            {
                lockout.CodeFailed(phone.Value, purpose);
            }
        }

        // Persist the terminal status regardless of outcome (the attempt count is already stored).
        await otpRepository.SaveChangesAsync(ct);

        if (outcome != OtpVerificationOutcome.Success)
        {
            var error = outcome switch
            {
                OtpVerificationOutcome.Mismatch => Error.Unauthenticated("otp.mismatch", "OTP did not match."),
                OtpVerificationOutcome.Expired => Error.Unauthenticated("otp.expired", "OTP has expired. Request a new code."),
                OtpVerificationOutcome.LockedOut => Error.Unauthenticated("otp.locked_out", "Too many wrong attempts. Request a new code."),
                OtpVerificationOutcome.AlreadyConsumed => Error.Unauthenticated("otp.already_consumed", "This OTP has already been used."),
                _ => Error.Unauthenticated("otp.unknown", "OTP verification failed."),
            };
            return Result.Failure<VerifyOtpResult>(error);
        }

        lockout.CodeSucceeded(phone.Value, purpose);

        // Resolve or create the User — invariant I1.
        var existingUser = await userRepository.GetByPhoneAsync(phone.Value, ct);
        bool createdNewUser = false;
        DeviceCheckState? hold = null;

        Domain.Identity.User user;
        if (existingUser is not null)
        {
            user = existingUser;

            // spec: plr-d10 lane NP-1 (founder D-56) — a number can pass to a stranger after it was switched off, and
            // the SMS code then reaches HIM. On a phone this account has never confirmed, the session is HELD: its
            // token opens nothing but the one-time "is this your account?" answer. The phone that made the account
            // (below) and every phone signed in before this question existed are known.
            hold = await NewPhoneQuestion.HoldForSmsSignInAsync(refreshTokenRepository, user.Id, command.Session.DeviceId, ct);

            // Existing user just completed OTP — stamp the verification timestamp
            // so the semi-literate UI stops showing the "verify phone" banner.
            //
            // spec I19 (pre-launch repair, D-23): that is ALL an SMS sign-in does to an existing
            // account. It never clears a password, never changes AuthMode and never revokes other
            // sessions — real owners sign in with a password too (the admin console accepts only
            // phone + password), and nothing in the data tells their password from a stranger's.
            // The back door is closed elsewhere: password self-registration is off by default and
            // a password login never marks a number verified.
            //
            // lane NP-1 (CTO call D-85): on a HELD phone not even that — the account must not change for someone who
            // may answer "नाही". The stamp lands when he answers "होय" (AnswerDeviceCheckHandler).
            if (hold is null)
            {
                user.MarkPhoneVerified(utcNow);
                await userRepository.SaveChangesAsync(ct);
            }
        }
        else
        {
            var displayName = string.IsNullOrWhiteSpace(command.DisplayName)
                ? $"User {phone.Value[^4..]}"
                : command.DisplayName.Trim();

            var unusableHash = passwordHasher.Hash(Guid.NewGuid().ToString("N"));
            user = Domain.Identity.User.RegisterViaOtp(
                id: new UserId(Guid.NewGuid()),
                phone: phone,
                displayName: displayName,
                unusablePasswordHash: unusableHash,
                utcNow: utcNow);

            await userRepository.AddAsync(user, ct);
            if (admission.Value.CodeHash is { } pilotCodeHash)
            {
                // The account and the claim on its pilot code are ONE transaction: if the other phone took the code in the
                // meantime, nothing is saved, no account exists and no session is handed out.
                if (!await pilotGate.TrySaveNewAccountAsync(pilotCodeHash, user.Id, utcNow, ct))
                {
                    return Result.Failure<VerifyOtpResult>(UserErrors.PilotCodeUsed);
                }
            }
            else
            {
                await userRepository.SaveChangesAsync(ct);
            }

            createdNewUser = true;
            logger.LogInformation("Created new OTP-registered user {UserId} for phone ****{Tail}.",
                user.Id, phone.Value[^4..]);
        }

        // Revoke old refresh tokens for this device only — other device sessions preserved.
        // lane FIX-1 (register F131; NP-1 review M1): a HELD session (a phone this account has never confirmed — possibly a
        // stranger's) replaces only the HELD rows of its device id, never the account's normal sessions: `unknown` (no id sent:
        // the admin console, phones on 1.0.15–1.0.17) and `legacy` are shared by many sessions, and "the real owner's phones stay
        // signed in". A sign-in on a known device keeps the old behaviour.
        if (hold is not null)
        {
            await refreshTokenRepository.RevokeHeldForUserDeviceAsync(
                user.Id, command.Session.DeviceId, utcNow, "same_device_login", ct);
        }
        else
        {
            await refreshTokenRepository.RevokeActiveForUserDeviceAsync(
                user.Id, command.Session.DeviceId, utcNow, "same_device_login", ct);
        }

        // spec: trusted-control-room-2026-11-20 (CR-3, H10) — only the console's door builds a session under the reserved
        // platform (every /user/auth route turns a client-sent one into "unknown"), so only its tokens carry the mark.
        var tokens = jwtTokenService.GenerateIdentityTokens(
            user.Id, phoneVerified: true, deviceCheckPending: hold is not null,
            controlRoomDoor: command.Session.Platform == ControlRoomSessionClaims.SessionPlatform);

        var refreshToken = new Domain.Security.RefreshToken(
            idGenerator.New(),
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

        // Analytics (Phase 2 Batch A): emit after the last persistence.
        // IAnalyticsWriter swallows failures so the auth path never breaks.
        var phoneHash = HashPhone(phone.Value);
        var propsJson = System.Text.Json.JsonSerializer.Serialize(new { phoneNumberHash = phoneHash });

        await analytics.EmitAsync(new AnalyticsEvent(
            EventId: Guid.NewGuid(),
            EventType: AnalyticsEventType.OtpVerified,
            OccurredAtUtc: utcNow,
            ActorUserId: user.Id,
            FarmId: null,
            OwnerAccountId: null,
            ActorRole: "owner",
            Trigger: "manual",
            DeviceOccurredAtUtc: null,
            SchemaVersion: "v1",
            PropsJson: propsJson), ct);

        if (createdNewUser)
        {
            await analytics.EmitAsync(new AnalyticsEvent(
                EventId: Guid.NewGuid(),
                EventType: AnalyticsEventType.UserRegistered,
                OccurredAtUtc: utcNow,
                ActorUserId: user.Id,
                FarmId: null,
                OwnerAccountId: null,
                ActorRole: "owner",
                Trigger: "manual",
                DeviceOccurredAtUtc: null,
                SchemaVersion: "v1",
                PropsJson: propsJson), ct);
        }

        await analytics.EmitAsync(new AnalyticsEvent(
            EventId: Guid.NewGuid(),
            EventType: AnalyticsEventType.UserLoggedIn,
            OccurredAtUtc: utcNow,
            ActorUserId: user.Id,
            FarmId: null,
            OwnerAccountId: null,
            ActorRole: "owner",
            Trigger: "manual",
            DeviceOccurredAtUtc: null,
            SchemaVersion: "v1",
            PropsJson: propsJson), ct);

        return Result.Success(new VerifyOtpResult(
            UserId: user.Id,
            AccessToken: tokens.AccessToken,
            RefreshToken: tokens.RefreshToken,
            ExpiresAtUtc: tokens.ExpiresAtUtc,
            CreatedNewUser: createdNewUser,
            RefreshExpiresAtUtc: refreshToken.ExpiresAtUtc,
            DeviceCheckRequired: hold is not null,
            AccountName: hold is not null ? user.DisplayName : null));
    }

    private static string HashPhone(string phone)
    {
        var bytes = System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(phone));
        return Convert.ToHexString(bytes)[..16];
    }
}
