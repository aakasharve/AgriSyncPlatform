// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
// The gate inside the three doors that open an account: start-otp, verify-otp and register. Through the REAL handlers.
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using User.Application.UseCases.Auth;
using User.Application.UseCases.Auth.RegisterUser;
using User.Application.UseCases.Auth.Session;
using User.Application.UseCases.Auth.StartOtp;
using User.Application.UseCases.Auth.VerifyOtp;
using User.Domain.Security;
using Xunit;

namespace UserDomainTests.Pilot;

public sealed class PilotCodeHandlerTests
{
    private const string Stranger = "9876543210";
    private const string Otp = "482913";
    private const string Local = "ip:203.0.113.7";
    private static readonly DeviceSessionRequest Device = new("device-1", RememberDevice: true, DeviceName: "Phone", Platform: "android");

    // ───────────────────────── start-otp ─────────────────────────

    [Fact]
    public async Task Start_otp_for_a_stranger_with_no_code_is_refused_before_any_sms_is_sent()
    {
        var w = new PilotWorld();
        var home = new Home(w);

        var result = await home.StartAsync(new StartOtpCommand(Stranger, ClientKey: Local));

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("PILOT_CODE_REQUIRED");
        home.Sms.Sent.Should().BeEmpty("a refusal must never cost an SMS");
        home.Otps.Rows.Should().BeEmpty("and must not use up one of his OTP requests");
    }

    [Fact]
    public async Task Start_otp_with_a_wrong_code_is_refused_before_any_sms_is_sent()
    {
        var w = new PilotWorld();
        var home = new Home(w);

        var result = await home.StartAsync(new StartOtpCommand(Stranger, "SS-ABCD-2345", Local));

        result.Error.Code.Should().Be("PILOT_CODE_INVALID");
        home.Sms.Sent.Should().BeEmpty();
    }

    [Fact]
    public async Task Start_otp_with_a_code_already_used_by_another_phone_is_refused_before_any_sms_is_sent()
    {
        var w = new PilotWorld();
        var home = new Home(w);

        var result = await home.StartAsync(new StartOtpCommand(Stranger, w.IssueCode(PilotCodeStatus.Redeemed), Local));

        result.Error.Code.Should().Be("PILOT_CODE_USED");
        home.Sms.Sent.Should().BeEmpty();
    }

    [Fact]
    public async Task Start_otp_with_a_good_code_sends_one_sms_and_does_not_use_the_code_up()
    {
        var w = new PilotWorld();
        var home = new Home(w);
        var code = w.IssueCode();

        var result = await home.StartAsync(new StartOtpCommand(Stranger, code, Local));

        result.IsSuccess.Should().BeTrue();
        home.Sms.Sent.Should().ContainSingle();
        w.Codes.Rows[PilotCodeFormat.Hash(code, PilotTestKit.Pepper)].Should().Be(PilotCodeStatus.Issued, "a code is claimed only when the account is made");
        w.Codes.Redemptions.Should().BeEmpty();
    }

    [Fact]
    public async Task Start_otp_for_a_known_phone_needs_no_code_and_an_old_style_command_still_works_P11()
    {
        var w = new PilotWorld();
        w.Users.Know(Stranger);
        var home = new Home(w);

        var result = await home.StartAsync(new StartOtpCommand(Stranger));   // the old shape: phone only

        result.IsSuccess.Should().BeTrue();
        home.Sms.Sent.Should().ContainSingle();
    }

    [Fact]
    public async Task Start_otp_with_the_gate_off_works_exactly_as_before()
    {
        var w = new PilotWorld(gateOn: false);
        var home = new Home(w);

        var result = await home.StartAsync(new StartOtpCommand(Stranger));

        result.IsSuccess.Should().BeTrue();
        home.Sms.Sent.Should().ContainSingle();
    }

    // ───────────────────────── verify-otp ─────────────────────────

