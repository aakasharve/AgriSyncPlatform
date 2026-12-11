using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T1). Which farms are
/// pilot farms, and the day each one's pilot started. Pure: it counts the rows <see cref="IPilotRowsReader"/> hands
/// over and reads nothing.
/// <list type="number">
/// <item><b>Pilot farm.</b> A farm where a person who REDEEMED a pilot code holds an ACTIVE owner seat (primary or
/// second owner). A worker, mukadam or any other seat, a seat that is pending, suspended, revoked or exited, and an
/// issued or revoked code never make one. A farm counts once, however many code-holding owners it has; one owner with
/// two farms makes two.</item>
/// <item><b>Left out, never by name</b> (<see cref="PilotExclusions"/>): a code redeemed by a listed account, or from a
/// listed batch, does not count; a farm whose own owner (<c>ssf.farms.owner_user_id</c>) is a listed account is left
/// out whoever co-owns it, as every company count leaves out farms owned by test accounts. A farm that had a
/// code-holding owner and was left out is counted in <see cref="PilotCohortResult.ExcludedFarms"/>.</item>
/// <item><b>Start day</b> (India date, +05:30): the later of the day of the EARLIEST counted redemption among the
/// farm's code-holding owners and the day the farm was created, so a farm set up after its owner joined starts on the
/// day it was set up.</item>
/// <item><b>Revoked codes</b> outside the listed batches are counted, never silently dropped.</item>
/// <item><b>Fails closed</b> with a reason and no number at all (never zeros): no test account listed
/// (<see cref="NoTestAccountsListed"/>), above the live-count ceiling, or a farm that could not be read (the cohort
/// would be partial).</item>
/// </list>
/// </summary>
public static class PilotCohort
{
    /// <summary>The exclusion list is empty: the team's own phones cannot be told apart from pilot farmers.</summary>
    public const string NoTestAccountsListed = "no_test_accounts_listed";

    public static PilotCohortResult Build(
        IReadOnlyList<PilotCodeRow> redemptions, PilotFarmKeys farmKeys, PilotExclusions exclusions)
    {
        ArgumentNullException.ThrowIfNull(redemptions);
        ArgumentNullException.ThrowIfNull(farmKeys);
        ArgumentNullException.ThrowIfNull(exclusions);

        if (exclusions.NoTestAccountsListed)
        {
            return PilotCohortResult.NotMeasured(NoTestAccountsListed);
        }

        if (farmKeys.LiveCountSkipped)
        {
            return PilotCohortResult.NotMeasured(CompanyMisCalculator.TooManyFarmsForLiveCount);
        }

        if (farmKeys.FarmsNotReadable > 0)
        {
            return PilotCohortResult.NotMeasured(CompanyMisCalculator.FarmListUnreadable);
        }

        var redeemed = redemptions
            .Where(c => c.Status == PilotCodeState.Redeemed && c.RedeemedByUserId is not null && c.RedeemedAtUtc is not null)
            .ToList();

        // Everyone who redeemed any code: their farms are pilot farms or test farms left out.
        var codeHolders = redeemed.Select(c => c.RedeemedByUserId!.Value).ToHashSet();

        // The counted redemptions: the earliest per person, listed accounts and listed batches left out.
        var counted = redeemed
            .Where(c => !exclusions.LeavesOutUser(c.RedeemedByUserId!.Value) && !exclusions.LeavesOutBatch(c.BatchLabel))
            .GroupBy(c => c.RedeemedByUserId!.Value)
            .ToDictionary(g => g.Key, g => g.Min(c => c.RedeemedAtUtc!.Value));

        var farms = new List<PilotFarm>();
        var excludedFarms = 0;

        foreach (var farm in farmKeys.Farms)
        {
            var owners = farm.Members
                .Where(m => m.Status == MembershipStatus.Active && IsOwner(m.Role))
                .Select(m => m.UserId)
                .Distinct()
                .ToList();

            if (!owners.Any(codeHolders.Contains))
            {
                continue;
            }

            var countedRedemptions = owners
                .Where(counted.ContainsKey)
                .Select(owner => counted[owner])
                .ToList();

            if (exclusions.LeavesOutUser(farm.OwnerUserId) || countedRedemptions.Count == 0)
            {
                excludedFarms++;
                continue;
            }

            var redeemedDay = GetCompanyMisHandler.IstDay(countedRedemptions.Min());
            var createdDay = GetCompanyMisHandler.IstDay(farm.CreatedAtUtc);
            farms.Add(new PilotFarm(
                farm.FarmId,
                farm.OwnerUserId,
                farm.OwnerAccountId,
                StartDay: redeemedDay > createdDay ? redeemedDay : createdDay));
        }

        var revokedCodes = redemptions.Count(c => c.Status == PilotCodeState.Revoked && !exclusions.LeavesOutBatch(c.BatchLabel));

        return new PilotCohortResult(
            farms.OrderBy(f => f.StartDay).ThenBy(f => f.FarmId).ToList(),
            excludedFarms,
            revokedCodes,
            NotMeasuredReason: null);
    }

    private static bool IsOwner(AppRole role) => role is AppRole.PrimaryOwner or AppRole.SecondaryOwner;
}

/// <summary>
/// The pilot cohort. Measured: <see cref="Farms"/> (ordered by start day, then farm id), <see cref="ExcludedFarms"/>
/// (farms with a code-holding owner left out as test, staff or demo farms) and <see cref="RevokedCodes"/> are set and
/// <see cref="NotMeasuredReason"/> is null. Not measured: all three are null and the reason is set; never zeros.
/// </summary>
public sealed record PilotCohortResult(
    IReadOnlyList<PilotFarm>? Farms,
    int? ExcludedFarms,
    int? RevokedCodes,
    string? NotMeasuredReason)
{
    public static PilotCohortResult NotMeasured(string reason) => new(null, null, null, reason);
}

/// <summary>
/// One pilot farm: its own owner and owner account (the keys its rows are read under) and the India day its pilot
/// started.
/// </summary>
public sealed record PilotFarm(Guid FarmId, Guid OwnerUserId, Guid OwnerAccountId, DateOnly StartDay);
