// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>
/// What a team member sends for one farm's starting profile: the farm, the India day it was taken, the farmer's yes or no, the
/// answers (each the farmer's words, short), and the row it corrects (if any).
/// </summary>
public sealed record AddPilotFarmProfileCommand(
    Guid ActorUserId,
    Guid FarmId,
    DateOnly? RecordedOn,
    bool? FarmerSaidYes,
    PilotFarmProfileAnswers Answers,
    Guid? ReplacesProfileId);

/// <summary>One starting profile row as the route sends it back.</summary>
public sealed record PilotFarmProfileDto(
    Guid ProfileId,
    Guid FarmId,
    DateOnly RecordedOn,
    bool FarmerSaidYes,
    string? AgeGroup,
    string? PhoneComfort,
    string? ReadingComfortAndLanguage,
    string? MainCropAndStage,
    string? PlotsUsed,
    string? LabourDependency,
    string? RecordsKeptBefore,
    string? WhoManagesTheFarm,
    string? NetworkAtTheFarm,
    string? WhyTheyTriedIt,
    DateTime? AnswersErasedAtUtc,
    Guid EnteredByUserId,
    DateTime EnteredAtUtc,
    Guid? ReplacesProfileId)
{
    public static PilotFarmProfileDto From(PilotFarmProfile p) => new(
        p.Id, p.FarmId, p.RecordedOn, p.FarmerSaidYes, p.AgeGroup, p.PhoneComfort, p.ReadingComfortAndLanguage, p.MainCropAndStage,
        p.PlotsUsed, p.LabourDependency, p.RecordsKeptBefore, p.WhoManagesTheFarm, p.NetworkAtTheFarm, p.WhyTheyTriedIt,
        p.AnswersErasedAtUtc, p.EnteredByUserId, p.EnteredAtUtc, p.ReplacesProfileId);
}

/// <summary>
/// Adds one row to <c>ssf.pilot_farm_profiles</c> (plan v2 T17), in this order, so a refused entry reads as little as possible:
/// <list type="number">
/// <item>The row's own rules (the farmer's yes or no, no answer without their yes, the limits); nothing is read.</item>
/// <item>The team's own table only: a correction must name a row of the same farm that no other row corrects yet; a first profile
/// must be the farm's first (one current profile per farm: a second one is a correction).</item>
/// <item>The farm must be a pilot farm NOW, confirmed with the farm page's own path (<see cref="IPilotRowsReader.ReadForFarmAsync"/>:
/// codes on the analytics connection, that farm's key through the ONE audited cross-farm open naming the admin and the farm, its
/// row and seats under its own row-level security) and the overview's own rules (<see cref="PilotCohort.Build"/>, with
/// <see cref="PilotExclusions"/>). No other farm's row is read. With no test account listed, the pilot farms cannot be told
/// apart from the team's phones, so nothing is added.</item>
/// </list>
/// Nothing is ever changed or removed: a corrected row stays as history. The route gate (write on tick <c>visits.mine</c>, a
/// Platform seat) is the endpoint's.
/// </summary>
public sealed class AddPilotFarmProfileHandler(
    IPilotFarmProfileStore store, IPilotRowsReader pilotRows, PilotExclusions exclusions, IClock clock)
{
    public const string ProfileNotFound = "pilot.profile_not_found";
    public const string ProfileOtherFarm = "pilot.profile_other_farm";
    public const string ProfileAlreadyCorrected = "pilot.profile_already_corrected";
    public const string ProfileAlreadyRecorded = "pilot.profile_already_recorded";
    public const string PilotFarmsNotKnown = "pilot.pilot_farms_not_known";
    public const string FarmLeftOut = "pilot.farm_left_out";
    public const string FarmNotPilot = "pilot.farm_not_pilot";

    public async Task<Result<PilotFarmProfileDto>> HandleAsync(AddPilotFarmProfileCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        var now = clock.UtcNow;

        var draft = new PilotFarmProfileDraft(
            command.FarmId, command.RecordedOn, command.FarmerSaidYes, command.Answers ?? PilotFarmProfileAnswers.None);
        if (PilotFarmProfile.Refusal(draft, now) is { } refusal)
        {
            return Fail(Error.Validation(refusal, refusal switch
            {
                PilotFarmProfile.FarmRequired => "Every starting profile names its farm.",
                PilotFarmProfile.DateRequired => "Every starting profile needs the day it was taken.",
                PilotFarmProfile.DateInFuture => "The day a profile was taken cannot be after today.",
                PilotFarmProfile.YesOrNoRequired => "Say whether the farmer agreed to give their profile; not knowing is never a no.",
                PilotFarmProfile.AnswersWithoutYes => "Without the farmer's yes no answer is kept: record their no with every answer empty.",
                PilotFarmProfile.AnswersRequired => "With the farmer's yes, give at least one answer.",
                PilotFarmProfile.AnswerTooLong => "Each answer can be 100 characters at most.",
                PilotFarmProfile.WhyTriedTooLong => "Why they tried it can be 500 characters at most.",
                _ => "This starting profile cannot be recorded as entered.",
            }));
        }

        if (command.ReplacesProfileId is { } replaces)
        {
            var old = await store.FindAsync(replaces, ct);
            if (old is null)
            {
                return Fail(Error.NotFound(ProfileNotFound, "The starting profile this corrects was not found."));
            }

            if (old.FarmId != command.FarmId)
            {
                return Fail(Error.Validation(ProfileOtherFarm, "A correction must be about the same farm as the profile it corrects."));
            }

            if (await store.IsReplacedAsync(replaces, ct))
            {
                return Fail(Error.Conflict(ProfileAlreadyCorrected, "This profile was already corrected; correct the newer row instead."));
            }
        }
        else if (await store.FarmHasProfileAsync(command.FarmId, ct))
        {
            return Fail(Error.Conflict(ProfileAlreadyRecorded, "This farm has a starting profile already; correct it instead."));
        }

        if (exclusions.NoTestAccountsListed)
        {
            return Fail(Error.Conflict(PilotFarmsNotKnown,
                "The pilot farms cannot be told apart from the team's phones until the test accounts are listed."));
        }

        var rows = await pilotRows.ReadForFarmAsync(command.ActorUserId, command.FarmId, ct);
        var cohort = PilotCohort.Build(rows.Redemptions, rows.FarmKeys, exclusions);
        if (cohort.Farms is null)
        {
            return Fail(Error.Conflict(PilotFarmsNotKnown, "Whether this farm is a pilot farm cannot be told just now."));
        }

        if (cohort.Farms.All(f => f.FarmId != command.FarmId))
        {
            return Fail(cohort.ExcludedFarms > 0
                ? Error.Conflict(FarmLeftOut, "This farm is left out of the pilot numbers (a team, test or demo farm).")
                : Error.NotFound(FarmNotPilot, "No pilot farm has this id."));
        }

        var profile = PilotFarmProfile.Record(Guid.NewGuid(), draft, now, command.ActorUserId, command.ReplacesProfileId);
        if (!await store.TryAddAsync(profile, ct))
        {
            return Fail(command.ReplacesProfileId is null
                ? Error.Conflict(ProfileAlreadyRecorded, "Someone added this farm's profile just now; reload and correct it instead.")
                : Error.Conflict(ProfileAlreadyCorrected, "Someone corrected this profile just now; reload and try again."));
        }

        return Result.Success(PilotFarmProfileDto.From(profile));
    }

    private static Result<PilotFarmProfileDto> Fail(Error error) => Result.Failure<PilotFarmProfileDto>(error);
}
