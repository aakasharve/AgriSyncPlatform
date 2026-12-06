using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.Services;

/// <summary>
/// spec: plr-d10-redesign-real-integration-2026-10-25 (lane F1 rule, shared by lane OF-S) — THE one rule for who may
/// change a SAVED record: an edit to what Sathi understood (<c>revise_log_content</c>) and a move of its place or
/// day (<c>move_daily_log</c>) both ask this, so the two can never drift into two permission systems.
///
/// <list type="number">
/// <item>A member of the RECORD's farm (E4: the farm is read from the log, never from the payload).</item>
/// <item>The farm may write records (<see cref="PaidFeature.WriteDailyLog"/>).</item>
/// <item>The person who recorded it, or anyone the ONE labour permission system allows
/// (<see cref="LabourManagementGate"/>: owner tier by role, जबाबदारी grant holders).</item>
/// <item>A record saved at the हजेरी door holds labour only (B002): it is changed in the हजेरी वही, never here —
/// refused with a three-segment <c>.InvalidCommand</c> so the phone parks the queued change where the farmer sees it.</item>
/// <item>spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 B5) — a TALK's own speaker changes what he said only
/// within its 24 hours (<see cref="TalkEditWindow"/>, the server's clock): after that his change is refused with
/// <see cref="ShramSafalErrors.LogEditWindowClosed"/>. Anyone else this rule allows (the owner tier, a जबाबदारी grant
/// holder) is never stopped by it, and a record that is not a talk has no window.</item>
/// </list>
/// Every refusal comes back BEFORE anything is staged.
/// </summary>
public static class LogEditGate
{
    /// <summary>
    /// spec: plr-d10 (Part 03 B5) — the ONE window rule for the speaker's change of what he said, shared by this gate and
    /// by the headcount / hours correction (<c>CorrectLabourHandler</c>). <c>null</c> = open.
    /// </summary>
    public static Error? EditWindowRefusal(DailyLog log, Guid actorUserId, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(log);
        return log.IsEditWindowClosedFor(actorUserId, nowUtc) ? ShramSafalErrors.LogEditWindowClosed : null;
    }

    /// <summary>
    /// The refusal, or <c>null</c> when <paramref name="actorUserId"/> may change <paramref name="log"/>.
    /// <para>spec: plr-d10 register S5 (D-206) — <paramref name="rateConfirmOnly"/>: the revision is a confirm-only revision
    /// (<c>RateConfirmRevision</c>: it only ADDS expense lines carrying a rate-list confirmation mark) and the caller has
    /// checked, or will check before anything is staged, that the sender may change marks (<c>RateConfirmRevision.MayChangeMarksAsync</c>:
    /// ReviewMoney, covers the record's plots, receives marks). Rule 3 (maker or the
    /// labour permission system) and rule 5 (the talk's 24-hour window) are then not asked; rules 1, 2 and 4 always are.
    /// Nothing wider.</para>
    /// </summary>
    public static async Task<Error?> CheckAsync(
        IShramSafalRepository repository,
        IEntitlementPolicy entitlementPolicy,
        DailyLog log,
        Guid actorUserId,
        DateTime nowUtc,
        CancellationToken ct,
        bool rateConfirmOnly = false)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(log);

        var farmId = (Guid)log.FarmId;
        if (!await repository.IsUserMemberOfFarmAsync(farmId, actorUserId, ct))
        {
            return ShramSafalErrors.Forbidden;
        }

        var entitlement = await EntitlementGate.CheckErrorAsync(
            entitlementPolicy, new UserId(actorUserId), new FarmId(farmId), PaidFeature.WriteDailyLog, ct);
        if (entitlement is not null)
        {
            return entitlement;
        }

        var isCreator = actorUserId == log.OperatorUserId.Value;
        if (!rateConfirmOnly
            && !isCreator && !await LabourManagementGate.IsAllowedAsync(repository, farmId, actorUserId, nowUtc, ct))
        {
            return ShramSafalErrors.Forbidden;
        }

        if (log.WasCapturedAtLabourDoor)
        {
            return ShramSafalErrors.LabourDoorLogContent;
        }

        return rateConfirmOnly ? null : EditWindowRefusal(log, actorUserId, nowUtc);
    }
}
