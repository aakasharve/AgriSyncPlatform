// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1) - who needs a code, and what each refusal says.
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using User.Application.UseCases.Auth.PilotCodes;
using User.Domain.Common;
using User.Domain.Security;
using Xunit;

namespace UserDomainTests.Pilot;

public sealed class PilotCodeGateTests
{
    private const string Stranger = "9876543210";
    private const string Local = "ip:203.0.113.7";

    [Fact]
    public void The_three_refusals_carry_exactly_the_agreed_error_codes_and_are_forbidden()
    {
        UserErrors.PilotCodeRequired.Code.Should().Be("PILOT_CODE_REQUIRED");
        UserErrors.PilotCodeInvalid.Code.Should().Be("PILOT_CODE_INVALID");
        UserErrors.PilotCodeUsed.Code.Should().Be("PILOT_CODE_USED");
        new[] { UserErrors.PilotCodeRequired, UserErrors.PilotCodeInvalid, UserErrors.PilotCodeUsed }
            .Should().OnlyContain(e => e.Kind == ErrorKind.Forbidden, "closed to strangers, the way closed password sign-up is: HTTP 403");
        UserErrors.PilotCodeGuessLimited.Code.Should().Be("otp.rate_limited_pilot_code", "start-otp already maps every otp.rate_limited* code to 429");
    }

    [Fact]
    public async Task With_the_gate_off_a_stranger_needs_no_code_and_nothing_is_looked_up()
    {
        var w = new PilotWorld(gateOn: false);

        var admitted = await w.Gate.AdmitAsync(Stranger, null, Local);

        admitted.IsSuccess.Should().BeTrue();
        admitted.Value!.CodeHash.Should().BeNull();
        w.Users.ExistsCalls.Should().Be(0, "an off gate must not even read the user table");
        w.Codes.FindCalls.Should().Be(0);
    }

    [Fact]
    public async Task With_the_gate_off_a_code_that_is_sent_is_ignored_not_redeemed()
    {
        var w = new PilotWorld(gateOn: false);
        var code = w.IssueCode();

        var admitted = await w.Gate.AdmitAsync(Stranger, code, Local);

        admitted.IsSuccess.Should().BeTrue();
        admitted.Value!.CodeHash.Should().BeNull();
        w.Codes.FindCalls.Should().Be(0);
    }

    [Fact]
    public async Task A_known_phone_needs_no_code_with_the_gate_on()
    {
        var w = new PilotWorld();
        w.Users.Know(Stranger);

        var admitted = await w.Gate.AdmitAsync(Stranger, null, Local);

        admitted.IsSuccess.Should().BeTrue();
        admitted.Value!.CodeHash.Should().BeNull("a returning farmer opens nothing and claims nothing");
        w.Codes.FindCalls.Should().Be(0);
        w.Log.Entries.Should().BeEmpty();
    }

    [Fact]
    public async Task A_known_phone_that_types_a_code_anyway_is_still_just_signed_in()
    {
        var w = new PilotWorld();
        w.Users.Know(Stranger);
        var spent = w.IssueCode(PilotCodeStatus.Redeemed);

        var admitted = await w.Gate.AdmitAsync(Stranger, spent, Local);

        admitted.IsSuccess.Should().BeTrue("his own code, typed again, must not lock him out");
        admitted.Value!.CodeHash.Should().BeNull();
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("---")]
    public async Task A_stranger_with_no_code_is_told_a_code_is_required_and_that_is_not_counted_as_a_wrong_guess(string? typed)
    {
        var w = new PilotWorld();

        var admitted = await w.Gate.AdmitAsync(Stranger, typed, Local);

        admitted.IsFailure.Should().BeTrue();
        admitted.Error.Code.Should().Be("PILOT_CODE_REQUIRED");
        w.Log.Entries.Should().BeEmpty("forgetting the code is not guessing one");
    }

    [Fact]
    public async Task A_code_that_is_not_in_the_table_is_invalid_and_counts_as_a_wrong_guess()
    {
        var w = new PilotWorld();

        var admitted = await w.Gate.AdmitAsync(Stranger, "SS-ABCD-2345", Local);

        admitted.IsFailure.Should().BeTrue();
        admitted.Error.Code.Should().Be("PILOT_CODE_INVALID");
        w.Log.Entries.Should().ContainSingle().Which.Key.Should().Be(Local);
    }

    [Fact]
    public async Task A_revoked_code_is_invalid_exactly_like_an_unknown_one()
    {
        var w = new PilotWorld();
        var revoked = w.IssueCode(PilotCodeStatus.Revoked);

        var admitted = await w.Gate.AdmitAsync(Stranger, revoked, Local);

        admitted.Error.Code.Should().Be("PILOT_CODE_INVALID", "the person must not learn that the code once existed");
    }