    [Fact]
    public async Task Verify_otp_for_a_stranger_with_no_code_is_refused_and_the_sms_code_is_NOT_burned()
    {
        var w = new PilotWorld();
        var home = new Home(w);
        var challenge = home.PendingChallenge(Stranger);

        var refused = await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, null, Device, null, Local));

        refused.Error.Code.Should().Be("PILOT_CODE_REQUIRED");
        challenge.Status.Should().Be(OtpChallengeStatus.Pending, "the refusal came BEFORE the one-time code was checked");
        challenge.AttemptCount.Should().Be(0, "not even a wrong-attempt was charged to the SMS code");
        w.Users.ByPhone.Should().NotContainKey(Stranger);
    }

    [Fact]
    public async Task Verify_otp_with_a_wrong_pilot_code_is_refused_and_the_same_sms_code_then_works_with_the_right_one()
    {
        var w = new PilotWorld();
        var home = new Home(w);
        var challenge = home.PendingChallenge(Stranger);

        (await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, null, Device, "SS-ABCD-2345", Local)))
            .Error.Code.Should().Be("PILOT_CODE_INVALID");
        challenge.Status.Should().Be(OtpChallengeStatus.Pending);
        challenge.AttemptCount.Should().Be(0);

        var code = w.IssueCode();
        var ok = await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, null, Device, code, Local));

        ok.IsSuccess.Should().BeTrue(ok.IsFailure ? ok.Error.Code : null);
        ok.Value!.CreatedNewUser.Should().BeTrue();
        challenge.Status.Should().Be(OtpChallengeStatus.Consumed, "the very same SMS code, used once, now that the pilot code was right");
    }

    [Fact]
    public async Task Verify_otp_with_a_good_code_makes_the_account_and_claims_the_code_for_it_in_one_save()
    {
        var w = new PilotWorld();
        var home = new Home(w);
        home.PendingChallenge(Stranger);
        var code = w.IssueCode();

        var result = await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, "रमेश", Device, code, Local));

        result.IsSuccess.Should().BeTrue();
        result.Value!.CreatedNewUser.Should().BeTrue();
        w.Users.ByPhone.Should().ContainKey(Stranger);
        w.Codes.Redemptions.Should().ContainSingle().Which.Should().Be((PilotCodeFormat.Hash(code, PilotTestKit.Pepper), result.Value.UserId));
        w.Users.PlainSaveCalls.Should().Be(0, "the account and the claim were saved together by the one redeeming save, not by the plain save");
    }

    [Fact]
    public async Task Verify_otp_that_loses_the_race_for_the_code_is_refused_USED_and_makes_no_account()
    {
        var w = new PilotWorld();
        var home = new Home(w);
        home.PendingChallenge(Stranger);
        var code = w.IssueCode();
        w.Codes.LoseTheRace = true;    // the other phone redeemed it between this phone's check and its save

        var result = await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, null, Device, code, Local));

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("PILOT_CODE_USED");
        w.Users.ByPhone.Should().NotContainKey(Stranger, "no code, no account");
        home.Tokens.Added.Should().BeEmpty("and no session was handed out");
    }

    [Fact]
    public async Task Verify_otp_for_a_known_phone_signs_in_with_no_code_and_claims_nothing()
    {
        var w = new PilotWorld();
        w.Users.Know(Stranger);
        var home = new Home(w);
        home.PendingChallenge(Stranger);

        var result = await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, null, Device));   // the old shape

        result.IsSuccess.Should().BeTrue();
        result.Value!.CreatedNewUser.Should().BeFalse();
        w.Codes.Redemptions.Should().BeEmpty();
    }

    [Fact]
    public async Task Verify_otp_for_a_returning_phone_that_types_its_spent_code_again_still_signs_in()
    {
        var w = new PilotWorld();
        w.Users.Know(Stranger);
        var spent = w.IssueCode(PilotCodeStatus.Redeemed);
        var home = new Home(w);
        home.PendingChallenge(Stranger);

        var result = await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, null, Device, spent, Local));

        result.IsSuccess.Should().BeTrue();
        result.Value!.CreatedNewUser.Should().BeFalse();
        w.Codes.Redemptions.Should().BeEmpty("a code is claimed once, by the phone that made the account");
    }

    [Fact]
    public async Task Verify_otp_with_the_gate_off_makes_the_account_by_the_old_path_and_claims_nothing()
    {
        var w = new PilotWorld(gateOn: false);
        var home = new Home(w);
        home.PendingChallenge(Stranger);

        var result = await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, null, Device));

        result.IsSuccess.Should().BeTrue();
        result.Value!.CreatedNewUser.Should().BeTrue();
        w.Users.PlainSaveCalls.Should().Be(1, "the unchanged path");
        w.Codes.Redemptions.Should().BeEmpty();
    }

    // ───────────────────────── register ─────────────────────────

    [Fact]
    public async Task Register_is_closed_to_a_stranger_with_no_code_when_the_gate_is_on()
    {
        var w = new PilotWorld();
        var register = RegisterHandler(w, passwordSignUpOpen: true);

        var result = await register.HandleAsync(new RegisterUserCommand(Stranger, "a-password", "Name", ClientKey: Local));

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("PILOT_CODE_REQUIRED");
        w.Users.ByPhone.Should().NotContainKey(Stranger);
    }

    [Fact]
    public async Task Register_with_a_good_code_makes_the_account_and_claims_the_code_in_one_save()
    {
        var w = new PilotWorld();
        var register = RegisterHandler(w, passwordSignUpOpen: true);
        var code = w.IssueCode();

        var result = await register.HandleAsync(new RegisterUserCommand(Stranger, "a-password", "Name", PilotCode: code, ClientKey: Local));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : null);
        w.Users.ByPhone.Should().ContainKey(Stranger);
        w.Codes.Redemptions.Should().ContainSingle().Which.UserId.Should().Be(result.Value!.UserId);
    }

    [Fact]
    public async Task Register_that_loses_the_race_for_the_code_makes_no_account()
    {
        var w = new PilotWorld();
        var register = RegisterHandler(w, passwordSignUpOpen: true);
        var code = w.IssueCode();
        w.Codes.LoseTheRace = true;

        var result = await register.HandleAsync(new RegisterUserCommand(Stranger, "a-password", "Name", PilotCode: code, ClientKey: Local));

        result.Error.Code.Should().Be("PILOT_CODE_USED");
        w.Users.ByPhone.Should().NotContainKey(Stranger);
    }

    [Fact]
    public async Task Register_for_a_known_phone_is_still_the_old_phone_taken_answer()
    {
        var w = new PilotWorld();
        w.Users.Know(Stranger);
        var register = RegisterHandler(w, passwordSignUpOpen: true);

        var result = await register.HandleAsync(new RegisterUserCommand(Stranger, "a-password", "Name"));

        result.Error.Code.Should().Be(UserErrorsCodes.PhoneAlreadyRegistered);
    }

    [Fact]
    public async Task Register_with_the_gate_off_and_an_old_style_body_works_as_before()
    {
        var w = new PilotWorld(gateOn: false);
        var register = RegisterHandler(w, passwordSignUpOpen: true);

        var result = await register.HandleAsync(new RegisterUserCommand(Stranger, "a-password", "Name"));

        result.IsSuccess.Should().BeTrue();
        w.Users.PlainSaveCalls.Should().Be(1);
        w.Codes.Redemptions.Should().BeEmpty();
    }

    // ─────────────── the control-room door (the 10 Dec join) ───────────────
    // The gate guards the farmer app's door only. The control-room door sends a code only to a person on the control room's own
    // list (CR-3 People and access) and has no pilot code to give, so the gate never refuses a door code, while a farmer code
    // for the same phone is still refused.

    [Fact]
    public async Task Start_otp_for_the_control_room_door_is_not_asked_for_a_pilot_code()
    {
        var w = new PilotWorld();
        var home = new Home(w);

        var door = await home.StartAsync(new StartOtpCommand(Stranger, Purpose: OtpPurpose.ControlRoomDoor));

        door.IsSuccess.Should().BeTrue("the door admits by its own list, not by a pilot code");
        home.Sms.Sent.Should().HaveCount(1);
        home.Otps.Rows.Should().ContainSingle(r => r.Purpose == OtpPurpose.ControlRoomDoor);
        w.Users.ExistsCalls.Should().Be(0, "the gate was not asked");

        var farmer = await home.StartAsync(new StartOtpCommand(Stranger, ClientKey: Local));
        farmer.Error.Code.Should().Be("PILOT_CODE_REQUIRED", "the farmer app's door is still closed to a stranger");
        home.Sms.Sent.Should().HaveCount(1, "the farmer refusal sent nothing");
    }

    [Fact]
    public async Task Verify_otp_at_the_control_room_door_is_not_asked_for_a_pilot_code()
    {
        var w = new PilotWorld();
        var home = new Home(w);
        home.Otps.Rows.Add(OtpChallenge.Issue(
            Guid.NewGuid(), Stranger, new PlainHasher().Hash(Otp), w.Now, TimeSpan.FromMinutes(10), 5, OtpPurpose.ControlRoomDoor));
        var door = new DeviceSessionRequest("console-1", RememberDevice: false, DeviceName: null,
            Platform: AgriSync.BuildingBlocks.Auth.ControlRoomSessionClaims.SessionPlatform);

        var result = await home.VerifyAsync(new VerifyOtpCommand(Stranger, Otp, "Example: Operator", door));

        result.IsSuccess.Should().BeTrue("the door checked its list before this handler ran; the gate is not its question");
        w.Users.ByPhone.Should().ContainKey(Stranger);
        w.Users.ExistsCalls.Should().Be(0, "the gate was not asked");
        w.Codes.FindCalls.Should().Be(0);
        w.Codes.Redemptions.Should().BeEmpty("no pilot code was claimed");
    }

    // ───────────────────────── plumbing ─────────────────────────

    private static RegisterUserHandler RegisterHandler(PilotWorld w, bool passwordSignUpOpen) =>
        new(w.Users, new ListRefreshTokens(), new PlainHasher(), new FakeJwt(), new GuidIds(), w.Clock,
            Options.Create(new PasswordRegistrationOptions { AllowPasswordRegistration = passwordSignUpOpen }), w.Gate);

    private static class UserErrorsCodes
    {
        public static readonly string PhoneAlreadyRegistered = User.Domain.Common.UserErrors.PhoneAlreadyRegistered.Code;
    }

    /// <summary>The three real handlers on one world of fakes, plus the SMS and challenge table they share.</summary>
    private sealed class Home(PilotWorld w)
    {
        public CountingSms Sms { get; } = new();
        public ListOtps Otps { get; } = new();
        public ListRefreshTokens Tokens { get; } = new();

        public Task<Result<StartOtpResult>> StartAsync(StartOtpCommand command) =>
            new StartOtpHandler(Otps, Sms, new PlainHasher(), Options.Create(new OtpPolicyOptions()), w.Clock,
                NullLogger<StartOtpHandler>.Instance, new NoAnalytics(), w.Gate).HandleAsync(command);

        public Task<Result<VerifyOtpResult>> VerifyAsync(VerifyOtpCommand command) =>
            new VerifyOtpHandler(Otps, w.Users, Tokens, new PlainHasher(), new FakeJwt(), new GuidIds(), w.Clock,
                NullLogger<VerifyOtpHandler>.Instance, new NoAnalytics(), w.Gate, UserDomainTests.SignInLockoutTestKit.Fresh()).HandleAsync(command);

        /// <summary>An SMS code was sent earlier: a Pending challenge whose hash is the known OTP.</summary>
        public OtpChallenge PendingChallenge(string phone)
        {
            var challenge = OtpChallenge.Issue(Guid.NewGuid(), phone, new PlainHasher().Hash(Otp), w.Now, TimeSpan.FromMinutes(10), 5);
            Otps.Rows.Add(challenge);
            return challenge;
        }
    }
}