    [Fact]
    public async Task A_code_that_already_opened_an_account_is_used_for_a_phone_the_server_has_never_seen()
    {
        var w = new PilotWorld();
        var spent = w.IssueCode(PilotCodeStatus.Redeemed);

        var admitted = await w.Gate.AdmitAsync(Stranger, spent, Local);

        admitted.Error.Code.Should().Be("PILOT_CODE_USED");
        w.Log.Entries.Should().ContainSingle("a used code answered to a stranger is a hit on a real code: it counts against the guesser");
    }

    [Theory]
    [InlineData("shown")]
    [InlineData("lower")]
    [InlineData("spaced")]
    [InlineData("bare")]
    public async Task A_valid_code_admits_the_stranger_however_it_is_typed_and_hands_back_its_hash(string style)
    {
        var w = new PilotWorld();
        var shown = w.IssueCode();
        var typed = style switch
        {
            "shown" => shown,
            "lower" => shown.ToLowerInvariant(),
            "spaced" => shown.Replace("-", " "),
            _ => shown.Replace("-", string.Empty),
        };

        var admitted = await w.Gate.AdmitAsync(Stranger, typed, Local);

        admitted.IsSuccess.Should().BeTrue(admitted.IsFailure ? admitted.Error.Code : null);
        admitted.Value!.CodeHash.Should().Be(PilotCodeFormat.Hash(shown, PilotTestKit.Pepper));
        w.Log.Entries.Should().BeEmpty();
    }

    [Fact]
    public async Task Ten_wrong_codes_from_one_address_in_an_hour_close_the_door_even_for_a_right_code()
    {
        var w = new PilotWorld();
        var right = w.IssueCode();

        for (var i = 0; i < PilotCodeGate.MaxWrongGuessesPerWindow; i++)
        {
            var wrong = await w.Gate.AdmitAsync(Stranger, "SS-WRONG-" + i, Local);
            wrong.Error.Code.Should().Be("PILOT_CODE_INVALID", $"guess {i + 1} of 10 is still answered normally");
        }

        var eleventh = await w.Gate.AdmitAsync(Stranger, right, Local);

        eleventh.IsFailure.Should().BeTrue();
        eleventh.Error.Code.Should().Be("otp.rate_limited_pilot_code");
        w.Log.Entries.Should().HaveCount(10, "a refused request is not a new guess");
    }

    [Fact]
    public async Task Nine_wrong_codes_do_not_close_the_door()
    {
        var w = new PilotWorld();
        var right = w.IssueCode();
        for (var i = 0; i < PilotCodeGate.MaxWrongGuessesPerWindow - 1; i++)
        {
            await w.Gate.AdmitAsync(Stranger, "SS-WRONG-" + i, Local);
        }

        (await w.Gate.AdmitAsync(Stranger, right, Local)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task The_limit_is_per_address_and_never_touches_a_known_phone()
    {
        var w = new PilotWorld();
        w.Users.Know("9000000001");
        for (var i = 0; i < 10; i++)
        {
            await w.Gate.AdmitAsync(Stranger, "SS-WRONG-" + i, Local);
        }

        (await w.Gate.AdmitAsync(Stranger, "SS-WRONG-X", Local)).Error.Code.Should().Be("otp.rate_limited_pilot_code");
        (await w.Gate.AdmitAsync(Stranger, w.IssueCode(), "ip:198.51.100.9")).IsSuccess.Should().BeTrue("another address is another budget");
        (await w.Gate.AdmitAsync("9000000001", null, Local)).IsSuccess.Should().BeTrue("a farmer who already has an account is never blocked by someone else's guessing");
    }

    [Fact]
    public async Task The_door_opens_again_when_the_oldest_wrong_guess_leaves_the_one_hour_window()
    {
        var w = new PilotWorld();
        for (var i = 0; i < 10; i++)
        {
            await w.Gate.AdmitAsync(Stranger, "SS-WRONG-" + i, Local);
        }

        w.Now = PilotTestKit.T0.AddMinutes(59);
        (await w.Gate.AdmitAsync(Stranger, w.IssueCode(), Local)).IsFailure.Should().BeTrue("still inside the hour");

        w.Now = PilotTestKit.T0.AddMinutes(61);
        (await w.Gate.AdmitAsync(Stranger, w.IssueCode(), Local)).IsSuccess.Should().BeTrue("an hour on, the guesses have aged out");
    }

    [Fact]
    public async Task A_request_with_no_address_shares_one_stricter_budget_instead_of_none()
    {
        var w = new PilotWorld();
        for (var i = 0; i < 10; i++)
        {
            await w.Gate.AdmitAsync(Stranger, "SS-WRONG-" + i, null);
        }

        (await w.Gate.AdmitAsync(Stranger, w.IssueCode(), null)).Error.Code.Should().Be("otp.rate_limited_pilot_code");
        (await w.Gate.AdmitAsync(Stranger, w.IssueCode(), "")).Error.Code.Should().Be("otp.rate_limited_pilot_code");
    }
}
